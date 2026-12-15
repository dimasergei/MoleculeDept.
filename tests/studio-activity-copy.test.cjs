'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const activity = require('../admin-studio-activity');
const { activityFor, activityError } = require('../lib/studio-activity');
const completed = (name, content, extras = {}) => ({ name, activity: activityFor(name), status: 'completed', content: JSON.stringify(content), ...extras });

test('repeated presentation reuses parsed receipt data but never a changed or truncated receipt', () => {
  let parses = 0;
  const sandbox = { window: {}, JSON: { parse(value) { parses++; return JSON.parse(value); } } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-activity.js'), 'utf8'), sandbox);
  const presenter = sandbox.window.PureStudioModules.activity, step = completed('list_orders', { orders: [{}, {}], pagination: { total: 7 } });
  for (let i = 0; i < 20; i++) { assert.equal(presenter.summary(step), 'Retrieved two orders from seven matching orders.'); presenter.present(step); }
  assert.equal(parses, 1, 'progress and expanded details share one receipt parse across heartbeat renders');
  step.content = JSON.stringify({ orders: [], pagination: { total: 0 } }); assert.equal(presenter.summary(step), 'No orders matched the requested filters.'); assert.equal(parses, 2);
  step.truncated = true; assert.doesNotMatch(presenter.describe(step), /No orders matched/); assert.equal(parses, 2);
  step.truncated = false; assert.equal(presenter.summary(step), 'No orders matched the requested filters.');
});

test('connection activity explains the saved six-app result without any tool payload', () => {
  const rows = ['GitHub', 'Vercel', 'Supabase', 'Tavily', 'Gmail', 'Stripe'].map((name, index) => ({ id: 'private-id-' + index, name, state: 'connected', allow_writes: index < 3, cost_kind: 'free', tool_count: 11 }));
  const step = completed('list_connections', rows, { summary: '**list_connections · completed**\nCheck account connections.' });
  assert.equal(activity.label(step), 'Checked connections');
  assert.equal(activity.describe(step), 'Checked the six connected apps. Three currently allow viewing only.');
  rows.forEach(row => { row.allow_writes = true; });
  assert.equal(activity.describe(completed('list_connections', rows)), 'Checked the six connected apps.');
  rows[4].state = 'needs_authorization'; rows[5].state = 'error';
  assert.equal(activity.describe(completed('list_connections', rows)), 'Checked six apps. Two need attention in Plugins.');
  assert.equal(activity.describe(completed('list_connections', [])), 'No apps are enabled for this task.');
});

test('only verified returned counts appear and paginated actions are described accurately', () => {
  assert.equal(activity.describe(completed('find_connection_tools', { tools: [{}, {}], total: 11, next_offset: 2 }, { app: 'stripe' })), 'Found eleven available actions in Stripe.');
  assert.equal(activity.describe(completed('find_connection_tools', { tools: [], total: 0 }, { app: 'gmail' })), 'No matching actions were available in Gmail.');
  assert.equal(activity.describe(completed('reference_search', { results: [{ title: 'private-name' }, {}] })), 'Returned two search results.');
  assert.equal(activity.describe(completed('reference_search', { results: [] })), 'No matching results were returned.');
  assert.equal(activity.describe(completed('workspace_files', [{ name: 'secret-file' }])), 'Found one file in the workspace.');
  assert.equal(activity.describe(completed('read_file', { file: { name: 'secret-file' }, text: 'private', offset: 0, next_offset: 20 })), 'Read part of the selected file.');
  assert.equal(activity.describe(completed('read_file', { file: {}, text: '', offset: 0, next_offset: null })), 'Opened the file; no readable text was available.');
  assert.equal(activity.describe(completed('list_connections', [{ id: 'id', state: 'connected' }], { truncated: true })), 'No verified connection count was recorded.', 'Incomplete output does not imply a complete count');
  assert.equal(activity.describe(completed('find_connection_tools', { tools: [{}, {}], total: -1 })), 'Found two available actions.');
});

test('running, waiting, stopped and failed steps never claim successful completion', () => {
  const step = completed('list_connections', []);
  assert.deepEqual(activity.present(step, 'running'), { kind: 'connections', status: 'running', label: 'Checking connections', description: 'Checking which connected apps are available.' });
  assert.equal(activity.label(step, 'waiting'), 'Waiting to check connections');
  assert.equal(activity.label(step, { state: 'waiting', meta: 'Paused' }), 'Paused while checking connections');
  assert.equal(activity.describe(step, { state: 'waiting', meta: 'Interrupted' }), 'This step ended before a result was confirmed.');
  assert.equal(activity.label(step, { state: 'waiting', meta: 'Stopping' }), 'Stopping this step');
  assert.equal(activity.describe(step, 'cancelled'), 'Stopped before this step finished.');
  assert.equal(activity.label(step, 'failed'), 'Could not check connections');
  assert.equal(activity.describe({ ...step, status: 'failed', error: { code: 'CONNECTION_AUTH_REQUIRED', message: 'private data' } }), 'Reconnect the app to continue this step.');
  assert.equal(activity.describe({ ...step, status: 'failed', content: JSON.stringify({ error: { code: 'TOOL_TIMEOUT', message: 'private data' } }) }), 'This step took too long and did not finish.');
  assert.equal(activity.describe({ ...step, status: 'failed', error: { code: 'secret-token', message: 'private' } }), 'No result was confirmed. No specific failure reason was recorded.');
});

test('explicit failure and no-change receipts cannot be mistaken for completed external changes', () => {
  const command = completed('computer_action', { exit_code: 2, output: 'private diagnostic' }, { activity: 'run_commands' });
  assert.equal(activity.present(command).status, 'failed');
  assert.equal(activity.describe(command), 'Exit code 2. No specific failure reason was recorded.');
  assert.equal(activity.present(completed('call_connection_tool', { isError: true, content: [{ type: 'text', text: 'Private error' }] })).status, 'failed');
  const unchanged = completed('inventory_command', { changed: false });
  assert.equal(activity.label(unchanged), 'Checked the update');
  assert.equal(activity.describe(unchanged), 'The service reported no changes.');
  assert.equal(activity.present(completed('generate_image', { error: { code: 'PRIVATE_ERROR' }, request_sent: false })).status, 'failed');
  assert.equal(activity.describe(completed('create_artifact', { created: true, file: { name: 'private-name' } })), 'Created the file for this conversation.');
  assert.equal(activity.describe(completed('cancel_scheduled_task', { deleted: true })), 'Removed the scheduled task.');
  assert.equal(activity.describe(completed('schedule_task', { background_ready: false })), 'Saved the schedule. Background execution still needs setup.');
  const file = completed('read_file', { file: {}, text: 'an error description', error: { code: 'TOOL_TIMEOUT' }, status: 'failed' });
  assert.equal(activity.present(file).status, 'completed', 'Source documents mentioning errors are still successful reads');
});

test('unexpected prose, JSON, function names, inherited fields and getters never escape to display copy', () => {
  const privateText = '**fake_fn · completed**\n{"access_token":"credential-private","id":"private-id"}\n<script>alert(1)</script>';
  for (const content of [privateText, JSON.stringify({ unexpected: privateText }), JSON.stringify({ tools: privateText }), '{unfinished', '', 'x'.repeat(65537)]) {
    const step = { name: 'fake_fn', summary: privateText, content, status: 'completed', activity: privateText, app: privateText };
    assert.deepEqual(activity.present(step), { kind: 'tool', status: 'completed', label: 'Finished a step', description: 'The tool returned a response. No specific outcome could be verified from the saved details.' });
    assert.doesNotMatch(JSON.stringify(activity.present(step)), /fake_fn|access_token|credential-private|private-id|<script>|\*\*/);
  }
  const hostile = Object.defineProperty({ status: 'completed' }, 'content', { get() { assert.fail('Must not invoke arbitrary getters'); } });
  assert.equal(activity.describe(hostile), 'The tool returned a response. No specific outcome could be verified from the saved details.');
  assert.equal(activity.label({ name: 'constructor', activity: '__proto__', status: 'completed' }), 'Finished a step');
  assert.equal(activity.label(Object.create({ name: 'list_connections', status: 'completed' })), 'Waiting to finish this step');
});

test('the same helper is available in the browser without bundling or network requests', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../admin-studio-activity'), 'utf8'), context);
  assert.equal(context.window.PureStudioModules.activity.describe({ name: 'list_connections', status: 'running' }), 'Checking which connected apps are available.');
});

