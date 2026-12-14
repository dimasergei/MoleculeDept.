'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const shipping = require('../lib/studio-shipping-plugins');
const connections = require('../lib/studio-connections');
const vault = require('../lib/studio-crypto');
const { ownerHash } = require('../lib/admin-auth');

const chit = { endpoint: 'https://chitchats.com/api/v1/clients/123456/', access_token: 'synthetic-chit-token' };
const stallion = { endpoint: 'https://ship.stallion.ca/api/v5/', access_token: 'synthetic-stallion-token' };
const shipmentId = 'I58U3Z22C7';
const response = (data, status = 200) => ({ status, text: JSON.stringify(data) });

test('shipping routes bind exact official API environments and reject ambiguous endpoints', () => {
  assert.deepEqual(shipping.byEndpoint(chit.endpoint), { id: 'chit-chats', name: 'Chit Chats', version: '1', supports_writes: true, endpoint: chit.endpoint });
  assert.equal(shipping.byEndpoint(stallion.endpoint.replace(/\/$/, '')).endpoint, stallion.endpoint);
  assert.equal(shipping.byEndpoint('https://sandbox.stallion.ca/api/v5').id, 'stallion-express');
  assert.equal(shipping.byEndpoint('https://staging.chitchats.com/api/v1/clients/654321/').id, 'chit-chats');
  for (const bad of [
    'http://chitchats.com/api/v1/clients/123456/',
    'https://chitchats.com/api/v1/clients/123456/?token=secret',
    'https://chitchats.com/api/v1/clients/123456/shipments',
    'https://chitchats.com/api/v1/clients/ABCDEF/',
    'https://ship.stallion.ca.evil.com/api/v5/',
    'https://ship.stallion.ca:9443/api/v5/',
    'https://token@ship.stallion.ca/api/v5/',
    'https://ship.stallion.ca/api/v4/'
  ]) assert.equal(shipping.byEndpoint(bad), null, bad);
});

test('connection checks authenticate with each documented scheme and accept an empty account', async () => {
  const requests = [];
  const deps = { request(url, options) {
    requests.push([url, options.method, options.headers.Authorization]);
    return url.includes('chitchats') ? response({ count: 0 }) : response({ data: [] });
  } };
  for (const config of [chit, stallion]) {
    const { tools } = await shipping.test(config, deps);
    assert.deepEqual(tools.map(tool => tool.name), config === chit
      ? ['list_shipments', 'get_shipment', 'get_shipment_rates', 'create_shipment', 'refresh_shipment_rates', 'buy_postage']
      : ['list_shipments', 'get_shipment', 'get_shipment_rates', 'create_shipment', 'buy_label']);
    assert.equal(tools.filter(tool => tool.read_only).length, 3);
    assert.ok(tools.filter(tool => tool.destructive).every(tool => ['buy_postage', 'buy_label'].includes(tool.name)));
  }
  assert.deepEqual(requests, [
    [chit.endpoint + 'shipments/count', 'GET', chit.access_token],
    [stallion.endpoint + 'shipments?per_page=1', 'GET', 'Bearer ' + stallion.access_token]
  ]);
});

test('credential errors, invalid credentials and malformed success never become a connected status', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(shipping.test(stallion, { request: () => ({ status, text: stallion.access_token }) }),
      error => error.code === 'CONNECTION_AUTH_REQUIRED' && !error.message.includes(stallion.access_token));
  }
  await assert.rejects(shipping.test(chit, { request: () => response({ count: '0' }) }), { code: 'INVALID_RESPONSE' });
  await assert.rejects(shipping.test(stallion, { request: () => response({ data: [{}] }) }), { code: 'INVALID_RESPONSE' });
  await assert.rejects(shipping.test(chit, { request: () => response({}, 302) }), { code: 'SHIPPING_UNAVAILABLE' });
  await assert.rejects(shipping.test({ ...chit, access_token: 'bad\r\ntoken' }, {
    request: () => assert.fail('Invalid token sent to network')
  }), { code: 'CONNECTION_AUTH_REQUIRED' });
});

