'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createSessionStore, runSlashCommand, HELP_TEXT } = require('../companion/harness-session.cjs');
const { createAgent } = require('../companion/harness-loop.cjs');
const { createRegistry } = require('../companion/harness-tools.cjs');
const { createChain } = require('../companion/harness-providers.cjs');
const { createPermissions } = require('../companion/harness-permissions.cjs');
const { createLocalTransport } = require('../companion/harness-transport.cjs');
const { createCheckpointer } = require('../companion/harness-tools-exec.cjs');
const { createRedactor } = require('../companion/harness-util.cjs');

const SECRET = 'synthetic-session-secret-0123456789';

// ---------------------------------------------------------------------------------------------
// Helpers: a scripted fake model served through the real provider code.
// ---------------------------------------------------------------------------------------------

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function scriptedFetch(script) {
  const queue = script.slice();
  const requests = [];
  async function fetchImpl(_url, init) {
    const body = JSON.parse(init.body);
    requests.push(body);
    const next = queue.shift();
    if (next === undefined) return jsonResponse({ error: { message: 'the test script has no more replies' } }, 400);
    return jsonResponse(next);
  }
  fetchImpl.requests = requests;
  fetchImpl.queue = queue;
  return fetchImpl;
}

function say(text) {
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 200, completion_tokens: 100 } };
}

function toolTurn(name, args, id) {
  const calls = [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content: '', tool_calls: calls }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 200, completion_tokens: 100 } };
}

function makeSpec(overrides = {}) {
  return {
    id: 'venice/test-model', provider: 'venice', style: 'openai', model: 'test-model',
    baseUrl: 'https://api.venice.example/api/v1', apiKey: 'synthetic-venice-key-abcdef0123456789',
    contextWindow: 32768, maxOutput: 1024, priceIn: 1, priceOut: 1, priceKnown: true, vision: false, cache: false,
    ...overrides,
  };
}

async function tempDir(t, prefix) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function makeAgent(t, script) {
  const cwd = await tempDir(t, 'studio-session-cwd-');
  const home = await tempDir(t, 'studio-session-home-');
  const fetchImpl = scriptedFetch(script);
  const spec = makeSpec();
  const config = { models: { main: spec, subagent: spec, compact: spec }, all: [spec], maxSpendUsd: 5, maxTurns: 20, ssh: {}, webSearch: {} };
  const transport = createLocalTransport({ cwd });
  const checkpoint = createCheckpointer({ transport, sessionId: 'test', dir: path.join(home, 'checkpoints') });
  const permissions = createPermissions({ mode: 'auto' });
  const agent = createAgent({
    config,
    chain: createChain([spec], { fetchImpl, sleep: async () => {} }),
    registryFor: (ctx) => createRegistry(ctx),
    permissions,
    transport,
    checkpoint,
    deps: {},
  });
  const store = createSessionStore({ dir: path.join(home, 'sessions') });
  return { cwd, home, agent, config, permissions, checkpoint, store, fetchImpl };
}

// ---------------------------------------------------------------------------------------------
// Session store
// ---------------------------------------------------------------------------------------------

test('create returns an empty session with a YYYYMMDD-HHMMSS-xxxx id and the given metadata', async (t) => {
  const dir = await tempDir(t, 'studio-session-');
  const store = createSessionStore({ dir, now: () => Date.UTC(2026, 0, 31, 23, 59, 58) });
  const session = store.create({ cwd: '/work', target: 'vps', model: 'venice/test-model' });
  assert.match(session.id, /^20260131-235958-[0-9a-f]{4}$/);
  assert.equal(session.created, '2026-01-31T23:59:58.000Z');
  assert.equal(session.cwd, '/work');
  assert.equal(session.target, 'vps');
  assert.equal(session.model, 'venice/test-model');
  assert.deepEqual(session.messages, []);
  assert.deepEqual(session.todos, []);
  assert.equal(session.cost_usd, 0);
  assert.equal(fs.readdirSync(dir).length, 0, 'nothing is written until save');
});

