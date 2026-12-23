'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const network = require('../lib/studio-network'), vault = require('../lib/studio-crypto'), mcp = require('../lib/studio-mcp');
const { validateArgs } = require('../lib/studio-agent');
const endpoint = 'https://tools.fixture.com/mcp';

function tlsFixture({ status = 200, headers = { 'content-type': 'application/json' }, chunks = ['{"ok":true}'], close = false, onRequest } = {}) {
  const calls = [];
  return { calls, httpsRequest(url, options, callback) {
    const req = new EventEmitter(), call = { url: url.href, options, body: '' }; calls.push(call);
    req.write = value => { call.body += value; }; req.destroy = () => { req.destroyed = true; };
    req.end = () => queueMicrotask(() => {
      if (req.destroyed) return;
      onRequest?.(call);
      const res = new EventEmitter(); res.statusCode = status; res.headers = headers; res.destroy = () => { res.destroyed = true; };
      callback(res);
      for (const chunk of chunks) { if (res.destroyed) return; res.emit('data', Buffer.from(chunk)); }
      if (!res.destroyed) res.emit(close ? 'close' : 'end');
    });
    return req;
  } };
}
const publicDns = async () => [{ address: '8.8.8.8', family: 4 }];

test('SSRF checks reject private, mapped, transition and documentation addresses in every notation', () => {
  for (const address of ['0.0.0.0', '10.0.0.1', '127.0.0.2', '100.64.1.1', '169.254.169.254', '172.31.255.255', '192.168.1.1', '192.0.0.8', '192.0.2.1', '192.88.99.2', '198.18.1.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', '64:ff9b::7f00:1', 'fe80::1', 'fc00::1', '2001::1234', '2001:0000::1234', '2001:2::1', '2001:db8::1', '2001:0db8::1', '2002:7f00:1::', '3fff::1', '3fff:0fff::1', '5f00::1', undefined]) assert.equal(network.publicAddress(address), false, String(address));
  for (const address of ['8.8.8.8', '1.1.1.1', '198.51.1.1', '192.0.3.1', '2001:4860:4860::8888', '2606:4700:4700::1111']) assert.equal(network.publicAddress(address), true, address);
  for (const url of ['http://tools.fixture.com', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f000001', 'https://[::1]', 'https://user:secret@tools.fixture.com', 'https://tools.fixture.com:8443', 'https://metadata.google.internal', 'https://metadata.google.internal.', 'https://tools.fixture.com/#fragment', 'https://tools.fixture.com/\nprivate']) assert.throws(() => network.publicUrl(url), { code: 'INVALID_URL' });
});

test('DNS is checked once and the approved address is pinned while TLS verifies the original hostname', async () => {
  let lookups = 0; const transport = tlsFixture();
  await network.request(endpoint, { headers: { Authorization: 'Bearer synthetic-private-token' } }, { ...transport, lookup: async () => { lookups++; return [{ address: '2606:4700:4700::1111', family: 6 }, { address: '8.8.8.8', family: 4 }]; } });
  assert.equal(lookups, 1); const options = transport.calls[0].options; assert.equal(options.agent, false); assert.equal(options.servername, 'tools.fixture.com'); assert.equal(options.rejectUnauthorized, true);
  options.lookup('tools.fixture.com', { all: true }, (error, addresses) => { assert.equal(error, null); assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }]); });
  options.lookup('tools.fixture.com', {}, (error, address, family) => { assert.equal(error, null); assert.equal(address, '8.8.8.8'); assert.equal(family, 4); });
  const blocked = tlsFixture();
  await assert.rejects(network.request(endpoint, {}, { ...blocked, lookup: async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }] }), { code: 'PRIVATE_ADDRESS' }); assert.equal(blocked.calls.length, 0);
});

test('redirects never forward credentials or trigger a second network request', async () => {
  const transport = tlsFixture({ status: 302, headers: { location: 'https://other.fixture.com/collect' }, chunks: [] });
  const result = await network.request(endpoint, { headers: { Authorization: 'Bearer synthetic-private-token' } }, { ...transport, lookup: publicDns });
  assert.equal(result.status, 302); assert.equal(transport.calls.length, 1); assert.equal(transport.calls[0].url, endpoint);
});

