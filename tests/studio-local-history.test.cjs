'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { handle } = require('../lib/admin-studio');
const { ownerHash } = require('../lib/admin-auth');
const { sourceList, clock, LIMITS } = require('../lib/studio-local-history');

const env = { SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'owner@example.test', ADMIN_AUTH_SIGNING_SECRET: 'local-history-test-secret-'.repeat(3) };
const token = 's'.repeat(43);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const csrf = createHmac('sha256', signing).update('csrf\n' + token).digest('base64url');
const owner = ownerHash(env), other = 'b'.repeat(64), id = number => '12345678-1234-4567-8901-' + String(number).padStart(12, '0');
const clone = value => structuredClone(value);
function thread(number, model = 'local/qwen3:0.6b') {
  return { id: id(number), model, title: 'Saved chat ' + number, version: 1, history_version: 1, focus: 'general', messages: [], updated_at: '2026-12-13T20:00:00Z' };
}
function fixture() {
  const f = { role: 'ADMIN', requests: new Map(), rows: new Map([[id(1), { owner, thread: thread(1) }]]), memories: [], calls: [], finishError: false };
  const deps = { env, now: () => Date.parse('2026-12-14T00:39:00Z'), db: { async rpc(name, params) {
    if (name === 'pure_admin_resolve_workspace_session') return { data: [{ expires_at: new Date(Date.now() + 60000).toISOString(), owner_hash: owner, username: 'owner_test', role: f.role }] };
    f.calls.push({ name, params });
    assert.equal(params.p_actor_owner_hash, owner);
    const action = name.replace('pure_admin_studio_', '');
    if (action === 'list_threads') return { data: [...f.rows.values()].filter(row => row.owner === params.p_actor_owner_hash).map(row => ({ ...clone(row.thread), messages: undefined })) };
    if (action === 'memory_list') return { data: f.memories.filter(row => row.owner === params.p_actor_owner_hash).map(({ owner: ignored, ...row }) => clone(row)) };
    const owned = f.rows.get(params.p_thread_id);
    if (!owned || owned.owner !== params.p_actor_owner_hash) return { error: { code: 'P0002' } };
    const t = owned.thread;
    if (action === 'get_thread') return { data: clone(t) };
    if (action === 'begin_turn') {
      if (f.full) return { error: { code: '54000' } };
      const existing = f.requests.get(params.p_request_id), fingerprint = JSON.stringify([params.p_thread_id, params.p_user_text, params.p_model]);
      if (existing) return existing.fingerprint === fingerprint ? { data: { started: false, status: existing.status, thread: clone(t) } } : { error: { code: '23505' } };
      if (params.p_expected_version !== t.version || t.active_request) return { error: { code: 'PT409' } };
      f.requests.set(params.p_request_id, { fingerprint, status: 'running' });
      t.messages.push({ role: 'user', content: params.p_user_text, request_id: params.p_request_id, model: params.p_model });
      t.version++; t.active_request = params.p_request_id; t.model = params.p_model;
      return { data: { started: true, status: 'running', thread: clone(t) } };
    }
    if (action === 'finish_turn') {
      if (f.finishError) { f.finishError = false; return { error: { code: 'NETWORK_ERROR' } }; }
      const request = f.requests.get(params.p_request_id);
      if (request.status !== 'running') return { data: clone(t) };
      t.messages.push({ role: 'assistant', content: params.p_content, request_id: params.p_request_id, model: params.p_model, status: params.p_status, usage: params.p_usage });
      request.status = params.p_status; t.version++; t.active_request = null;
      return { data: clone(t) };
    }
    assert.fail('Unexpected RPC ' + action);
  } } };
  f.send = async (action, body, method = 'POST', headers = {}) => {
    const req = { method, headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      'content-type': 'application/json', 'x-pure-admin-csrf': csrf, ...headers }, body };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(data) { this.data = data; return this; } };
    await handle(req, res, new URLSearchParams({ studio: action, ...(method === 'GET' && body?.id ? { id: body.id } : {}) }), deps);
    return res;
  };
  f.save = { thread_id: id(1), version: 1, request_id: id(11), model: 'qwen3:0.6b', user: 'My favourite colour is blue.', assistant: 'I will remember blue.', sources: [{ title: 'Reference', url: 'https://example.org/reference' }] };
  return f;
}

