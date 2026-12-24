'use strict';
// Volume and monthly prices, and the whole life of a monthly order: the real checkout, worker and database rules over a
// disposable PostgreSQL (PGlite) and a stand-in for Stripe. No production credentials, provider calls or email.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const savings = require('../lib/savings'), monthly = require('../lib/monthly-orders'), checkout = require('../lib/direct-checkout');
const native = require('../lib/native-gateway'), gw = require('../lib/pure-gateway'), config = require('../config/checkout.json');
const {storefrontCatalog} = require('../lib/storefront-scope');
const {ORIGIN, stripeEnv, fakeStripe, signedEvent, pay} = require('./helpers/fake-stripe.cjs');
const {apply, commerceDatabase} = require('./helpers/commerce-database.cjs'), {supabase} = require('./helpers/pg-supabase.cjs');

const DAY = 86400000, list = storefrontCatalog().find(row => row.id === 'bpc-157').variants[0];
const listCents = Math.round(list.price * 100);

test('volume tiers count every size of one product, and an order gets the better saving, never both', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9, 10, 100].map(savings.volumeBps), [0, 0, 1000, 1000, 1500, 1500, 2000, 2000]);
  const request = (items, extra = {}) => ({items: items.map(([id, qty, cents, size = '5mg']) => ({id, size, qty, unit_price_usd_cents: cents})), checkout: {}, ...extra});
  const prices = value => {savings.apply(value); return value.items.map(item => item.unit_price_usd_cents);};
  assert.deepEqual(prices(request([['a', 2, 5000], ['b', 2, 5000]])), [5000, 5000], 'different products do not add up');
  assert.deepEqual(prices(request([['a', 2, 5000], ['a', 1, 9000, '10mg']])), [4500, 8100]);
  assert.deepEqual(prices(request([['a', 1, 5000], ['b', 10, 5000]], {monthly: {}})), [4250, 4000]);
  const plain = request([['a', 1, 5000]]);
  savings.apply(plain);
  assert.equal(plain.savings, undefined);
  for (const code of ['coupon', 'affiliate_code'])
    assert.throws(() => savings.apply({...request([['a', 3, 5000]]), checkout: {[code]: 'CODE'}}), {status: 400, message: /Remove the code/});
});

test('the next month keeps the day, or uses the last day of a shorter month', () => {
  assert.equal(monthly.nextMonth('2027-01-31T12:00:00.000Z'), '2027-02-28T12:00:00.000Z');
  assert.equal(monthly.nextMonth('2026-12-24T01:02:03.000Z'), '2027-01-24T01:02:03.000Z');
});

function response() {
  return {code: 200, setHeader() {}, getHeader() {}, status(code) {this.code = code; return this;}, json(value) {this.body = value; return value;}};
}

