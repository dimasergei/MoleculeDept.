'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { createHmac, createHash, randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const auth = require('../lib/admin-auth');
const agent = require('../lib/studio-agent');
const provider = require('../lib/studio-provider');
const nativeTools = require('../lib/studio-tools');
const devices = require('../lib/studio-devices');
const scheduler = require('../lib/studio-scheduler');
const autopilot = require('../lib/studio-autopilot');
const actionReview = require('../lib/studio-action-review');
const venice = require('./helpers/studio-venice-fixture.cjs');
const { createStudioStore } = require('../lib/studio-store');
const companion = require('../companion/companion.cjs');

// The owner's approval card for a command or a write on one of their computers, from the model's request to the job
// the computer receives. The task loop, the tool registry, the device queue and the database are the real ones. Only
// the model and the computer are stand-ins: the computer here answers previews and jobs the way the companion does.
const env = {
  SITE_URL: 'https://www.moleculedept.com', ADMIN_AUTH_EMAIL: 'approval-owner@example.test',
  ADMIN_ORDERS_PASSWORD: 'synthetic-approval-owner-password-'.repeat(3),
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-approval-signing-secret-'.repeat(3),
  VENICE_API_KEY: 'synthetic-approval-venice-key', STUDIO_WORKER_SECRET: 'w'.repeat(43),
};
const owner = auth.ownerHash(env);
const actor = { method: 'session', role: 'ADMIN', actor_role: 'ADMIN', owner_hash: owner, username: 'approval_owner', impersonating: null };
const token = 'r'.repeat(43);
const signing = createHmac('sha256', env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
const sessionHash = value => createHmac('sha256', signing).update('session-v2\n' + value).digest('hex');
const csrf = value => createHmac('sha256', signing).update('csrf\n' + value).digest('base64url');
const sha = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let pg, posts, generation;
const db = {
  async rpc(name, args) {
    assert.match(name, /^pure_admin_[a-z_]+$/);
    const entries = Object.entries(args);
    try {
      const result = await pg.query(`select * from public.${name}(${entries.map(([key], index) => `${key} => $${index + 1}`).join(',')})`, entries.map(([key, value]) =>
        ['p_attachment_ids', 'p_connection_ids'].includes(key) ? '{' + value.join(',') + '}' : value && typeof value === 'object' ? JSON.stringify(value) : value));
      const rows = JSON.parse(JSON.stringify(result.rows));
      return { data: name.startsWith('pure_admin_studio_') ? rows[0]?.[name] : rows };
    } catch (caught) { return { error: { code: caught.code, message: caught.message } }; }
  }
};
// A poll answers at once here instead of holding the connection open for a job, as the real endpoint does.
const store = agent.storeFor(db, actor), records = createStudioStore({ db, ownerHash: owner }), d = { db, env, actor, pollHoldMs: 0 };
const callTool = (args, id = 'call_' + randomUUID().slice(0, 8)) => ({ id, type: 'function', function: { name: 'computer_action', arguments: JSON.stringify(args) } });
function stream({ content = '', calls = [] } = {}) {
  const delta = { ...(content ? { content } : {}), ...(calls.length ? { tool_calls: calls.map((call, index) => ({ index, ...call })) } : {}) };
  const frames = [{ id: 'fixture-generation', choices: [{ delta, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, cost: { usd: 0, diem: 0 } }];
  return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}
async function fetchImpl(input, options = {}) {
  const url = new URL(input); assert.equal(url.origin, 'https://api.venice.ai');
  if (url.pathname === '/api/v1/api_keys/rate_limits') return Response.json(venice.limits());
  if (url.pathname === '/api/v1/models') return new Response(JSON.stringify({ data: [venice.model({ id: 'fixture/free-a:free', name: 'fixture', context_length: 131072, supported_parameters: ['max_tokens', 'tools', 'reasoning'],
    architecture: { input_modalities: ['text'], output_modalities: ['text'] }, top_provider: { max_completion_tokens: 8192 }, pricing: { prompt: '0', completion: '0' } })] }), { headers: { 'content-type': 'application/json' } });
  assert.equal(url.pathname, '/api/v1/chat/completions'); const payload = JSON.parse(options.body); posts.push(payload); return generation(payload);
}
const deps = (extra = {}) => ({ env, db, fetchImpl, toolRegistry: nativeTools, cancelPollMs: 50, retryDelayMs: 1, logFailure: () => {}, ...extra });

test.before(async () => {
  pg = new PGlite(); await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant execute on functions to anon,authenticated;');
  const directory = path.join(__dirname, '../supabase/migrations'), wanted = ['_pure_passwordless_admin_sessions.sql', '_pure_admin_password_setup.sql', '_pure_admin_team_accounts.sql', '_pure_admin_team_management.sql',
    '_pure_admin_studio.sql', '_pure_studio_workbench.sql', '_pure_studio_run_queue_fairness.sql', '_pure_studio_venice_provider.sql', '_pure_studio_optional_budget.sql', '_studio_no_model_call_cap.sql', '_studio_steering.sql',
    '_studio_pending_device_jobs.sql', '_studio_receipt_wake_stop.sql', '_studio_steering_wake.sql', '_studio_http_conflict_codes.sql', '_studio_steering_tool_boundaries.sql', '_studio_light_task_reads.sql',
    '_studio_suite_device_claim.sql', '_studio_suite_control_claim.sql', '_studio_remove_computer_job_record_cap.sql', '_studio_harness_device_claim.sql'];
  // In the order they were written: a later file redefines what an earlier one created.
  const files = fs.readdirSync(directory).filter(file => wanted.some(suffix => file.endsWith(suffix))).sort();
  assert.equal(files.length, wanted.length);
  for (const file of files) await pg.exec(fs.readFileSync(path.join(directory, file), 'utf8'));
});
test.beforeEach(async () => {
  await pg.exec('reset role; truncate pure_admin.accounts cascade; truncate pure_admin.studio_threads cascade; truncate pure_admin.studio_records cascade;');
  await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'approval_owner','ADMIN',null)", [owner]);
  await pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour')", [sessionHash(token), owner]);
  await pg.exec('set role service_role'); posts = [];
  generation = async () => stream({ content: 'Done.' });
});
test.after(async () => { await pg?.close(); });

async function start(text = 'Do the synthetic computer work.', thread) {
  const t = thread || (await pg.query('select public.pure_admin_studio_save_thread($1,null,null,$2,$3,$4,$5) result', [owner, 'Approval test', 'general', 'fixture/free-a:free', ''])).rows[0].result;
  const fresh = thread ? (await pg.query('select version from pure_admin.studio_threads where id=$1', [t.id])).rows[0] : t;
  const started = await store.start({ p_thread_id: t.id, p_expected_thread_version: fresh.version, p_request_id: randomUUID(), p_mode: 'work', p_text: text,
    p_attachment_ids: [], p_routing: provider.normalizeRouting({}), p_project_id: null, p_project_version: null, p_connection_ids: [] });
  return { ...started, thread: t };
}
const slice = (run, extra = {}) => agent.executeSlice({ run_id: run.id, actor }, deps(extra));
const events = async (id, type) => (await store.events(id)).events.filter(row => row.type === type).map(row => row.payload);
const card = async id => (await store.get(id)).checkpoint.pending_approval;
const toolRows = async id => (await pg.query("select status,request,result from pure_admin.studio_run_steps where run_id=$1 and kind='tool' order by created_at,key", [id])).rows;
async function http(action, body) {
  const req = Object.assign(new EventEmitter(), { method: 'POST', body, url: '/api/customer-config?' + new URLSearchParams({ studio: action }),
    headers: { origin: env.SITE_URL, 'sec-fetch-site': 'same-origin', cookie: '__Host-pure_admin=' + token, 'content-type': 'application/json', 'x-pure-admin-csrf': csrf(token) } });
  const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, chunks: [], headersSent: false, writableEnded: false, destroyed: false,
    status(value) { this.statusCode = value; return this; }, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, flushHeaders() { this.headersSent = true; },
    json(value) { this.body = value; this.headersSent = true; this.writableEnded = true; return this; }, write(value) { this.chunks.push(String(value)); return true; }, end() { this.writableEnded = true; } });
  await agent.handle(req, res, new URL(req.url, env.SITE_URL).searchParams, deps()); return res;
}
const answer = (run, step_key, decision, extra = {}) => http('run_approve', { run_id: run.id, request_id: randomUUID(), step_key, decision, ...extra });

