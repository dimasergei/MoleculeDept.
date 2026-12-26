'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { JSDOM } = require('jsdom');
const { apply, commerceDatabase } = require('./helpers/commerce-database.cjs');
const { execute } = require('../lib/unified-admin-actions');
const { envelope } = require('../lib/invoice-notifications');
const { canArchiveCommerce } = require('../lib/admin-order-archive');
const { unifiedAdminOrders } = require('../lib/admin-order-query');
const root = path.join(__dirname, '..');
const id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', note = 'Customer emailed support.';
const address = { name: 'Receiving desk', line1: '1 Example Way', line2: '', city: 'Austin', region: 'TX', postal_code: '78701', country: 'US' };

test('the database walks a return through its steps, keeps staff notes private and tells the customer twice', { timeout: 120000 }, async () => {
  const db = new PGlite(), customer = randomUUID();
  try {
    await commerceDatabase(db, { hosted: randomUUID(), interac: randomUUID() });
    await db.exec(`create table if not exists public.store_orders (id uuid primary key, order_number text, fulfillment_status text, archived_at timestamptz, archived boolean not null default false);`);
    await apply(db, ['20261126013324_admin_bulk_order_archive.sql', '20261225220000_order_returns.sql', '20261225230000_order_return_follow_up.sql']);
    await db.query('insert into auth.users(id) values($1)', [customer]);
    const order = async (status, kind = 'goods') => {
      const key = randomUUID();
      await db.exec('set session_replication_role=replica');
      await db.query(`insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,plan,request_digest,request_data,terms_version,status,currency,subtotal_cents,discount_cents,shipping_cents,tax_cents,total_cents,public_order_number)
        values($1::uuid,$2,'lab@example.test','Test Lab',$3,$4,encode(sha256(convert_to($1::text,'UTF8')),'hex'),'{}','fixture',$5,'USD',5000,0,0,0,5000,'P'||lpad((random()*99999999)::int::text,8,'0'))`,
      [key, customer, kind, kind === 'membership' ? 'vip' : null, status]);
      await db.exec('set session_replication_role=default');
      return key;
    };
    const read = async key => (await db.query('select version,status,return_status s,return_details d,public_order_number n from commerce_invoices where id=$1', [key])).rows[0];
    const step = async (key, name, data = {}, version, words = note) =>
      (await db.query('select commerce_admin_return_order($1,$2,$3,$4,$5) v', [key, version ?? (await read(key)).version, name, JSON.stringify(data), words])).rows[0].v;
    const archive = async key => (await db.query('select commerce_admin_archive_orders($1,true) v', [JSON.stringify([{ id: key, source: 'commerce' }])])).rows[0].v;

    for (const status of ['accepted', 'paid', 'processing', 'void', 'refunded']) await assert.rejects(step(await order(status), 'request'), { code: 'PT409' }, status);
    await assert.rejects(step(await order('paid', 'membership'), 'request'), { code: 'PT409' });

    const key = await order('delivered');
    await assert.rejects(step(key, 'receive'), { code: 'PT409' }, 'Nothing arrives before it was approved.');
    await assert.rejects(step(key, 'request', {}, 99), { code: 'PT409' }, 'A stale screen cannot write.');
    await assert.rejects(step(key, 'request', {}, undefined, 'short'), { code: '22023' });
    assert.equal((await step(key, 'request')).return_status, 'requested');
    await assert.rejects(step(key, 'request'), { code: 'PT409' });
    assert.equal((await archive(key)).skipped[0].reason, 'not_closed');
    for (const wrong of [{}, { ...address, city: '' }, { ...address, note: 'x' }, { ...address, line1: 'a\nb c' }, { ...address, name: 5 }])
      await assert.rejects(step(key, 'approve', wrong), { code: '22023' }, JSON.stringify(wrong));
    await step(key, 'approve', address);
    await step(key, 'approve', { ...address, line1: '2 Example Way' });
    await assert.rejects(step(key, 'tracking', { carrier: 'UPS' }), { code: '22023' });
    await step(key, 'tracking', { carrier: 'UPS', tracking_number: '1Z999' });
    await step(key, 'receive');
    let now = await read(key);
    assert.equal(now.status, 'delivered', 'The order status itself never changes.');
    assert.equal(now.s, 'received');
    assert.equal(now.d.address.line1, '2 Example Way');
    assert.deepEqual(Object.keys(now.d).sort(), ['address', 'approved_at', 'carrier', 'received_at', 'requested_at', 'tracking_number']);
    assert.ok(!JSON.stringify(now.d).includes(note), 'Staff notes stay out of what the customer can read.');
    assert.equal((await archive(key)).skipped[0].reason, 'not_closed');
    await step(key, 'close');
    assert.equal((await archive(key)).updated, 1);

    const events = (await db.query("select action,details->>'note' note from commerce_events where invoice_id=$1 and action like 'return%' order by created_at", [key])).rows;
    assert.deepEqual(events.map(event => event.action), ['return_requested', 'return_approved', 'return_approved', 'return_tracking', 'return_received', 'return_closed']);
    assert.ok(events.every(event => event.note === note));
    const mail = (await db.query('select audience,event_action,snapshot from commerce_notifications where invoice_id=$1 order by created_at', [key])).rows;
    assert.deepEqual(mail.map(row => [row.audience, row.event_action]), [['customer', 'return_approved'], ['customer', 'return_approved'], ['customer', 'return_received']]);
    assert.equal(mail[1].snapshot.return_address.line1, '2 Example Way');
    assert.equal(mail[0].snapshot.public_order_number, now.n, 'Emails carry the order number the account page shows.');

    const refunded = await order('shipped');
    await step(refunded, 'approve', address);
    await db.exec('set session_replication_role=replica');
    await db.query("update commerce_invoices set status='refunded' where id=$1", [refunded]);
    await db.exec('set session_replication_role=default');
    assert.equal((await archive(refunded)).skipped[0].reason, 'not_closed', 'The parcel is still on its way.');
    await assert.rejects(step(refunded, 'approve', address), { code: 'PT409' });
    await step(refunded, 'receive');
    assert.equal((await archive(refunded)).updated, 1);

    // An archived order comes back to the lists when its return starts.
    const kept = await order('delivered'); assert.equal((await archive(kept)).updated, 1); await step(kept, 'request');
    assert.equal((await db.query('select archived_at from commerce_invoices where id=$1', [kept])).rows[0].archived_at, null);
    // Refunded without a parcel: the request can only be closed.
    await db.exec('set session_replication_role=replica'); await db.query("update commerce_invoices set status='refunded' where id=$1", [kept]); await db.exec('set session_replication_role=default');
    await assert.rejects(step(kept, 'decline'), { code: 'PT409' }); await step(kept, 'close'); assert.equal((await archive(kept)).updated, 1);

    // The first address never left, so the second email is an ordinary approval. Once one did leave, the next says that it changed.
    const moved = await order('delivered'), letters = async () => (await db.query("select state,last_error,snapshot->'return_corrected' corrected from commerce_notifications where invoice_id=$1 and event_action='return_approved' order by created_at,event_id", [moved])).rows;
    await step(moved, 'approve', address); await step(moved, 'approve', { ...address, line1: '2 Example Way' });
    let sent = await letters(); assert.deepEqual(sent.map(row => [row.state, row.last_error, row.corrected]).sort(), [['queued', null, false], ['skipped', 'return_changed', false]]);
    await db.query("update commerce_notifications set state='accepted',attempts=1 where invoice_id=$1 and state='queued'", [moved]);
    await step(moved, 'approve', { ...address, line1: '3 Example Way' }); sent = await letters();
    assert.deepEqual(sent.map(row => [row.state, row.corrected]).sort(), [['accepted', false], ['queued', true], ['skipped', false]]);
    await step(moved, 'receive'); assert.equal((await letters()).filter(row => row.state === 'queued').length, 0, 'No address goes out after the parcel arrived.');

    // A send that stopped halfway still holds the old address. It is skipped too, or the worker would send it last once its lease ends.
    const halfway = await order('delivered'); await step(halfway, 'approve', address);
    const claim = (await db.query("update commerce_notifications set state='sending',attempts=1,first_attempt_at=now(),claim_token=gen_random_uuid(),lease_until=now()+interval '90 seconds' where invoice_id=$1 and event_action='return_approved' returning claim_token", [halfway])).rows[0].claim_token;
    await step(halfway, 'approve', { ...address, line1: '2 Example Way' });
    const rows = (await db.query("select id,state,last_error,claim_token,lease_until,snapshot->'return_address'->>'line1' line1,snapshot->'return_corrected' corrected from commerce_notifications where invoice_id=$1 and event_action='return_approved'", [halfway])).rows;
    const stopped = rows.find(row => row.line1 === '1 Example Way'), fresh = rows.find(row => row.line1 === '2 Example Way');
    assert.deepEqual([rows.length, stopped.state, stopped.last_error, stopped.claim_token, stopped.lease_until], [2, 'skipped', 'return_changed', null, null]);
    assert.deepEqual([fresh.state, fresh.corrected], ['queued', true], 'The first address may have left, so the next email says that it changed.');
    assert.deepEqual((await db.query('select commerce_claim_notification($1,null) v', [stopped.id])).rows[0].v, { claimed: false, state: 'skipped' });
    assert.equal((await db.query("select commerce_finish_notification($1,$2,'failed',null,'timeout') v", [stopped.id, claim])).rows[0].v, false, 'The worker that was halfway cannot put it back in line.');
    assert.equal((await db.query('select state from commerce_notifications where id=$1', [stopped.id])).rows[0].state, 'skipped');

    const again = await order('delivered');
    await step(again, 'request'); await step(again, 'decline'); await step(again, 'request');
    assert.deepEqual(Object.keys((await read(again)).d), ['requested_at'], 'A new request starts clean.');
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query("select commerce_admin_return_order($1,1,'request','{}','not allowed here')", [again]), { code: '42501' });
      await db.exec('reset role');
    }
  } finally { await db.close(); }
});

