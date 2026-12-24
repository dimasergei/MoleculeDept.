'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHmac } = require('node:crypto');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const auth = require('../lib/admin-auth');
const api = require('../lib/studio-cloud-browser-api');
const { createStudioStore } = require('../lib/studio-store');

// Actual owner authentication and PostgreSQL leases/checkpoints. Only the
// external browser service is replaced; it cannot fabricate a persisted run.
const env = {
  SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'browser-owner@example.test',
  ADMIN_ORDERS_PASSWORD: 'synthetic-browser-password-'.repeat(3),
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-browser-signing-secret-'.repeat(3)
};
const owner = auth.ownerHash(env), token = 'b'.repeat(43), teamToken = 't'.repeat(43);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const sessionHash = value => createHmac('sha256', signing).update('session-v2\n' + value).digest('hex');
const csrf = value => createHmac('sha256', signing).update('csrf\n' + value).digest('base64url');
let f, db, calls, service;
test.before(async () => {
  f = await fixture({ actorOwnerHash: owner });
  db = { ...f.db, async rpc(name, args) {
    if (name.startsWith('pure_admin_studio_')) return f.db.rpc(name, args);
    assert.equal(name, 'pure_admin_resolve_workspace_session');
    const result = await f.pg.query('select * from public.pure_admin_resolve_workspace_session($1)', [args.p_session_hash]);
    return { data: JSON.parse(JSON.stringify(result.rows)) };
  } };
});
test.beforeEach(async () => {
  await f.reset();
  await f.pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour'),($3,$4,now()+interval '1 hour')", [sessionHash(token), owner, sessionHash(teamToken), f.team]);
  calls = [];
  service = Object.fromEntries(['status','frame','handoff','humanInput','resume','close'].map(name => [name, async args => {
    calls.push({ name, args }); return { session: null };
  }]));
});
test.after(async () => { await f?.pg.close(); });