// A paired computer with files and shell, and a stand-in for its companion: it polls like the real one, answers an
// approval preview without running anything, and "runs" every other job. Each job it was handed is kept in `seen`.
// With `run`, every job (previews too) is answered by that function instead: see companionMac() at the end of this file.
const LEVELS = { harness_protocol: 2, approval_protocol: 1 };
async function computer({ levels = LEVELS, roots = ['/synthetic/work'], outside = target => !target.startsWith('/synthetic/work/'), preview, run } = {}) {
  const started = await devices.pairStart({ name: 'Fixture Mac', allow_files: true, allow_shell: true }, d);
  const pair = await devices.exchange({ pairing_code: started.pairing_code, roots, capabilities: ['files', 'shell'], platform: 'darwin 24.6.0' }, d);
  const device = await devices.authenticate({ headers: { authorization: 'Bearer ' + pair.device_token } }, d);
  await devices.poll(device, d, levels);
  const seen = []; let on = true;
  const describe = job => {
    const { operation, args } = job.args;
    if (preview) return preview(operation, args);
    if (['write_file', 'edit_file'].includes(operation)) {
      const target = path.posix.resolve(roots[0], args.path);
      return { operation, kind: 'write', path: target, outside: outside(target), new_file: true, diff: '--- /dev/null\n+++ ' + target + '\n@@\n+' + (args.content || 'edited'), bytes: Buffer.byteLength(args.content || ''), fingerprint: sha([operation, args]) };
    }
    const argv = operation === 'ssh_exec' ? ['ssh', '-i', '/keys/studio', '-o', 'BatchMode=yes', 'root@203.0.113.7', args.command] : ['git', operation.slice(4), ...(args.message ? ['-m', args.message] : ['origin', 'feature'])];
    return { operation, kind: 'command', commands: [{ argv, cwd: '/synthetic/work' }], details: operation === 'git_commit' ? 'M  notes.txt' : undefined, fingerprint: sha([operation, args]) };
  };
  const loop = (async () => {
    while (on) {
      const { job } = await devices.poll(device, d, levels);
      if (!job) { await sleep(15); continue; }
      seen.push(job);
      let status = 'completed', result;
      try { result = run ? await run(job) : job.operation === 'approval_preview' ? describe(job) : { exit_code: 0, stdout: 'Linux vmi2992936 6.8.0 x86_64 GNU/Linux\n', stderr: '', timed_out: false }; }
      catch (caught) { status = 'failed'; result = { error: caught.message }; }
      await devices.result(device, { job_id: job.id, claim_token: job.claim_token, status, result }, d);
    }
  })();
  return { device, id: device.key, seen, real: () => seen.filter(job => job.operation !== 'approval_preview'), stop: async () => { on = false; await loop; } };
}
const ssh = (mac, command) => callTool({ device_id: mac.id, operation: 'ssh_exec', args: { command } });
// The model asks for each batch of calls in turn, then answers. What it was told about its calls is kept in `told`.
function script(batches, told = []) {
  generation = async payload => {
    told.length = 0; told.push(...payload.messages.filter(row => row.role === 'tool').map(row => { try { return JSON.parse(row.content); } catch { return row.content; } }));
    const next = batches[posts.length - 1];
    return next ? stream({ calls: next }) : stream({ content: 'Finished the synthetic work.' });
  };
  return told;
}