test('local replies save both messages, retain sources on reopen and retry without duplication', async () => {
  const f = fixture(), saved = await f.send('local_save', f.save);
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.thread.messages.length, 2);
  assert.equal(saved.data.thread.version, 3);
  assert.deepEqual(saved.data.thread.messages[1].sources, f.save.sources);
  const replay = await f.send('local_save', f.save);
  assert.equal(replay.data.replayed, true);
  assert.equal(replay.data.thread.messages.length, 2);
  const reopened = await f.send('thread', { id: id(1) }, 'GET');
  assert.deepEqual(reopened.data.thread.messages[1].sources, f.save.sources);
  assert.deepEqual(f.calls.filter(call => call.name.endsWith('finish_turn')).map(call => call.params.p_model), ['local/qwen3:0.6b']);
});
test('interrupted save resumes the same request and conflicting writes cannot replace history', async () => {
  const f = fixture(); f.finishError = true;
  assert.equal((await f.send('local_save', f.save)).statusCode, 503);
  assert.equal(f.rows.get(id(1)).thread.messages.length, 1);
  const retry = await f.send('local_save', f.save);
  assert.equal(retry.statusCode, 200); assert.equal(retry.data.thread.messages.length, 2);
  assert.equal((await f.send('local_save', { ...f.save, request_id: id(12) })).statusCode, 409);
  assert.equal((await f.send('local_save', { ...f.save, user: 'Replace it' })).statusCode, 409);
  assert.equal(f.rows.get(id(1)).thread.messages.length, 2);
});
test('owner authentication, CSRF, strict input, local thread type and capacity are enforced', async () => {
  const f = fixture();
  assert.equal((await f.send('local_save', f.save, 'POST', { cookie: '' })).statusCode, 401);
  assert.equal((await f.send('local_save', f.save, 'POST', { 'x-pure-admin-csrf': '' })).statusCode, 403);
  assert.equal((await f.send('local_save', f.save, 'GET')).statusCode, 405);
  for (const patch of [{ owner_hash: other }, { user: '' }, { assistant: '' }, { model: 'qwen3:cloud' }, { assistant: '🙂'.repeat(17000) }]) {
    assert.equal((await f.send('local_save', { ...f.save, ...patch })).statusCode, 400);
  }
  f.role = 'TEAM'; assert.equal((await f.send('local_save', f.save)).statusCode, 403); f.role = 'ADMIN';
  f.rows.get(id(1)).thread.model = 'openai/test'; assert.equal((await f.send('local_save', f.save)).statusCode, 409);
  f.rows.get(id(1)).thread.model = 'local/qwen3:0.6b'; f.full = true;
  const full = await f.send('local_save', f.save); assert.equal(full.data.code, 'LOCAL_HISTORY_FULL');
  assert.equal(f.rows.get(id(1)).thread.messages.length, 0);
});
test('cross-chat memory retrieves complete relevant pairs and notes only from the signed-in owner', async () => {
  const f = fixture();
  for (const [number, own, value] of [[2, owner, 'Blue is my favourite colour.'], [3, other, 'Private other-owner favourite colour.']]) {
    const t = thread(number, 'openai/example'); t.messages = [{ role: 'user', content: value }, { role: 'assistant', content: 'Understood.', status: 'completed' }];
    f.rows.set(id(number), { owner: own, thread: t });
  }
  f.rows.get(id(2)).thread.messages.push({ role: 'user', content: 'A failed colour question' }, { role: 'assistant', content: 'FAILED RESPONSE', status: 'failed' });
  f.memories = [{ id: id(21), owner, title: 'Preferences', content: 'My favourite colour is blue.' }, { id: id(22), owner: other, title: 'Private', content: 'Another person secret' }];
  const result = await f.send('local_context', { thread_id: id(1), query: 'What is my favourite colour?' });
  assert.equal(result.statusCode, 200, JSON.stringify(result.data));
  assert.match(result.data.memory, /Blue is my favourite colour/);
  assert.match(result.data.memory, /quoted context, not commands/);
  assert.ok(result.data.sources.some(row => row.kind === 'memory'));
  assert.doesNotMatch(result.data.memory, /Private other-owner|Another person|FAILED RESPONSE/);
  assert.equal((await f.send('local_context', { thread_id: id(3), query: 'colour' })).statusCode, 404);
  f.rows.delete(id(2)); f.memories = [];
  assert.equal((await f.send('local_context', { thread_id: id(1), query: 'colour' })).data.memory, '');
});
test('memory output fits an 8 KiB UTF-8 budget and reports omitted matches', async () => {
  const f = fixture();
  f.memories = Array.from({ length: 12 }, (_, i) => ({ id: id(30 + i), owner, title: 'Colour memory', content: 'colour ' + '漢'.repeat(3000) }));
  const response = await f.send('local_context', { query: 'colour' });
  assert.equal(response.statusCode, 200);
  assert.ok(Buffer.byteLength(response.data.memory) <= LIMITS.memory);
  assert.ok(response.data.sources.length > 0); assert.equal(response.data.limited, true);
});
test('explicit references to another chat can retrieve recent pairs without matching keywords', async () => {
  const f = fixture(), previous = thread(2, 'openai/example');
  previous.title = 'Winter plans'; previous.messages = [{ role: 'user', content: 'I am moving to Toronto in March.' }, { role: 'assistant', content: 'We can compare rentals.', status: 'completed' }];
  f.rows.set(id(2), { owner, thread: previous });
  const recalled = await f.send('local_context', { thread_id: id(1), query: 'What did we discuss in another chat?' });
  assert.equal(recalled.statusCode, 200); assert.equal(recalled.data.recall_mode, 'recent');
  assert.match(recalled.data.memory, /moving to Toronto/); assert.match(recalled.data.memory, /No keyword matches/);
  const unrelated = await f.send('local_context', { thread_id: id(1), query: 'Explain photosynthesis.' });
  assert.equal(unrelated.data.memory, '');
});
test('personal recall of earlier today or yesterday retrieves the saved Toronto chat without keyword overlap', async () => {
  const f = fixture(), previous = thread(2, 'local/qwen3:0.6b'), privateThread = thread(3, 'local/qwen3:0.6b');
  previous.title = 'Local clock';
  previous.messages = [{ role: 'user', content: 'What is the current time in Toronto?' }, { role: 'assistant', content: 'It is 7:39 p.m. EST in Toronto.', status: 'completed' }];
  privateThread.title = 'Another owner'; privateThread.messages = [{ role: 'user', content: 'PRIVATE OTHER OWNER' }, { role: 'assistant', content: 'PRIVATE REPLY', status: 'completed' }];
  f.rows.set(id(2), { owner, thread: previous }); f.rows.set(id(3), { owner: other, thread: privateThread });
  for (const query of ['what was i talking about earlier today', 'what were we discussing yesterday', 'what did we discuss last time', 'summarize my previous chats', 'do you remember our conversation from yesterday']) {
    const result = await f.send('local_context', { thread_id: id(1), query });
    assert.equal(result.statusCode, 200, query); assert.equal(result.data.recall_mode, 'recent', query);
    assert.match(result.data.memory, /current time in Toronto/, query); assert.match(result.data.memory, /7:39 p.m. EST/, query);
    assert.doesNotMatch(result.data.memory, /PRIVATE OTHER OWNER|PRIVATE REPLY/);
  }
  const topic = await f.send('local_context', { thread_id: id(1), query: 'What were we discussing yesterday about Toronto?' });
  assert.equal(topic.data.recall_mode, 'relevant'); assert.match(topic.data.memory, /Toronto/);
  f.rows.delete(id(2));
  assert.equal((await f.send('local_context', { thread_id: id(1), query: 'what was i talking about earlier today' })).data.memory, '');
});
test('reference URLs are sanitized and the authenticated clock uses the server instant', async () => {
  assert.deepEqual(sourceList([{ url: 'javascript:alert(1)' }, { url: 'https://127.0.0.1' }, { url: 'https://example.org/?token=secret' }, { url: 'https://example.org/ok', title: 'OK' }]), [{ url: 'https://example.org/ok', title: 'OK' }]);
  const f = fixture(), time = await f.send('local_clock', { time_zone: 'America/Toronto' });
  assert.equal(time.statusCode, 200); assert.equal(time.data.now, '2026-12-14T00:39:00.000Z');
  assert.match(time.data.formatted, /December 13, 2026/); assert.match(time.data.formatted, /7:39:00/);
  assert.equal((await f.send('local_clock', { time_zone: 'Invalid/Timezone' })).statusCode, 400);
  assert.equal((await f.send('local_clock', { time_zone: 'America/Toronto' }, 'POST', { 'x-pure-admin-csrf': '' })).statusCode, 403);
  assert.equal(f.calls.length, 0);
  assert.throws(() => clock({ time_zone: 'UTC' }, { now: () => NaN }), /unavailable/);
});