const store = order => {
  const calls = [];
  return { calls, from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: order, error: null }; } }),
    async rpc(name, args) { calls.push({ name, args }); return { data: { id, version: 4, return_status: 'approved' }, error: null }; } };
};
test('the admin action checks the step, the note and the address, and mails only an approval or an arrival', async () => {
  const order = { id, kind: 'goods', status: 'delivered', version: 3 };
  let mails = 0;
  const run = (body, saved = order) => { const db = store(saved); return execute(db, { action: 'order_return', id, version: 3, note, ...body }, { env: {}, notificationsDispatch: async () => { mails++; return { accepted: 1 }; } }).then(result => ({ ...result, calls: db.calls })); };
  for (const body of [{ step: 'refund' }, { step: 'request', note: 'no' }, { step: 'approve' }, { step: 'approve', address: { ...address, city: '' } }, { step: 'approve', address: { ...address, extra: 'x' } }, { step: 'tracking', carrier: 'UPS' }]) {
    const result = await run(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(result.calls.length, 0);
  }
  assert.equal((await run({ step: 'request' }, { ...order, kind: 'membership' })).status, 409);
  assert.equal((await run({ step: 'request', version: 2 })).status, 409);
  const approved = await run({ step: 'approve', address: { ...address, country: 'us' } });
  assert.deepEqual(approved.calls, [{ name: 'commerce_admin_return_order', args: { p_invoice: id, p_version: 3, p_step: 'approve', p_data: address, p_note: note } }]);
  assert.equal(approved.data.notification, 'accepted');
  for (const body of [{ step: 'request' }, { step: 'decline' }, { step: 'close' }, { step: 'tracking', carrier: ' UPS ', tracking_number: '1Z999' }]) assert.equal((await run(body)).status, 200);
  assert.equal(mails, 1);
  await run({ step: 'receive' });
  assert.equal(mails, 2);
});

test('the return emails give the address and the account order number, and never go out without an address', () => {
  const env = { ORDER_CONFIRMATION_FROM: 'Store <orders@example.test>' };
  const snapshot = { id, public_order_number: 'P00000042', customer_email: 'lab@example.test', customer_name: 'Lab', kind: 'goods', status: 'delivered', checkout_version: 'v8', return_address: { ...address, name: 'Desk <1>' } };
  const mail = envelope({ audience: 'customer', event_action: 'return_approved', snapshot }, env);
  assert.deepEqual(mail.to, ['lab@example.test']);
  assert.match(mail.subject, /P00000042/);
  assert.match(mail.text, /Desk <1>\n1 Example Way\nAustin, TX 78701\nUS/);
  assert.match(mail.html, /Desk &lt;1&gt;<br>1 Example Way/);
  assert.equal(envelope({ audience: 'customer', event_action: 'return_approved', snapshot: { ...snapshot, return_address: null } }, env), null);
  const arrived = extra => envelope({ audience: 'customer', event_action: 'return_received', snapshot: { ...snapshot, ...extra } }, env).text;
  assert.match(arrived(), /up to 10 business days/);
  assert.match(arrived({ status: 'refunded' }), /already refunded this order/); assert.doesNotMatch(arrived({ status: 'refunded' }), /store credit|10 business days/);
  const moved = envelope({ audience: 'customer', event_action: 'return_approved', snapshot: { ...snapshot, return_corrected: true } }, env);
  assert.match(moved.subject, /^New return address/); assert.match(moved.text, /not the address we sent before:\n\nDesk <1>/); assert.doesNotMatch(moved.text, /You can now send back/);
});

test('open returns have their own list and stay out of the archive', async () => {
  const invoice = (n, status, return_status) => ({ id: id.slice(0, -1) + n, kind: 'goods', status, return_status, version: 1, created_at: '2026-12-2' + n + 'T00:00:00Z', request_data: { items: [] } });
  const rows = [invoice(1, 'delivered', null), invoice(2, 'delivered', 'approved'), invoice(3, 'refunded', 'received'), invoice(4, 'delivered', 'received'), invoice(5, 'delivered', 'closed')];
  assert.deepEqual(rows.map(canArchiveCommerce), [true, false, true, false, true]);
  const db = { from: table => ({ select() { return this; }, order() { return this; }, async range() { return { data: table === 'commerce_invoices' ? rows : [], error: null }; } }) };
  const { orders } = await unifiedAdminOrders(db, new URLSearchParams({ status: 'returns' }));
  assert.deepEqual(orders.map(order => order.return_status), ['received', 'approved']);
});

test('the order screen offers the next return step, and keeps approval with the owner', async t => {
  const source = fs.readFileSync(path.join(root, 'admin-fulfillment.js'), 'utf8'), tick = () => new Promise(resolve => setImmediate(resolve));
  const open = async (order, { role = 'ADMIN', packed_at = null } = {}) => {
    const row = { id, source: 'commerce', kind: 'goods', commerce_status: order.status, return_status: order.return_status, payment_status: 'paid', order_number: 'P00000042', total_cents: 5000, currency: 'USD', store_order_items: [] };
    const detail = { order: { ...row, version: 3, pricing: { lines: [] }, request_data: { items: [], address: {} }, ...order }, allocations: [], jobs: [], mappings: [], history: [], packed_at };
    const { window: w } = new JSDOM('<p id="orders-message"></p><div id="fulfillment-hub"></div>', { url: 'https://www.moleculedept.com/admin-orders.html', runScripts: 'outside-only' }), writes = [];
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; };
    w.PureAdminAuth = { role };
    w.eval(source);
    w.AltaFulfillment.mount(async (url, options) => { if (options?.body) { writes.push(JSON.parse(options.body)); return {}; } return url.includes('view=detail') ? detail : { orders: [row], pagination: { page: 1, total: 1, total_pages: 1 } }; });
    t.after(() => { w.AltaFulfillment.clear(); w.close(); });
    await tick();
    await w.AltaFulfillment.manage(row);
    const box = w.document.querySelector('[data-shipping-task="return"]');
    return { w, writes, box, titles: box ? [...box.querySelectorAll('h4')].map(node => node.textContent) : null };
  };
  assert.equal((await open({ status: 'paid' })).box, null);
  const fresh = await open({ status: 'delivered' }, { packed_at: { name: 'Desk', street1: '1 Example Way', city: 'Austin', state: 'TX', zip: '78701', country: 'US' } });
  assert.deepEqual(fresh.titles, ['Log a return request', 'Approve the return']);
  const form = [...fresh.box.querySelectorAll('form')][1];
  assert.equal(form.elements.namedItem('line1').value, '1 Example Way');
  form.elements.namedItem('note').value = note;
  await form.onsubmit({ preventDefault() {} });
  assert.deepEqual(fresh.writes[0], { action: 'order_return', step: 'approve', id, version: 3, note, address: { ...address, name: 'Desk' } });
  const blank = await open({ status: 'delivered' });
  assert.equal([...blank.box.querySelectorAll('form')][1].elements.namedItem('line1').value, '', 'Without a label the address is never guessed.');
  assert.deepEqual((await open({ status: 'delivered', return_status: 'requested', return_details: {} }, { role: 'TEAM' })).titles, []);
  const approved = { status: 'delivered', return_status: 'approved', return_details: { address } };
  assert.deepEqual((await open(approved, { role: 'TEAM' })).titles, ['Add the return tracking', 'The parcel arrived']);
  const owner = await open(approved);
  assert.deepEqual(owner.titles, ['Correct the return address', 'Add the return tracking', 'The parcel arrived', 'Close the return']);
  assert.match(owner.w.document.querySelector('.uc-editor-status').textContent, /Return approved/);
  assert.deepEqual((await open({ ...approved, status: 'refunded', return_status: 'received' })).titles, ['Close the return']);
  const early = await open({ ...approved, status: 'refunded' });
  assert.deepEqual(early.titles, ['Add the return tracking', 'The parcel arrived', 'Close the return']);
  assert.match(early.w.document.querySelector('.uc-editor-status').textContent, /Return approved/, 'A refund does not hide a parcel that is still on its way.');
  assert.deepEqual((await open({ status: 'refunded', return_status: 'requested', return_details: {} })).titles, ['Close the return']);
});
