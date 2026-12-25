'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');

// Exercise the real cookie/CSRF/role authorizer and the actual endpoint routers.
// Only storage and the downstream fulfillment/provider operations are synthetic.
const env = {
  ADMIN_ORDERS_PASSWORD: 'team-permission-fixture-secret-at-least-32-characters',
  ADMIN_AUTH_SIGNING_SECRET: 'team-permission-signing-secret-at-least-32-characters',
  ADMIN_AUTH_EMAIL: 'owner@example.test', SITE_URL: 'https://www.moleculedept.com'
};
const token = 't'.repeat(43);
const id = '10000000-0000-4000-8000-000000000001';
const requestId = '20000000-0000-4000-8000-000000000002';
const csrf = createHmac('sha256', createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET)
  .update('PURE admin authentication v1').digest()).update('csrf\n' + token).digest('base64url');
const sessionDigest = createHmac('sha256', createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET)
  .update('PURE admin authentication v1').digest()).update('session-v2\n' + token).digest('hex');
const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
Object.assign(process.env, env);
const savedModules = new Map();
let role, validSession, calls;
const db = {
  async rpc(name, args) {
    if (name === 'pure_admin_resolve_workspace_session') {
      calls.auth++;
      return { data: validSession && args.p_session_hash === sessionDigest ? [{
        owner_hash: role === 'ADMIN' ? require('../lib/admin-auth').ownerHash(env) : 'a'.repeat(64),
        username: role === 'ADMIN' ? 'jamesbondo' : 'pbalan', role,
        expires_at: new Date(Date.now() + 60000).toISOString()
      }] : [] };
    }
    calls.commands.push({ name, args });
    if (name === 'pure_stock_command') return { data: { item: { id }, saved: true } };
    if (name === 'create_supplier_batch') return { data: { batch_id: id } };
    if (name === 'commerce_fulfillment_admin' || name === 'commerce_record_packed_lot') return { data: true };
    throw Error('Unexpected business RPC: ' + name);
  },
  from(table) {
    const spec = { table, kind: 'select', filters: [] }; calls.tables.push(spec);
    const query = {
      select(columns) { spec.columns = columns; return this; },
      update(value) { spec.kind = 'update'; spec.value = value; return this; },
      insert(value) { spec.kind = 'insert'; spec.value = value; return this; },
      delete() { spec.kind = 'delete'; return this; },
      eq(key, value) { spec.filters.push([key, value]); return this; },
      neq() { spec.duplicate = true; return this; },
      ilike() { return this; }, order() { return this; }, limit() { return this; },
      range() { return this; }, in() { return this; }, gt() { return this; },
      is() { return this; }, or() { return this; },
      single() { spec.single = true; return this; },
      maybeSingle() { spec.single = true; return this; },
      then(resolve, reject) {
        const row = table === 'supplier_batches' ? { id, status: 'draft', archived_at: null, supplier_batch_items: [], ...spec.value } : null;
        return Promise.resolve({ data: spec.single ? (spec.duplicate ? null : row) : [], count: 0 }).then(resolve, reject);
      }
    };
    return query;
  }
};
function mock(name, exports) {
  const resolved = require.resolve(name); savedModules.set(resolved, require.cache[resolved]);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
mock('../lib/inventory-db', { inventoryDb: () => db });
mock('../lib/backend', { clients: () => ({ db }), checked: result => { if (result.error) throw result.error; return result.data; } });
mock('../lib/admin-order-query', { async unifiedAdminOrders() { calls.orders++; return { orders: [], total: 0 }; } });
mock('../lib/admin-shipping-labels', {
  async handleAction(_db, body) { calls.labels.push(body.action); return { saved: true }; },
  async state() { calls.labels.push('read'); return { labels: [] }; }
});
mock('../lib/admin-shipping-preferences', {
  async readPreferences() { calls.preferences.push('read'); return { version: 1, sender: null }; },
  async savePreferences() { calls.preferences.push('save'); return { version: 2 }; }
});
mock('../lib/admin-order-archive', { async updateArchive(_db, body) { calls.archive.push(body.action); return { updated: 1 }; } });
mock('../lib/unified-admin-actions', {
  async execute(_db, body) { calls.fulfillment.push(body.action); return { status: 200, data: { saved: true } }; },
  settlement: order => ({ amount_cents: order.total_cents, currency: order.currency }),
  manualPaymentAllowed: () => false
});
mock('../lib/inventory-admin-intake', { async inventoryIntake() { calls.intake++; return { valid: true, saved: true }; } });
mock('../lib/coa-admin-intake', { async intakeReport() { calls.intake++; return { ok: true, saved: true }; } });
const orders = require('../api/admin-orders');
const suppliers = require('../api/admin-suppliers');
const batches = require('../api/admin-supplier-batches');
const batchPdf = require('../api/admin-supplier-batch-pdf');
const notifications = require('../api/admin-notifications');
const notificationRetry = require('../api/admin-notification-retry');
const config = require('../api/customer-config');
const checkout = require('../api/checkout');
const previousFetch = global.fetch;
test.before(() => { global.fetch = async () => { calls.network++; throw Error('Permission tests must never contact a provider.'); }; });
test.beforeEach(() => {
  role = 'TEAM'; validSession = true;
  calls = { auth: 0, tables: [], commands: [], orders: 0, labels: [], preferences: [], archive: [], fulfillment: [], intake: 0, network: 0 };
});
test.afterEach(() => assert.equal(calls.network, 0));
test.after(() => {
  global.fetch = previousFetch;
  for (const [name, original] of savedModules) { if (original) require.cache[name] = original; else delete require.cache[name]; }
  for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});
function response() {
  return { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; }, end() { return this; } };
}
async function request(handler, url, { method = 'GET', body, signedIn = true, headers = {} } = {}) {
  const res = response();
  await handler({ method, url, body, headers: {
    origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
    ...(signedIn ? { cookie: '__Host-pure_admin=' + token } : {}),
    ...(method === 'GET' ? {} : { 'content-type': 'application/json', 'x-pure-admin-csrf': csrf }), ...headers
  } }, res);
  return res;
}
function noBusinessAccess() {
  assert.equal(calls.tables.length, 0); assert.equal(calls.commands.length, 0);
  assert.equal(calls.orders, 0); assert.equal(calls.labels.length, 0);
  assert.equal(calls.preferences.length, 0); assert.equal(calls.archive.length, 0);
  assert.equal(calls.fulfillment.length, 0); assert.equal(calls.intake, 0);
}

