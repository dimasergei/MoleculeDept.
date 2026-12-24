'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { handle } = require('../lib/admin-studio');
const { ownerHash } = require('../lib/admin-auth');
const vault = require('../lib/studio-crypto');

const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'local-work-test-secret-'.repeat(3), STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64url') };
const session = 's'.repeat(43), owner = ownerHash(env);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const csrf = createHmac('sha256', signing).update('csrf\n' + session).digest('base64url');
const id = '12345678-1234-4567-8901-123456789123', other = '12345678-1234-4567-8901-123456789124';
const endpoint = 'https://api.githubcopilot.com/mcp/', token = 'fixture-bearer-token';
const seal = value => vault.seal(value, owner + ':connection:' + id, env);
const invocation = { connection_id: id, tool_name: 'fetch', arguments: { query: 'december' } };
const forbidden = /fixture-bearer-token|stored-private|private\/data|unrelated-account|raw-private/;
function fixture() {
  const f = { role: 'ADMIN', enabled: [id], requests: [], calls: [], rpc: [], step: 0, records: new Map(), stock: [], notes: [],
    files: [{ id, name: 'notes.txt', text: 'Blue', storage_path: 'stored-private' }],
    row: { key: id, version: 1, value: { name: 'Notes', state: 'connected', allow_writes: true, cost_kind: 'free', auth_type: 'bearer',
      endpoint, secret: seal({ access_token: token }), error: 'stored-private' } },
    tools: [
      { name: 'fetch', description: 'Read notes ' + token, annotations: { readOnlyHint: true },
        inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 1 } }, required: ['query'], additionalProperties: false } },
      { name: 'send', annotations: { readOnlyHint: false }, inputSchema: { type: 'object' } },
      { name: 'unknown', inputSchema: { type: 'object' } }
    ],
    result: { content: [{ type: 'text', text: 'One record. ' + token + ' ' + endpoint }],
      structuredContent: { count: 1, nested: { access_token: 'raw-private', apiKey: 'raw-private' } } }
  };
  const db = {
    async rpc(name, args) {
      if (name === 'pure_admin_resolve_workspace_session') return { data: [{ owner_hash: owner, username: 'owner_test', role: f.role, expires_at: new Date(Date.now() + 60000).toISOString() }] };
      f.rpc.push(name);
      if (name === 'pure_stock_command') {
        f.stock.push(args);
        return { data: { item: { id, quantity: 8 } } };
      }
      if (name === 'enterprise_update_customer_request') {
        f.update = args;
        return { data: { id, status: args.p_status, version: 2 } };
      }
      assert.equal(args.p_actor_owner_hash, owner);
      const key = args.p_namespace + ':' + args.p_key, existing = f.records.get(key);
      switch (name) {
        case 'pure_admin_studio_settings_get': return { data: { value: { enabled_connection_ids: [...f.enabled] } } };
        case 'pure_admin_studio_get_thread': return { data: { id: args.p_thread_id, model: 'local/fixture:1b', history_version: 1, project_id: f.project || null } };
        case 'pure_admin_studio_memory_save':
          f.notes.push(args);
          return { data: { id, title: args.p_title, content: args.p_content, project_id: args.p_project_id } };
        case 'pure_admin_studio_record_list':
          if (args.p_namespace === 'device') return { data: [] };
          assert.equal(args.p_namespace, 'connection');
          return { data: [f.row, { key: other, value: { ...f.row.value, name: 'unrelated-account' } }] };
        case 'pure_admin_studio_record_get':
          if (['schedule', 'job'].includes(args.p_namespace)) return { data: structuredClone(existing || null) };
          assert.equal(args.p_namespace, 'connection'); assert.equal(args.p_key, id);
          return { data: structuredClone(f.row) };
        case 'pure_admin_studio_record_put': {
          assert.ok(['job', 'schedule'].includes(args.p_namespace));
          if ((existing?.version ?? null) !== args.p_expected_version) return { error: { code: '40001' } };
          const row = { key: args.p_key, value: structuredClone(args.p_value), namespace: args.p_namespace, version: (existing?.version || 0) + 1 };
          f.records.set(key, row); return { data: structuredClone(row) };
        }
        case 'pure_admin_studio_record_delete':
          assert.equal(args.p_namespace, 'schedule'); assert.equal(args.p_expected_version, existing.version);
          return { data: f.records.delete(key) };
        case 'pure_admin_studio_file_list': return { data: f.files };
        case 'pure_admin_studio_file_get': return args.p_id === id ? { data: f.files[0] } : { error: { code: 'P0002' } };
        default: assert.fail('Unexpected RPC ' + name);
      }
    },
    from(table) {
      if (table === 'enterprise_customer_requests') return { select() { return this; }, eq() { return this; },
        maybeSingle() { return { data: { id, version: 1, public_reply: 'Received', assigned_to: 'Support' } }; } };
      if (table === 'enterprise_customer_request_events') return { select() { return this; }, eq() { return this; },
        order() { return this; }, limit() { return { data: [] }; } };
      assert.equal(table, 'pure_stock_items');
      return { select() { return this; }, order() { return this; }, limit() { return { data: [{ id, sku: 'ABC', product_name: 'Test', quantity: 7 }] }; } };
    }
  };
  // Only replace transport. Exercise session validation, owner RPCs, the live
  // catalogue conversion, second discovery and final MCP request construction.
  f.deps = { env, db, async request(url, options) {
    f.requests.push(url);
    assert.equal(url, endpoint);
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    const msg = JSON.parse(options.body);
    const reply = result => ({ status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) });
    if (msg.method === 'initialize') return reply({ protocolVersion: msg.params.protocolVersion });
    if (msg.method === 'notifications/initialized') return reply({});
    if (msg.method === 'tools/list') { f.onDiscover?.(); return reply({ tools: f.tools }); }
    assert.equal(msg.method, 'tools/call');
    f.calls.push(msg.params);
    return reply(f.result);
  } };
  f.send = async (tool, args = {}, opt = {}) => {
    const req = { method: opt.method || 'POST', headers: { cookie: '__Host-pure_admin=' + session, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      'x-pure-admin-csrf': csrf, 'content-type': 'application/json', ...opt.headers },
      body: opt.close ? opt.extra : { tool, args, task_id: other, step: ++f.step, ...opt.extra } };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; return this; } };
    await handle(req, res, new URLSearchParams({ studio: opt.close ? 'local_work_close' : 'local_work' }), f.deps);
    assert.doesNotMatch(JSON.stringify(res.data), forbidden);
    return res;
  };
  return f;
}