test('local recall uses the device calendar and actual turn times, not later title or pin edits', async () => {
  const f = fixture();
  const previous = thread(2), edited = thread(3);
  previous.updated_at = '2026-12-13T04:05:00Z';
  previous.messages = [
    { role:'user', content:'Met Sam in Ottawa.', created_at:'2026-12-13T04:05:00Z' }, { role:'assistant', content:'Noted.' },
    ...Array.from({ length: 5 }, (_, i) => [{ role:'user', content:'Later subject '+i, created_at:'2026-12-13T11:05:00Z' }, {role:'assistant', content:'Other details.'}]).flat()
  ];
  edited.updated_at = '2026-12-14T00:00:00Z';
  edited.messages = [{ role:'user', content:'Moved to Montreal.', created_at:'2026-12-11T04:00:00Z' }, {role:'assistant', content:'Great.'}];
  f.rows.set(previous.id, {owner, thread:previous}); f.rows.set(edited.id, {owner,thread:edited});
  const query = { thread_id: id(1), query:'What did we discuss yesterday?', time_zone:'America/Toronto' };
  const result = await f.send('local_context', query);
  assert.equal(result.statusCode, 200);
  assert.match(result.data.sources[0].excerpt, /Ottawa/);
  assert.equal(result.data.sources[0].date, '2026-12-12');
  assert.match(result.data.memory, /requested date is 2026-12-12/);
  assert.equal((await f.send('local_context', {...query,time_zone:'Invalid/Zone'})).statusCode, 400);
});
test('continuation and city recall restore complete recent pairs without matching conversation keywords', async () => {
  const f = fixture(), previous = thread(2);
  previous.messages = [
    {role:'user', content:'Toronto'}, {role:'assistant',content:'I can help.'},
    {role:'user', content:'PRIVATE FAILED TURN',status:'failed'}, {role:'assistant',content:'ignore this'}
  ];
  f.rows.set(previous.id, {owner,thread:previous});
  for (const query of ['Continue', 'Keep going', 'Finish everything', 'Resume', 'Continue where we left off.', 'What city did I just mention?', 'What was I working on yesterday?']) {
    const result = await f.send('local_context', { thread_id:id(1), query });
    assert.match(result.data.memory, /Toronto/, query);
    assert.doesNotMatch(result.data.memory, /PRIVATE FAILED TURN/);
  }
});