test('TEAM can read Orders, Inventory, fulfillment batches and notifications through real endpoint authorization', async () => {
  for (const [handler, url] of [
    [orders, '/api/admin-orders'], [orders, '/api/admin-orders?view=shipping-preferences'],
    [orders, '/api/admin-orders?view=shipping-label'], [suppliers, '/api/admin-suppliers'],
    [batches, '/api/admin-supplier-batches'], [notifications, '/api/admin-notifications'],
    [config, '/api/customer-config?inventory=1'], [config, '/api/customer-config?inventory=1&view=activity'],
    [config, '/api/customer-config?lotus=admin&view=orders'], [config, '/api/customer-config?lotus=admin&view=notifications'],
    [config, '/api/customer-config?gift_order=admin']
  ]) assert.equal((await request(handler, url)).statusCode, 200, url);
  assert.equal(calls.orders, 1);
  assert.ok(calls.auth >= 11);
});

test('anonymous and revoked sessions cannot use the new fulfillment scopes', async () => {
  for (const signedIn of [false, true]) {
    validSession = false;
    for (const [handler, url] of [[orders, '/api/admin-orders'], [config, '/api/customer-config?inventory=1'],
      [config, '/api/customer-config?lotus=admin&view=orders'], [batchPdf, '/api/admin-supplier-batch-pdf?batch_id=' + id]]) {
      assert.equal((await request(handler, url, { signedIn })).statusCode, 401, url);
    }
  }
  noBusinessAccess();
});