test('Chit Chats exposes status, tracking history and rate options without private addresses or credentials', async () => {
  const shipment = {
    id: shipmentId,
    status: 'in_transit',
    to_name: 'Private Name',
    to_address_1: 'Private Address',
    postage_label_pdf_url: 'https://labels.chitchats.com/secret.pdf?auth_token=secret',
    carrier_tracking_code: 'CC1',
    carrier: chit.access_token,
    tracking_events: [{ title: 'Received at branch', created_at: '2025-01-01', location_description: 'Private location' }],
    rates: [{ postage_type: 'chit_chats_select', payment_amount: '9.68', recipient: 'Private Name' }]
  };
  const deps = { request(url, options) {
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, chit.access_token);
    if (url.endsWith('shipments?page=2&limit=10&status=in_transit')) return response([shipment]);
    assert.equal(url, chit.endpoint + 'shipments/' + shipmentId);
    return response({ shipment });
  } };
  const listed = await shipping.callTool(chit, 'list_shipments', { page: 2, status: 'in_transit' }, deps);
  assert.equal(listed.structuredContent.shipments[0].carrier, '[redacted]');
  const tracked = await shipping.callTool(chit, 'get_shipment', { shipment_id: shipmentId }, deps);
  assert.equal(tracked.structuredContent.shipment.status, 'in_transit');
  assert.deepEqual(tracked.structuredContent.tracking_events, [{ title: 'Received at branch', created_at: '2025-01-01' }]);
  const quoted = await shipping.callTool(chit, 'get_shipment_rates', { shipment_id: shipmentId }, deps);
  assert.deepEqual(quoted.structuredContent.rates, [{ postage_type: 'chit_chats_select', payment_amount: '9.68' }]);
  assert.doesNotMatch(JSON.stringify([listed, tracked, quoted]), /Private|auth_token|synthetic-chit-token/);
});

test('Stallion Express preserves numeric shipment IDs and separates current rates from paid label details', async () => {
  const requested = [];
  const shipment = { id: 12345, status: 'in_transit', total_paid: 9, tracking_code: 'TRACK1', label_url: 'https://labels.example/secret' };
  const deps = { request(url, options) {
    requested.push([url, options.method, options.headers.Authorization]);
    if (url.endsWith('shipments?page=1&per_page=10')) return response({ data: [shipment] });
    if (url.endsWith('/shipments/12345')) return response({ data: shipment });
    return response({ data: [{ service: 'canada_post.expedited', total: 10, currency: 'CAD' }],
      meta: { excluded_services: [{ service: 'intelcom.standard', reason: 'carrier_timeout' }] } });
  } };
  const listed = await shipping.callTool(stallion, 'list_shipments', {}, deps);
  assert.equal(listed.structuredContent.shipments[0].id, 12345);
  const tracked = await shipping.callTool(stallion, 'get_shipment', { shipment_id: 12345 }, deps);
  assert.equal(tracked.structuredContent.shipment.total_paid, 9);
  assert.equal(tracked.structuredContent.shipment.tracking_code, 'TRACK1');
  const quoted = await shipping.callTool(stallion, 'get_shipment_rates', { shipment_id: 12345 }, deps);
  assert.equal(quoted.structuredContent.rates[0].total, 10);
  assert.deepEqual(quoted.structuredContent.excluded_services, [{ service: 'intelcom.standard', reason: 'carrier_timeout' }]);
  assert.deepEqual(requested, ['shipments?page=1&per_page=10', 'shipments/12345', 'rates/12345'].map(path =>
    [stallion.endpoint + path, 'GET', 'Bearer ' + stallion.access_token]));
  assert.doesNotMatch(JSON.stringify([listed, tracked, quoted]), /label_url|secret|synthetic-stallion-token/);
});

test('shipping tools reject arbitrary paths, chargeable actions and unsupported arguments before any request', async () => {
  const deps = { request: () => assert.fail('Unexpected provider request') };
  await assert.rejects(shipping.callTool(stallion, 'delete_shipment', { shipment_id: 12345 }, deps), { code: 'TOOL_NOT_ALLOWED' });
  await assert.rejects(shipping.callTool(stallion, 'create_shipment', {
    to_address: { name: 'Jane Doe', address1: '1 Main St', city: 'Toronto', postal_code: 'M5V 2T6', country_code: 'CA' },
    packages: [{ weight: 0.5, weight_unit: 'lbs', package_contents: 'Sample' }],
    unexpected: true
  }, deps), { code: 'INVALID_TOOL_ARGUMENTS' });
  await assert.rejects(shipping.callTool(chit, 'get_shipment', { shipment_id: '../buy?abc' }, deps), { code: 'INVALID_TOOL_ARGUMENTS' });
  await assert.rejects(shipping.callTool(stallion, 'get_shipment_rates', { shipment_id: '12345' }, deps), { code: 'INVALID_TOOL_ARGUMENTS' });
  await assert.rejects(shipping.callTool(chit, 'get_shipment_rates', { shipment_id: shipmentId, buy: true }, deps), { code: 'INVALID_TOOL_ARGUMENTS' });
});

