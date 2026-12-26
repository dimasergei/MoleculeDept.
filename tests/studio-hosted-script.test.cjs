'use strict';

// The two saved routes for starting a hosted Work task from this computer:
// scripts/studio-hosted-task.sql (through the database, no sign-in) and scripts/studio-hosted.cjs (through the page,
// as the signed-in owner). The SQL is run here against the real schema; of the browser script only the parts that
// need no browser are tested.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const hosted = require('../scripts/studio-hosted.cjs');
const provider = require('../lib/studio-provider');

const OWNER = 'a'.repeat(64);
const [startSql, readSql] = fs.readFileSync(path.join(__dirname, '../scripts/studio-hosted-task.sql'), 'utf8').split(/^(?=-- 2\. READ\.)/m);

test('the database route starts a queued Work task for the owner with the request as typed, and reads it back by run id', async () => {
  const pg = new PGlite();
  try {
    await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant execute on functions to anon,authenticated;');
    const directory = path.join(__dirname, '../supabase/migrations'), wanted = ['_pure_passwordless_admin_sessions.sql', '_pure_admin_password_setup.sql', '_pure_admin_team_accounts.sql', '_pure_admin_team_management.sql',
      '_pure_admin_studio.sql', '_pure_studio_workbench.sql', '_pure_studio_run_queue_fairness.sql', '_pure_studio_venice_provider.sql', '_pure_studio_optional_budget.sql', '_studio_no_model_call_cap.sql', '_studio_steering.sql',
      '_studio_pending_device_jobs.sql', '_studio_receipt_wake_stop.sql', '_studio_steering_wake.sql', '_studio_http_conflict_codes.sql', '_studio_steering_tool_boundaries.sql', '_studio_light_task_reads.sql',
      '_studio_suite_device_claim.sql', '_studio_suite_control_claim.sql', '_studio_remove_computer_job_record_cap.sql', '_studio_harness_device_claim.sql'];
    const files = fs.readdirSync(directory).filter(file => wanted.some(suffix => file.endsWith(suffix))).sort();
    assert.equal(files.length, wanted.length);
    for (const file of files) await pg.exec(fs.readFileSync(path.join(directory, file), 'utf8'));
    await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'script_owner','ADMIN',null)", [OWNER]);
    // The script finds the owner through a paired computer's record.
    await pg.query("insert into pure_admin.studio_records(owner_hash,namespace,key,value) values($1,'device','fixture-device','{\"name\":\"Fixture Mac\"}')", [OWNER]);

    assert.ok(startSql.includes("'Run ssh_exec with the command: uname -a'::text as task"), 'the example request is the server check');
    const started = (await pg.query(startSql)).rows[0];
    assert.match(started.run_id, hosted.UUID); assert.equal(started.status, 'queued');
    const run = (await pg.query('select owner_hash,mode,status,routing from pure_admin.studio_runs where id=$1', [started.run_id])).rows[0];
    assert.equal(run.owner_hash, OWNER); assert.equal(run.mode, 'work'); assert.equal(run.status, 'queued');
    // The Free pool: no credits, no spending limit, and the routing is one the site itself would accept.
    assert.deepEqual({ mode: run.routing.mode, model_id: run.routing.model_id, allow_paid: run.routing.allow_paid }, { mode: 'fixed_free', model_id: 'free/auto/all', allow_paid: false });
    assert.deepEqual(provider.normalizeRouting({ mode: run.routing.mode, model_id: run.routing.model_id, allow_paid: run.routing.allow_paid }).model_id, 'free/auto/all');
    const typed = (await pg.query("select message from pure_admin.studio_messages where run_id=$1 and message->>'role'='user'", [started.run_id])).rows;
    assert.deepEqual(typed.map(row => typeof row.message.content === 'string' ? row.message.content : row.message.content?.[0]?.text), ['Run ssh_exec with the command: uname -a']);

    // A finished computer step, stored the way the task loop stores it, is read back with its result as an object.
    await pg.query("insert into pure_admin.studio_run_steps(run_id,key,kind,name,fingerprint,effect_mode,status,request,result,finished_at) values($1,'tool:1:0','tool','computer_action',repeat('f',64),'non_idempotent','completed',$2,$3,now())",
      [started.run_id, JSON.stringify({ args: { device_id: 'fixture-device', operation: 'ssh_exec', args: { command: 'uname -a' } } }),
        JSON.stringify({ content: JSON.stringify({ exit_code: 0, stdout: 'Linux vmi2992936 5.15.0 x86_64 GNU/Linux\n', stderr: '', timed_out: false }) })]);
    const rows = (await pg.query(readSql.replace('00000000-0000-0000-0000-000000000000', started.run_id))).rows;
    assert.deepEqual(rows.map(row => row.what).sort(), ['step tool:1:0', 'task']);
    const step = rows.find(row => row.what === 'step tool:1:0');
    assert.equal(step.operation, 'ssh_exec'); assert.deepEqual(step.args, { command: 'uname -a' });
    assert.equal(step.result.exit_code, 0); assert.match(step.result.stdout, /^Linux vmi2992936 /); assert.equal(step.error, null);
    assert.equal(rows.find(row => row.what === 'task').status, 'queued');
  } finally { await pg.close(); }
});