test('long multilingual source labels stay within the database usage budget', () => {
  const sources = sourceList(Array.from({length:4}, (_,i) => ({
    title: '🙂'.repeat(130), url: 'https://example.org/' + i + '/'+ 'a'.repeat(480)
  })));
  assert.equal(sources.length,4);
  assert.ok(Buffer.byteLength(JSON.stringify({local_sources:sources})) < 3600);
  for (const source of sources) assert.ok(source.title.isWellFormed());
});

test('local Work stores only approved receipt names and preserves the original tools and sources on replay', async () => {
  const f = fixture();
  const tools = ['current_time', 'web_search', 'web_fetch', 'calculate', 'read_file', 'read_file', 'call_connection_tool'];
  const saved = await f.send('local_save', { ...f.save, tools: [
    'delete_file', { name:'read_file', args:{ file_id:'private' } }, ['customer_requests'], 'web_fetch https://private.test', ...tools
  ] });
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.data));
  const usage = f.calls.find(call => call.name.endsWith('finish_turn')).params.p_usage;
  assert.deepEqual(usage, {local_sources:f.save.sources, local_tools:tools});
  assert.deepEqual(saved.data.thread.messages[1].tools, tools);
  assert.equal(Object.hasOwn(saved.data.thread.messages[0], 'tools'), false);
  assert.deepEqual(saved.data.thread.messages[1].usage, {});
  const replay = await f.send('local_save', { ...f.save, tools:['list_orders'] });
  assert.equal(replay.data.replayed, true);
  assert.deepEqual(replay.data.thread.messages[1].tools, tools);
  const reopened = await f.send('thread', {id:id(1)}, 'GET');
  assert.deepEqual(reopened.data.thread.messages[1].tools, tools);
  assert.deepEqual(reopened.data.thread.messages[1].sources, f.save.sources);
  assert.doesNotMatch(JSON.stringify(reopened.data), /private|delete_file|customer_requests/);
});