test('Studio saves, dispatches and reconnects a carrier account through its standard connection workflow', async () => {
  const env = {
    ADMIN_AUTH_EMAIL: 'carrier-fixture@example.test',
    ADMIN_AUTH_SIGNING_SECRET: 'synthetic-carrier-signing-'.repeat(3),
    STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 27).toString('base64url')
  };
  const actor = { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: ownerHash(env) };
  const records = new Map();
  const store = {
    async recordList() { return structuredClone([...records.values()]); },
    async recordGet({ key }) { return structuredClone(records.get(key)); },
    async recordPut({ namespace, key, version, value }) {
      const previous = records.get(key);
      assert.equal(version, previous?.version || null);
      const row = { namespace, key, version: (previous?.version || 0) + 1, value };
      records.set(key, structuredClone(row));
      return row;
    }
  };
  const deps = { env, actor, store,
    mcp: { listTools: () => assert.fail('REST carrier routed through MCP') },
    request(url, options) {
      assert.equal(options.method, 'GET');
      if (options.headers.Authorization === 'invalid-replacement-token') return response({ error: 'denied' }, 401);
      assert.equal(options.headers.Authorization, chit.access_token);
      if (url === chit.endpoint + 'shipments/count') return response({ count: 1 });
      assert.equal(url, chit.endpoint + 'shipments/' + shipmentId);
      return response({ shipment: { id: shipmentId, status: 'delivered' } });
    }
  };
  const setup = { name: 'Chit Chats', endpoint: chit.endpoint.slice(0, -1), auth_type: 'bearer', cost_kind: 'free',
    allow_writes: false, bearer_token: chit.access_token, allowed_tools: ['get_shipment'] };
  const saved = await connections.save(setup, deps);
  assert.equal(saved.endpoint, chit.endpoint);
  assert.equal(saved.state, 'connected');
  assert.equal(saved.provider_id, 'chit-chats');
  assert.equal(saved.transport, 'rest');
  assert.ok(saved.last_successful_check_at);
  assert.doesNotMatch(JSON.stringify([saved, ...records.values()]), /synthetic-chit-token/);
  const encrypted = records.get(saved.id).value.secret;
  assert.equal(vault.open(encrypted, actor.owner_hash + ':connection:' + saved.id, env).access_token, chit.access_token);
  const listed = await connections.toolList(saved.id, deps);
  assert.deepEqual(listed.tools.map(tool => tool.name), ['get_shipment']);
  const tracked = await connections.invoke(saved.id, 'get_shipment', { shipment_id: shipmentId }, deps);
  assert.equal(tracked.content.structuredContent.shipment.status, 'delivered');
  assert.equal(tracked.side_effect, false);
  await assert.rejects(connections.invoke(saved.id, 'get_shipment_rates', { shipment_id: shipmentId }, deps), { code: 'TOOL_NOT_ALLOWED' });
  await assert.rejects(connections.save(setup, deps), { code: 'CONNECTION_EXISTS' });
  await assert.rejects(connections.save({
    ...setup, id: saved.id, version: saved.version, bearer_token: 'invalid-replacement-token'
  }, deps), { code: 'CONNECTION_AUTH_REQUIRED' });
  assert.equal(records.get(saved.id).value.secret, encrypted);
  const rechecked = await connections.test(saved.id, deps);
  assert.equal(rechecked.state, 'connected');
  const updated = await connections.save({ ...setup, id: saved.id, version: rechecked.version, bearer_token: '' }, deps);
  assert.equal(updated.id, saved.id);
  assert.equal(records.get(saved.id).value.secret, encrypted);
});


const chitCreateArgs = {
  name: 'Jane Doe',
  address_1: '123 Main St',
  city: 'Toronto',
  province_code: 'ON',
  postal_code: 'M5V 2T6',
  country_code: 'CA',
  value: '25.00',
  value_currency: 'cad',
  package_type: 'parcel',
  weight_unit: 'g',
  weight: 250,
  size_unit: 'cm',
  size_x: 10,
  size_y: 5,
  size_z: 2,
  line_items: [{
    quantity: 1,
    description: 'Research materials',
    value_amount: '25.00',
    currency_code: 'cad',
    origin_country: 'CA',
    weight: 250,
    weight_unit: 'g'
  }]
};