test('DNS cancellation, response limits and premature disconnects terminate the pinned transport safely', async () => {
  const controller = new AbortController(), waiting = network.request(endpoint, { signal: controller.signal }, { lookup: async () => new Promise(() => {}) }); controller.abort();
  await assert.rejects(waiting, { code: 'STOPPED' });
  const tooLarge = tlsFixture({ chunks: ['x'.repeat(101)] }); await assert.rejects(network.request(endpoint, { maxBytes: 100 }, { ...tooLarge, lookup: publicDns }), { code: 'RESPONSE_TOO_LARGE' });
  const closed = tlsFixture({ chunks: ['partial'], close: true }); await assert.rejects(network.request(endpoint, {}, { ...closed, lookup: publicDns }), { code: 'CONNECTION_INTERRUPTED' });
  let keepAlive = setTimeout(() => {}, 1000); try { await assert.rejects(network.request(endpoint, { timeoutMs: 15 }, { lookup: async () => new Promise(() => {}) }), { code: 'CONNECTION_TIMEOUT' }); } finally { clearTimeout(keepAlive); }
});

test('a complete SSE response closes an otherwise open transport without truncating split UTF-8', async () => {
  const text = 'data: {"id":"fixture","result":{"text":"café ☀"}}\r\n\r\n', bytes = Buffer.from(text), chunks = Array.from({ length: bytes.length }, (_, index) => bytes.subarray(index, index + 1));
  const transport = tlsFixture({ headers: { 'content-type': 'text/event-stream' }, chunks });
  const value = await network.request(endpoint, { completeWhen: (body, headers) => mcp.messages(body, headers['content-type']).some(row => row.id === 'fixture') }, { ...transport, lookup: publicDns });
  assert.equal(value.partial, true); assert.equal(mcp.messages(value.text, 'text/event-stream')[0].result.text, 'café ☀');
});