test('sessions save to one private JSON file per id and load back unchanged', async (t) => {
  const dir = path.join(await tempDir(t, 'studio-session-'), 'nested', 'sessions');
  let clock = Date.UTC(2026, 1, 1, 10, 0, 0);
  const store = createSessionStore({ dir, now: () => clock });
  const session = store.create({ cwd: '/work', model: 'venice/test-model' });
  session.messages = [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read_file', arguments: '{"path":"a.txt"}' }] },
    { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: '{"content":"1\\thi"}' },
    { role: 'assistant', content: 'done' },
  ];
  session.todos = [{ content: 'x', status: 'pending' }];
  session.usage = { input_tokens: 5, output_tokens: 2, cached_tokens: 0, cache_write_tokens: 3, turns: 2 };
  session.cost_usd = 0.25;
  clock += 60000;
  const file = store.save(session);

  assert.equal(file, path.join(dir, `${session.id}.json`));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(dir), [`${session.id}.json`], 'no temp file is left behind');
  const loaded = store.load(session.id);
  assert.deepEqual(loaded.messages, session.messages);
  assert.deepEqual(loaded.todos, session.todos);
  assert.deepEqual(loaded.usage, session.usage);
  assert.equal(loaded.cost_usd, 0.25);
  assert.equal(loaded.updated, '2026-02-01T10:01:00.000Z');
  assert.equal(loaded.created, '2026-02-01T10:00:00.000Z');
});

test('list returns summaries newest first and latest returns the most recently saved session', async (t) => {
  const dir = await tempDir(t, 'studio-session-');
  let clock = Date.UTC(2026, 1, 1, 10, 0, 0);
  const store = createSessionStore({ dir, now: () => clock });
  assert.deepEqual(store.list(), []);
  assert.equal(store.latest(), null);
  const first = store.create({});
  first.messages = [{ role: 'user', content: 'first   task\nwith a second line' }];
  store.save(first);
  clock += 5000;
  const second = store.create({});
  second.messages = [{ role: 'user', content: [{ type: 'text', text: 'second task' }] }];
  second.cost_usd = 0.5;
  store.save(second);
  fs.writeFileSync(path.join(dir, '20260101-000000-zzzz.json'), 'not a session id');
  fs.writeFileSync(path.join(dir, '20260101-000000-abcd.json'), '{ broken json');

  const listed = store.list();
  assert.deepEqual(listed.map((entry) => entry.id), [second.id, first.id]);
  assert.equal(listed[0].title, 'second task');
  assert.equal(listed[0].cost_usd, 0.5);
  assert.equal(listed[1].title, 'first task with a second line');
  assert.equal(listed[1].messages, 1);
  assert.equal(store.latest().id, second.id);

  clock += 5000;
  store.save(first);
  assert.equal(store.latest().id, first.id, 'saving again makes it the latest');
});

test('load rejects ids that are malformed, missing or corrupt with distinct error codes', async (t) => {
  const dir = await tempDir(t, 'studio-session-');
  const store = createSessionStore({ dir });
  assert.throws(() => store.load('../../etc/passwd'), (error) => error.code === 'BAD_SESSION_ID');
  assert.throws(() => store.load(''), (error) => error.code === 'BAD_SESSION_ID');
  assert.throws(() => store.save({ id: 'nope' }), (error) => error.code === 'BAD_SESSION_ID');
  assert.throws(() => store.load('20260101-000000-abcd'), (error) => error.code === 'NO_SESSION');
  fs.writeFileSync(path.join(dir, '20260101-000000-abcd.json'), '{ broken');
  assert.throws(() => store.load('20260101-000000-abcd'), (error) => error.code === 'BAD_SESSION');
  fs.writeFileSync(path.join(dir, '20260101-000000-abce.json'), '{"id":"x"}');
  assert.throws(() => store.load('20260101-000000-abce'), (error) => error.code === 'BAD_SESSION');
  assert.throws(() => createSessionStore({}), (error) => error.code === 'NO_SESSION_DIR');
});

test('saving redacts secrets from message text and tool-call arguments but leaves image data intact', async (t) => {
  const dir = await tempDir(t, 'studio-session-');
  const store = createSessionStore({ dir, redact: createRedactor({ secrets: [SECRET] }) });
  const session = store.create({});
  const imageData = Buffer.from(`binary ${SECRET} binary`).toString('base64');
  session.messages = [
    { role: 'user', content: `my key is ${SECRET}` },
    { role: 'user', content: [{ type: 'text', text: `again ${SECRET}` }, { type: 'image', media_type: 'image/png', data: imageData }] },
    { role: 'assistant', content: `noted ${SECRET}`, tool_calls: [{ id: 'c1', name: 'shell', arguments: JSON.stringify({ command: `echo ${SECRET}` }) }] },
    { role: 'tool', tool_call_id: 'c1', name: 'shell', content: `{"stdout":"${SECRET}"}`, images: [{ media_type: 'image/png', data: imageData }] },
  ];
  const text = fs.readFileSync(store.save(session), 'utf8');
  assert.equal(text.includes(SECRET), false);
  assert.match(text, /\[redacted\]/);
  const loaded = store.load(session.id);
  assert.equal(loaded.messages[1].content[1].data, imageData);
  assert.equal(loaded.messages[3].images[0].data, imageData);
  assert.match(session.messages[0].content, new RegExp(SECRET), 'the live session object is not modified');
});

