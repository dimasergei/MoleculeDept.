'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { ownerHash } = require('../lib/admin-auth');
const { handle } = require('../lib/admin-studio');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');

const env = {
  SITE_URL: 'https://getpurelabs.com', ADMIN_AUTH_EMAIL: 'owner@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'auto-fixture-signing-'.repeat(3), ADMIN_ORDERS_PASSWORD: 'legacy-fixture-'.repeat(3),
  STUDIO_FREE_GROQ_API_KEY: 'fixture-groq', STUDIO_FREE_MALIBU_API_KEY: 'fixture-malibu',
  STUDIO_FREE_INFERWAY_API_KEY: 'fixture-inferway', VENICE_API_KEY: 'fixture-venice', OPENAI_API_KEY: 'fixture-openai'
};
const token = 'p'.repeat(43), owner = ownerHash(env);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const mac = (label, encoding) => createHmac('sha256', signing).update(label + '\n' + token).digest(encoding);

// Use the real owner session, run ledger and SSE endpoint. Only provider HTTP
// and the available tool definitions are synthetic.
async function studio(t, fetchImpl) {
  const f = await fixture({ actorOwnerHash: owner });
  t.after(() => f.pg.close());
  await f.pg.exec('reset role');
  for (const file of ['20261129103949_pure_studio_optional_budget.sql', '20261129235000_studio_no_model_call_cap.sql',
    '20261130054340_studio_steering_wake.sql', '20261130111635_studio_http_conflict_codes.sql', '20261202022251_studio_steering_tool_boundaries.sql']) {
    await f.pg.exec(readFileSync(join(__dirname, '../supabase/migrations', file), 'utf8'));
  }
  await f.pg.query("insert into pure_admin.sessions (session_hash,owner_hash,expires_at) values ($1,$2,now()+interval '1 hour')",
    [mac('session-v2', 'hex'), owner]);
  await f.pg.exec('set role service_role');
  const db = { async rpc(name, args) {
    if (name !== 'pure_admin_resolve_workspace_session') return f.db.rpc(name, args);
    return { data: (await f.pg.query('select * from public.pure_admin_resolve_workspace_session($1)', [args.p_session_hash])).rows };
  } };
  const toolRegistry = {
    prepareContext() { throw Error('Free must skip private workspace context'); },
    list: async () => ['calculate', 'list_orders', 'schedule_task'].map(name => ({
      id: name, name, description: name, read_only: true, cost_kind: 'free', input_schema: { type: 'object', properties: {} }
    }))
  };
  return async (action, body) => {
    const req = { method: body === undefined ? 'GET' : 'POST', url: '/api/customer-config?studio=' + action, body,
      headers: { cookie: '__Host-pure_admin=' + token, origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
        'content-type': 'application/json', 'x-pure-admin-csrf': mac('csrf', 'base64url') } };
    const res = { chunks: [], headers: {}, setHeader(key, val) { this.headers[key] = val; },
      status(code) { this.code = code; return this; }, json(data) { this.body = data; }, flushHeaders() { this.headersSent = true; },
      write(chunk) { this.chunks.push(String(chunk)); return true; }, end() { this.writableEnded = true; } };
    await handle(req, res, null, { db, env, fetchImpl, toolRegistry });
    assert.equal(res.code, 200, JSON.stringify(res.body));
    const output = res.body ?? res.chunks.join('').split('\n').filter(x => x.startsWith('data: ')).map(x => JSON.parse(x.slice(6)));
    assert.doesNotMatch(JSON.stringify(output), /fixture-(groq|malibu|inferway|openai|venice)|PRIVATE_PROVIDER_DETAIL/);
    return output;
  };
}

const newThread = async (api, model) => (await api('thread_save', { thread_id: null, version: null,
  title: 'Free Auto', focus: 'general', context: 'PRIVATE_THREAD_CONTEXT', model })).thread;
const start = (thread, text, mode = 'chat') => ({ request_id: randomUUID(), thread_id: thread.id, thread_version: thread.version,
  mode, message: { text, attachment_ids: [] }, routing: { mode: 'fixed_free', model_id: thread.model },
  project_id: randomUUID(), project_version: 1, enabled_connection_ids: [randomUUID()] });
const routes = events => events.filter(e => e.type === 'route_selected').map(e => e.payload.model_id);