test('Chit Chats creates an unpaid shipment only and never buys postage during creation', async () => {
  const requested = [];
  const deps = { request(url, options) {
    requested.push([url, options.method, JSON.parse(options.body)]);
    assert.equal(url, chit.endpoint + 'shipments');
    assert.equal(options.headers.Authorization, chit.access_token);
    assert.match(options.headers['Content-Type'], /application\/json/);
    return response({ shipment: { id: shipmentId, status: 'unpaid', to_country_code: 'CA', value_currency: 'CAD' } }, 201);
  } };
  const created = await shipping.callTool(chit, 'create_shipment', chitCreateArgs, deps);
  assert.equal(created.structuredContent.shipment.id, shipmentId);
  assert.equal(created.structuredContent.shipment.status, 'unpaid');
  assert.equal(created.structuredContent.postage_purchased, false);
  assert.equal(requested[0][2].postage_type, 'unknown');
  assert.equal(requested[0][2].line_items.length, 1);
  assert.equal(requested.length, 1);
});

test('Chit Chats postage purchase checks the current quote and shipment state before dispatch', async () => {
  const requested = [];
  const deps = { request(url, options) {
    requested.push([url, options.method, options.body ? JSON.parse(options.body) : null]);
    assert.equal(options.headers.Authorization, chit.access_token);
    if (url === chit.endpoint + 'shipments/' + shipmentId && options.method === 'GET') {
      return response({ shipment: {
        id: shipmentId, status: 'unpaid',
        rates: [{ postage_type: 'chit_chats_canada_tracked', payment_amount: '12.56' }]
      } });
    }
    assert.equal(url, chit.endpoint + 'shipments/' + shipmentId + '/buy');
    assert.equal(options.method, 'PATCH');
    return response({ shipment: {
      id: shipmentId, status: 'postage_requested', postage_type: 'chit_chats_canada_tracked',
      postage_label_pdf_url: 'https://chitchats.com/labels/abc123.pdf?auth_token=single-use',
      tracking_url: 'https://chitchats.com/tracking/abc123'
    } });
  } };
  const result = await shipping.callTool(chit, 'buy_postage', {
    shipment_id: shipmentId, postage_type: 'chit_chats_canada_tracked', expected_payment_amount: 12.56
  }, deps);
  assert.equal(requested.length, 2);
  assert.deepEqual(requested[1][2], { postage_type: 'chit_chats_canada_tracked' });
  assert.equal(result.structuredContent.shipment.status, 'postage_requested');
  assert.equal(result.structuredContent.purchase_requested, true);
  assert.equal(result.structuredContent.quoted_payment_amount, 12.56);
  assert.match(result.structuredContent.label_pdf_url, /auth_token=single-use/);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-chit-token/);
});

test('Chit Chats refuses a changed quote or an already purchased shipment without buying postage', async () => {
  let purchaseCalls = 0;
  const deps = { request(url, options) {
    if (url.endsWith('/buy')) { purchaseCalls++; return response({ shipment: { id: shipmentId, status: 'ready' } }); }
    return response({ shipment: {
      id: shipmentId, status: 'unpaid',
      rates: [{ postage_type: 'chit_chats_canada_tracked', payment_amount: '12.57' }]
    } });
  } };
  await assert.rejects(shipping.callTool(chit, 'buy_postage', {
    shipment_id: shipmentId, postage_type: 'chit_chats_canada_tracked', expected_payment_amount: 12.56
  }, deps), { code: 'SHIPPING_RATE_CHANGED' });
  assert.equal(purchaseCalls, 0);
  const paid = { request: () => response({ shipment: {
    id: shipmentId, status: 'ready', rates: [{ postage_type: 'chit_chats_canada_tracked', payment_amount: '12.56' }]
  } }) };
  await assert.rejects(shipping.callTool(chit, 'buy_postage', {
    shipment_id: shipmentId, postage_type: 'chit_chats_canada_tracked', expected_payment_amount: 12.56
  }, paid), { code: 'SHIPMENT_NOT_PURCHASABLE' });
});