test('a conversation saved to disk can be resumed by a new agent that continues it', async (t) => {
  const first = await makeAgent(t, [toolTurn('todo_write', { todos: [{ content: 'remember me', status: 'pending' }] }, 't1'), say('The codeword is heron.')]);
  await first.agent.run('remember the codeword heron');
  const session = first.store.create({ cwd: first.cwd, model: 'venice/test-model' });
  Object.assign(session, { messages: first.agent.messages, todos: first.agent.todos, usage: first.agent.usage, cost_usd: first.agent.cost });
  first.store.save(session);

  const second = await makeAgent(t, [say('It was heron.')]);
  const loaded = first.store.load(session.id);
  second.agent.restore(loaded.messages, { todos: loaded.todos, usage: loaded.usage, cost_usd: loaded.cost_usd });
  const result = await second.agent.run('what was the codeword?');
  assert.equal(result.text, 'It was heron.');
  const sent = second.fetchImpl.requests[0].messages;
  assert.deepEqual(sent.map((message) => message.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'user']);
  assert.equal(sent[1].content, 'remember the codeword heron');
  assert.equal(sent[4].content, 'The codeword is heron.');
  assert.deepEqual(second.agent.todos, [{ content: 'remember me', status: 'pending' }]);
  assert.ok(second.agent.cost > first.agent.cost, 'spend carries over and keeps counting');
  assert.equal(second.agent.usage.turns, 3);
});

// ---------------------------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------------------------

test('a line that is not a slash command is not handled', async () => {
  assert.deepEqual(await runSlashCommand('fix the bug in /src/app.js', {}), { handled: false, output: '' });
  assert.deepEqual(await runSlashCommand('', {}), { handled: false, output: '' });
});

test('/help lists every command and an unknown command points to it', async () => {
  const help = await runSlashCommand('/help', {});
  assert.equal(help.handled, true);
  assert.equal(help.output, HELP_TEXT);
  for (const name of ['/help', '/compact', '/clear', '/model', '/cost', '/resume', '/mode', '/todos', '/rollback', '/selftest', '/exit']) {
    assert.ok(help.output.includes(name), `${name} is documented`);
  }
  const unknown = await runSlashCommand('/frobnicate now', {});
  assert.equal(unknown.handled, true);
  assert.match(unknown.output, /Unknown command \/frobnicate.*\/help/);
});

test('/exit and /quit ask the caller to exit', async () => {
  assert.deepEqual(await runSlashCommand('/exit', {}), { handled: true, output: '', exit: true });
  assert.equal((await runSlashCommand('  /QUIT  ', {})).exit, true);
});

test('/cost reports spend, the cap and token totals', async (t) => {
  const env = await makeAgent(t, [say('hi')]);
  await env.agent.run('hello');
  const result = await runSlashCommand('/cost', env);
  assert.match(result.output, /Spend: \$0\.0003 of \$5\.0000 allowed/);
  assert.match(result.output, /Tokens: 200 in \(0 read from cache, 0 written to cache\), 100 out, 1 model calls/);
});

test('/cost shows cache reads and cache writes, and a session saved without the counter shows 0', async (t) => {
  const cachedUsage = { prompt_tokens: 900, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 400, cache_write_tokens: 250 } };
  const env = await makeAgent(t, [{ ...say('hi'), usage: cachedUsage }]);
  await env.agent.run('hello');
  assert.equal(env.agent.usage.cache_write_tokens, 250);
  const result = await runSlashCommand('/cost', env);
  assert.match(result.output, /Tokens: 900 in \(400 read from cache, 250 written to cache\), 50 out, 1 model calls/);

  const older = { agent: { cost: 0, usage: { input_tokens: 7, output_tokens: 3, cached_tokens: 1, turns: 2 } }, config: {} };
  assert.match((await runSlashCommand('/cost', older)).output, /Tokens: 7 in \(1 read from cache, 0 written to cache\), 3 out, 2 model calls/);
});

test('/clear forgets the conversation', async (t) => {
  const env = await makeAgent(t, [say('hi')]);
  await env.agent.run('hello');
  assert.equal(env.agent.messages.length, 2);
  const result = await runSlashCommand('/clear', env);
  assert.equal(result.output, 'Conversation cleared.');
  assert.deepEqual(env.agent.messages, []);
});

