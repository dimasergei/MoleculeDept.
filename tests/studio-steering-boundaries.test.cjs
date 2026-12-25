'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createHmac, createHash, randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const auth = require('../lib/admin-auth');
const agent = require('../lib/studio-agent');
const provider = require('../lib/studio-provider');
const nativeTools = require('../lib/studio-tools');
const venice = require('./helpers/studio-venice-fixture.cjs');
const { createStudioStore } = require('../lib/studio-store');

// Real PostgreSQL leases, authentication, checkpoints, tool loop and SSE parser.
// Only the external model and tool boundaries use synthetic fixtures.
const env = {
  SITE_URL: 'https://getpurelabs.com', ADMIN_AUTH_EMAIL: 'agent-owner@example.test',
  ADMIN_ORDERS_PASSWORD: 'synthetic-agent-owner-password-'.repeat(3),
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-agent-signing-secret-'.repeat(3),
  VENICE_API_KEY: 'synthetic-agent-venice-key'
};
const owner = auth.ownerHash(env), team = createHash('sha256').update('agent-team').digest('hex');
const actor = { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: owner, username: 'agent_owner', impersonating: null };
const token = 'r'.repeat(43), teamToken = 's'.repeat(43);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const sessionHash = value => createHmac('sha256', signing).update('session-v2\n' + value).digest('hex');
const csrf = value => createHmac('sha256', signing).update('csrf\n' + value).digest('base64url');
let pg, posts, fetches, generation, toolCalls, toolDefinitions, executeTool, prepareContext, models;
const db = {
  async rpc(name, args) {
    assert.match(name, /^pure_admin_[a-z_]+$/);
    const entries = Object.entries(args); entries.forEach(([key]) => assert.match(key, /^p_[a-z0-9_]+$/));
    try {
      const result = await pg.query(`select * from public.${name}(${entries.map(([key], index) => `${key} => $${index + 1}`).join(',')})`, entries.map(([key, value]) =>
        ['p_attachment_ids', 'p_connection_ids'].includes(key) ? '{' + value.join(',') + '}' : value && typeof value === 'object' ? JSON.stringify(value) : value));
      const rows = JSON.parse(JSON.stringify(result.rows));
      return { data: name.startsWith('pure_admin_studio_') ? rows[0]?.[name] : rows };
    } catch (caught) { return { error: { code: caught.code, message: caught.message } }; }
  }
};
const store = agent.storeFor(db, actor), publicStore = createStudioStore({ db, ownerHash: owner });
const registry = {
  list: async () => structuredClone(toolDefinitions),
  execute: async ctx => { toolCalls.push(ctx); return executeTool(ctx); },
  prepareContext: async ctx => prepareContext(ctx)
};
function model(id = 'fixture/free-a:free', pricing = { prompt: '0', completion: '0' }, changes = {}) {
  return { id, name: id, context_length: 131072, supported_parameters: ['max_tokens', 'tools', 'reasoning'],
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    top_provider: { max_completion_tokens: 8192 }, pricing, ...changes };
}
function tool(changes = {}) {
  return { id: 'fixture_read', name: 'fixture_read', description: 'Read a synthetic supplier record.', read_only: true, cost_kind: 'free',
    input_schema: { type: 'object', properties: { query: { type: 'string', maxLength: 1000 } }, required: ['query'], additionalProperties: false }, ...changes };
}
const callTool = (name = 'fixture_read', args = { query: 'lead time' }, id = 'call_fixture') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
function stream({ content = '', calls = [], reasoning, usage = { prompt_tokens: 10, completion_tokens: 5, cost: 0 }, done = true } = {}) {
  const delta = { ...(content ? { content } : {}), ...(calls.length ? { tool_calls: calls.map((call, index) => ({ index, ...call })) } : {}), ...(reasoning ? { reasoning_content: reasoning } : {}) };
  const { cost, ...tokenUsage } = usage || {};
  const frames = [{ id: 'fixture-generation', choices: [{ delta, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }] },
    { choices: [], usage: tokenUsage, ...(Object.hasOwn(usage || {}, 'cost') ? { cost: { usd: cost, diem: 0 } } : {}) }];
  return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + (done ? 'data: [DONE]\n\n' : ''), { headers: { 'content-type': 'text/event-stream' } });
}
async function fetchImpl(input, options = {}) {
  const url = new URL(input); assert.equal(url.origin, 'https://api.venice.ai');
  assert.equal(options.headers.Authorization, 'Bearer ' + env.VENICE_API_KEY); fetches.push(url.pathname);
  if (url.pathname === '/api/v1/api_keys/rate_limits') {
    assert.equal(options.method, 'GET');
    return Response.json(venice.limits());
  }
  if (url.pathname === '/api/v1/models') return new Response(JSON.stringify({ data: models.map(venice.model) }), { headers: { 'content-type': 'application/json' } });
  assert.equal(url.pathname, '/api/v1/chat/completions'); const payload = JSON.parse(options.body); posts.push(payload); return generation(payload, options);
}
const deps = () => ({ env, db, fetchImpl, toolRegistry: registry, cancelPollMs: 50 });