function request(action, body, options = {}) {
  const value = options.token === undefined ? token : options.token;
  return { method: options.method || (body === undefined ? 'GET' : 'POST'), body,
    headers: { origin: env.SITE_URL, 'sec-fetch-site': 'same-origin',
      ...(value ? { cookie: '__Host-pure_admin=' + value } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-pure-admin-csrf': csrf(value || '') }), ...options.headers },
    url: '/api/customer-config?' + new URLSearchParams({ studio: action, ...options.query }) };
}
async function http(action, body, options = {}) {
  const req = request(action, body, options), res = { statusCode: 200, headers: {},
    status(value) { this.statusCode = value; return this; }, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, json(value) { this.body = value; return this; } };
  await api.handle(req, res, new URL(req.url, env.SITE_URL).searchParams, { env, db, cloudBrowser: service, ...options.deps });
  return res;
}
async function pendingBrowser(changes = {}) {
  const thread = await f.thread(), started = await f.store.startRun({ threadId: thread.id, expectedThreadVersion: thread.version, requestId: randomUUID(), text: 'Inspect this synthetic website.', routing: { mode: 'auto_free', provider: 'venice' } });
  const run = started.run, claim = await f.store.claimRun({ runId: run.id, workerId: randomUUID() });
  const lease = { runId: run.id, leaseToken: claim.lease_token, leaseEpoch: claim.lease_epoch };
  const begun = await f.store.beginStep({ ...lease, stepKey: 'tool:0:0', kind: 'tool', name: 'browser_action', request: { operation: 'browser_handoff', args: {} }, effectMode: 'idempotent' });
  const checkpoint = { provider: 'venice', phase: 'tools', round: 1, call_index: 0, browser_wait: true,
    pending_tool: { kind: 'browser', step_key: 'tool:0:0', tool_id: 'browser_action', args: { operation: 'browser_handoff', args: {} }, idempotency_key: begun.step.idempotency_key }, ...changes };
  await f.store.checkpointRun({ ...lease, state: 'waiting', checkpoint });
  return { run, thread, step: begun.step, checkpoint, session: { id: randomUUID(), thread_id: thread.id, run_id: run.id, state: 'active' } };
}
async function persistedStep(runId) {
  return (await f.pg.query('select id,key,status,idempotency_key from pure_admin.studio_run_steps where run_id=$1', [runId])).rows;
}

test('browser controls require the real owner session and CSRF verification', async () => {
  const thread = await f.thread(), body = { thread_id: thread.id };
  assert.equal((await http('browser_resume', body, { token: null })).statusCode, 401);
  assert.equal((await http('browser_resume', body, { token: teamToken })).statusCode, 403);
  assert.equal((await http('browser_resume', body, { headers: { 'x-pure-admin-csrf': 'wrong' } })).statusCode, 403);
  assert.equal((await http('browser_resume', body, { headers: { origin: 'https://other.example.test' } })).statusCode, 403);
  assert.equal((await http('browser_status', undefined, { token: null, query: body, headers: { 'x-admin-password': env.ADMIN_ORDERS_PASSWORD } })).statusCode, 403);
  for (const actor of [
    { ...f.actor, owner_hash: f.other }, { ...f.actor, role: 'TEAM' },
    { ...f.actor, actor_role: 'TEAM' }, { ...f.actor, impersonating: { account_id: randomUUID() } }
  ]) assert.equal((await http('browser_status', undefined, { query: body, deps: { actor } })).statusCode, 403);
  assert.deepEqual(calls, []);
});

test('browser routes reject wrong methods, malformed bodies and unsupported fields before the service', async () => {
  const thread = await f.thread(), body = { thread_id: thread.id };
  assert.equal((await http('browser_status', body)).statusCode, 405);
  assert.equal((await http('browser_resume', undefined, { query: body })).statusCode, 405);
  assert.equal((await http('browser_unknown', body)).statusCode, 404);
  assert.equal((await http('browser_resume', body, { headers: { 'content-type': 'text/plain' } })).statusCode, 415);
  for (const malformed of ['{', 'null', '[]', { ...body, approved: true }, { thread_id: 'wrong' }]) assert.equal((await http('browser_resume', malformed)).statusCode, 400);
  assert.equal((await http('browser_input', { ...body, operation: 'browser_fill', args: [], request_id: randomUUID() })).statusCode, 400);
  assert.equal((await http('browser_input', { ...body, operation: 'browser_fill', args: {}, request_id: 'wrong' })).statusCode, 400);
  assert.equal((await http('browser_input', { ...body, operation: 'browser_fill', args: { text: 'a'.repeat(21000) }, request_id: randomUUID() })).statusCode, 413);
  assert.equal((await http('browser_status', undefined, { query: { ...body, approved: 'true' } })).statusCode, 400);
  assert.deepEqual(calls, []);
});

test('read views are private and manual input goes directly to the browser, outside conversation history', async () => {
  const thread = await f.thread(), query = { thread_id: thread.id.toUpperCase() };
  const status = await http('browser_status', undefined, { query });
  assert.equal(status.statusCode, 200);
  assert.equal(status.headers['cache-control'], 'private, no-store'); assert.equal(status.headers['referrer-policy'], 'no-referrer');
  assert.equal(status.headers['x-content-type-options'], 'nosniff'); assert.equal(status.headers.vary, 'Cookie');
  assert.equal((await http('browser_frame', undefined, { query })).statusCode, 200);
  assert.equal((await http('browser_takeover', { thread_id: thread.id })).statusCode, 200);
  const input = { thread_id: thread.id, operation: 'browser_fill', args: { ref: 'e1', text: 'synthetic-private-owner-input' }, request_id: randomUUID() };
  assert.equal((await http('browser_input', input)).statusCode, 200);
  assert.deepEqual(calls, [
    { name: 'status', args: { thread_id: thread.id } }, { name: 'frame', args: { thread_id: thread.id } },
    { name: 'handoff', args: { thread_id: thread.id } }, { name: 'humanInput', args: input }
  ]);
  assert.equal((await f.pg.query('select count(*)::int count from pure_admin.studio_messages where thread_id=$1', [thread.id])).rows[0].count, 0);
});

test('resume makes the same started browser step runnable without replay or changing its receipt key', async () => {
  const value = await pendingBrowser(), before = await persistedStep(value.run.id);
  service.resume = async args => { calls.push({ name: 'resume', args }); return { session: value.session, snapshot: { text: 'Returned control.' } }; };
  const result = await http('browser_resume', { thread_id: value.thread.id });
  assert.equal(result.statusCode, 200, JSON.stringify(result.body)); assert.equal(result.body.queued, true);
  const saved = await f.store.getRun({ runId: value.run.id });
  assert.equal(saved.run.status, 'waiting', 'An unresolved ledger step stays in the resumable waiting state');
  assert.equal(saved.checkpoint.browser_wait, undefined);
  assert.deepEqual(saved.checkpoint.pending_tool, value.checkpoint.pending_tool);
  assert.deepEqual(await persistedStep(value.run.id), before);
  assert.equal((await f.store.listRuns({ runnable: true })).filter(run => run.id === value.run.id).length, 1);
  const events = (await f.store.listEvents({ runId: value.run.id })).events;
  assert.equal(events.filter(event => event.payload.reason === 'execution_window').length, 1);
  assert.equal(await api.wakeBrowserRun(value.session, f.store), false, 'A repeated wake cannot append another resume or reacquire a released pause');
});

test('resume never wakes another conversation, a confirmation, a non-browser step, or a terminal run', async () => {
  const other = await pendingBrowser(), requested = await f.thread();
  service.resume = async () => ({ session: other.session });
  const wrong = await http('browser_resume', { thread_id: requested.id });
  assert.equal(wrong.body.queued, false); assert.equal((await f.store.getRun({ runId: other.run.id })).checkpoint.browser_wait, true);
  assert.equal(await api.wakeBrowserRun({ ...other.session, thread_id: requested.id }, f.store), false);
  for (const changes of [
    { pending_approval: { kind: 'browser', step_key: 'tool:0:0' } },
    { pending_tool: { kind: 'provider', step_key: 'tool:0:0' } }
  ]) {
    const value = await pendingBrowser(changes);
    assert.equal(await api.wakeBrowserRun(value.session, f.store), false);
    assert.equal((await f.store.getRun({ runId: value.run.id })).run.status, 'waiting');
  }
  const cancelled = await pendingBrowser();
  await f.store.cancelRun({ runId: cancelled.run.id, requestId: randomUUID() });
  assert.equal(await api.wakeBrowserRun(cancelled.session, f.store), false);
  assert.equal((await f.store.getRun({ runId: cancelled.run.id })).run.status, 'cancelled');
  const foreign = createStudioStore({ db, ownerHash: f.other });
  await assert.rejects(api.wakeBrowserRun(other.session, foreign), error => error.code === 'NOT_FOUND');
});

test('a live worker lease prevents resume from overwriting its current checkpoint', async () => {
  const value = await pendingBrowser(), claim = await f.store.claimRun({ runId: value.run.id, workerId: randomUUID() });
  assert.equal(claim.claimed, true);
  assert.equal(await api.wakeBrowserRun(value.session, f.store), false);
  const saved = await f.store.getRun({ runId: value.run.id });
  assert.equal(saved.run.status, 'running'); assert.equal(saved.checkpoint.browser_wait, true);
});

test('closing the browser cancels only its matching task and releases the browser after cancellation', async () => {
  const value = await pendingBrowser();
  service.status = async () => ({ session: value.session });
  service.close = async args => {
    assert.equal((await f.store.getRun({ runId: value.run.id })).run.status, 'cancelled');
    calls.push({ name: 'close', args }); return { closed: true };
  };
  const closed = await http('browser_close', { thread_id: value.thread.id });
  assert.equal(closed.statusCode, 200);
  assert.deepEqual(calls, [{ name: 'close', args: { thread_id: value.thread.id, run_id: value.run.id, reason: 'owner_closed' } }]);
  const other = await pendingBrowser(), thread = await f.thread();
  service.status = async () => ({ session: other.session });
  service.close = async () => ({ closed: true });
  assert.equal((await http('browser_close', { thread_id: thread.id })).statusCode, 200);
  assert.equal((await f.store.getRun({ runId: other.run.id })).run.status, 'waiting');
});

test('unexpected browser errors cannot expose credentials or raw upstream diagnostics', async () => {
  const thread = await f.thread();
  service.status = async () => { throw new Error('Synthetic provider key must stay private: ' + env.ADMIN_AUTH_SIGNING_SECRET); };
  const result = await http('browser_status', undefined, { query: { thread_id: thread.id } });
  assert.equal(result.statusCode, 503); assert.equal(result.body.code, 'BROWSER_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(result.body), /Synthetic provider key|synthetic-browser-signing/);
});