test('/compact summarises older turns and says so, or reports that there is nothing to compact', async (t) => {
  const env = await makeAgent(t, [say('one'), say('two'), say('three'), say('four')]);
  assert.equal((await runSlashCommand('/compact', env)).output, 'Nothing to compact yet.');
  for (const line of ['first question', 'second question', 'third question', 'fourth question']) await env.agent.run(line);
  const before = env.agent.messages.length;
  const result = await runSlashCommand('/compact', env);
  assert.match(result.output, /^Compacted \(deterministic\): about \d+ -> \d+ tokens\.$/);
  assert.ok(env.agent.messages.length < before);
  assert.match(env.agent.messages[0].content, /^\[Summary of earlier conversation\]/);
});

test('/compact really summarises one long task, keeps the request, and can be repeated without losing it', async (t) => {
  const reads = Array.from({ length: 12 }, (_, index) => toolTurn('read_file', { path: `f${index}.txt` }, `r${index}`));
  const env = await makeAgent(t, [...reads, say('all twelve read'), toolTurn('read_file', { path: 'f0.txt' }, 'again'), toolTurn('read_file', { path: 'f1.txt' }, 'again2'), say('checked')]);
  for (let index = 0; index < 12; index += 1) fs.writeFileSync(path.join(env.cwd, `f${index}.txt`), `file ${index}\n`);
  await env.agent.run('ORIGINAL REQUEST: read all twelve files');
  assert.equal(env.agent.messages.length, 26);

  // Far below the context limit and nothing worth eliding: /compact must still summarise.
  const first = await runSlashCommand('/compact', env);
  assert.match(first.output, /^Compacted \(deterministic\): about \d+ -> \d+ tokens\.$/);
  assert.equal(env.agent.messages.length, 9, "the request, one summary and the newest turns");
  assert.equal(env.agent.messages[0].content, 'ORIGINAL REQUEST: read all twelve files');
  assert.match(env.agent.messages[1].content, /^\[Summary of earlier conversation\]/);

  // A second /compact later on merges into the one summary instead of stacking another or dropping the request.
  await env.agent.run('check the first two again');
  const second = await runSlashCommand('/compact', env);
  assert.match(second.output, /^Compacted \(deterministic\)/);
  const summaries = env.agent.messages.filter((message) => typeof message.content === 'string' && message.content.startsWith('[Summary of earlier conversation]'));
  assert.equal(summaries.length, 1);
  assert.match(summaries[0].content, /ORIGINAL REQUEST: read all twelve files/, 'the first request is carried in the merged summary');
  assert.ok(env.agent.messages.some((message) => message.content === 'check the first two again'), 'the current request is kept word for word');
});

test('/model shows the current model and switches through setModel', async (t) => {
  const env = await makeAgent(t, []);
  const shown = await runSlashCommand('/model', env);
  assert.match(shown.output, /Model: venice\/test-model/);
  assert.match(shown.output, /Configured: venice\/test-model/);

  assert.match((await runSlashCommand('/model groq/llama', env)).output, /not available/);
  const requested = [];
  env.setModel = async (id) => { requested.push(id); return id.toLowerCase(); };
  const switched = await runSlashCommand('/model Groq/Llama-3', env);
  assert.deepEqual(requested, ['Groq/Llama-3']);
  assert.equal(switched.output, 'Model set to groq/llama-3.');
  env.setModel = async () => { throw new Error('STUDIO_MODEL_MAIN must look like <provider>/<model>'); };
  const failed = await runSlashCommand('/model nonsense', env);
  assert.equal(failed.handled, true);
  assert.match(failed.output, /^\/model failed: STUDIO_MODEL_MAIN must look like/);
});

test('/mode shows, changes and validates the permission mode', async (t) => {
  const env = await makeAgent(t, []);
  assert.match((await runSlashCommand('/mode', env)).output, /Permission mode: auto/);
  assert.equal((await runSlashCommand('/mode plan', env)).output, 'Permission mode: plan.');
  assert.equal(env.permissions.mode, 'plan');
  assert.match((await runSlashCommand('/mode yolo', env)).output, /Unknown mode "yolo"/);
  assert.equal(env.permissions.mode, 'plan');
  await runSlashCommand('/mode ask', env);
  assert.equal(env.permissions.mode, 'ask');
});