test('server categorization covers connected account operations and recognizes explicit task failures', () => {
  for (const name of ['list_labels', 'list_messages', 'get_profile', 'list_available_accounts_or_orgs', 'retrieve_invoice']) assert.equal(activityFor('call_connection_tool', { tool_name: name }), 'read_records');
  for (const name of ['update_labels', 'modify_message', 'create_draft', 'create_refund']) assert.equal(activityFor('call_connection_tool', { tool_name: name }), 'update_records');
  for (const [name, content] of [['computer_action', { exit_code: 1, output: 'private' }], ['computer_action', { stopped: true }], ['generate_image', { request_sent: false, error: 'private' }], ['cancel_scheduled_task', { changed: false, error: 'private' }]]) {
    for (const value of [content, JSON.stringify(content)]) assert.equal(activityError(name, { content: value }).code, 'TOOL_REPORTED_ERROR');
  }
  assert.equal(activityError('read_file', { content: { exit_code: 1, error: 'source material' } }), null);
  assert.equal(activityError('computer_action', { content: { exit_code: 0 } }), null);
});

test('command details translate trusted exit codes and known output markers without exposing output', () => {
  const make = data => completed('computer_action', data, { activity: 'run_commands' });
  assert.equal(activity.describe(make({exit_code: 127, output: 'private-name: command not found'})), 'Exit code 127. The shell reported that a command was unavailable.');
  assert.equal(activity.describe(make({exit_code: 0, output: 'private-token\nℹ pass 107\nℹ fail 0'})), 'The test runner reported 107 passing tests and no failures.');
  assert.equal(activity.describe(make({exit_code: 0, output: ''})), 'Exited with code 0. The command produced no output.');
});

