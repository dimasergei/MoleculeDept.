'use strict';

// Run this candidate-side script once per checkout. Only synthetic quotes and
// snapshot-safe fields leave the in-memory fixture.
const assert = require('node:assert/strict');
const {randomBytes, randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const path = require('node:path');

const root = process.argv[2];
if (!root) throw Error('Usage: node tests/storefront-release/settlement-matrix.cjs CHECKOUT_DIRECTORY');
const load = createRequire(path.resolve(root, 'package.json'));
const checkout = load('./lib/direct-checkout');
const config = load('./config/checkout.json');
const countries = ['US', 'CA', 'GB'];
const networkNames = ['polygon_usdc', 'base_usdc', 'ethereum_usdc'];
const now = Date.UTC(2026, 11, 10);
const key = () => randomBytes(32).toString('hex');

const env = {
  ...require('../helpers/fake-stripe.cjs').stripeEnv, SITE_URL: 'https://store.example.test', CHECKOUT_RATE_LIMIT_SECRET: key(), STRIPE_CURRENCIES: 'USD,CAD'
};
const card = {
  id: randomUUID(), label: 'Card', kind: 'hosted_link', native_provider: 'pure_gateway',
  active: true, version: 1, currency: 'USD', sale_scope: 'goods', countries
};
const interac = {
  id: randomUUID(), label: 'Interac', kind: 'interac', provider_key: 'interac',
  active: true, version: 1, currency: 'CAD', sale_scope: 'both', countries: ['CA']
};
const networks = networkNames.map(provider => {
  const prefix = provider.toUpperCase();
  env[prefix + '_ENABLED'] = 'true';
  env[prefix + '_RECIPIENT'] = '0x' + '1'.repeat(40);
  env[prefix + '_RPC_URL'] = 'https://primary.example.test';
  env[prefix + '_SECONDARY_RPC_URL'] = 'https://secondary.example.test';
  return {...card, id: randomUUID(), label: 'Crypto', native_provider: provider};
});
const methods = [card, interac, ...networks];
const user = {id: randomUUID(), email: 'fixture@example.test', email_confirmed_at: '2026-01-01'};
const tables = {
  commerce_payment_methods: methods,
  commerce_gateway_accounts: [card, ...networks].map(method => ({
    method_id: method.id, provider: method.native_provider, mode: 'live', countries: method.countries,
    account_tag: load('./lib/gateway-config').configuration(method.native_provider, env).account_tag
  })),
  commerce_delivery_options: load('./config/delivery-options.json'),
  commerce_balance_accounts: {points: 0, credit_cents: 0}, commerce_memberships: []
};
const db = {
  auth: {getUser: async () => ({data: {user}})},
  from(table) {
    const query = {then(resolve, reject) {
      return Promise.resolve({data: tables[table] ?? null}).then(resolve, reject);
    }};
    for (const op of ['select', 'eq', 'in', 'ilike', 'is', 'lte', 'gt', 'order', 'limit', 'maybeSingle']) {
      query[op] = () => query;
    }
    return query;
  },
  async rpc(name) {
    assert.equal(name, 'commerce_referral_email_context');
    return {data: {has_paid_history: false, partner: null}};
  }
};
const dependencies = {
  db, env, now, catalog: [{id: 'fixture', name: 'Fixture', variants: [{size: '5mg', price: 19.99}]}],
  rateLimit: async () => {}, fetchImpl: async () => {throw Error('Unexpected network request');}
};
const addresses = {
  US: {region: 'NY', city: 'Buffalo', postal_code: '14201'},
  CA: {region: 'ON', city: 'Waterloo', postal_code: 'N2L 1A1'},
  GB: {region: 'London', city: 'London', postal_code: 'WC2N 5DU'}
};

async function request(country, body) {
  const headers = {origin: env.SITE_URL, 'content-type': 'application/json', authorization: 'Bearer synthetic-fixture-token'};
  if (country) headers['x-vercel-ip-country'] = country;
  const response = {code: 200, setHeader() {}, status(code) {this.code = code; return this;}, json(value) {this.body = value;}};
  const params = new URLSearchParams(body ? '' : 'checkout=public');
  await checkout.handle({method: body ? 'POST' : 'GET', headers, body}, response, params, dependencies);
  return response;
}

async function quote(country, destination, method) {
  const response = await request(country, {
    action: 'quote', id: randomUUID(), kind: 'goods', method_id: method.id, checkout_version: config.version,
    consent: true, research_use: true, name: 'Fixture Buyer', items: [{id: 'fixture', size: '5mg', qty: 3}],
    address: {line1: '123 Fixture Street', country: destination, ...addresses[destination]},
    delivery: {shipping: 'standard', extras: []}
  });
  const record = {destination, method: method.native_provider || method.provider_key, status: response.code};
  assert.equal(response.code, method === interac && destination !== 'CA' ? 409 : 200, JSON.stringify(record));
  const q = response.body;
  if (response.code === 409) return {...record, error: q.error};
  return {...record, currency: q.currency, subtotal: q.subtotal_cents, discount: q.discount_cents,
    shipping: q.shipping_cents, total: q.total_cents, freeThreshold: q.free_shipping_threshold_cents};
}

async function thresholdChecks() {
  const shipping = load('./lib/cad-shipping');
  const signed = await load('./lib/storefront-fx').resolve({env, now});
  const {orderThresholds} = load('./lib/order-thresholds');
  const boundary = center => [center - 1, center, center + 1];
  const legacy = config.free_shipping_threshold_cents;
  const threshold = [{mode: 'USD merchandise threshold helper', currency: 'USD', threshold: legacy,
    points: boundary(legacy).map(cents => [cents, orderThresholds(cents).freeShipping])}];
  const cad = config.free_shipping_threshold_cad_cents;
  const usd = config.free_shipping_threshold_cents;
  for (const [currency, minimum] of [['USD', usd], ['CAD', cad]]) {
    const points = boundary(minimum).map(cents => {
      const quote = shipping.policy({subtotal_cents: cents + 700, discount_cents: 700}, currency, signed);
      return [cents, quote.merchandise_cents, quote.merchandise_cents >= quote.threshold_cents];
    });
    threshold.push({mode: 'signed schedule after discounts', currency, threshold: minimum, rate: signed.fx_ppm, points});
  }
  for (const row of threshold) assert.deepEqual(row.points.map(point => point.at(-1)), [false, true, true]);
  return threshold;
}

async function main() {
  const results = [];
  const hints = [['US', 'US'], ['CA', 'CA'], ['GB', 'GB'], ['unknown', undefined], ['malformed', 'USA'], ['lowercase us', 'us']];
  for (const [ingress, country] of hints) {
    const response = await request(country);
    assert.equal(response.code, 200);
    const settlement = checkout.settlementCurrency({headers: country ? {'x-vercel-ip-country': country} : {}});
    const available = response.body.methods.map(method => [method.native_provider || method.provider_key, method.currency, method.countries]);
    const quotes = [];
    for (const destination of countries) {
      for (const method of [card, networks[0], interac]) quotes.push(await quote(country, destination, method));
    }
    results.push({ingress, settlement, config: response.body.config.currency, available, quotes});
  }
  process.stdout.write(JSON.stringify({results, threshold: await thresholdChecks()}, null, 2) + '\n');
}

main().catch(error => {console.error(error); process.exitCode = 1;});