test('TEAM is denied Marketing, partner, payment, gateway and operations administration before data access', async () => {
  for (const [handler, url] of [
    [config, '/api/customer-config?marketing=admin'], [config, '/api/customer-config?partner=admin'],
    [config, '/api/customer-config?commerce=admin&view=methods'], [config, '/api/customer-config?commerce=admin&view=detail&id=' + id],
    [config, '/api/customer-config?admin_operations=readiness'], [config, '/api/customer-config?mobile_funnel=report'],
    [config, '/api/customer-config?lotus=admin'], [config, '/api/customer-config?lotus=admin&view=unknown'],
    [checkout, '/api/checkout?native=admin'], [suppliers, '/api/admin-suppliers?overview=1']
  ]) assert.equal((await request(handler, url)).statusCode, 403, url);
  noBusinessAccess();
});

test('TEAM direct mutation requests cannot cancel, archive, change payment or change shipping defaults', async () => {
  for (const body of [{ action: 'archive', orders: [{ id, source: 'commerce' }] }, { action: 'unarchive' },
    { order_id: id, fulfillment_status: 'canceled' }, { action: 'update', order_id: id, fulfillment_status: 'canceled' },
    { action: 'shipping_preferences_save', scope: 'sender' }, { action: 'new_future_admin_action' }]) {
    assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', body })).statusCode, 403, JSON.stringify(body));
  }
  for (const action of ['cancel_order', 'record_payment', 'record_verified_refund', 'refund_card_order',
    'reconcile_card_order', 'catalog', 'run', 'save_mapping', 'takeover', 'retry', 'new_future_admin_action']) {
    const res = await request(config, '/api/customer-config?lotus=admin&view=write', { method: 'POST', body: { action, id, role: 'ADMIN', username: 'jamesbondo' } });
    assert.equal(res.statusCode, 403, action);
  }
  assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: { action: 'assign', route: 'lotus', id } })).statusCode, 403);
  noBusinessAccess();
});

test('TEAM may update fulfillment, tracking, packed lots and shipping labels', async () => {
  for (const action of ['update_order', 'update_tracking', 'edit_shipping']) {
    assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: { action, id } })).statusCode, 200);
  }
  for (const action of ['assign', 'shipment']) {
    assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: {
      action, id, route: 'manual', note: 'Confirmed packing and shipment details.'
    } })).statusCode, 200);
  }
  assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: {
    action: 'record_packed_lot', id, variant_key: 'fixture|5mg', lot_number: 'TEST-LOT-01'
  } })).statusCode, 200);
  for (const action of ['shipping_label_quote', 'shipping_label_buy', 'shipping_label_refresh', 'shipping_label_bulk_state', 'shipping_label_bulk_quote', 'shipping_label_bulk_buy']) {
    assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', body: { action, id } })).statusCode, 200, action);
  }
  assert.deepEqual(calls.fulfillment, ['update_order', 'update_tracking', 'edit_shipping']);
  for (const [step, status] of [['request', 200], ['tracking', 200], ['receive', 200], ['approve', 403], ['decline', 403], ['close', 403]])
    assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: { action: 'order_return', step, id } })).statusCode, status, step);
  assert.equal(calls.commands.filter(call => call.name === 'commerce_fulfillment_admin').length, 2);
  assert.equal(calls.labels.length, 6);
});

