'use strict';
require('./helpers/earlier-payment-routes.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const repeat = require('../lib/repeat-orders');
const manual = require('../lib/manual-commerce');
const multi = require('../lib/multi-payment-commerce');
const {storeId} = require('../config/trybe.json');
const delivery = require('../lib/delivery-options');

const owner = {id: '10000000-0000-4000-8000-000000000001',
  email: 'owner@example.invalid', email_confirmed_at: '2026-01-01'};
const orderId = '20000000-0000-4000-8000-000000000002';
const method = {id: '30000000-0000-4000-8000-000000000003', kind: 'interac',
  provider_key: 'interac', label: 'Fixture Interac', currency: 'CAD', sale_scope: 'goods',
  version: 1, active: true};
const catalog = [{id: 'fixture', name: 'Fixture product', category: 'injectables',
  variants: [{size: 'pack', price: 100}]}];
const env = {SITE_URL: 'https://www.moleculedept.com', CHECKOUT_RATE_LIMIT_SECRET: 'fixture-rate-secret'.repeat(3),
  TRYBE_ORDERS_ENABLED: 'true', TRYBE_API_KEY: 'unused-fixture-key', VERCEL_ENV: 'production'};
const cookie = value => 'ugc_vid_' + storeId + '=' + value;
const goodVisitor = 'fixture_saved_visitor_123';
const alternateVisitor = 'fixture_saved_visitor_456';
const purchase = {id: orderId, name: 'Fixture customer', consent: true, research_use: true,
  items: [{id: 'fixture', size: 'pack', qty: 2, price: 0.01}],
  address: {line1: '123 Fixture Street', city: 'Toronto', region: 'ON', postal_code: 'M5V 1A1', country: 'CA'},
  // Body-supplied analytics must never be authoritative, including nested copies.
  trybe_vid: 'forged_body_visitor', attribution: {trybe_vid: 'forged_body_visitor'},
  request: {attribution: {trybe_vid: 'forged_body_visitor'}}};
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fixture(customEnv = env) {
  const calls = [], reads = [], rates = [], identities = [];
  const db = {
    auth: {async getUser(token) {
      identities.push(token);
      assert.equal(token, 'fixture-customer-token-123456789');
      return {data: {user: owner}};
    }},
    from(table) {
      reads.push(table);
      const rows = {commerce_payment_methods: [method], commerce_delivery_options: delivery.defaults};
      assert.ok(Object.hasOwn(rows, table), 'Unexpected database read: ' + table);
      const query = {select() { return query; }, order() { return query; },
        then(resolve, reject) { return Promise.resolve({data: structuredClone(rows[table])}).then(resolve, reject); }};
      return query;
    },
    async rpc(name, args) {
      calls.push({name, args: structuredClone(args)});
      if (name === 'commerce_request_invoice') return {data: {id: args.p_data.id, status: 'requested'}};
      if (name === 'pure_repeat_save') return {data: {plan_id: args.p_id, invoice_id: orderId, total_cents: args.p_snapshot.total_cents}};
      assert.fail('Unexpected database RPC: ' + name);
    },
  };
  return {calls, reads, rates, identities, deps: {db, env: customEnv, catalog,
    rateLimit: async (_db, key) => { rates.push(key); },
    fetchImpl: async () => { assert.fail('Invoice creation must not call an attribution transport'); }}};
}

async function invoke(handler, f, body, headers = {}) {
  const req = {method: 'POST', url: '/api/customer-config?repeat_orders=customer', body,
    headers: {authorization: 'Bearer fixture-customer-token-123456789', origin: env.SITE_URL,
      'content-type': 'application/json', ...headers}};
  const res = {code: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }};
  if (handler === repeat.handle) await handler(req, res, f.deps);
  else await handler(req, res, new URLSearchParams({commerce: 'customer'}), f.deps);
  return res;
}

function requestWithoutAttribution(record) {
  const clean = structuredClone(record);
  delete clean.digest;
  delete clean.request.attribution;
  return clean;
}
function snapshotWithoutAttribution(snapshot) {
  const clean = structuredClone(snapshot);
  delete clean.request.attribution;
  return clean;
}
const privateCases = [
  {name: 'DNT', headers: {cookie: cookie(goodVisitor), dnt: '1'}},
  {name: 'GPC', headers: {cookie: cookie(goodVisitor), 'sec-gpc': '1'}},
  {name: 'body VID only', headers: {}},
  {name: 'invalid scoped cookie', headers: {cookie: cookie('%broken') + '; ugc_vid=unrelated_visitor'}},
  {name: 'disabled', headers: {cookie: cookie(goodVisitor)}, env: {...env, TRYBE_ORDERS_ENABLED: 'false'}},
  {name: 'preview environment', headers: {cookie: cookie(goodVisitor)}, env: {...env, VERCEL_ENV: 'preview'}},
];