test('AES-GCM credentials are bound to the owner and connection and reject tampering or key changes', () => {
  const env = { STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url') }, secret = { access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token' };
  assert.equal(vault.configured(env), true); const one = vault.seal(secret, 'owner:connection:one', env), two = vault.seal(secret, 'owner:connection:one', env);
  assert.notEqual(one, two); assert.ok(!one.includes(secret.access_token)); assert.deepEqual(vault.open(one, 'owner:connection:one', env), secret);
  const tamperedParts = one.split('.'), tamperedCiphertext = Buffer.from(tamperedParts[3], 'base64url');
  tamperedCiphertext[0] ^= 1; tamperedParts[3] = tamperedCiphertext.toString('base64url');
  for (const [value, context, key] of [[one, 'other:connection:one', env], [one, 'owner:connection:two', env], [one, 'owner:connection:one', { STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64url') }], [tamperedParts.join('.'), 'owner:connection:one', env]]) assert.throws(() => vault.open(value, context, key), { code: 'CONNECTION_KEY_CHANGED' });
  assert.equal(vault.configured({ STUDIO_ENCRYPTION_KEY: 'not-a-key' }), false); assert.equal(vault.sameDigest(vault.digest('a'), vault.digest('b')), false);
});

function mcpFixture({ useSse = false, rejectCall = false, wrongId = false, version = mcp.PROTOCOL, toolCount = 2 } = {}) {
  const calls = [];
  const request = async (url, options) => {
    assert.equal(url, endpoint); calls.push({ url, ...options });
    assert.equal(options.headers['Mcp-Method'], undefined); assert.equal(options.headers['Mcp-Name'], undefined);
    if (options.method === 'DELETE') return { status: 204, headers: {}, text: '' };
    const body = JSON.parse(options.body); assert.equal(body.jsonrpc, '2.0');
    if (body.method !== 'initialize') { assert.equal(options.headers['Mcp-Session-Id'], 'synthetic-session'); assert.equal(options.headers['MCP-Protocol-Version'], version); }
    if (body.method === 'notifications/initialized') return { status: 202, headers: {}, text: '' };
    let result;
    if (body.method === 'initialize') result = { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'Fixture MCP', version: '1' } };
    else if (body.method === 'tools/list') result = { tools: Array.from({ length: toolCount }, (_, index) => ({ name: index ? 'write_' + index : 'read', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }, annotations: { readOnlyHint: index === 0 } })) };
    else { assert.equal(body.method, 'tools/call'); result = { content: [{ type: 'text', text: 'Actual fixture result.' }, { type: 'image', data: 'private-binary', mimeType: 'image/png' }], structuredContent: { count: 1 } }; }
    const value = { jsonrpc: '2.0', id: wrongId ? 'wrong' : body.id, ...(rejectCall && body.method === 'tools/call' ? { error: { code: -1, message: 'private raw server error' } } : { result }) };
    const text = useSse ? ': comment\r\n\r\nevent: message\r\ndata: ' + JSON.stringify(value) + '\r\n\r\n' : JSON.stringify(value);
    return { status: 200, headers: { 'content-type': useSse ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'synthetic-session' }, text };
  };
  return { calls, request };
}

test('MCP negotiates JSON/SSE sessions and preserves the session header without leaking binary data', async () => {
  for (const useSse of [false, true]) {
    const fixture = mcpFixture({ useSse }), config = { endpoint, access_token: 'synthetic-bearer' };
    const listing = await mcp.listTools(config, fixture); assert.equal(listing.tools.length, 2); assert.equal(listing.tools[0].read_only, true); assert.equal(listing.tools[1].read_only, false);
    const result = await mcp.callTool(config, 'read', { id: 'one' }, fixture); assert.equal(result.structuredContent.count, 1); assert.ok(!JSON.stringify(result).includes('private-binary')); assert.match(result.content[1].text, /image content/);
    assert.ok(fixture.calls.filter(row => row.method === 'POST').every(row => row.headers.Authorization === 'Bearer synthetic-bearer' && row.accept.includes('text/event-stream')));
    assert.equal(fixture.calls.filter(row => row.method === 'DELETE').length, 2);
  }
});

test('MCP rejects wrong IDs, unsupported versions and excess tools; business calls never retry automatically', async () => {
  for (const [options, code] of [[{ wrongId: true }, 'MCP_INVALID_RESPONSE'], [{ version: '1900-01-01' }, 'MCP_VERSION_UNSUPPORTED'], [{ toolCount: 501 }, 'MCP_TOOL_LIMIT']]) await assert.rejects(mcp.listTools({ endpoint }, mcpFixture(options)), { code });
  const fixture = mcpFixture({ rejectCall: true }); await assert.rejects(mcp.callTool({ endpoint }, 'read', { id: 'one' }, fixture), error => error.code === 'MCP_TOOL_ERROR' && !error.message.includes('private raw'));
  assert.equal(fixture.calls.filter(row => row.body && JSON.parse(row.body).method === 'tools/call').length, 1);
});

test('MCP requires primitive, header-safe tool names before discovery or execution', async () => {
  for (const name of [['send_message'], { toString: () => 'send_message' }, new String('send_message'), 'send_message\r\nInjected: value']) {
    assert.equal(mcp.safeTool({ name, inputSchema: { type: 'object' } }), null);
    for (const url of [endpoint, 'https://gmailmcp.googleapis.com/mcp/v1']) {
      let requests = 0;
      await assert.rejects(mcp.callTool({ endpoint: url }, name, {}, { request: async () => { requests++; throw new Error('Unexpected network request'); } }), { code: 'INVALID_TOOL_ARGUMENTS' });
      assert.equal(requests, 0);
    }
  }
});

test('dynamic tool schemas validate unions, local references, zero bounds and nested untrusted keys', () => {
  const schema = { type: 'object', $defs: { identifier: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'integer', minimum: 1 }] } }, properties: { id: { $ref: '#/$defs/identifier' }, empty: { type: 'array', maxItems: 0 }, payload: { type: 'object', additionalProperties: true } }, required: ['id'], additionalProperties: false };
  assert.deepEqual(validateArgs({ id: 1, empty: [] }, schema), { id: 1, empty: [] });
  for (const input of [{ id: '' }, { id: 0 }, { id: 'one', empty: [1] }, { id: 'one', extra: true }, JSON.parse('{"id":"one","payload":{"nested":{"__proto__":{"admin":true}}}}')]) assert.throws(() => validateArgs(input, schema), { code: 'INVALID_TOOL_ARGUMENTS' });
  assert.throws(() => validateArgs('abc', { type: 'string', maxLength: 0 }), { code: 'INVALID_TOOL_ARGUMENTS' });
  // Rules that cannot be checked safely are never executed here. The service
  // that published them still checks the call; every other rule applies.
  assert.doesNotThrow(() => validateArgs('a'.repeat(4000) + '!', { type: 'string', pattern: '^(a+)+$' }));
  assert.throws(() => validateArgs('aaaa!', { type: 'string', pattern: '^(a+)+$', maxLength: 3 }), { code: 'INVALID_TOOL_ARGUMENTS' });
  assert.equal(validateArgs('abc-123', { type: 'string', pattern: '^[a-z0-9-]+$' }), 'abc-123');
  assert.throws(() => validateArgs({ id: 1 }, { $ref: 'https://untrusted.fixture.com/schema', type: 'array' }), { code: 'INVALID_TOOL_ARGUMENTS' });
  assert.doesNotThrow(() => validateArgs({ 'x-extra': 1 }, { type: 'object', patternProperties: { '^x-': { type: 'number' } }, additionalProperties: false }));
});