test('TEAM stock adjustments and intake work, while archive and supplier administration are denied', async () => {
  for (const body of [
    { action: 'create', request_id: requestId, item: { sku: 'FIXTURE', product_name: 'Fixture stock', quantity: 2 } },
    { action: 'update', request_id: requestId, id, expected_version: 1, item: { location: 'Fulfillment shelf' } },
    { action: 'adjust', request_id: requestId, id, expected_version: 1, mode: 'remove', quantity: 1, reason: 'Packed order.' }
  ]) assert.equal((await request(config, '/api/customer-config?inventory=1', { method: 'POST', body })).statusCode, 200);
  for (const archived of [true, false]) assert.equal((await request(config, '/api/customer-config?inventory=1', { method: 'POST', body: {
    action: 'archive', request_id: requestId, id, expected_version: 1, archived
  } })).statusCode, 403);
  assert.equal(calls.commands.length, 3);
  for (const [method, body] of [['POST', { name: 'New supplier' }], ['PATCH', { supplier_id: id, active: false }],
    ['DELETE', { supplier_id: id }], ['POST', { action: 'review_coa_withdraw', report_id: id }]]) {
    assert.equal((await request(suppliers, '/api/admin-suppliers', { method, body })).statusCode, 403);
  }
  for (const action of ['preview_inventory_import', 'commit_inventory_intake', 'intake_supplier_coa_reference']) {
    const res = await request(suppliers, '/api/admin-suppliers', { method: 'POST', body: { action, rows: [{}], confirm_quarantine_only: true, report: {} } });
    assert.equal(res.statusCode, 201, action);
  }
  assert.equal(calls.intake, 3);
});

test('TEAM may create fulfillment batches and mark them sent, but cannot delete, archive or cancel them', async () => {
  assert.equal((await request(batches, '/api/admin-supplier-batches', { method: 'POST', body: { supplier_id: id, name: 'Fixture packing batch', order_ids: [id] } })).statusCode, 201);
  for (const status of ['sent', 'fulfilled']) assert.equal((await request(batches, '/api/admin-supplier-batches', { method: 'PATCH', body: { batch_id: id, status } })).statusCode, 200);
  const before = calls.tables.length;
  for (const [method, body] of [['DELETE', { batch_id: id }], ['PATCH', { batch_id: id, archived: true }],
    ['PATCH', { batch_id: id, archived: false }], ['PATCH', { batch_id: id, status: 'canceled' }], ['PATCH', { batch_id: id, status: 'draft' }]]) {
    assert.equal((await request(batches, '/api/admin-supplier-batches', { method, body })).statusCode, 403);
  }
  assert.equal(calls.tables.length, before, 'denied batch operations never reach storage');
});

test('TEAM cannot fund or refund gift orders through a direct API call', async () => {
  for (const action of ['fund', 'refund_start', 'refund_finish']) {
    assert.equal((await request(config, '/api/customer-config?gift_order=admin', { method: 'POST', body: { action, id, confirmed: true } })).statusCode, 403);
  }
  noBusinessAccess();
});

test('TEAM fulfillment writes still require valid origin and CSRF proof', async () => {
  for (const headers of [{ 'x-pure-admin-csrf': '' }, { origin: 'https://untrusted.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', headers, body: { action: 'shipping_label_buy', id } })).statusCode, 403);
    assert.equal((await request(config, '/api/customer-config?inventory=1', { method: 'POST', headers, body: {
      action: 'adjust', request_id: requestId, id, expected_version: 1, mode: 'remove', quantity: 1, reason: 'Packed order.'
    } })).statusCode, 403);
  }
  assert.equal((await request(notificationRetry, '/api/admin-notification-retry', { method: 'POST', headers: { 'x-pure-admin-csrf': '' }, body: { notification_id: id } })).statusCode, 403);
  noBusinessAccess();
});

test('ADMIN retains owner-only actions and a revoked account cannot reuse an earlier successful role check', async () => {
  role = 'ADMIN';
  assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', body: { action: 'archive', orders: [{ id, source: 'commerce' }] } })).statusCode, 200);
  assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', body: { action: 'shipping_preferences_save' } })).statusCode, 200);
  assert.equal((await request(config, '/api/customer-config?lotus=admin', { method: 'POST', body: { action: 'refund_card_order', id } })).statusCode, 200);
  role = 'TEAM';
  assert.equal((await request(orders, '/api/admin-orders', { method: 'PATCH', body: { action: 'archive' } })).statusCode, 403);
  validSession = false;
  assert.equal((await request(orders, '/api/admin-orders')).statusCode, 401);
  assert.deepEqual(calls.archive, ['archive']);
  assert.deepEqual(calls.preferences, ['save']);
  assert.deepEqual(calls.fulfillment, ['refund_card_order']);
});