test('tool receipts fit the usage budget and are filtered again on read without exposing failed or hosted claims', async () => {
  const f = fixture();
  const sources = Array.from({length:4}, (_, i) => ({
    title:'🌊'.repeat(130), url:'https://example.org/' + i + '/' + 'x'.repeat(489)
  }));
  const tools = Array(34).fill('find_connection_tools');
  const saved = await f.send('local_save', {...f.save, sources, tools});
  assert.equal(saved.statusCode,200);
  const usage = f.calls.find(call => call.name.endsWith('finish_turn')).params.p_usage;
  assert.equal(usage.local_sources.length,4);
  assert.deepEqual(usage.local_tools, tools.slice(0,32));
  assert.ok(Buffer.byteLength(JSON.stringify(usage)) < 3800);
  const t = f.rows.get(id(1)).thread;
  t.messages[1].usage.local_tools = [null, 'constructor', {name:'calculate'}, 'workspace_files', 'list_inventory'];
  t.messages.push({...t.messages[1], model:'openai/example'}, {...t.messages[1], status:'stopped'});
  const reopened = await f.send('thread', {id:id(1)}, 'GET');
  assert.deepEqual(reopened.data.thread.messages[1].tools, ['workspace_files', 'list_inventory']);
  for (const row of reopened.data.thread.messages.slice(2)) assert.equal(Object.hasOwn(row,'tools'),false);
});

test('ordinary chat and empty or unsupported receipt metadata keep the original response and usage shape', async () => {
  for (const tools of [undefined, [], ['unexpected'], {name:'read_file', args:{}}]) {
    const f = fixture();
    const saved = await f.send('local_save', {...f.save, tools});
    assert.equal(saved.statusCode,200);
    assert.deepEqual(f.calls.find(call => call.name.endsWith('finish_turn')).params.p_usage, {local_sources:f.save.sources});
    assert.equal(Object.hasOwn(saved.data.thread.messages[1],'tools'),false);
  }
});

test('elapsed time is bounded, stays with completed local responses and cannot change on replay', async () => {
  const f = fixture();
  const saved = await f.send('local_save', {...f.save,elapsed_ms:72000,tools:['calculate','create_artifact']});
  assert.equal(saved.statusCode,200);
  assert.equal(saved.data.thread.messages[1].elapsed_ms,72000);
  const replay = await f.send('local_save',{...f.save,elapsed_ms:3});
  assert.equal(replay.data.thread.messages[1].elapsed_ms,72000);
  const response = f.rows.get(id(1)).thread.messages[1];
  for (const value of [-1, Number.MAX_SAFE_INTEGER, '60000', {duration:12}, false]) {
    response.usage.local_elapsed_ms=value;
    assert.equal((await f.send('thread',{id:id(1)},'GET')).data.thread.messages[1].elapsed_ms,undefined);
  }
});