test('local Work requires the actual ADMIN session, CSRF, POST and strict JSON', async () => {
  const f = fixture();
  for (const [options, code] of [
    [{ method: 'GET' }, 405], [{ headers: { cookie: '' } }, 401], [{ headers: { 'x-pure-admin-csrf': '' } }, 403],
    [{ headers: { origin: 'https://foreign.example.org' } }, 403], [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ extra: { enabled_connection_ids: [other] } }, 400], [{ extra: { approved: true } }, 400], [{ extra: { intent: true } }, 400],
    [{ extra: { task_id: 'invalid' } }, 400], [{ extra: { thread_id: [] } }, 400], [{ extra: { step: 0 } }, 400],
    [{ extra: { step: Number.MAX_SAFE_INTEGER + 1 } }, 400], [{ extra: { step: 1.5 } }, 400], [{ extra: { external: 'true' } }, 400],
    [{ close: true, extra: { task_id: id, thread_id: other, force: true } }, 400],
    [{ close: true, extra: { task_id: id, thread_id: other }, headers: { 'x-pure-admin-csrf': '' } }, 403]
  ]) assert.equal((await f.send('list_connections', {}, options)).statusCode, code);
  f.role = 'TEAM'; assert.equal((await f.send('list_connections')).statusCode, 403);
  assert.deepEqual(f.rpc, []); assert.deepEqual(f.requests, []);
});
test('local Work enforces free routing, explicit external opt-in and declared argument schemas before dispatch', async () => {
  const f = fixture();
  for (const name of ['delegate_analysis', 'inspect_image', 'generate_image', 'generate_image_paid', 'schedule_task',
    'connection_save', 'connection_authorize', 'run_approve', 'constructor']) {
    assert.equal((await f.send(name)).statusCode, 403, name);
  }
  assert.equal((await f.send('generate_image_paid', { prompt: 'A blue sign' }, { extra: { external: true } })).statusCode, 403);
  for (const [name, args] of [['calculate', { operation: 'sum', values: ['3'] }], ['list_orders', { page: 0 }],
    ['inventory_command', { action: 'unknown' }], ['update_request', { request_id: id, status: 'resolved' }],
    ['remember', { title: 'Title', content: 'My note', owner_hash: owner }], ['create_artifact', { name: 'abc', format: 'exe' }],
    ['computer_action', { device_id: id, operation: 'invented', args: {} }],
    ['workspace_files', { owner_hash: owner }], ['read_file', { file_id: 'bad' }], ['project_reference', { path: 'secrets' }], ['current_time', null]]) {
    assert.equal((await f.send(name, args)).statusCode, 400, name);
  }
  assert.deepEqual((await f.send('calculate', { operation: 'sum', values: [2, 3] })).data, { content: { operation: 'sum', result: 5, count: 2 } });
  assert.equal((await f.send('current_time', { timezone: 'UTC' })).data.content.timezone, 'UTC');
  assert.deepEqual(f.rpc, []); assert.deepEqual(f.requests, []);
  assert.deepEqual((await f.send('list_computers')).data.content, []);
  assert.equal((await f.send('list_inventory', { query: 'ABC' })).data.content.items[0].quantity, 7);
  assert.deepEqual((await f.send('workspace_files')).data.content, [{ id, name: 'notes.txt' }]);
  assert.equal((await f.send('read_file', { file_id: other })).statusCode, 404);
  assert.equal((await f.send('read_file', { file_id: id })).data.content.text, 'Blue');
  f.files[0].text = '漢'.repeat(24000);
  const large = await f.send('read_file', { file_id: id });
  assert.equal(large.data.content.truncated, true); assert.ok(Buffer.byteLength(JSON.stringify(large.data)) < 32768);
});
test('public page reads screen direct and redirected destinations, without forwarding owner credentials', async () => {
  const f = fixture(), ok = 'https://public.example.org/';
  f.deps.request = async (url, opts) => {
    f.requests.push(url); assert.equal(opts.headers, undefined);
    return url === ok ? { status: 200, text: '<p>Available</p>', headers: { 'content-type': 'text/html' } }
      : { status: 302, headers: { location: ok + '?access_token=private' } };
  };
  for (const url of ['http://public.example.org', 'https://localhost', 'https://127.0.0.1/', ok + '?api_key=private', 'https://user:abc@public.example.org']) {
    assert.equal((await f.send('web_fetch', { url })).statusCode, 400);
  }
  assert.equal((await f.send('web_fetch', { url: ok + 'redirect' })).statusCode, 400);
  assert.equal((await f.send('web_fetch', { url: ok })).data.content.text, 'Available');
  assert.deepEqual(f.requests, [ok + 'redirect', ok]);
});
test('a read-only grant lists and runs only explicitly read-only tools', async () => {
  const f = fixture(), summary = { id, name: 'Notes', state: 'connected', cost_kind: 'free', allow_writes: false };
  f.row.value.allow_writes = false;
  // Identity comes from the approved endpoint, even with a custom name.
  assert.deepEqual((await f.send('list_connections')).data.content, [{...summary,plugin_id:'github'}]);
  const found = await f.send('find_connection_tools', { connection_id: id });
  assert.deepEqual(found.data.content.connection, summary);
  assert.deepEqual(found.data.content.tools.map(t => t.name), ['fetch']);
  assert.deepEqual(found.data.content.tools[0].input_schema, f.tools[0].inputSchema);
  assert.equal((await f.send('call_connection_tool', { ...invocation, arguments: {} })).statusCode, 400);
  for (const name of ['send', 'unknown']) assert.equal((await f.send('call_connection_tool', { ...invocation, tool_name: name })).statusCode, 403);
  const response = await f.send('call_connection_tool', invocation);
  assert.equal(response.data.content.structuredContent.count, 1);
  assert.match(response.data.content.content[0].text, /One record/);
  assert.deepEqual(f.calls, [{ name: 'fetch', arguments: { query: 'december' } }]);
});
test('disabled, disconnected, paid, unverified or expired grants cannot make discovery calls or rotate credentials', async () => {
  const f = fixture();
  assert.equal((await f.send('find_connection_tools', { connection_id: other })).statusCode, 403);
  for (const [state, cost_kind] of [['error', 'free'], ['needs_authorization', 'free'], ['connected', 'paid'], ['connected', 'unknown']]) {
    Object.assign(f.row.value, { state, cost_kind });
    assert.deepEqual((await f.send('list_connections')).data.content, []);
    assert.equal((await f.send('call_connection_tool', invocation)).statusCode, 403);
  }
  Object.assign(f.row.value, { auth_type: 'oauth', cost_kind: 'free', secret: seal({ access_token: token, refresh_token: 'stored-private', expires_at: new Date(0).toISOString() }) });
  assert.equal((await f.send('call_connection_tool', invocation)).statusCode, 409);
  assert.deepEqual(f.requests, []); assert.ok([...f.records.values()].every(row => row.namespace === 'job'));
});
test('a changed tool, account policy or enabled list between discovery and dispatch fails closed', async () => {
  for (const mutate of [f => { f.tools[0].annotations.readOnlyHint = false; }, f => { f.enabled = []; },
    f => { f.row.value.cost_kind = 'paid'; }, f => { f.row.version++; }]) {
    const f = fixture();
    f.row.value.allow_writes = false;
    assert.equal((await f.send('find_connection_tools', { connection_id: id })).statusCode, 200);
    f.onDiscover = () => mutate(f);
    assert.ok([403, 409].includes((await f.send('call_connection_tool', invocation)).statusCode));
    assert.deepEqual(f.calls, []);
  }
});
test('plugin calls reject approval payloads, oversized requests, confirmations and provider diagnostics', async () => {
  const f = fixture();
  for (const key of ['inputResponses', 'requestState', 'authorization', 'approved', 'confirm']) {
    assert.equal((await f.send('call_connection_tool', { ...invocation, arguments: { options: { [key]: true } } })).statusCode, 403);
  }
  assert.equal((await f.send('call_connection_tool', { ...invocation, arguments: { query: 'x'.repeat(17000) } })).statusCode, 413);
  assert.deepEqual(f.requests, []);
  f.result = { isError: true, content: [{ type: 'text', text: 'raw-private' }] };
  assert.equal((await f.send('call_connection_tool', invocation)).statusCode, 409);
  f.deps.mcp = { listTools: async () => ({ tools: [{ name: 'fetch', read_only: true, input_schema: { type: 'object' } }] }),
    callTool: async () => ({ input_required: true, request_state: 'raw-private' }) };
  assert.equal((await f.send('call_connection_tool', invocation)).statusCode, 409);
  assert.ok([...f.records.values()].every(row => row.namespace === 'job'));
});
test('owner-granted plugin writes dispatch once, never after revocation or with a forged confirmation', async () => {
  const f = fixture(), send = { ...invocation, tool_name: 'send', arguments: { message: 'Fixture note' } };
  // This fixture explicitly exercises the owner's documented no-confirmation opt-out.
  // Connections without this explicit false must require approval before writes.
  f.row.value.confirm_writes = false;
  assert.equal((await f.send('list_connections')).data.content[0].allow_writes, true);
  const discovery = (await f.send('find_connection_tools', { connection_id: id })).data.content;
  assert.equal(discovery.connection.allow_writes, true);
  assert.ok(discovery.tools.some(row => row.name === 'send' && row.read_only === false));
  const step = { extra: { step: 5000000 } };
  const [a, b] = await Promise.all([f.send('call_connection_tool', send, step), f.send('call_connection_tool', send, step)]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
  assert.deepEqual(f.calls, [{ name: 'send', arguments: send.arguments }]);
  assert.doesNotMatch(JSON.stringify([...f.records.values()]), /Fixture note|fixture-bearer-token|One record/);
  assert.equal((await f.send('call_connection_tool', send, { extra: { provider_response: {} } })).statusCode, 400);
  f.onDiscover = () => { f.row.value.allow_writes = false; };
  assert.equal((await f.send('call_connection_tool', send)).statusCode, 403);
  assert.equal(f.calls.length, 1);
});
test('native writes keep stable task attribution, protect against retries and attach files to a real thread only', async () => {
  const f = fixture(), change = { action: 'adjust', id, expected_version: 1, mode: 'add', quantity: 1, reason: 'Counted' };
  const step = { extra: { thread_id: id, step: 1 } };
  const saved = await f.send('inventory_command', change, step);
  assert.equal(saved.data.content.item.quantity, 8);
  assert.equal((await f.send('inventory_command', change, step)).statusCode, 409);
  assert.equal(f.stock.length, 1); assert.equal(f.stock[0].p_actor, 'studio:' + owner.slice(0, 16) + ':' + other);
  f.project = other;
  const note = { title: 'Colour', content: 'Blue', scope: 'project' };
  assert.equal((await f.send('remember', note)).statusCode, 409);
  assert.equal((await f.send('remember', note, { extra: { thread_id: id } })).data.content.project_id, other);
  assert.equal(f.notes.length, 1);
  let file;
  f.deps.files = { async createArtifact(value) { file = value; return { file: { id, name: value.name, storage_path: 'stored-private' } }; } };
  const artifact = await f.send('create_artifact', { name: 'summary', format: 'txt', content: 'A'.repeat(20000) }, { extra: { thread_id: id } });
  assert.equal(artifact.statusCode, 200, JSON.stringify(artifact.data));
  assert.deepEqual(artifact.data.artifact_ids, [id]); assert.equal(file.threadId, id); assert.equal(file.projectId, other);
  assert.equal(file.runId, undefined); assert.ok(file.requestId);
});
test('schedules need a separate external opt-in, carry a zero budget and only use enabled free connections', async () => {
  const f = fixture(), args = { name: 'Review', prompt: 'Review fixture inventory.', start_at: new Date(Date.now() + 3600000).toISOString() };
  assert.equal((await f.send('schedule_task', args)).statusCode, 403);
  assert.equal(f.records.size, 0);
  const created = (await f.send('schedule_task', args, { extra: { external: true } })).data.content;
  assert.deepEqual(created.routing, { mode: 'auto_free', allow_paid: false, budget_usd: 0 });
  assert.deepEqual(created.enabled_connection_ids, [id]);
  assert.equal((await f.send('cancel_scheduled_task', { id: created.id, version: created.version })).data.content.deleted, true);
  assert.ok(!f.records.has('schedule:' + created.id));
});
test('inquiry updates preserve prior owner fields and reject stale versions without writing', async () => {
  const f = fixture(), args = { request_id: id, status: 'resolved', note: 'Handled in person.', version: 1 };
  assert.equal((await f.send('update_request', { ...args, version: 2 })).data.content.error.code, 'VERSION_CONFLICT');
  assert.equal(f.update, undefined);
  assert.equal((await f.send('update_request', args)).data.content.updated, true);
  assert.equal(f.update.p_public_reply, 'Received'); assert.equal(f.update.p_assigned_to, 'Support');
  assert.equal(f.update.p_actor, 'studio:' + owner.slice(0, 16) + ':' + other);
});
test('interactive actions use configured capabilities, browser-only intent, sanitized pending responses and owner cleanup', async t => {
  const f = fixture(), args = { operation: 'browser_click', args: { ref: 'link' } }, opt = { extra: { thread_id: id, intent: true } };
  assert.equal((await f.send('browser_action', args, opt)).statusCode, 403);
  assert.equal((await f.send('computer_action', { device_id: id, operation: 'list_files', args: {} })).statusCode, 409);
  f.deps.env = { ...env, STUDIO_CLOUD_BROWSER_PROVIDER: 'browserbase', BROWSERBASE_API_KEY: 'fixture-browser-credential', BROWSERBASE_PROJECT_ID: id };
  assert.equal((await f.send('browser_action', args, { extra: { intent: 'true' } })).statusCode, 400);
  assert.equal((await f.send('browser_action', { ...args, approved: true }, opt)).statusCode, 400);
  const sessionApi = require('../lib/studio-local-session');
  const dispatch = t.mock.method(sessionApi, 'execute', async (body, ctx) => {
    assert.equal(ctx.actor.owner_hash, owner); assert.equal(ctx.run.thread_id, id);
    assert.equal(body.intent, true); assert.equal(body.tool, 'browser_action');
    return { pending: true, content: { status: 'handoff', message: ctx.env.BROWSERBASE_API_KEY, password: 'raw-private' }, receipt: 'raw-private' };
  });
  const pending = await f.send('browser_action', args, opt);
  assert.deepEqual(pending.data, { pending: true, content: { status: 'handoff', message: '[redacted]' } });
  assert.equal(dispatch.mock.callCount(), 1);
  const close = { close: true, extra: { thread_id: id, task_id: other } };
  assert.deepEqual((await f.send(null, {}, close)).data, { closed: true });
  assert.equal(f.records.get('job:local-task:' + other).value.status, 'completed');
});
test('native Stripe uses read scopes and will not replace a selected Stripe OAuth grant with a server key', async () => {
  const f = fixture(), hits = [];
  f.enabled.unshift(...Array.from({ length: 20 }, (_, i) => '12345678-1234-4567-8901-' + String(i).padStart(12, '0')));
  assert.deepEqual((await f.send('list_connections')).data.content.map(row => row.id), [id]);
  f.deps.env = { ...env, STRIPE_SECRET_KEY: 'sk_test_123456789012345' };
  f.deps.json = async (url, options) => {
    hits.push(url); assert.equal(options.method, 'GET');
    return { status: 200, data: { id: 'cus_1', name: 'Fixture', client_secret: 'raw-private' } };
  };
  assert.equal((await f.send('stripe_retrieve', { resource: 'customers', id: 'cus_1' })).data.content.record.name, 'Fixture');
  Object.assign(f.row.value, { auth_type: 'oauth', endpoint: 'https://mcp.stripe.com/', state: 'needs_authorization' });
  assert.equal((await f.send('stripe_account')).statusCode, 403);
  assert.deepEqual(hits, ['https://api.stripe.com/v1/customers/cus_1']);
});
test('public reference search runs through the existing encyclopedia service', async () => {
  const f = fixture();
  f.deps.json = async url => {
    assert.equal(new URL(url).hostname, 'en.wikipedia.org'); assert.equal(new URL(url).searchParams.get('srsearch'), 'Toronto');
    return { status: 200, data: { query: { search: [{ title: 'Toronto', pageid: 123, snippet: 'In <b>Canada</b>' }] } } };
  };
  assert.equal((await f.send('reference_search', { query: 'customer@example.org' })).statusCode, 400);
  assert.equal((await f.send('reference_search', { query: 'Toronto' })).data.content.results[0].excerpt, 'In Canada');
});
test('explicit external analysis and vision select only free provider routes, with no automatic model calls', async () => {
  const f = fixture(), calls = [], optIn = { extra: { external: true } };
  f.deps.files = { getContext: async () => ({ parts: [{ type: 'image_url', image_url: { url: 'fixture' } }] }) };
  f.deps.provider = {
    async catalog(ctx) { assert.equal(ctx.catalogProvider, 'venice'); return []; },
    selectRoute({ routing }) { assert.deepEqual(routing, { mode: 'auto_free' }); return { model_id: 'fixture' }; },
    async streamTurn({ messages }) { calls.push(messages); return { assistant: { content: 'Blue' }, usage: { cost: 0 } }; }
  };
  const delegates = { tasks: [{ task: 'Suggest a colour.' }] }, vision = { file_id: id, question: 'Which colour?' };
  for (const [tool, args] of [['delegate_analysis', delegates], ['inspect_image', vision]]) {
    assert.equal((await f.send(tool, args)).statusCode, 403);
  }
  assert.equal(calls.length, 0);
  assert.equal((await f.send('delegate_analysis', delegates, optIn)).data.content.delegates[0].text, 'Blue');
  assert.equal((await f.send('inspect_image', vision, optIn)).data.content.text, 'Blue');
  assert.equal(calls.length, 2); assert.equal(calls[1][1].content[1].type, 'image_url');
});
test('external image opt-in rejects paid-only catalogues and never uses a fabricated hosted run for saved files', async () => {
  const f = fixture(), args = { prompt: 'A blue sign.' }, optIn = { extra: { external: true, thread_id: id } };
  f.deps.env = { ...env, VENICE_API_KEY: 'fixture-image-key' };
  const requests = [], files = [];
  let price = 0.01;
  f.deps.fetchImpl = async (url, options) => {
    requests.push(options.method);
    const model = { id: 'fixture-image', type: 'image', model_spec: { pricing: { generation: { usd: price, diem: price } },
      constraints: { promptCharacterLimit: 7500, widthHeightDivisor: 8, steps: { default: 8, max: 8 } } } };
    return Response.json(url.endsWith('?type=image') ? { data: [model] } : { images: ['iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWMI7VyKFTEMLQkAufNgwa30TwoAAAAASUVORK5CYII='] });
  };
  f.deps.files = { async createArtifact(file) { files.push(file); return { file: { id, mime: file.mime } }; } };
  assert.equal((await f.send('generate_image', args)).statusCode, 403);
  assert.deepEqual(requests, []);
  assert.equal((await f.send('generate_image', args, optIn)).data.content.request_sent, false);
  assert.deepEqual(requests, ['GET']);
  price = 0;
  const result = await f.send('generate_image', args, optIn);
  assert.deepEqual(result.data.artifact_ids, [id]); assert.equal(result.data.content.cost_usd, 0);
  assert.equal(files[0].threadId, id); assert.equal(files[0].runId, undefined);
  assert.deepEqual(requests, ['GET', 'GET', 'POST']);
});

test('local Work omits an enabled legacy provider outside the approved roster', async () => {
  const f=fixture();
  f.row.value.endpoint='https://records.example.org/private/data';
  assert.deepEqual((await f.send('list_connections')).data.content,[]);
  assert.equal((await f.send('find_connection_tools',{connection_id:id})).statusCode,403);
  assert.deepEqual(f.requests,[]);
});