test('a monthly order is agreed to once, charged each month after a reminder, and stops when the customer says so', {timeout: 240000}, async t => {
  const pg = new PGlite(), route = randomUUID(), users = new Map(), mail = [];
  const db = supabase(pg, users);
  const env = {...stripeEnv, CHECKOUT_RATE_LIMIT_SECRET: 'r'.repeat(40), RESEND_API_KEY: 're_fixture', ORDER_CONFIRMATION_FROM: 'orders@moleculedept.com'};
  const intents = new Map();
  let fail = null;
  const stripe = fakeStripe({intents, fail: (op, params) => fail?.(op, params)});
  const fetchImpl = async (input, init) => {
    if (!String(input).startsWith('https://api.resend.com/')) return stripe(input, init);
    mail.push({...JSON.parse(init.body), key: init.headers['Idempotency-Key']});
    return new Response('{"id":"email_fixture"}', {status: 200, headers: {'content-type': 'application/json'}});
  };
  const deps = {db, env, fetchImpl, rateLimit: async () => {}};
  const sql = async (text, values) => (await pg.query(text, values)).rows;
  const invoice = async id => (await sql('select * from commerce_invoices where id=$1', [id]))[0];
  const plan = async id => (await sql('select * from store_subscriptions where id=$1', [id]))[0];
  const subjects = () => mail.splice(0).filter(row => row.key?.startsWith('monthly-order/')).map(row => row.subject.replace('Molecule Dept.: ', ''));
  const due = id => sql("update store_subscriptions set next_at=now()-interval '1 minute',reminded_for=now()-interval '1 minute' where id=$1", [id]);
  const send = async (handler, token, body) => {
    const res = response();
    await handler({method: body ? 'POST' : 'GET', url: '/', headers: {origin: ORIGIN, 'content-type': 'application/json', authorization: 'Bearer ' + token, 'x-vercel-ip-country': 'US'}, body}, res);
    return res;
  };
  const shop = (token, body) => send((req, res) => checkout.handle(req, res, new URLSearchParams('checkout=customer&balance=usd'), deps), token, body);
  const manage = (token, body) => send((req, res) => monthly.handle(req, res, deps), token, body);
  const webhook = id => {
    const {raw, req} = signedEvent('payment_intent.succeeded', {paymentIntentId: id});
    return require('../lib/pure-gateway-payments').event(db, raw, req, env, fetchImpl, {finish: native.finish});
  };
  const order = (user, extra = {}) => ({
    guest: false, use_credit: false, credit_cents: 0, points: 0, coupon: '', kind: 'goods', id: randomUUID(), email: user.email, items: [{id: 'bpc-157', size: list.size, qty: 1}],
    address: {line1: '123 Fixture Street', line2: '', city: 'Fixture City', region: 'NY', postal_code: '10001', country: 'US'}, name: 'Fixture Researcher', organization: '',
    research_use: true, consent: true, method_id: route, delivery: {shipping: 'economy', extras: []}, checkout_version: config.version, billing_same: true, ...extra
  });
  async function person(status = 'approved') {
    const user = {id: randomUUID(), email: randomUUID().slice(0, 8) + '@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {lab_account: {status}}}, token = randomUUID().replaceAll('-', '');
    users.set(token, user);
    await sql('insert into auth.users(id,email,email_confirmed_at) values($1,$2,$3)', [user.id, user.email, user.email_confirmed_at]);
    return {user, token};
  }
  async function buy(customer, extra) {
    const body = order(customer.user, extra), quote = await shop(customer.token, {...body, action: 'quote'});
    assert.equal(quote.code, 200, JSON.stringify(quote.body));
    const placed = await shop(customer.token, {...body, action: 'place', quote: quote.body.quote, shipping_fx_quote: quote.body.shipping_fx_quote});
    assert.equal(placed.code, 201, JSON.stringify(placed.body));
    const again = await shop(customer.token, {...body, action: 'place', quote: quote.body.quote, shipping_fx_quote: quote.body.shipping_fx_quote});
    assert.equal(again.body.replayed, true, JSON.stringify(again.body));
    return {body, quote: quote.body, row: await invoice(body.id)};
  }
  async function open(customer, row) {
    const started = await require('../lib/pure-gateway-payments').start(db, row, await native.account(db, row), gw.configuration(env), {attempt_id: randomUUID()}, customer.user, env, fetchImpl, async () => {});
    assert.equal(started.state, 'redirected');
    return intents.get(new URL(started.redirect_url).searchParams.get('pi'));
  }
  async function subscribe(customer) {
    const {body, row} = await buy(customer, {monthly: true, monthly_consent: true});
    const payment = await open(customer, row);
    pay(payment, 'pm_fixture000001');
    await webhook(payment.paymentIntentId);
    assert.equal((await invoice(body.id)).status, 'paid');
    return {id: body.id, payment, row};
  }

  try {
    await commerceDatabase(pg, {hosted: '1efcda11-7310-4c45-b6bb-3cfdd8873784', interac: randomUUID()});
    await pg.exec('alter table auth.users add email text,add email_confirmed_at timestamptz');
    await apply(pg, ['20261125000100_pure_gateway_card_route.sql', '20261126011403_verified_pure_gateway_reversals.sql', '20261126013508_guest_checkout.sql',
      '20261130003000_checkout_reminders.sql', '20261202042823_trybe_attribution_outbox.sql', '20261209042510_guest_partner_attribution.sql']);
    await pg.query('select commerce_configure_pure_gateway($1,$2)', [JSON.stringify({id: route, version: 0, provider: 'pure_gateway', mode: 'live', currency: 'USD', sale_scope: 'goods', confirmed: true, active: true,
      account_tag: gw.configuration(env).account_tag, countries: ['US'], label: 'Card', payee: 'Fixture', approval_reference: 'Fixture approval'}), 'admin-native:fixture']);

    await t.test('monthly delivery is refused until the database is ready, and one-time orders still work', async () => {
      const customer = await person();
      const refused = await shop(customer.token, {...order(customer.user, {monthly: true, monthly_consent: true}), action: 'quote'});
      assert.equal(refused.code, 409);
      assert.match(refused.body.error, /not available right now/);
      const {row} = await buy(customer, {items: [{id: 'bpc-157', size: list.size, qty: 3}]});
      assert.equal(row.request_data.items[0].unit_price_usd_cents, savings.unitCents(listCents, 1000), 'three vials cost 10% less each');
      assert.equal(row.subtotal_cents, savings.unitCents(listCents, 1000) * 3);
      assert.equal((await open(customer, row)).keep, undefined, 'a one-time order does not keep the card');
    });
    await apply(pg, ['20261224100000_monthly_orders.sql']);

    await t.test('the worker calls the current store address and wakes for monthly orders', async () => {
      const [{text}] = await sql("select pg_get_functiondef('commerce_internal.dispatch_due_invoice_emails()'::regprocedure) as text");
      assert.match(text, /https:\/\/www\.moleculedept\.com\/api\/customer-config\?commerce=worker/);
      assert.doesNotMatch(text, /getpurelabs/);
      assert.match(text, /store_subscriptions/);
      const [access] = await sql("select has_table_privilege('anon','store_subscriptions','select') a,has_table_privilege('authenticated','store_subscriptions','select') b,has_table_privilege('service_role','store_subscriptions','insert') c,has_column_privilege('service_role','store_subscriptions','total_cents','update') d");
      assert.deepEqual(access, {a: false, b: false, c: false, d: false}, 'nobody can raise the agreed total or add a plan by hand');
    });

    await t.test('the bag shows the monthly total, and the terms must be accepted', async () => {
      const customer = await person();
      const estimate = await shop(customer.token, {action: 'credit-estimate', items: order(customer.user).items, method_id: route, country: 'US', checkout_version: config.version, coupon: '', use_credit: false, monthly: true});
      assert.equal(estimate.code, 200, JSON.stringify(estimate.body));
      assert.equal(estimate.body.subtotal_cents, savings.unitCents(listCents, 1500));
      for (const [extra, pattern] of [[{monthly: true}, /Accept the monthly/], [{monthly: 'yes', monthly_consent: true}, /one-time or monthly/], [{monthly: true, monthly_consent: true, use_credit: true, credit_cents: 1}, /Store credit cannot/]]) {
        const refused = await shop(customer.token, {...order(customer.user, extra), action: 'quote'});
        assert.equal(refused.code, 400);
        assert.match(refused.body.error, pattern);
      }
    });

    await t.test('payment starts the plan, keeps the payment method, and each renewal waits for a reminder', async () => {
      const customer = await person(), {id, payment, row} = await subscribe(customer);
      assert.equal(payment.keep, 'off_session');
      assert.equal(payment.customer, 'cus_fixture000001');
      assert.deepEqual(row.request_data.monthly, {terms: savings.config.monthly.terms, interval: 'month'});
      let current = await plan(id);
      assert.equal(current.status, 'active');
      assert.equal(current.total_cents, row.total_cents);
      assert.equal((await webhook(payment.paymentIntentId)).verified, true);
      assert.equal((await sql('select count(*)::int n from store_subscriptions'))[0].n, 1, 'a repeated event does not add a plan');
      mail.length = 0;
      await monthly.run(db, deps);
      assert.deepEqual(subjects(), ['Your monthly order is set up']);

      await sql("update store_subscriptions set next_at=now()-interval '1 hour' where id=$1", [id]);
      let done = await monthly.run(db, deps);
      assert.deepEqual([done.renewed, done.reminded], [0, 1], 'a late plan is reminded, not charged');
      assert.equal(subjects().length, 1);
      current = await plan(id);
      assert.ok(current.next_at - Date.now() > 2.9 * DAY, 'the charge moved back so the customer can still cancel');
      assert.deepEqual((await monthly.run(db, deps)).reminded, 0, 'one reminder per charge');

      await due(id);
      const paidBefore = intents.size;
      done = await monthly.run(db, deps);
      assert.deepEqual([done.renewed, done.failed], [1, 0]);
      assert.equal(intents.size, paidBefore + 1);
      const renewal = [...intents.values()].at(-1);
      assert.equal(renewal.status, 'succeeded');
      assert.equal(renewal.paymentMethod, 'pm_fixture000001');
      assert.equal(renewal.amount, row.total_cents);
      current = await plan(id);
      assert.deepEqual([current.status, current.cycle, current.lease_until, current.last_invoice_id === renewal.metadata.orderId], ['active', 2, null, true], JSON.stringify(current));
      assert.ok(current.next_at - Date.now() > 27 * DAY);
      const next = await invoice(renewal.metadata.orderId);
      assert.equal(next.status, 'paid');
      assert.equal(next.request_data.monthly_order_of, id);
      assert.equal((await sql("select state from commerce_notifications where invoice_id=$1 and event_action='checkout_placed' and audience='customer'", [next.id]))[0]?.state ?? 'skipped', 'skipped', 'no "payment pending" email for a renewal');
      assert.equal((await monthly.run(db, deps)).renewed, 0, 'nothing more is due');
    });

    await t.test('a declined renewal pauses the plan, and paying that order resumes it with the new card', async () => {
      const customer = await person(), {id} = await subscribe(customer);
      await monthly.run(db, deps);
      await due(id);
      mail.length = 0;
      let before = intents.size;
      fail = op => op === 'confirm' && {status: 402, type: 'card_error', code: 'card_declined'};
      // Stripe asks for another payment method after a decline.
      const declined = fakeStripe({intents, fail: (op, params) => {
        const answer = fail?.(op, params);
        if (answer) [...intents.values()].at(-1).status = 'requires_payment_method';
        return answer;
      }});
      await monthly.run(db, {...deps, fetchImpl: async (input, init) => String(input).startsWith('https://api.stripe.com/') ? declined(input, init) : fetchImpl(input, init)});
      fail = null;
      assert.equal(intents.size, before + 1, 'one payment, not a second try');
      const open = [...intents.values()].at(-1);
      let current = await plan(id);
      assert.deepEqual([current.status, current.pause_reason, current.open_invoice_id], ['paused', 'payment_failed', open.metadata.orderId], JSON.stringify(current));
      assert.deepEqual(subjects(), ['We could not charge your payment method']);
      assert.equal(open.keep, 'off_session', 'the card the customer pays with now is kept for later months');
      assert.equal((await manage(customer.token)).body.plans[0].pay_invoice, open.metadata.orderId);
      const expires = new Date((await invoice(open.metadata.orderId)).expires_at) - Date.now();
      assert.ok(expires > 23 * 3600000, 'the email promises 24 hours');
      pay(open, 'pm_fixture000002');
      await webhook(open.paymentIntentId);
      current = await plan(id);
      assert.deepEqual([current.status, current.cycle, current.pause_reason, current.open_invoice_id], ['active', 2, null, null]);
      await due(id);
      await monthly.run(db, deps);
      assert.equal([...intents.values()].at(-1).paymentMethod, 'pm_fixture000002');
    });

    await t.test('a lost answer from Stripe never leads to a second charge', async () => {
      const customer = await person(), {id} = await subscribe(customer);
      await monthly.run(db, deps);
      await due(id);
      const before = intents.size;
      fail = op => {if (op === 'confirm') throw Error('connection lost');};
      await monthly.run(db, deps);
      fail = null;
      assert.equal((await plan(id)).status, 'active');
      assert.equal((await monthly.run(db, deps)).renewed, 0, 'the lease holds the plan while the answer is unclear');
      await sql('update store_subscriptions set lease_until=now() where id=$1', [id]);
      await monthly.run(db, deps);
      assert.equal(intents.size, before + 1);
      assert.equal((await plan(id)).cycle, 2);
    });

    await t.test('a higher price, a closed lab account or a refund stops the plan without a charge', async () => {
      const customer = await person(), {id} = await subscribe(customer);
      await monthly.run(db, deps);
      await due(id);
      mail.length = 0;
      const before = intents.size, dearer = storefrontCatalog().map(row => row.id === 'bpc-157' ? {...row, variants: row.variants.map(size => ({...size, price: size.price + 20}))} : row);
      await monthly.run(db, {...deps, catalog: dearer});
      assert.deepEqual([(await plan(id)).status, (await plan(id)).pause_reason, intents.size], ['paused', 'price_changed', before]);
      assert.deepEqual(subjects(), ['Your monthly order is paused']);

      const closed = await person(), other = await subscribe(closed);
      closed.user.app_metadata.lab_account.status = 'declined';
      await due(other.id);
      await monthly.run(db, deps);
      assert.deepEqual([(await plan(other.id)).pause_reason, intents.size], ['account', before + 1]);

      const refunded = await person(), last = await subscribe(refunded);
      await sql("update commerce_invoices set status='refunded' where id=$1", [last.id]);
      assert.deepEqual([(await plan(last.id)).status, (await plan(last.id)).pause_reason], ['paused', 'refunded']);
    });

    await t.test('the customer can skip, cancel and resume only their own plan', async () => {
      const customer = await person(), stranger = await person(), {id} = await subscribe(customer);
      const [shown] = (await manage(customer.token)).body.plans;
      assert.deepEqual([shown.status, shown.items[0].name, shown.pay_invoice], ['active', 'BPC-157', null]);
      assert.equal((await manage(stranger.token)).body.plans.length, 0);
      assert.equal((await manage(stranger.token, {id, version: shown.version, action: 'cancel'})).code, 404);
      const skipped = (await manage(customer.token, {id, version: shown.version, action: 'skip'})).body.plans[0];
      assert.equal(skipped.next_at, monthly.nextMonth(shown.next_at));
      assert.equal((await manage(customer.token, {id, version: shown.version, action: 'cancel'})).code, 409, 'an old page cannot act on a changed plan');
      mail.length = 0;
      const canceled = (await manage(customer.token, {id, version: skipped.version, action: 'cancel'})).body.plans[0];
      assert.deepEqual([canceled.status, canceled.next_at], ['canceled', null]);
      assert.deepEqual(subjects(), ['Your monthly order is canceled']);
      await due(id);
      const before = intents.size;
      await monthly.run(db, deps);
      assert.equal(intents.size, before, 'a canceled plan is never charged');
      assert.equal((await manage(customer.token, {id, version: (await plan(id)).version, action: 'resume'})).code, 409);
      assert.equal((await manage('x'.repeat(30))).code, 401);
    });
  } finally {await pg.close();}
});