test.before(async () => {
  pg = new PGlite(); await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant execute on functions to anon,authenticated;');
  const directory = path.join(__dirname, '../supabase/migrations');
  for (const suffix of ['_pure_passwordless_admin_sessions.sql', '_pure_admin_password_setup.sql', '_pure_admin_team_accounts.sql', '_pure_admin_team_management.sql', '_pure_admin_studio.sql', '_pure_studio_workbench.sql', '_pure_studio_run_queue_fairness.sql', '_pure_studio_venice_provider.sql', '_pure_studio_optional_budget.sql', '_studio_no_model_call_cap.sql','_studio_steering.sql','_studio_pending_device_jobs.sql','_studio_receipt_wake_stop.sql','_studio_steering_wake.sql','_studio_http_conflict_codes.sql','_studio_steering_tool_boundaries.sql','_studio_light_task_reads.sql']) {
    const files = fs.readdirSync(directory).filter(file => file.endsWith(suffix)); assert.equal(files.length, 1, suffix); await pg.exec(fs.readFileSync(path.join(directory, files[0]), 'utf8'));
  }
});
test.beforeEach(async () => {
  await pg.exec('reset role; truncate pure_admin.accounts cascade; truncate pure_admin.studio_threads cascade;');
  await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'agent_owner','ADMIN',null),($2,'agent_team','TEAM','team@example.test')", [owner, team]);
  await pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour'),($3,$4,now()+interval '1 hour')", [sessionHash(token), owner, sessionHash(teamToken), team]);
  await pg.exec('set role service_role'); posts = []; fetches = []; toolCalls = []; models = [model()]; toolDefinitions = [tool()];
  generation = async () => stream({ content: 'The synthetic task is complete.' });
  executeTool = async () => ({ content: 'Supplier alpha lead time is seven days.' });
  prepareContext = async () => ({ context_text: 'Saved project instruction: compare the actual lead times.', attachment_parts: [] });
});
test.after(async () => { await pg?.close(); });
async function thread() {
  return (await pg.query('select public.pure_admin_studio_save_thread($1,null,null,$2,$3,$4,$5) result', [owner, 'Agent test', 'general', 'fixture/free-a:free', 'Use verified supplier records.'])).rows[0].result;
}
async function createConnection(value = {}) {
  const id = randomUUID(), record = await publicStore.recordPut({ namespace: 'connection', key: id, value: {
    name: 'Fixture connection', endpoint: 'https://tools.fixture.com/mcp', state: 'connected', allow_writes: true, cost_kind: 'free', tool_count: 3, ...value
  } });
  return { id, ...record };
}
async function start(changes = {}) {
  const t = changes.thread || await thread();
  return store.start({ p_thread_id: t.id, p_expected_thread_version: t.version, p_request_id: randomUUID(), p_mode: 'work', p_text: 'Compare supplier lead times.',
    p_attachment_ids: [], p_routing: provider.normalizeRouting({}), p_project_id: null, p_project_version: null, p_connection_ids: [], ...Object.fromEntries(Object.entries(changes).filter(([key]) => key !== 'thread')) });
}
async function slice(run, extra = {}) { return agent.executeSlice({ run_id: run.id, actor }, { ...deps(), ...extra }); }
async function steps(id) { return (await pg.query('select key as step_key,kind,name,status,request,result,reserved_usd,actual_usd from pure_admin.studio_run_steps where run_id=$1 order by created_at,key', [id])).rows; }
function request(action, body, options = {}) {
  const value = options.token === undefined ? token : options.token;
  return Object.assign(new EventEmitter(), { method: body === undefined ? 'GET' : 'POST', body, url: '/api/customer-config?' + new URLSearchParams({ studio: action, ...(options.query || {}) }),
    headers: { origin: env.SITE_URL, 'sec-fetch-site': 'same-origin', ...(value ? { cookie: '__Host-pure_admin=' + value } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-pure-admin-csrf': csrf(value || '') }), ...(options.headers || {}) } });
}
function response(onWrite) {
  return Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, chunks: [], headersSent: false, writableEnded: false, destroyed: false,
    status(value) { this.statusCode = value; return this; }, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, flushHeaders() { this.headersSent = true; },
    json(value) { this.body = value; this.headersSent = true; this.writableEnded = true; return this; }, write(value) { this.chunks.push(String(value)); onWrite?.(value, this); return true; }, end() { this.writableEnded = true; } });
}
async function http(action, body, options = {}) {
  const req = request(action, body, options), res = response((chunk, output) => options.onWrite?.(chunk, req, output));
  await agent.handle(req, res, new URL(req.url, env.SITE_URL).searchParams, deps()); return res;
}
function publicSafe(value) {
  const text = JSON.stringify(value);
  for (const secret of [env.VENICE_API_KEY, env.ADMIN_AUTH_SIGNING_SECRET, env.ADMIN_ORDERS_PASSWORD, owner, team, token, teamToken, 'private-reasoning-signature']) assert.ok(!text.includes(secret), 'No private credentials or continuation data in public output');
  assert.doesNotMatch(text, /"(?:owner_hash|session_hash|reasoning_details|reasoning_content|thought_signature|extra_content|lease_token)"/);
}

function capabilityManifest(payload) {
  const match = /\nCurrent run capabilities:\n([^\n]+)\n/.exec(payload.messages[0].content);
  assert.ok(match, 'Every provider request includes its current capability manifest');
  return JSON.parse(match[1]);
}

// The shared agent harness above uses real PostgreSQL; these cases exercise
// boundary races with synthetic model/tool responses and no external effects.
test.beforeEach(() => {
  toolDefinitions = ['fixture_one', 'fixture_two'].map(name => tool({ id: name, name, input_schema: { type: 'object', properties: {}, additionalProperties: false } }));
  executeTool = async ctx => ({ content: 'Saved synthetic receipt for ' + ctx.tool_id + '.' });
});
const boundaryCall = name => callTool(name, {}, 'call_' + name);
const batch = () => [boundaryCall('fixture_one'), boundaryCall('fixture_two')];
const steer = (run, text, requestId = randomUUID()) => store.steer({ p_run_id: run.id, p_request_id: requestId, p_text: text });
const queued = async run => (await pg.query('select request_id,instruction,applied from pure_admin.studio_steering where run_id=$1 order by received_at,request_id', [run.id])).rows;
function paired(messages) {
  for (let i = 0; i < messages.length; i++) if (messages[i].role === 'assistant' && messages[i].tool_calls?.length) {
    const expected = messages[i].tool_calls.map(value => value.id), received = [];
    for (let j = i + 1; messages[j]?.role === 'tool'; j++) received.push(messages[j].tool_call_id);
    assert.deepEqual(received.slice().sort(), expected.slice().sort(), 'Every retired or completed call needs exactly one paired result before the next user/model turn.');
  }
}
function boundaryStep(run, claim, index = 0) {
  const name = index ? 'fixture_two' : 'fixture_one';
  return { p_run_id: run.id, p_lease_token: claim.lease_token, p_lease_epoch: claim.lease_epoch, p_step_key: 'tool:0:' + index, p_kind: 'tool', p_name: name,
    p_request: { tool_id: name, args: {}, args_hash: createHash('sha256').update(JSON.stringify([name, {}])).digest('hex') }, p_effect_mode: 'read_only', p_reserve_usd: 0 };
}

test('steering received during the model retires its unstarted tools before any external effect', async () => {
  const original = 'Compare the synthetic supplier records.', instruction = 'Use the existing record and do not call either planned reader.';
  const { run } = await start({ p_text: original });
  generation = async payload => {
    if (posts.length === 1) { await steer(run, instruction); return stream({ content: 'I will inspect the two records.', calls: batch() }); }
    assert.equal(payload.messages.filter(value => value.content === original).length, 1);
    assert.equal(payload.messages.filter(value => value.content === instruction).length, 1); paired(payload.messages);
    return stream({ content: 'The original comparison continues with the updated direction.' });
  };
  const result = await slice(run), saved = await store.get(run.id);
  assert.equal(result.run.status, 'completed'); assert.equal(result.run.id, run.id); assert.equal(saved.run.text, original);
  assert.equal(toolCalls.length, 0); assert.equal((await steps(run.id)).filter(row => row.kind === 'tool').length, 0); assert.equal(Number(saved.run.spent_usd), 0);
  assert.equal(posts.length, 2); paired(saved.messages); assert.equal(saved.messages.filter(value => value.content === instruction).length, 1);
  const events = (await store.events(run.id)).events; assert.equal(events.filter(row => row.type === 'steer_applied').length, 1);
  assert.equal(events.filter(row => row.type === 'tool_started').length, 0); assert.equal((await queued(run))[0].applied, true);
});

test('steering after the first tool preserves its receipt and original objectives while skipping the second', async () => {
  const original = 'Read the first supplier fixture.\nVerify the second supplier fixture.\nCompare the supplier delivery dates.';
  const instruction = 'Keep the original comparison and use the retained first record before any further read.';
  const { run } = await start({ p_text: original });
  generation = async payload => {
    if (posts.length === 1) return stream({ calls: batch() });
    paired(payload.messages); assert.equal(payload.messages.filter(value => value.content === instruction).length, 1);
    return stream({ content: 'The retained first record is available; remaining objectives still need evidence.' });
  };
  executeTool = async ctx => { assert.equal(ctx.tool_id, 'fixture_one'); await steer(run, instruction); return { content: 'First supplier delivery: seven days.' }; };
  await slice(run); const saved = await store.get(run.id), recorded = (await steps(run.id)).filter(row => row.kind === 'tool');
  assert.deepEqual(toolCalls.map(value => value.tool_id), ['fixture_one']); assert.equal(recorded.length, 1); assert.equal(recorded[0].status, 'completed');
  assert.equal(recorded[0].result.content, 'First supplier delivery: seven days.'); assert.equal(saved.run.text, original);
  assert.deepEqual(saved.checkpoint.objectives.items.slice(0, 3).map(value => value.text), original.split('\n'));
  assert.equal(saved.checkpoint.objectives.items.filter(value => value.text === instruction).length, 1);
  assert.equal(saved.checkpoint.objectives.receipts['tool:0:0'].tool, 'fixture_one'); assert.equal(Object.keys(saved.checkpoint.objectives.receipts).length, 1);
  paired(saved.messages); assert.equal(saved.messages.filter(value => value.role === 'tool' && value.tool_call_id === 'call_fixture_one').length, 1);
});

test('a completed receipt wins over queued steering and is restored before unstarted calls are retired', async () => {
  const { run } = await start(), claim = await store.claim(run.id, randomUUID()), args = boundaryStep(run, claim);
  const begun = await store.begin(args); assert.equal(begun.execute, true);
  await store.finish({ p_run_id: run.id, p_lease_token: claim.lease_token, p_lease_epoch: claim.lease_epoch, p_step_key: args.p_step_key, p_state: 'completed', p_result: { content: 'Previously completed first supplier receipt.' }, p_actual_usd: 0 });
  await steer(run, 'Keep the saved receipt and skip the second reader.');
  const again = await store.begin(args); assert.equal(again.execute, false); assert.equal(again.step.status, 'completed'); assert.equal(again.steering_pending, undefined);
  await store.checkpoint({ p_run_id: run.id, p_lease_token: claim.lease_token, p_lease_epoch: claim.lease_epoch, p_state: 'waiting',
    p_checkpoint: { provider: provider.PROVIDER_ID, phase: 'tools', round: 1, call_index: 0, pending_calls: batch(), steering_boundary: 1, objectives: null },
    p_messages: [{ role: 'assistant', content: 'Original supplier plan.', tool_calls: batch() }], p_events: [] });
  generation = async payload => { paired(payload.messages); assert.ok(payload.messages.some(value => value.role === 'tool' && value.content === 'Previously completed first supplier receipt.')); return stream({ content: 'The retained receipt is sufficient.' }); };
  assert.equal((await slice(run)).run.status, 'completed'); assert.equal(toolCalls.length, 0); assert.equal(posts.length, 1);
  const saved = await store.get(run.id); paired(saved.messages); assert.equal((await steps(run.id)).filter(value => value.kind === 'tool').length, 1);
  assert.equal(saved.messages.filter(value => value.content === 'Previously completed first supplier receipt.').length, 1);
});

test('a pending external tool is polled to its receipt before steering retires the remaining batch', async () => {
  const { run } = await start(), job = randomUUID(); let complete = false;
  generation = async payload => { if (posts.length === 1) return stream({ calls: batch() }); paired(payload.messages); return stream({ content: 'The existing tool finished and the second reader was skipped.' }); };
  executeTool = async ctx => { assert.equal(ctx.tool_id, 'fixture_one'); return complete ? { content: 'The existing external operation completed.' } : { pending: true, job_id: job }; };
  assert.equal((await slice(run)).run.status, 'waiting'); await steer(run, 'Keep the operation already submitted; do not start the second reader.');
  assert.equal((await slice(run)).run.status, 'waiting'); assert.equal(posts.length, 1); assert.equal((await queued(run))[0].applied, false);
  assert.equal((await store.get(run.id)).checkpoint.pending_tool.job_id, job);
  complete = true; assert.equal((await slice(run)).run.status, 'completed');
  assert.equal(toolCalls.filter(value => !value.job_id).length, 1, 'Only the first attempt dispatches; later calls poll its saved job.');
  assert.equal(new Set(toolCalls.map(value => value.step_id)).size, 1); assert.equal(new Set(toolCalls.map(value => value.idempotency_key)).size, 1);
  assert.deepEqual(toolCalls.slice(1).map(value => value.job_id), [job, job]);
  assert.equal((await steps(run.id)).filter(value => value.kind === 'tool').length, 1); paired((await store.get(run.id)).messages);
});

test('queued steering cannot replay or erase an ambiguous submitted effect', async () => {
  const { run } = await start(); toolDefinitions[0] = { ...toolDefinitions[0], read_only: false, idempotent: false };
  generation = async () => stream({ calls: batch() }); executeTool = async () => { throw new Error('Synthetic connection lost after the external action accepted.'); };
  assert.equal((await slice(run)).run.status, 'waiting'); await steer(run, 'Continue the original task without repeating the submitted action.');
  const before = await steps(run.id), result = await slice(run), saved = await store.get(run.id);
  assert.equal(result.claimed, false); assert.equal(toolCalls.length, 1); assert.equal(posts.length, 1);
  assert.equal(before.find(value => value.kind === 'tool').result.outcome_unknown, true); assert.deepEqual(await steps(run.id), before);
  assert.equal((await queued(run))[0].applied, false); assert.equal(saved.checkpoint.reconciliation_required, true);
  assert.equal(saved.messages.filter(value => value.role === 'tool').length, 0, 'An unresolved action cannot acquire a fabricated skipped/completed result.');
});

for (const failRead of [false, true]) test('committed steering survives a lost transaction response and worker reclaim, follow-up read fails=' + failRead, async () => {
  const instruction = 'Use the retained context and skip both planned tools.', { run } = await start(); let lost = false, staleWrites = 0;
  generation = async payload => { if (posts.length === 1) { await steer(run, instruction); return stream({ calls: batch() }); } paired(payload.messages); assert.equal(payload.messages.filter(value => value.content === instruction).length, 1); return stream({ content: 'Reclaimed without replaying the retired tools.' }); };
  const interrupted = { ...store,
    get: async id => { if (lost && failRead) throw new provider.StudioError(503, 'STORAGE_UNAVAILABLE', 'Synthetic reconciliation read failed.', true); return store.get(id); },
    checkpoint: async args => {
      if (lost && (args.p_checkpoint.phase === 'tools' || args.p_checkpoint.pending_calls?.length)) staleWrites++;
      const saved = await store.checkpoint(args);
      if (!lost && args.steering && saved.extra?.length) { lost = true; throw new provider.StudioError(503, 'STORAGE_UNAVAILABLE', 'Synthetic checkpoint response lost after commit.', true); }
      return saved;
    }
  };
  await slice(run, { store: interrupted }); assert.equal(lost, true); assert.equal(staleWrites, 0); assert.equal(toolCalls.length, 0);
  const committed = await store.get(run.id); assert.equal(committed.checkpoint.phase, 'model'); assert.deepEqual(committed.checkpoint.pending_calls, []); paired(committed.messages);
  assert.equal(committed.messages.filter(value => value.content === instruction).length, 1);
  if (committed.run.status === 'running') await pg.query("update pure_admin.studio_runs set lease_expires_at=now()-interval '1 second' where id=$1", [run.id]);
  assert.equal((await slice(run)).run.status, 'completed'); assert.equal(toolCalls.length, 0); assert.equal(posts.length, 2);
  const restored = await store.get(run.id); paired(restored.messages); assert.equal(restored.messages.filter(value => value.content === instruction).length, 1);
  assert.equal((await store.events(run.id)).events.filter(value => value.type === 'steer_applied').length, 1);
});

test('the database fence catches steering queued after the worker check but before a new tool reservation', async () => {
  const { run } = await start(); let inserted = false, fence;
  generation = async payload => { if (posts.length === 1) return stream({ calls: [boundaryCall('fixture_one')] }); paired(payload.messages); return stream({ content: 'Replanned before dispatch.' }); };
  const racing = { ...store, begin: async args => {
    if (args.p_kind === 'tool' && !inserted) { inserted = true; await steer(run, 'Do not start the planned reader; use the existing context.'); fence = await store.begin(args); return fence; }
    return store.begin(args);
  } };
  assert.equal((await slice(run, { store: racing })).run.status, 'completed'); assert.equal(inserted, true);
  assert.equal(fence.execute, false); assert.equal(fence.steering_pending, true); assert.equal(fence.step, undefined);
  assert.equal(toolCalls.length, 0); assert.equal((await steps(run.id)).filter(value => value.kind === 'tool').length, 0); assert.equal(posts.length, 2);
  assert.equal((await store.get(run.id)).checkpoint.steering_boundary, 1);
});