test('the browser script asks for a Free model without credits and for any other model with a limit', () => {
  assert.equal(hosted.DEFAULT_MODEL, 'free/auto/all');
  assert.deepEqual(provider.normalizeRouting(hosted.routingFor(undefined, 1)), { mode: 'fixed_free', model_id: 'free/auto/all', allow_paid: false, budget_usd: 0 });
  assert.deepEqual(provider.normalizeRouting(hosted.routingFor('free/groq/qwen/qwen3.8-27b', NaN)).mode, 'fixed_free');
  assert.deepEqual(provider.normalizeRouting(hosted.routingFor('deepseek-v4-1-flash-uncensored', 0.5)), { mode: 'fixed_paid', model_id: 'deepseek-v4-1-flash-uncensored', allow_paid: true, budget_usd: 0.5 });
  for (const budget of [0, -1, 26, NaN]) assert.throws(() => hosted.routingFor('deepseek-v4-1-flash-uncensored', budget), /--budget is an amount in US dollars, at most 25/);
});

test('the browser script answers only the card that is still open, and reports each card with the answer it got', () => {
  const review = { operation: 'ssh_exec', gate: 'ssh_exec', device: 'Fixture Mac', commands: [{ argv: ['ssh', '--', 'root@203.0.113.7', 'uname -a'] }] };
  const asked = (seq, step_key, extra = {}) => ({ seq, type: 'waiting', payload: { reason: 'approval_required', approval: { step_key, name: 'computer_action', kind: 'computer', args: {}, review, expires_at: '2026-12-26T12:10:00.000Z', ...extra } } });
  const events = [asked(3, 'card-1')];
  assert.equal(hosted.pendingApproval(events).step_key, 'card-1');
  assert.equal(hosted.pendingApproval(events).expires_at, '2026-12-26T12:10:00.000Z');
  // An answer for another card leaves this one open; its own answer closes it.
  events.push({ seq: 4, type: 'tool_approval', payload: { step_key: 'other', decision: 'approve' } });
  assert.equal(hosted.pendingApproval(events).step_key, 'card-1');
  events.push({ seq: 5, type: 'tool_approval', payload: { step_key: 'card-1', decision: 'approve', name: 'computer_action', grant: 'run' } });
  assert.equal(hosted.pendingApproval(events), null);
  events.push({ seq: 6, type: 'tool_started', payload: { step_id: 's1', name: 'computer_action', activity: 'run_command' } },
    { seq: 7, type: 'tool_result', payload: { step_id: 's1', name: 'computer_action', content: JSON.stringify({ exit_code: 0, stdout: 'Linux vmi2992936\n' }) } },
    asked(8, 'card-2'), { seq: 9, type: 'tool_approval', payload: { step_key: 'card-2', decision: 'timeout', name: 'computer_action' } },
    { seq: 10, type: 'tool_result', payload: { name: 'computer_action', error: { code: 'APPROVAL_TIMED_OUT', message: 'Nobody answered.' }, content: 'Nobody answered.' } },
    { seq: 11, type: 'tool_approval', payload: { step_key: 'tool:3:0', decision: 'approve', name: 'computer_action', automatic: true, grant: 'run' } },
    { seq: 12, type: 'run_completed', payload: { output_text: 'Done.' } });
  assert.equal(hosted.pendingApproval(events), null);
  const summary = hosted.summarize({ id: 'r', thread_id: 't', status: 'completed' }, events);
  assert.deepEqual(summary.approvals.map(row => [row.step_key, row.decision, row.grant || null, row.automatic]),
    [['card-1', 'approve', 'run', false], ['other', 'approve', null, false], ['card-2', 'timeout', null, false], ['tool:3:0', 'approve', 'run', true]]);
  assert.deepEqual(summary.approvals[0].review, review);
  assert.deepEqual(summary.tools.map(tool => [tool.error?.code || null, typeof tool.content === 'object' ? tool.content.exit_code : tool.content]), [[null, 0], ['APPROVAL_TIMED_OUT', 'Nobody answered.']]);
  assert.equal(summary.output_text, 'Done.'); assert.equal(summary.status, 'completed');
});

test('the browser script keeps key-shaped text out of what it prints and takes only an https site', () => {
  assert.equal(hosted.redact('token sk-abcdefghijklmnopqrstuvwx stays out'), 'token [redacted] stays out');
  assert.equal(hosted.redact('uname -a'), 'uname -a');
  assert.equal(hosted.siteOrigin('https://www.moleculedept.com/admin-studio.html'), 'https://www.moleculedept.com');
  assert.throws(() => hosted.siteOrigin('http://www.moleculedept.com'), /full https address/);
  assert.deepEqual(hosted.parseArgs(['run', 'Run ssh_exec with the command: uname -a', '--approve', 'run', '--json']), { _: ['run', 'Run ssh_exec with the command: uname -a'], approve: 'run', json: true });
  assert.equal(hosted.isOwner({ authenticated: true, role: 'ADMIN' }), true);
  assert.equal(hosted.isOwner({ authenticated: true, role: 'STAFF' }), false);
});