test('Stallion Express creates a shipment with a stable idempotency key and no label purchase', async () => {
  const requested = [];
  const args = {
    to_address: { name: 'Jane Doe', address1: '123 Main St', city: 'Toronto', province_code: 'ON', postal_code: 'M5V 2T6', country_code: 'CA' },
    packages: [{ weight: 0.5, weight_unit: 'lbs', package_contents: 'Research materials' }],
    type: 'parcel'
  };
  const deps = {
    idempotency_key: 'studio-step-12345678',
    request(url, options) {
      requested.push([url, options.method, options.headers['Idempotency-Key'], JSON.parse(options.body)]);
      return response({ data: { id: 12345, status: 'pending' } }, 201);
    }
  };
  const result = await shipping.callTool(stallion, 'create_shipment', args, deps);
  assert.equal(result.structuredContent.shipment.id, 12345);
  assert.equal(result.structuredContent.postage_purchased, false);
  assert.deepEqual(requested, [[stallion.endpoint + 'shipments', 'POST', 'studio-step-12345678', args]]);
});

test('Stallion Express buys a label only when the live service, total and currency match the approved quote', async () => {
  const requested = [];
  const deps = {
    idempotency_key: 'studio-step-87654321',
    request(url, options) {
      requested.push([url, options.method, options.headers['Idempotency-Key'] || null, options.body ? JSON.parse(options.body) : null]);
      if (url === stallion.endpoint + 'shipments/12345') {
        return response({ data: { id: 12345, status: 'pending', total_paid: null, tracking_code: null } });
      }
      if (url === stallion.endpoint + 'rates/12345') {
        return response({ data: [{
          carrier: { name: 'Canada Post', service_code: 'canada_post.expedited' },
          total: 12.34, currency: 'CAD'
        }] });
      }
      assert.equal(url, stallion.endpoint + 'labels/12345');
      assert.equal(options.method, 'POST');
      return response({ data: {
        label_url: 'https://ship.stallion.ca/labels/12345.pdf',
        tracking_code: 'TRACK123',
        total: 12.34,
        currency: 'CAD'
      } }, 201);
    }
  };
  const result = await shipping.callTool(stallion, 'buy_label', {
    shipment_id: 12345,
    service_code: 'canada_post.expedited',
    expected_total: 12.34,
    expected_currency: 'CAD'
  }, deps);
  assert.equal(requested.length, 3);
  assert.deepEqual(requested[2], [
    stallion.endpoint + 'labels/12345', 'POST', 'studio-step-87654321', { service: 'canada_post.expedited' }
  ]);
  assert.equal(result.structuredContent.label_url, 'https://ship.stallion.ca/labels/12345.pdf');
  assert.equal(result.structuredContent.tracking_code, 'TRACK123');
  assert.equal(result.structuredContent.total, 12.34);
  assert.equal(result.structuredContent.currency, 'CAD');
});

test('Stallion Express refuses a stale quote or an already purchased label without charging again', async () => {
  let purchaseCalls = 0;
  const stale = {
    idempotency_key: 'studio-step-stale123',
    request(url, options) {
      if (url.endsWith('/shipments/12345')) return response({ data: { id: 12345, status: 'pending', total_paid: null } });
      if (url.endsWith('/rates/12345')) return response({ data: [{
        carrier: { service_code: 'canada_post.expedited' }, total: 12.35, currency: 'CAD'
      }] });
      purchaseCalls++; return response({ data: {} }, 201);
    }
  };
  await assert.rejects(shipping.callTool(stallion, 'buy_label', {
    shipment_id: 12345, service_code: 'canada_post.expedited', expected_total: 12.34, expected_currency: 'CAD'
  }, stale), { code: 'SHIPPING_RATE_CHANGED' });
  assert.equal(purchaseCalls, 0);
  const paid = {
    idempotency_key: 'studio-step-paid123',
    request(url) {
      if (url.endsWith('/shipments/12345')) return response({ data: { id: 12345, status: 'ready', total_paid: 12.34, tracking_code: 'TRACK123' } });
      assert.fail('A purchased shipment must not be rated or charged again');
    }
  };
  await assert.rejects(shipping.callTool(stallion, 'buy_label', {
    shipment_id: 12345, service_code: 'canada_post.expedited', expected_total: 12.34, expected_currency: 'CAD'
  }, paid), { code: 'SHIPMENT_ALREADY_LABELLED' });
});
