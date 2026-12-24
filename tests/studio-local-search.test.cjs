'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { handle } = require('../lib/admin-studio');
const { ownerHash } = require('../lib/admin-auth');

const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'local-search-test-secret-'.repeat(3) };
const token = 's'.repeat(43);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const csrf = createHmac('sha256', signing).update('csrf\n' + token).digest('base64url');
const id = '12345678-1234-4567-8901-123456789012';
const search = { query: 'Toronto weather' };
const endpoint = 'https://mcp.tavily.com/mcp/';
function fixture() {
  const record = { key: id, value: { endpoint, auth_type: 'none', state: 'connected', cost_kind: 'free', allow_writes: false } };
  const state = { record, enabled: [id], calls: [], role: 'ADMIN', tool: { name: 'tavily_search', read_only: true,
    input_schema: { type: 'object', properties: { query: { type: 'string' }, max_results: { type: 'integer' }, search_depth: { type: 'string' } } } },
    result: { content: [{ type:'text', text: 'Request ID: private-id\nDetailed Results:\n\nTitle: Local forecast\nID: 1\nURL: https://weather.gc.ca/\nContent: Sunny\nRaw Content: hidden\n\nTitle: News\nURL: https://www.cbc.ca/news\nContent: Warm and clear' }] } };
  const deps = {
    env,
    db: { async rpc(name) {
      assert.equal(name, 'pure_admin_resolve_workspace_session');
      return { data: [{ expires_at: new Date(Date.now() + 60000).toISOString(), owner_hash: ownerHash(env), username: 'owner_test', role: state.role }] };
    } },
    store: {
      getSettings: async () => ({ value: { enabled_connection_ids: state.enabled } }),
      recordList: async () => [structuredClone(record)],
      recordGet: async () => structuredClone(record)
    },
    mcp: {
      async listTools(config) {
        assert.equal(config.endpoint, endpoint);
        state.discovered?.();
        return { tools: [state.tool] };
      },
      async callTool(config, name, args) {
        state.calls.push({ config, name, args });
        return state.result;
      }
    }
  };
  state.run = async (body = search, method = 'POST', headers = {}) => {
    const req = { method, headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', 'x-pure-admin-csrf': csrf, ...headers }, body };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; } };
    await handle(req, res, new URLSearchParams({ studio: 'local_search' }), deps);
    return res;
  };
  return state;
}
test('local web search only passes a basic query to the enabled Tavily connection', async () => {
  const f = fixture();
  const res = await f.run();
  assert.equal(res.statusCode, 200, JSON.stringify(res.data));
  assert.deepEqual(f.calls, [{ config: { endpoint }, name: 'tavily_search', args: { ...search, max_results: 4, search_depth: 'basic' } }]);
  assert.deepEqual(res.data, { sources: [
    { title: 'Local forecast', url: 'https://weather.gc.ca/', snippet: 'Sunny' },
    { title: 'News', url: 'https://www.cbc.ca/news', snippet: 'Warm and clear' }
  ] });
});
test('web search requires owner session, POST, CSRF and a short public query only', async () => {
  const f = fixture();
  assert.equal((await f.run(search, 'GET')).statusCode, 405);
  assert.equal((await f.run(search, 'POST', { cookie: '' })).statusCode, 401);
  assert.equal((await f.run(search, 'POST', { 'x-pure-admin-csrf': '' })).statusCode, 403);
  for (const body of [{...search, messages: []}, {...search, endpoint}, {query: ''}, {query:'x'.repeat(257)}, {query: 'password=private'}, {query: 'me@example.com'}]) {
    assert.equal((await f.run(body)).statusCode, 400);
  }
  f.role = 'TEAM';
  assert.equal((await f.run()).statusCode, 403);
  assert.deepEqual(f.calls, []);
});
test('no paid fallback or arbitrary endpoints, disabled accounts, changed settings or disallowed tools', async () => {
  for (const change of [
    f => { f.enabled = []; },
    f => { f.record.value.cost_kind = 'paid'; },
    f => { f.record.value.cost_kind = 'unknown'; },
    f => { f.record.value.state = 'error'; },
    f => { f.record.value.endpoint = 'https://mcp.tavily.com.attacker.io/mcp'; },
    f => { f.tool.name = 'tavily_extract'; },
    f => { f.tool.read_only = false; },
    f => { f.discovered = () => { f.enabled = []; }; },
    f => { f.discovered = () => { f.record.value.endpoint = 'https://attacker.io/mcp'; }; }
  ]) {
    const f = fixture(); change(f);
    assert.equal((await f.run()).statusCode, 409);
    assert.deepEqual(f.calls, []);
  }
});
test('structured web results are bounded, unique, public HTTPS only and never include service errors', async () => {
  const f = fixture();
  const urls = ['javascript:alert(0)', 'http://site.org', 'https://user:pwd@site.org', 'https://127.0.0.1', 'https://site.org?token=private',
    'https://site.org', 'https://site.org/#foo', 'https://other.org', 'https://third.org', 'https://fourth.org', 'https://fifth.org'];
  f.result = { structuredContent: { results: urls.map(url => ({ url, title: 'x', content: 'a'.repeat(900) })) } };
  const { sources } = (await f.run()).data;
  assert.deepEqual(sources.map(s => s.url), ['https://site.org/', 'https://other.org/', 'https://third.org/', 'https://fourth.org/']);
  assert.ok(sources.every(s => s.snippet.length === 480));
  f.result = { isError: true, content: [{type: 'text', text: 'secret provider error'}] };
  const error = await f.run();
  assert.equal(error.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(error.data), /secret provider/);
  f.result = {content: []};
  assert.equal((await f.run()).statusCode, 502);
});

test('direct search API rejects personal recall, links, identifiers and long queries before Tavily', async () => {
  const f = fixture();
  for (const query of ['What did we discuss yesterday', 'summarize my previous chats', 'https://example.org',
    'private.example.com', 'Toronto (416) 555 1234', '12 King Street', 'auth token abcdef', 'M1A 2C3',
    'issuer 1234567890', 'home address', 'one two three four five six seven eight nine ten eleven']) {
    const res = await f.run({query});
    assert.equal(res.statusCode, 400, query);
  }
  assert.deepEqual(f.calls, []);
});
