'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const autopilot = require('../lib/studio-autopilot'), commands = require('../lib/studio-background-commands');
const recall = require('../lib/studio-recall'), recovery = require('../lib/studio-agent-recovery'), keys = require('../lib/studio-connection-keys');

test('auto approval leaves money, personal statements and large charges to the owner', () => {
  const ok = value => autopilot.decide(value).approve;
  assert.equal(ok({ name: 'computer_action', args: { operation: 'run_command' } }), true);
  assert.equal(ok({ name: 'call_connection_tool', args: { tool_name: 'send_message' } }), true);
  assert.equal(ok({ name: 'call_connection_tool', args: { tool_name: 'list_payments' } }), true);
  for (const tool_name of ['create_payment', 'createRefund', 'buy_domain', 'issue-payout', 'bulk_refunds']) assert.equal(ok({ name: 'call_connection_tool', args: { tool_name } }), false, tool_name);
  assert.equal(ok({ name: 'call_connection_tool', args: { tool_name: 'api_write', arguments: { path: '/v1/refunds/create', operation: 'refund' } } }), false);
  assert.equal(ok({ kind: 'browser', review: { label: 'Place order' } }), false); assert.equal(ok({ kind: 'browser', review: { label: 'Publish post' } }), true);
  assert.equal(ok({ kind: 'compute', route: { max_usd: 5 } }), true); assert.equal(ok({ kind: 'compute', route: { max_usd: 5.01 } }), false); assert.equal(ok({ maximum_usd: Infinity }), false);
  assert.equal(ok({ kind: 'compute', route: { requires_voice_consent: true } }), false); assert.equal(ok({ kind: 'compute', route: { requires_training_rights: true } }), false);
  assert.equal(ok({ kind: 'provider', confirmation: { expires_at: '2000-01-01T00:00:00Z', forms: [] } }), false);
});

test('questions and promises are not treated as finished work, and real answers are', () => {
  for (const text of ['Would you like me to continue?', 'Shall I proceed with step 2?', 'Let me know if you want the rest.', 'Next, I will check the other pages.']) assert.equal(autopilot.endedEarly(text), true, text);
  for (const text of ['All four pages are updated.', 'The best supplier is Alpha at seven days.', '']) assert.equal(autopilot.endedEarly(text), false, text);
});

test('the notebook keeps a plan and notes within its limits and never drops them silently', () => {
  let { book, result } = autopilot.write(null, { plan: [{ step: 'One', state: 'done' }, { step: 'Two', state: 'pending' }], add: 'A fact' });
  assert.deepEqual(result, { saved: true, steps: 2, open: 1 }); assert.match(autopilot.shown(book), /\[x\] One\n\[ \] Two/);
  book = autopilot.write(book, { notes: 'x'.repeat(autopilot.LIMITS.noteChars - 10) }).book;
  const full = autopilot.write(book, { add: 'one more fact' }); assert.match(full.result.error, /notes are full/); assert.equal(full.book, book);
});

test('a very long task keeps every tool result paired, stays within size and keeps the owner’s words', () => {
  const rows = [{ role: 'user', content: 'BIG TASK' }]; let state;
  for (let index = 0; index < 500; index++) {
    rows.push({ role: 'assistant', content: '', tool_calls: [{ id: 'c' + index, type: 'function', function: { name: 'computer_action', arguments: JSON.stringify({ operation: 'run_command', args: { command: 'echo ' + index + 'y'.repeat(300) } }) } }] },
      { role: 'tool', tool_call_id: 'c' + index, content: JSON.stringify({ exit: 0, output: 'result ' + index + 'z'.repeat(6000) }) });
    if (index === 30) rows.push({ role: 'user', content: 'Also use blue' });
    state = recovery.compactState(rows, 0, state, { fixedBytes: 60000, softBytes: 400000 });
  }
  const view = recovery.fitRows(rows, 0, state, 900000), open = new Set();
  for (const row of view) { for (const call of row.tool_calls || []) open.add(call.id); if (row.role === 'tool') assert.ok(open.delete(row.tool_call_id)); }
  assert.equal(open.size, 0); assert.equal(view[0].content, 'BIG TASK'); assert.match(JSON.stringify(view), /Also use blue/);
  assert.ok(view.reduce((sum, row) => sum + recovery.rowBytes(row), 0) < 420000); assert.equal(view.at(-1).content, rows.at(-1).content);
});