test('ssh_exec waits for the owner: the card shows the full command line, and only an approval sends the job', async () => {
  const mac = await computer();
  try {
    const told = script([[ssh(mac, 'uname -a')]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    // The computer was asked what the request would do, and nothing else reached it.
    assert.deepEqual(mac.seen.map(job => job.operation), ['approval_preview']);
    assert.deepEqual(mac.seen[0].args, { operation: 'ssh_exec', args: { command: 'uname -a' } });
    assert.equal(Object.hasOwn(mac.seen[0], 'approval'), false);
    const [waiting] = await events(run.id, 'waiting'), pending = await card(run.id);
    assert.equal(waiting.reason, 'approval_required');
    assert.equal(waiting.approval.kind, 'computer'); assert.equal(waiting.approval.name, 'computer_action');
    assert.deepEqual(waiting.approval.review, { operation: 'ssh_exec', gate: 'ssh_exec', device: 'Fixture Mac',
      commands: [{ argv: ['ssh', '-i', '/keys/studio', '-o', 'BatchMode=yes', 'root@203.0.113.7', 'uname -a'], cwd: '/synthetic/work' }] });
    assert.equal(waiting.approval.step_key, pending.review_key);
    const left = Date.parse(waiting.approval.expires_at) - Date.now();
    assert.ok(left > 9 * 60000 && left <= 10 * 60000, 'the card waits ten minutes by default');
    assert.equal((await toolRows(run.id)).length, 0, 'no step is started before the owner answers');
    // A worker or a second look at the task changes nothing while the card waits.
    assert.equal((await slice(run)).claimed, false);
    assert.equal((await events(run.id, 'waiting')).length, 1);

    const approved = await answer(run, pending.review_key, 'approve');
    assert.equal(approved.statusCode, 200); assert.equal(approved.body.approved, true);
    assert.equal((await slice(run)).run.status, 'completed');
    const [job] = mac.real();
    assert.equal(mac.real().length, 1); assert.equal(job.operation, 'ssh_exec'); assert.deepEqual(job.args, { command: 'uname -a' });
    // The job carries the fingerprint of what the owner read, for the computer to compare with what it is about to do.
    assert.deepEqual(job.approval, { fingerprint: sha(['ssh_exec', { command: 'uname -a' }]) });
    assert.match(told[0].stdout, /^Linux vmi2992936 /); assert.equal(told[0].exit_code, 0);
    const [row] = await toolRows(run.id);
    assert.equal(row.status, 'completed');
    assert.deepEqual((await events(run.id, 'tool_approval')).map(item => item.decision), ['approve']);
    assert.equal((await store.get(run.id)).checkpoint.pending_approval, undefined);
  } finally { await mac.stop(); }
});

test('a declined card runs nothing, tells the model so, holds back the rest of the batch, and the task goes on', async () => {
  const mac = await computer();
  try {
    const told = script([[ssh(mac, 'systemctl restart studio'), callTool({ device_id: mac.id, operation: 'run_command', args: { command: 'touch after.txt' } }),
      callTool({ device_id: mac.id, operation: 'read_file', args: { path: 'notes.txt' } })]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const declined = await answer(run, (await card(run.id)).review_key, 'deny');
    assert.equal(declined.statusCode, 200); assert.equal(declined.body.approved, false); assert.equal(declined.body.expired, undefined);
    assert.equal(declined.body.run.status, 'queued', 'a refusal is an answer the model acts on, not the end of the task');
    assert.equal((await slice(run)).run.status, 'completed');
    assert.equal(told[0].status, 'not_started'); assert.equal(told[0].error.code, 'OWNER_DECLINED');
    assert.match(told[0].error.message, /the owner declined ssh_exec\. Nothing reached the computer\. Do not try to reach the same result another way/);
    // The change that came after it in the same batch is not run behind the owner's back; the read still is.
    assert.equal(told[1].error.code, 'EARLIER_STEP_FAILED');
    assert.deepEqual(mac.real().map(job => job.operation), ['read_file']);
    assert.deepEqual((await events(run.id, 'tool_approval')).map(item => item.decision), ['deny']);
    assert.equal((await events(run.id, 'tool_result'))[0].error.code, 'OWNER_DECLINED');
    assert.equal((await events(run.id, 'run_completed')).length, 1);
  } finally { await mac.stop(); }
});

test('a card nobody answers counts as a refusal once its time is up, whoever notices first', async () => {
  const mac = await computer();
  try {
    // 1. The minute worker notices: no page is open.
    let told = script([[ssh(mac, 'reboot')]]);
    const first = (await start()).run;
    assert.equal((await slice(first, { approvalMs: 40 })).run.status, 'waiting');
    assert.ok((await records.recordGet({ namespace: 'job', key: 'approval:' + first.id })).value.expires_at);
    await sleep(60);
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await scheduler.worker({ method: 'POST', headers: { authorization: 'Bearer ' + env.STUDIO_WORKER_SECRET } }, res, deps({ instagram: async () => null, marketing: async () => null, posts: async () => null }));
    assert.equal(res.body.ok, true); assert.equal(res.body.expired_approvals, 1);
    assert.equal((await store.get(first.id)).run.status, 'completed');
    assert.equal(told[0].status, 'not_started'); assert.equal(told[0].error.code, 'APPROVAL_TIMED_OUT');
    assert.match(told[0].error.message, /did not answer the approval request for ssh_exec in time, and no answer counts as no\. Nothing reached the computer/);
    assert.deepEqual((await events(first.id, 'tool_approval')).map(item => item.decision), ['timeout']);
    assert.equal(await records.recordGet({ namespace: 'job', key: 'approval:' + first.id }), null, 'the note is cleared once the card is closed');

    // 2. The owner answers yes, but too late: it is not run, and they are told the card had expired.
    posts = []; told = script([[ssh(mac, 'reboot')]]);
    const second = (await start()).run;
    assert.equal((await slice(second, { approvalMs: 40 })).run.status, 'waiting');
    const key = (await card(second.id)).review_key;
    await sleep(60);
    const late = await answer(second, key, 'approve');
    assert.equal(late.statusCode, 200); assert.equal(late.body.approved, false); assert.equal(late.body.expired, true);
    assert.equal(late.body.run.status, 'queued');
    assert.equal((await slice(second)).run.status, 'completed');
    assert.equal(told[0].error.code, 'APPROVAL_TIMED_OUT');

    // 3. The open page notices and continues the task.
    posts = []; told = script([[ssh(mac, 'reboot')]]);
    const third = (await start()).run;
    assert.equal((await slice(third, { approvalMs: 40 })).run.status, 'waiting');
    await sleep(60);
    assert.equal((await slice(third, { ownerContinue: true })).run.status, 'completed');
    assert.equal(told[0].error.code, 'APPROVAL_TIMED_OUT');
    assert.equal(mac.real().length, 0, 'none of the three commands ever reached the computer');
  } finally { await mac.stop(); }
});

test('auto approval never answers a computer card, before or after its time is up', async () => {
  const mac = await computer();
  try {
    const told = script([[ssh(mac, 'uname -a')]]), on = { autoSetting: async () => ({ on: true }) };
    const { run } = await start();
    assert.equal((await slice(run, { ...on, approvalMs: 250 })).run.status, 'waiting');
    assert.equal((await card(run.id)).kind, 'computer');
    // The keeper that resumes paused tasks in such a conversation leaves it alone.
    assert.equal((await slice(run, on)).claimed, false);
    assert.equal(mac.real().length, 0);
    assert.equal(autopilot.decide({ kind: 'computer', name: 'computer_action', args: {} }).approve, false);
    await sleep(270);
    assert.equal((await slice(run, on)).run.status, 'completed');
    assert.equal(told[0].error.code, 'APPROVAL_TIMED_OUT'); assert.equal(mac.real().length, 0);
  } finally { await mac.stop(); }
});

test('approving for the rest of the task covers that kind of command on that computer, in that task only', async () => {
  const mac = await computer();
  try {
    script([[ssh(mac, 'uname -a')], [ssh(mac, 'uptime')], [callTool({ device_id: mac.id, operation: 'git_push', args: {} })]]);
    const { run, thread } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const wrong = await answer(run, (await card(run.id)).review_key, 'deny', { grant: 'run' });
    assert.equal(wrong.statusCode, 400, 'a grant only comes with an approval');
    const granted = await answer(run, (await card(run.id)).review_key, 'approve', { grant: 'run' });
    assert.equal(granted.statusCode, 200); assert.equal(granted.body.approved, true);
    // The second ssh_exec runs without a card. The push is another kind of command and gets its own.
    assert.equal((await slice(run)).run.status, 'waiting');
    assert.deepEqual(mac.real().map(job => [job.operation, job.args.command, job.approval]), [
      ['ssh_exec', 'uname -a', { fingerprint: sha(['ssh_exec', { command: 'uname -a' }]) }],
      ['ssh_exec', 'uptime', { grant: 'run' }]]);
    assert.equal(mac.seen.filter(job => job.operation === 'approval_preview').length, 2, 'the granted command needed no preview');
    assert.equal((await card(run.id)).review.operation, 'git_push');
    assert.deepEqual((await events(run.id, 'tool_approval')).map(item => [item.decision, item.grant || null, item.automatic === true]), [['approve', 'run', false], ['approve', 'run', true]]);
    assert.equal((await answer(run, (await card(run.id)).review_key, 'approve')).statusCode, 200);
    assert.equal((await slice(run)).run.status, 'completed');
    assert.deepEqual(mac.real()[2].approval, { fingerprint: sha(['git_push', {}]) });

    // The next task in the same conversation starts without any grant.
    posts = []; script([[ssh(mac, 'uptime')]]);
    const next = (await start('Another task.', thread)).run;
    assert.equal((await slice(next)).run.status, 'waiting');
    assert.equal((await card(next.id)).review.operation, 'ssh_exec');
    assert.equal(mac.real().length, 3);
  } finally { await mac.stop(); }
});

test('a write waits for the owner only outside the paired folders, and its card shows the diff', async () => {
  const mac = await computer();
  try {
    const write = (target, content = 'synthetic') => callTool({ device_id: mac.id, operation: 'write_file', args: { path: target, content } });
    script([[write('notes/inside.txt')], [write('/elsewhere/config/app.conf', 'port=8080')], [write('/elsewhere/config/other.conf')], [write('/elsewhere/else.txt')]]);
    const { run } = await start();
    // Inside the paired folder: no preview, no card, no approval on the job.
    assert.equal((await slice(run)).run.status, 'waiting');
    assert.deepEqual(mac.seen.map(job => job.operation), ['write_file', 'approval_preview']);
    assert.equal(Object.hasOwn(mac.seen[0], 'approval'), false);
    const pending = await card(run.id);
    assert.deepEqual(pending.review, { operation: 'write_file', gate: 'write_outside', device: 'Fixture Mac', path: '/elsewhere/config/app.conf', folder: '/elsewhere/config', new_file: true,
      diff: '--- /dev/null\n+++ /elsewhere/config/app.conf\n@@\n+port=8080', bytes: 9 });
    assert.equal((await answer(run, pending.review_key, 'approve', { grant: 'run' })).statusCode, 200);
    // The grant covers that folder: the next file there needs no card, one beside the folder does.
    assert.equal((await slice(run)).run.status, 'waiting');
    assert.deepEqual(mac.real().slice(1).map(job => [job.args.path, job.approval]), [
      ['/elsewhere/config/app.conf', { fingerprint: sha(['write_file', { path: '/elsewhere/config/app.conf', content: 'port=8080' }]) }],
      ['/elsewhere/config/other.conf', { grant: 'run', folder: '/elsewhere/config' }]]);
    assert.equal((await card(run.id)).review.path, '/elsewhere/else.txt');
    assert.equal((await answer(run, (await card(run.id)).review_key, 'deny')).statusCode, 200);
    assert.equal((await slice(run)).run.status, 'completed');
    assert.equal(mac.real().length, 3);
  } finally { await mac.stop(); }
});

test('a write that changes no text still gets a card the owner can read', async () => {
  const shown = (operation, args, extra) => ({ operation, kind: 'write', path: '/elsewhere/' + args.path.split('/').at(-1), outside: true, diff: '', bytes: 0, fingerprint: sha([operation, args]), ...extra });
  const mac = await computer({ preview: (operation, args) => shown(operation, args, { new_file: args.path.endsWith('empty.txt') }) });
  try {
    script([[callTool({ device_id: mac.id, operation: 'write_file', args: { path: '/elsewhere/empty.txt', content: '', expected_sha256: null } })],
      [callTool({ device_id: mac.id, operation: 'write_file', args: { path: '/elsewhere/same.txt', content: 'same\n', expected_sha256: sha('same\n') } })]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const first = await card(run.id);
    assert.equal(first.review.diff, '(a new file with no content)'); assert.equal(first.review.new_file, true); assert.equal(first.review.bytes, 0);
    await answer(run, first.review_key, 'approve');
    assert.equal((await slice(run)).run.status, 'waiting');
    assert.equal((await card(run.id)).review.diff, '(the content of this file would stay as it is)');
  } finally { await mac.stop(); }
});

test('the computer has the last word on where a path lands: a write it places inside the folders needs no card', async () => {
  // Spelled outside the paired folder, but the folder is a link and the computer resolves the path into it.
  const mac = await computer({ outside: () => false });
  try {
    script([[callTool({ device_id: mac.id, operation: 'edit_file', args: { path: '/linked/work/a.js', edits: [{ old_string: 'a', new_string: 'b' }] } })]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'completed');
    assert.deepEqual(mac.seen.map(job => job.operation), ['approval_preview', 'edit_file']);
    assert.equal(Object.hasOwn(mac.seen[1], 'approval'), false);
    assert.equal((await events(run.id, 'waiting')).length, 0);
  } finally { await mac.stop(); }
});

test('everything else stays frictionless: reads, commands on the computer itself and git reads go straight through', async () => {
  const mac = await computer();
  try {
    const plain = [['read_file', { path: 'a.txt' }], ['run_command', { command: 'ls' }], ['git_status', {}], ['git_diff', {}], ['list_files', {}], ['run_tests', {}], ['write_file', { path: 'b.txt', content: 'x' }]];
    script(plain.map(([operation, args]) => [callTool({ device_id: mac.id, operation, args })]));
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'completed');
    assert.deepEqual(mac.seen.map(job => job.operation), plain.map(([operation]) => operation));
    assert.ok(mac.seen.every(job => !Object.hasOwn(job, 'approval')));
    assert.equal((await events(run.id, 'waiting')).length, 0); assert.equal((await events(run.id, 'tool_approval')).length, 0);
  } finally { await mac.stop(); }
});

test('when the owner cannot be shown what a request would do, it is refused with the reason and nothing is left to run later', async () => {
  // 1. The computer is not connected: the preview is taken back, so it cannot be answered hours later.
  const away = await computer(); await away.stop();
  const row = await records.recordGet({ namespace: 'device', key: away.id });
  await records.recordPut({ namespace: 'device', key: away.id, version: row.version, value: { ...row.value, last_seen_at: new Date(Date.now() - 3600000).toISOString() } });
  let told = script([[ssh(away, 'uname -a')]]);
  const offline = (await start()).run;
  assert.equal((await slice(offline)).run.status, 'completed');
  assert.equal(told[0].status, 'not_started'); assert.equal(told[0].error.code, 'APPROVAL_UNAVAILABLE');
  assert.match(told[0].error.message, /Fixture Mac is not connected right now, so the owner could not be shown what ssh_exec would do/);
  const jobs = await records.recordList({ namespace: 'job', prefix: away.id + ':', limit: 10 });
  assert.deepEqual(jobs.map(job => [job.value.status, job.value.preview]), [['cancelled', true]]);
  assert.equal((await events(offline.id, 'waiting')).length, 0);

  // 2. The companion is too old to prepare a card: it is never sent the command, and the owner is told how to update.
  const old = await computer({ levels: { harness_protocol: 2 } });
  try {
    posts = []; told = script([[ssh(old, 'uname -a')], [callTool({ device_id: old.id, operation: 'write_file', args: { path: '/elsewhere/a.txt', content: 'x' } })]]);
    const dated = (await start()).run;
    assert.equal((await slice(dated)).run.status, 'completed');
    for (const item of told) { assert.equal(item.status, 'not_started'); assert.equal(item.error.code, 'DEVICE_FORBIDDEN'); assert.match(item.error.message, /too old to show them what it would do[\s\S]*Nothing was run\./); }
    assert.equal(old.seen.length, 0);
  } finally { await old.stop(); }

  // 3. The computer cannot prepare the request (here: the text to replace is not in the file): the model reads why.
  const broken = await computer({ preview: () => { throw new Error('old_string was not found in /elsewhere/a.js.'); } });
  try {
    posts = []; told = script([[callTool({ device_id: broken.id, operation: 'edit_file', args: { path: '/elsewhere/a.js', edits: [{ old_string: 'a', new_string: 'b' }] } })]]);
    const failed = (await start()).run;
    assert.equal((await slice(failed)).run.status, 'completed');
    assert.equal(told[0].error.code, 'APPROVAL_UNAVAILABLE');
    assert.match(told[0].error.message, /could not prepare this request for the owner’s approval\. old_string was not found in \/elsewhere\/a\.js\./);
    assert.equal(broken.real().length, 0);
  } finally { await broken.stop(); }

  // 4. An answer Studio cannot read is not shown to the owner as if it were a review.
  const odd = await computer({ preview: operation => ({ operation, kind: 'command', commands: [{ argv: 'ssh root@host uname' }], fingerprint: 'f'.repeat(64) }) });
  try {
    posts = []; told = script([[ssh(odd, 'uname -a')]]);
    const unread = (await start()).run;
    assert.equal((await slice(unread)).run.status, 'completed');
    assert.equal(told[0].error.code, 'APPROVAL_UNAVAILABLE'); assert.equal(odd.real().length, 0);
  } finally { await odd.stop(); }
});

test('the device queue is a second lock: no gated command becomes a job without the owner’s answer', async () => {
  const mac = await computer(); await mac.stop();
  const { run, thread } = await start();
  const request = (operation, args) => ({ device_id: mac.id, operation, args, run_id: run.id, thread_id: thread.id, idempotency_key: randomUUID() });
  for (const [operation, args] of [['ssh_exec', { command: 'uname -a' }], ['git_commit', { message: 'synthetic' }], ['git_push', {}]]) {
    await assert.rejects(devices.queue(request(operation, args), d), error => error.code === 'APPROVAL_REQUIRED' && error.effect_not_started === true && /needs the owner’s approval/.test(error.message), operation);
    // Whatever the model writes into its own arguments is not an approval.
    await assert.rejects(devices.queue(request(operation, { ...args, approval: { grant: 'run' } }), d), operation);
    await assert.rejects(devices.queue(request(operation, args), { ...d, computerApproval: { fingerprint: 'not-a-fingerprint' } }), error => error.code === 'APPROVAL_REQUIRED');
  }
  assert.equal((await records.recordList({ namespace: 'job', prefix: mac.id + ':', limit: 10 })).length, 0);

  // A preview and an approved job are only handed to a worker that says it knows what they are.
  const preview = await devices.queue(request('ssh_exec', { command: 'uname -a' }), { ...d, approvalPreview: true });
  const approved = await devices.queue(request('git_push', {}), { ...d, computerApproval: { fingerprint: 'c'.repeat(64) } });
  assert.equal((await devices.poll(mac.device, d, { harness_protocol: 2 })).job, null);
  // The first poll at the new level stores it and may already hand over a job; three polls cover both jobs either way.
  const handed = [];
  for (let polls = 0; polls < 3; polls++) { const { job } = await devices.poll(mac.device, d, LEVELS); if (job) handed.push(job); }
  handed.sort((a, b) => a.operation.localeCompare(b.operation));
  assert.deepEqual(handed.map(job => [job.id, job.operation, job.args, job.approval]), [
    [preview.job_id, 'approval_preview', { operation: 'ssh_exec', args: { command: 'uname -a' } }, undefined],
    [approved.job_id, 'git_push', {}, { fingerprint: 'c'.repeat(64) }]]);

  // The owner's answer belongs to one step: it is taken from that step's reviewed plan and nothing else.
  const plan = { kind: 'computer', gate: 'ssh_exec', operation: 'ssh_exec', device_id: mac.id, device: 'Fixture Mac', binding: 'd'.repeat(64) };
  const ctx = { approved: true, step_id: randomUUID(), action_plan: plan, args: { device_id: mac.id, operation: 'ssh_exec', args: { command: 'uname -a' } } };
  assert.deepEqual(actionReview.verifyComputer(ctx), { fingerprint: 'd'.repeat(64) });
  assert.deepEqual(actionReview.verifyComputer({ ...ctx, action_plan: { ...plan, binding: undefined, grant: 'run' } }), { grant: 'run' });
  for (const changed of [{ approved: false }, { step_id: null }, { args: { ...ctx.args, operation: 'git_push' } }, { args: { ...ctx.args, device_id: randomUUID() } }, { action_plan: { ...plan, binding: 'short' } }, { action_plan: { ...plan, kind: 'suite_native' } }])
    assert.throws(() => actionReview.verifyComputer({ ...ctx, ...changed }), error => error.code === 'ACTION_REVIEW_CHANGED' && error.effect_not_started === true);
});

test('which requests need the owner is decided from the paired folders by spelling, in the path style of that computer', async () => {
  const row = (roots, platform = 'darwin 24.6.0', extra = {}) => ({ value: { name: 'Fixture', platform, roots, capabilities: ['files', 'shell'], harness_protocol: 2, approval_protocol: 1, expires_at: new Date(Date.now() + 60000).toISOString(), ...extra } });
  const mac = row(['/Users/owner/work', '/Users/owner/site']);
  for (const inside of ['notes.txt', 'a/b/c.txt', '/Users/owner/work/a.txt', '/Users/owner/site/index.html', './a/../b.txt'])
    assert.equal(devices.approvalNeeded(mac, 'write_file', { path: inside }), null, inside);
  for (const [outside, target] of [['../other/a.txt', '/Users/owner/other/a.txt'], ['/etc/hosts', '/etc/hosts'], ['/Users/owner/workspace/a.txt', '/Users/owner/workspace/a.txt'], ['a/../../../x', '/Users/x']])
    assert.deepEqual(devices.approvalNeeded(mac, 'edit_file', { path: outside }), { gate: 'write_outside', device: 'Fixture', target }, outside);
  const windows = row(['C:\\Users\\owner\\work'], 'win32 10.0');
  assert.equal(devices.approvalNeeded(windows, 'write_file', { path: 'a\\b.txt' }), null);
  assert.equal(devices.approvalNeeded(windows, 'write_file', { path: 'C:\\Windows\\system.ini' }).target, 'C:\\Windows\\system.ini');
  for (const operation of ['ssh_exec', 'git_commit', 'git_push']) assert.deepEqual(devices.approvalNeeded(mac, operation, {}), { gate: operation, device: 'Fixture' });
  for (const operation of ['run_command', 'read_file', 'git_status', 'grep_files', 'run_tests']) assert.equal(devices.approvalNeeded(mac, operation, { path: '/etc/hosts', command: 'ls' }), null);
  // A computer that could not run the operation at all gets the usual refusal from the queue, not a card.
  assert.equal(devices.approvalNeeded(row(['/w'], 'darwin 24.6.0', { capabilities: ['files'] }), 'ssh_exec', {}), null);
  assert.throws(() => devices.approvalNeeded(row(['/w'], 'darwin 24.6.0', { approval_protocol: null }), 'git_push', {}), error => error.code === 'DEVICE_FORBIDDEN' && error.effect_not_started === true);
  assert.equal(devices.insideFolder('/a/b', '/a/b/c'), true); assert.equal(devices.insideFolder('/a/b', '/a/bc'), false); assert.equal(devices.insideFolder('/a/b', '/a'), false);
});

// ---------------------------------------------------------------------------------------------
// Both halves joined: Studio's task loop and device queue on one side, the companion's own code on the other
// ---------------------------------------------------------------------------------------------

// A paired computer whose jobs are run by the companion itself: companion.execute, called the way its worker calls it,
// in a temporary work folder with real files and real git. Only ssh is a stand-in: it records each command line that
// was started and answers like the server would.
const SERVER_SAYS = 'Linux vmi2992936 5.15.0-208-generic #218-Ubuntu SMP x86_64 GNU/Linux\n';
async function companionMac(t) {
  const directory = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-approval-joined-')));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'work'), elsewhere = path.join(directory, 'elsewhere'), home = path.join(directory, 'home'), started = [];
  for (const folder of [root, elsewhere, home]) await fsp.mkdir(folder);
  function spawnImpl(file, argv, options) {
    // git and everything else on the computer itself are the real programs.
    if (file !== 'ssh') return spawn(file, argv, options);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { on() {}, end() {} }, kill: () => true });
    started.push([file, ...argv]);
    setImmediate(() => { child.stdout.emit('data', Buffer.from(SERVER_SAYS)); child.emit('close', 0, null); });
    return child;
  }
  const config = { roots: [root], capabilities: ['files', 'shell'] };
  // homeDir keeps the test away from the real ~/.studio settings and ~/.ssh.
  const base = { env: { PATH: process.env.PATH, STUDIO_SSH_HOST: 'root@203.0.113.7' }, homeDir: home, spawnImpl, checkpointDir: path.join(directory, 'checkpoints') };
  const mac = await computer({ roots: [root], run: job => companion.execute(config, job.operation, job.args || {}, undefined, job.suite_approval,
    { ...base, checkpointScope: job.thread_id || job.run_id, approval: job.approval }).then(out => out.result) });
  return { ...mac, root, elsewhere, home, started };
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const exists = file => fsp.access(file).then(() => true, () => false);

test('joined to the companion: the card is the command line the computer will start, a yes starts exactly that, a no starts nothing', async t => {
  const mac = await companionMac(t);
  try {
    const argv = ['ssh', '-i', path.join(mac.home, '.ssh', 'studio'), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', '--', 'root@203.0.113.7', 'uname -a'];
    const told = script([[ssh(mac, 'uname -a')]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const [waiting] = await events(run.id, 'waiting');
    assert.deepEqual(waiting.approval.review, { operation: 'ssh_exec', gate: 'ssh_exec', device: 'Fixture Mac', commands: [{ argv }] });
    assert.equal(mac.started.length, 0, 'making the card connected to nothing');
    assert.equal((await answer(run, waiting.approval.step_key, 'approve')).body.approved, true);
    assert.equal((await slice(run)).run.status, 'completed');
    assert.deepEqual(mac.started, [argv], 'the computer started the command line the owner read, once');
    assert.equal(told[0].exit_code, 0); assert.equal(told[0].stdout, SERVER_SAYS); assert.equal(told[0].timed_out, false);
    assert.equal((await toolRows(run.id))[0].status, 'completed');

    // The same request in another task, declined: the companion is never handed the command.
    posts.length = 0;
    const again = script([[ssh(mac, 'uname -a')]]);
    const second = await start('Do it once more.');
    assert.equal((await slice(second.run)).run.status, 'waiting');
    assert.equal((await answer(second.run, (await card(second.run.id)).review_key, 'deny')).body.approved, false);
    assert.equal((await slice(second.run)).run.status, 'completed');
    assert.equal(again[0].error.code, 'OWNER_DECLINED');
    assert.equal(mac.started.length, 1, 'nothing more was started');
    assert.deepEqual(mac.real().map(job => job.operation), ['ssh_exec']);
  } finally { await mac.stop(); }
});

test('joined to the companion: a write outside the work folders shows its real diff, is made only after a yes, and a yes for the task covers that folder alone', async t => {
  const mac = await companionMac(t);
  try {
    const first = path.join(mac.elsewhere, 'notes.txt'), second = path.join(mac.elsewhere, 'more.txt'), other = path.join(path.dirname(mac.root), 'loose.txt');
    await fsp.writeFile(first, 'old line\n');
    const before = sha('old line\n');
    const write = (target, content, expected = null) => callTool({ device_id: mac.id, operation: 'write_file', args: { path: target, content, expected_sha256: expected } });
    const told = script([[write(first, 'new line\n', before)], [write(second, 'second file\n'), write('inside.txt', 'in the work folder\n')], [write(other, 'somewhere else\n')]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const [waiting] = await events(run.id, 'waiting'), review = waiting.approval.review;
    assert.deepEqual({ ...review, diff: null }, { operation: 'write_file', gate: 'write_outside', device: 'Fixture Mac', path: first, folder: mac.elsewhere, new_file: false, diff: null, bytes: 9 });
    assert.match(review.diff, /^--- .*notes\.txt\n\+\+\+ .*notes\.txt\n@@ -1,1 \+1,1 @@\n-old line\n\+new line\n?$/);
    assert.equal(await fsp.readFile(first, 'utf8'), 'old line\n', 'nothing is written while the card waits');

    // Yes, and for the rest of the task: the next write in that folder needs no card, and the one inside never did.
    assert.equal((await answer(run, waiting.approval.step_key, 'approve', { grant: 'run' })).body.approved, true);
    assert.equal((await slice(run)).run.status, 'waiting', 'a write in a different outside folder asks again');
    assert.equal(await fsp.readFile(first, 'utf8'), 'new line\n');
    assert.equal(await fsp.readFile(second, 'utf8'), 'second file\n');
    assert.equal(await fsp.readFile(path.join(mac.root, 'inside.txt'), 'utf8'), 'in the work folder\n');
    const next = await card(run.id);
    assert.equal(next.review.path, other); assert.equal(next.review.new_file, true);
    assert.equal(await exists(other), false);
    // Left unanswered past its time, that one is refused and the task still ends by itself.
    await pg.query("update pure_admin.studio_runs set checkpoint=jsonb_set(checkpoint,'{pending_approval,expires_at}',to_jsonb($2::text)) where id=$1", [run.id, new Date(Date.now() - 1000).toISOString()]);
    assert.equal((await slice(run)).run.status, 'completed');
    assert.equal(told.at(-1).error.code, 'APPROVAL_TIMED_OUT');
    assert.equal(await exists(other), false, 'the unanswered write was never made');
    assert.deepEqual((await events(run.id, 'tool_approval')).map(item => [item.decision, item.grant || null, item.automatic === true]), [['approve', 'run', false], ['approve', 'run', true], ['timeout', null, false]]);
  } finally { await mac.stop(); }
});

test('joined to the companion: a yes is for what the card showed, so a commit whose changes moved on is refused and the same commit unchanged is made', async t => {
  const mac = await companionMac(t);
  try {
    git(mac.root, 'init', '-q', '-b', 'work/change');
    await fsp.writeFile(path.join(mac.root, 'app.js'), 'const a = 1;\n');
    git(mac.root, 'add', '.'); git(mac.root, 'commit', '-q', '-m', 'first');
    await fsp.writeFile(path.join(mac.root, 'app.js'), 'const a = 2;\n');
    const commit = () => callTool({ device_id: mac.id, operation: 'git_commit', args: { message: 'Change a', all: true } });
    const told = script([[commit()], [commit()]]);
    const { run } = await start();
    assert.equal((await slice(run)).run.status, 'waiting');
    const [waiting] = await events(run.id, 'waiting'), review = waiting.approval.review;
    assert.equal(review.operation, 'git_commit'); assert.equal(review.gate, 'git_commit');
    assert.ok(review.commands.every(command => command.cwd === mac.root));
    assert.deepEqual(review.commands.at(-1).argv.slice(-2), ['-m', 'Change a'], 'the commit message is on the card in full');
    assert.match(review.details, /app\.js/);
    // Another change arrives after the owner read the card.
    await fsp.writeFile(path.join(mac.root, 'extra.js'), 'const b = 1;\n');
    await answer(run, waiting.approval.step_key, 'approve');
    assert.equal((await slice(run)).run.status, 'waiting', 'the model asks again and the owner sees a fresh card');
    assert.match(JSON.stringify(told[0]), /What this would do has changed since the owner approved it, so nothing was run/);
    assert.equal(git(mac.root, 'rev-list', '--count', 'HEAD').trim(), '1', 'nothing was committed');
    assert.equal((await toolRows(run.id))[0].status, 'failed');
    const fresh = await card(run.id);
    assert.match(fresh.review.details, /extra\.js/);
    await answer(run, fresh.review_key, 'approve');
    assert.equal((await slice(run)).run.status, 'completed');
    assert.equal(git(mac.root, 'rev-list', '--count', 'HEAD').trim(), '2');
    assert.equal(git(mac.root, 'log', '-1', '--format=%s').trim(), 'Change a');
    assert.equal(git(mac.root, 'status', '--short').trim(), '');
  } finally { await mac.stop(); }
});