async function verifyRun(api, body, expected) {
  const events = await api('run_start', body);
  assert.equal(events.at(-1)?.type, 'run_completed', JSON.stringify(events.at(-1)));
  assert.deepEqual(routes(events), expected);
  const { run, events: stored } = await api('run&id=' + events[0].run_id);
  assert.deepEqual(routes(stored), expected);
  assert.equal(run.status, 'completed');
  assert.deepEqual(run.routing, { ...body.routing, allow_paid: false, budget_usd: 0 });
  assert.equal(run.selected_model, expected.at(-1));
  assert.deepEqual(run.connection_ids, []);
  assert.equal(run.project_id, null);
  for (const name of ['spent_usd', 'reserved_usd', 'budget_usd']) assert.equal(run[name], 0, name);
  const { thread } = await api('thread&id=' + body.thread_id);
  assert.equal(thread.model, body.routing.model_id);
  assert.equal(thread.messages.at(-1).model, run.selected_model);
  assert.equal(thread.messages.at(-1).content, 'OK');
  return { thread, events };
}

test('Free Auto selects for code, switches hosts on a Standard 429 and replays without another dispatch', async t => {
  const posts = [], lookups = [];
  const api = await studio(t, async (url, options) => {
    if (options.method === 'GET') {
      lookups.push({ url, authorization: options.headers.Authorization });
      return Response.json({ data: url === 'https://api.malibu.tech/v1/models'
        ? [{ id: 'qwen3-8b', owned_by: 'macprovider', available: true, provider_count: 1 }] : [] });
    }
    const body = JSON.parse(options.body);
    posts.push({ url, authorization: options.headers.Authorization, body });
    if (body.model === 'openai/gpt-oss-20b') return Response.json({ error: { message: 'PRIVATE_PROVIDER_DETAIL' } },
      { status: 429, headers: { 'retry-after': '60' } });
    const frame = { model: body.model, choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { cost: 0 } };
    return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const coding = start(await newThread(api, 'free/auto/all'), 'Refactor this JavaScript code.');
  await verifyRun(api, coding, ['free/groq/qwen/qwen3.8-27b']);
  const body = start(await newThread(api, 'free/auto/standard'), 'Reply only OK');
  const groq = 'free/groq/openai/gpt-oss-20b', malibu = 'free/malibu/qwen3-8b';
  const { thread, events } = await verifyRun(api, body, [groq, malibu]);
  assert.ok(events.some(e => e.type === 'waiting' && e.payload.reason === 'trying_another_free_model' && !e.payload.retryable));
  assert.deepEqual(await api('run_start', body), events);
  assert.equal(posts.length, 3);
  const next = start(thread, 'Second message');
  await verifyRun(api, next, [malibu]);
  assert.equal((await api('thread&id=' + coding.thread_id)).thread.model, 'free/auto/all');
  const mac = ['https://api.malibu.tech/v1/chat/completions', 'Bearer fixture-malibu', 'qwen3-8b'];
  assert.deepEqual(posts.map(p => [p.url, p.authorization, p.body.model]), [
    ['https://api.groq.com/openai/v1/chat/completions', 'Bearer fixture-groq', 'qwen/qwen3.8-27b'],
    ['https://api.groq.com/openai/v1/chat/completions', 'Bearer fixture-groq', 'openai/gpt-oss-20b'], mac, mac
  ]);
  const prompts = [coding, body, body, next];
  for (const [index, { body: payload }] of posts.entries()) {
    assert.deepEqual(payload.messages, [{ role: 'user', content: prompts[index].message.text }]);
    assert.equal(payload.tools, undefined);
  }
  assert.ok(lookups.every(row => !row.authorization && !/openai\.com|venice\.ai/.test(row.url)));
  assert.doesNotMatch(JSON.stringify(posts.map(p => p.body)), /fixture-|PRIVATE_THREAD_CONTEXT/);
});

test('Modified Free Auto Work chooses a tool-capable host while keeping workspace data and connected tools private', async t => {
  const posts = [];
  const api = await studio(t, async (url, options) => {
    if (options.method === 'GET') return Response.json({ data: [] });
    const body = JSON.parse(options.body);
    posts.push({ url, authorization: options.headers.Authorization, body });
    return Response.json({ model: body.model, choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] });
  });
  const body = start(await newThread(api, 'free/auto/modified'), 'Calculate a total.', 'work');
  await verifyRun(api, body, ['free/inferway/qwen/qwen4-35b-a3b-uncensored']);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'https://api.inferway.ai/v1/chat/completions');
  assert.equal(posts[0].authorization, 'Bearer fixture-inferway');
  assert.equal(posts[0].body.model, 'qwen/qwen4-35b-a3b-uncensored');
  assert.deepEqual(posts[0].body.tools.map(t => t.function.name), ['calculate']);
  assert.doesNotMatch(JSON.stringify(posts[0].body), /PRIVATE_THREAD_CONTEXT|fixture-|list_orders|schedule_task/);
});