test('background commands run past the step limit, start once, report output and stop', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-command-'));
  const run = (operation, args, key = 'k') => execFileSync('sh', ['-c', commands.wrap(operation, args, key).args.command], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
  try {
    const first = run('command_start', { command: `echo "it's running"; echo 'line'; sleep 1; exit 7`, cwd: undefined }, 'one'), command_id = /command_id: ([a-f0-9]{16})/.exec(first)[1];
    assert.equal(run('command_start', { command: 'echo again' }, 'one'), first, 'a repeated request finds the same command');
    const done = run('command_check', { command_id, wait_seconds: 10 }); assert.match(done, /status: finished\nexit_code: 7/); assert.match(done, /output:\nit.s running\nline/);
    const long = /command_id: (\S+)/.exec(run('command_start', { command: 'sleep 60' }, 'two'))[1];
    assert.match(run('command_check', { command_id: long }), /status: running/); assert.match(run('command_stop', { command_id: long }), /status: stopped/); assert.match(run('command_check', { command_id: long }), /status: stopped/);
    assert.match(run('command_check', { command_id: 'f'.repeat(16) }), /not_found/);
    for (const bad of [{ command_id: '../../etc' }, { command_id, wait_seconds: 46 }, { command_id, extra: 1 }]) assert.throws(() => commands.wrap('command_check', bad, 'k'), { code: 'INVALID_DEVICE_TOOL' });
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('earlier conversations can be listed, searched and read, without the current one', async () => {
  const threads = [['a', 'Supplier search', 'Alpha quoted seven days'], ['b', 'Other', 'Nothing here'], ['c', 'Current', 'Alpha']].map(([id, title, content]) => ({ id, title, message_count: 1, messages: [{ role: 'user', content }] }));
  const store = { listThreads: async () => threads, getThread: async ({ threadId }) => threads.find(row => row.id === threadId) };
  assert.deepEqual((await recall.read(store, {}, 'c')).conversations.map(row => row.id), ['a', 'b']);
  const found = await recall.read(store, { query: 'alpha quote' }, 'c'); assert.deepEqual(found.conversations.map(row => row.id), ['a']); assert.match(found.conversations[0].excerpts[0], /seven days/);
  assert.match((await recall.read(store, { conversation_id: 'a' })).text, /^Owner: Alpha quoted/);
});

test('saved keys can be added, switched, renamed and removed without being shown or swapped silently', () => {
  let secret = { access_token: 'legacy-key-0001', other: 'kept' }; const change = value => { const next = keys.apply(secret, value); secret = next.secret; return next.key; };
  assert.deepEqual(keys.visible(secret).map(row => [row.label, row.hint, row.active]), [['Saved key', '••••0001', true]]);
  const second = change({ operation: 'add', token: '  Apikey second-key-0002 ', label: 'Trial 2', activate: false }); assert.equal(secret.access_token, 'legacy-key-0001'); assert.equal(secret.other, 'kept');
  change({ operation: 'activate', key_id: second.id }); assert.equal(secret.access_token, 'second-key-0002');
  change({ operation: 'rename', key_id: second.id, label: 'Main' }); assert.equal(keys.visible(secret).find(row => row.active).label, 'Main');
  assert.throws(() => change({ operation: 'add', token: 'second-key-0002' }), { code: 'INVALID_TOKEN' }); assert.throws(() => change({ operation: 'add', token: 'two words here' }), { code: 'INVALID_TOKEN' });
  change({ operation: 'remove', key_id: second.id }); assert.equal(secret.access_token, undefined); assert.equal(keys.visible(secret).length, 1); assert.equal(keys.visible(secret)[0].active, false);
  assert.doesNotMatch(JSON.stringify(keys.visible(secret)), /legacy-key/);
});