test('/todos prints the task list with status marks', async (t) => {
  const env = await makeAgent(t, [
    toolTurn('todo_write', { todos: [{ content: 'read code', status: 'completed' }, { content: 'write fix', status: 'in_progress' }, { content: 'run tests', status: 'pending' }] }, 't1'),
    say('planned'),
  ]);
  assert.equal((await runSlashCommand('/todos', env)).output, 'No todos.');
  await env.agent.run('plan');
  assert.equal((await runSlashCommand('/todos', env)).output, '[x] read code\n[~] write fix\n[ ] run tests');
});

test('/rollback undoes the file changes of the last turn', async (t) => {
  const env = await makeAgent(t, [
    toolTurn('write_file', { path: 'kept.txt', content: 'changed\n' }, 'w1'),
    toolTurn('write_file', { path: 'created.txt', content: 'new\n' }, 'w2'),
    say('written'),
  ]);
  assert.match((await runSlashCommand('/rollback', env)).output, /^\/rollback failed: There is nothing to roll back/);
  fs.writeFileSync(path.join(env.cwd, 'kept.txt'), 'original\n');
  await env.agent.run('change files');
  assert.equal(fs.readFileSync(path.join(env.cwd, 'kept.txt'), 'utf8'), 'changed\n');
  assert.equal(fs.existsSync(path.join(env.cwd, 'created.txt')), true);

  const result = await runSlashCommand('/rollback', env);
  assert.match(result.output, /Rolled back to before checkpoint 1\./);
  assert.match(result.output, /Restored: .*kept\.txt/);
  assert.match(result.output, /Deleted: .*created\.txt/);
  assert.equal(fs.readFileSync(path.join(env.cwd, 'kept.txt'), 'utf8'), 'original\n');
  assert.equal(fs.existsSync(path.join(env.cwd, 'created.txt')), false);
  assert.match((await runSlashCommand('/rollback', { agent: env.agent })).output, /not available/);
});

test('/selftest prints one pass or fail line per model', async (t) => {
  const env = await makeAgent(t, []);
  assert.match((await runSlashCommand('/selftest', env)).output, /not available/);
  env.selfTest = async () => [
    { id: 'venice/test-model', ok: true, detail: 'Tool calling works (test-model).', ms: 12 },
    { id: 'groq/broken', ok: false, detail: 'The model did not call studio_ping.', ms: 30 },
  ];
  const result = await runSlashCommand('/selftest', env);
  const lines = result.output.split('\n');
  assert.match(lines[0], /^ok\s+venice\/test-model \(12 ms\) Tool calling works/);
  assert.match(lines[1], /^FAILED groq\/broken \(30 ms\) The model did not call/);
  env.selfTest = async () => [];
  assert.equal((await runSlashCommand('/selftest', env)).output, 'No models are configured.');
});

test('/resume lists saved sessions and restores one by id or "latest"', async (t) => {
  const env = await makeAgent(t, [say('answer one'), say('continuing')]);
  assert.equal((await runSlashCommand('/resume', env)).output, 'No saved sessions.');
  await env.agent.run('question one');
  const session = env.store.create({ cwd: env.cwd, model: 'venice/test-model' });
  Object.assign(session, { messages: env.agent.messages, usage: env.agent.usage, cost_usd: env.agent.cost });
  env.store.save(session);

  const listed = await runSlashCommand('/resume', env);
  assert.match(listed.output, /Continue one with \/resume <id>/);
  assert.ok(listed.output.includes(session.id));
  assert.match(listed.output, /question one/);

  env.agent.clear();
  const resumed = await runSlashCommand(`/resume ${session.id}`, env);
  assert.match(resumed.output, new RegExp(`^Resumed ${session.id} \\(2 messages, \\$0\\.0003 spent\\)\\.$`));
  assert.equal(env.agent.messages.length, 2);
  const next = await env.agent.run('and then?');
  assert.equal(next.text, 'continuing');
  assert.equal(env.fetchImpl.requests[1].messages[1].content, 'question one');

  // When the caller owns the session (the CLI does), it is handed the loaded session instead.
  const handed = [];
  const viaCallback = await runSlashCommand('/resume latest', { ...env, agent: env.agent, resume: async (loaded) => handed.push(loaded.id) });
  assert.deepEqual(handed, [session.id]);
  assert.match(viaCallback.output, /^Resumed /);

  assert.match((await runSlashCommand('/resume 20200101-000000-0000', env)).output, /^\/resume failed: There is no saved session/);
  assert.match((await runSlashCommand('/resume ../../x', env)).output, /^\/resume failed: A session id looks like/);
  assert.match((await runSlashCommand('/resume', { agent: env.agent })).output, /No session store/);
});