test('Vercel deployment activity reports the verified state without exposing hosts', () => {
  const text = JSON.stringify({ result: { deployment: { readyState: 'READY', target: 'production', url: 'private-host' } } });
  const step = completed('call_connection_tool', { content: [{ type: 'text', text }] }, { app: 'vercel', activity: 'read_records' });
  assert.equal(activity.describe(step), 'Vercel reported that the production deployment was ready.');
});

test('worker and registry activity describe only confirmed results, without source-provided display text',()=>{
  const secret='listing text should not appear';
  const data=items=>({results:[{source:'npm',status:'checked',items}]});
  assert.match(activity.describe(completed('capability_search',data([{id:secret},{id:'other'}]))),/two public listings/);
  assert.match(activity.describe(completed('capability_search',data([]))),/no matches/);
  assert.match(activity.describe(completed('capability_search',{results:[{status:'unavailable',items:[]}]})),/did not confirm/);
  assert.match(activity.describe(completed('capability_draft',{state:'draft',description:secret})),/No software was installed/);
  assert.match(activity.describe(completed('compute_catalog',{profiles:[{state:'ready'},{state:'offline'}]})),/one ready worker profile/);
  assert.equal(activity.describe(completed('compute_run',{state:'completed',artifact_ids:[secret]})),'The worker returned one verified file.');
  assert.doesNotMatch(activity.describe(completed('compute_run',{state:'failed',artifact_ids:[secret]})),/verified file/);
  assert.equal(activity.describe(completed('delegate_work',{state:'completed',total:3,completed:3})),'Completed three specialist tasks.');
  assert.doesNotMatch(activity.describe(completed('delegate_work',{state:'completed',total:3,completed:2})),/three specialist tasks/);
});