test('monthly enrollment captures the cookie only after a valid quote, without changing quote or pricing', async t => {
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('Attribution must not call the network during enrollment'); });
  const f = fixture();
  const body = {...purchase, kind: 'product', method_id: method.id};
  const firstQuote = await invoke(repeat.handle, f, {...body, action: 'quote'});
  const secondQuote = await invoke(repeat.handle, f, {...body, action: 'quote'}, {cookie: cookie(goodVisitor)});
  assert.equal(firstQuote.code, 200); assert.equal(secondQuote.code, 200);
  assert.deepEqual(secondQuote.body, firstQuote.body, 'Visitor identity is not part of the commercial quote');
  assert.equal(f.calls.length, 0, 'Quotes do not persist attribution or enroll a plan');
  const rejected = await invoke(repeat.handle, f,
    {...body, action: 'enroll', terms: firstQuote.body.terms, quote: '0'.repeat(64)}, {cookie: cookie(goodVisitor)});
  assert.equal(rejected.code, 409);
  assert.equal(f.calls.length, 0, 'Invalid quotes cannot persist a visitor');
  const enrolled = await invoke(repeat.handle, f,
    {...body, action: 'enroll', terms: firstQuote.body.terms, quote: firstQuote.body.quote}, {cookie: cookie(goodVisitor)});
  assert.equal(enrolled.code, 200);
  assert.deepEqual(f.calls.map(call => call.name), ['pure_repeat_save']);
  const saved = f.calls[0].args;
  assert.equal(saved.p_owner, owner.id);
  assert.equal(saved.p_digest, firstQuote.body.quote);
  assert.deepEqual(saved.p_snapshot.request.attribution, {trybe_vid: goodVisitor});
  assert.deepEqual(saved.p_snapshot.pricing, firstQuote.body.pricing);
  assert.equal(saved.p_snapshot.total_cents, firstQuote.body.total_cents);
  assert.equal(saved.p_snapshot.request.items[0].unit_price_usd_cents, 10000);
  assert.equal(hash({owner: owner.id, id: orderId, snapshot: snapshotWithoutAttribution(saved.p_snapshot)}), saved.p_digest);
  const replay = await invoke(repeat.handle, f,
    {...body, action: 'enroll', terms: firstQuote.body.terms, quote: firstQuote.body.quote}, {cookie: cookie(alternateVisitor)});
  assert.equal(replay.code, 200);
  assert.equal(f.calls[1].args.p_digest, saved.p_digest, 'A cookie change does not cause a plan-reference conflict');
});

test('monthly enrollment honors privacy/activation and ignores forged request-body visitors', async t => {
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('Attribution transport must not run'); });
  for (const scenario of privateCases) {
    const f = fixture(scenario.env);
    const body = {...purchase, kind: 'product', method_id: method.id};
    const quote = await invoke(repeat.handle, f, {...body, action: 'quote'}, scenario.headers);
    assert.equal(quote.code, 200, scenario.name);
    const enrolled = await invoke(repeat.handle, f,
      {...body, action: 'enroll', terms: quote.body.terms, quote: quote.body.quote}, scenario.headers);
    assert.equal(enrolled.code, 200, scenario.name);
    assert.deepEqual(f.calls.map(call => call.name), ['pure_repeat_save']);
    assert.equal(f.calls[0].args.p_snapshot.request.attribution, undefined, scenario.name);
    assert.equal(f.calls[0].args.p_digest, quote.body.quote, scenario.name);
    assert.deepEqual(f.calls[0].args.p_snapshot.pricing, quote.body.pricing, scenario.name);
  }
});

for (const preference of [false, true]) {
  const handler = preference ? multi.handle : manual.handle;
  const label = preference ? 'preferred-payment invoice' : 'manual invoice';
  const body = {...purchase, action: 'request', kind: 'goods', terms_version: 'launch-2026-11-v1',
    ...(preference ? {preferred_method_id: method.id} : {})};

  test(`${label} stores attribution after its commercial digest with one existing write`, async t => {
    t.mock.method(globalThis, 'fetch', async () => { assert.fail('Attribution transport must not run'); });
    const records = [];
    for (const visitor of [goodVisitor, alternateVisitor]) {
      const f = fixture();
      const result = await invoke(handler, f, body, {cookie: cookie(visitor)});
      assert.equal(result.code, 201, JSON.stringify(result.body));
      assert.deepEqual(f.calls.map(call => call.name), ['commerce_request_invoice']);
      assert.deepEqual(f.reads, preference ? ['commerce_payment_methods'] : []);
      assert.equal(f.identities.length, 1);
      assert.deepEqual(f.rates, ['manual-invoice:' + owner.id]);
      const record = f.calls[0].args.p_data;
      records.push(record);
      assert.equal(record.customer_id, owner.id);
      assert.deepEqual(record.request.attribution, {trybe_vid: visitor});
      assert.equal(record.request.items[0].unit_price_usd_cents, 10000);
      assert.equal(hash(requestWithoutAttribution(record)), record.digest);
      if (preference) assert.deepEqual(record.request.preferred_payment,
        {method_id: method.id, provider_key: 'interac', label: method.label, currency: 'CAD'});
      else assert.equal(record.request.preferred_payment, undefined);
      assert.doesNotMatch(JSON.stringify(record), /forged_body_visitor|unused-fixture-key/);
    }
    assert.equal(records[0].digest, records[1].digest, 'A changed visitor cookie must not change invoice idempotency');
    assert.deepEqual(requestWithoutAttribution(records[0]), requestWithoutAttribution(records[1]));
  });

  test(`${label} ignores forged visitor fields and respects privacy/disabled flags`, async t => {
    t.mock.method(globalThis, 'fetch', async () => { assert.fail('Attribution transport must not run'); });
    for (const scenario of privateCases) {
      const f = fixture(scenario.env);
      const result = await invoke(handler, f, body, scenario.headers);
      assert.equal(result.code, 201, scenario.name + ': ' + JSON.stringify(result.body));
      assert.deepEqual(f.calls.map(call => call.name), ['commerce_request_invoice']);
      const record = f.calls[0].args.p_data;
      assert.equal(record.request.attribution, undefined, scenario.name);
      assert.equal(hash(requestWithoutAttribution(record)), record.digest, scenario.name);
      assert.doesNotMatch(JSON.stringify(record), /forged_body_visitor|unused-fixture-key/);
    }
  });
}
