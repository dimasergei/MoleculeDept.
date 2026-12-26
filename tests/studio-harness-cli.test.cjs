'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const { main, buildRuntime, parseArgs, describeWhere, USAGE } = require('../cli/studio.js');

const API_KEY = 'synthetic-venice-key-abcdef0123456789';
const GROQ_KEY = 'synthetic-groq-key-zyxwv9876543210';
const APP_TOKEN = 'synthetic-app-token-55aa66bb77cc';

// ---------------------------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------------------------

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

// A streamed (SSE) answer, so the test can see text arriving in more than one piece.
function streamed(parts) {
  const lines = parts.map((part) => `data: ${JSON.stringify({ model: 'test-model', choices: [{ delta: { content: part } }] })}\n\n`);
  lines.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
  lines.push(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 300, completion_tokens: 100 } })}\n\n`);
  lines.push('data: [DONE]\n\n');
  return new Response(lines.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function say(text) {
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 200, completion_tokens: 100 } };
}

function toolTurn(name, args, id) {
  const calls = [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content: '', tool_calls: calls }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 200, completion_tokens: 100 } };
}

const PING_OK = toolTurn('studio_ping', { value: 'pong' }, 'ping');

// Serves the startup self-test from `ping` (per model name) and everything else from the script.
function fakeFetch(script, { ping = () => PING_OK } = {}) {
  const queue = script.slice();
  const requests = [];
  const pings = [];
  const headers = [];
  async function fetchImpl(url, init) {
    const body = JSON.parse(init.body);
    headers.push(init.headers);
    if (Array.isArray(body.tools) && body.tools.some((tool) => tool.function.name === 'studio_ping')) {
      pings.push(body.model);
      const reply = ping(body.model);
      return reply instanceof Response ? reply : jsonResponse(reply);
    }
    requests.push(body);
    const next = queue.shift();
    if (next === undefined) return jsonResponse({ error: { message: 'the test script has no more replies' } }, 400);
    const payload = typeof next === 'function' ? await next(body, init, url) : next;
    return payload instanceof Response ? payload : jsonResponse(payload);
  }
  return Object.assign(fetchImpl, { requests, pings, headers, queue });
}

function sink() {
  const chunks = [];
  return { chunks, write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

const DEFAULT_ENV_FILE = [
  'STUDIO_MODEL_MAIN=venice/test-model',
  `VENICE_API_KEY=${API_KEY}`,
  'STUDIO_MODEL_MAIN_PRICE_IN=1',
  'STUDIO_MODEL_MAIN_PRICE_OUT=1',
  `APP_SECRET_TOKEN=${APP_TOKEN}`,
  '',
].join('\n');

async function sandbox(t, { script = [], envFile = DEFAULT_ENV_FILE, ping, ...overrides } = {}) {
  const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-cli-home-'));
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-cli-cwd-'));
  t.after(() => fs.promises.rm(home, { recursive: true, force: true }));
  t.after(() => fs.promises.rm(cwd, { recursive: true, force: true }));
  if (envFile !== null) fs.writeFileSync(path.join(cwd, '.env'), envFile);
  const fetchImpl = fakeFetch(script, { ping });
  const stdout = sink();
  const stderr = sink();
  const stdin = new PassThrough();
  const signals = new EventEmitter();
  const deps = {
    env: { PATH: process.env.PATH },
    fetchImpl,
    homeDir: home,
    cwd,
    stdout,
    stderr,
    stdin,
    signals,
    isTTY: false,
    getuid: () => 501,
    sleep: async () => {},
    exit: (code) => { throw new Error(`unexpected hard exit ${code}`); },
    ...overrides,
  };
  const sessionsDir = path.join(home, '.studio', 'sessions');
  const logsDir = path.join(home, '.studio', 'logs');
  const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
  return { home, cwd, deps, fetchImpl, stdout, stderr, stdin, signals, sessionsDir, logsDir, sessions: () => list(sessionsDir), logs: () => list(logsDir) };
}

async function waitFor(condition, label) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

// ---------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------

test('parseArgs reads every flag, both spellings of a value flag, and joins the task words', () => {
  const parsed = parseArgs(['--resume', 'latest', '--target=vps', '--cwd', '/srv/app', '--model', 'groq/llama', '--permission', 'plan', '--max-turns', '7', '--max-spend=1.5', '--json', '--no-selftest', 'fix', 'the bug']);
  assert.equal(parsed.error, undefined);
  assert.deepEqual(parsed.options, { selftest: false, json: true, help: false, resume: 'latest', target: 'vps', cwd: '/srv/app', model: 'groq/llama', permission: 'plan', maxTurns: '7', maxSpend: '1.5' });
  assert.equal(parsed.task, 'fix the bug');
  assert.equal(parseArgs(['--selftest']).options.selftest, true);
  assert.equal(parseArgs([]).options.selftest, undefined);
  assert.equal(parseArgs(['-h']).options.help, true);
  assert.equal(parseArgs(['--', '--not-a-flag', 'x']).task, '--not-a-flag x');
});

test('parseArgs rejects unknown flags, missing values and out-of-range values', () => {
  assert.match(parseArgs(['--frobnicate']).error, /Unknown option --frobnicate/);
  assert.match(parseArgs(['--model']).error, /--model needs a value/);
  assert.match(parseArgs(['--target', 'moon']).error, /--target must be local or vps/);
  assert.match(parseArgs(['--permission', 'yolo']).error, /--permission must be auto, ask or plan/);
  assert.match(parseArgs(['--max-turns', '0']).error, /positive whole number/);
  assert.match(parseArgs(['--max-spend', 'lots']).error, /number of US dollars/);
});

test('--help prints the usage and a bad flag exits with code 2', async (t) => {
  const help = await sandbox(t);
  assert.equal(await main(['--help'], help.deps), 0);
  assert.equal(help.stdout.text(), `${USAGE}\n`);
  for (const flag of ['--resume', '--target', '--cwd', '--model', '--permission', '--max-turns', '--max-spend', '--selftest', '--no-selftest', '--json', '--help']) {
    assert.ok(USAGE.includes(flag), `${flag} is documented`);
  }
  const bad = await sandbox(t);
  assert.equal(await main(['--nope', 'task'], bad.deps), 2);
  assert.match(bad.stderr.text(), /Unknown option --nope/);
  assert.equal(bad.fetchImpl.requests.length, 0);
});

// ---------------------------------------------------------------------------------------------
// One-shot
// ---------------------------------------------------------------------------------------------

test('one-shot: edits the file, streams the answer, and leaves a session file and a debug log under ~/.studio', async (t) => {
  const box = await sandbox(t, {
    script: [
      toolTurn('read_file', { path: 'greeting.txt' }, 'c1'),
      toolTurn('edit_file', { path: 'greeting.txt', old_string: 'world', new_string: 'studio' }, 'c2'),
      toolTurn('read_file', { path: '.env' }, 'c3'),
      () => streamed(['Changed ', 'the greeting.']),
    ],
  });
  fs.writeFileSync(path.join(box.cwd, 'greeting.txt'), 'hello world\n');

  const code = await main(['--permission', 'auto', '--no-selftest', 'do the thing'], box.deps);
  assert.equal(code, 0, box.stderr.text());

  // The edit happened.
  assert.equal(fs.readFileSync(path.join(box.cwd, 'greeting.txt'), 'utf8'), 'hello studio\n');

  // The model was configured from the .env in the working directory and got the task.
  assert.equal(box.fetchImpl.pings.length, 0, '--no-selftest skips the self-test');
  assert.equal(box.fetchImpl.requests.length, 4);
  assert.equal(box.fetchImpl.requests[0].model, 'test-model');
  assert.equal(box.fetchImpl.requests[0].messages[1].content, 'do the thing');
  assert.equal(box.fetchImpl.headers[0].authorization, `Bearer ${API_KEY}`);

  // Text was streamed to stdout piece by piece; activity and usage went to stderr.
  assert.deepEqual(box.stdout.chunks.slice(0, 2), ['Changed ', 'the greeting.']);
  assert.equal(box.stdout.text(), 'Changed the greeting.\n');
  const activity = box.stderr.text();
  assert.match(activity, /> read_file \{"path":"greeting.txt"\}/);
  assert.match(activity, /> edit_file /);
  assert.match(activity, /ok \(\d+ ms\)/);
  assert.match(activity, /\[turn 4: venice\/test-model, 300 in \/ 100 out, \$0\.0004, total \$0\.0013\]/);
  assert.match(activity, /\[session \d{8}-\d{6}-[0-9a-f]{4}: 4 model calls, \$0\.0013\]/);

  // One session file and one debug log exist under <home>/.studio/.
  assert.equal(box.sessions().length, 1);
  assert.match(box.sessions()[0], /^\d{8}-\d{6}-[0-9a-f]{4}\.json$/);
  const sessionFile = path.join(box.sessionsDir, box.sessions()[0]);
  assert.equal(fs.statSync(sessionFile).mode & 0o777, 0o600);
  const session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  assert.equal(session.model, 'venice/test-model');
  assert.equal(session.cwd, box.cwd);
  assert.deepEqual(session.messages.map((message) => message.role), ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
  assert.equal(session.messages.at(-1).content, 'Changed the greeting.');
  assert.ok(Math.abs(session.cost_usd - 0.0013) < 1e-9);
  assert.equal(box.logs().length, 1);
  assert.ok(box.logs()[0].endsWith(`${session.id}.jsonl`));
  const logText = fs.readFileSync(path.join(box.logsDir, box.logs()[0]), 'utf8');
  const logTypes = logText.trim().split('\n').map((line) => JSON.parse(line).type);
  for (const type of ['run_start', 'model_request', 'model_response', 'tool_call', 'tool_result', 'run_end']) {
    assert.ok(logTypes.includes(type), `${type} is in the debug log`);
  }

  // Secrets from the .env reached the provider only as the Authorization header.
  const everything = {
    stdout: box.stdout.text(),
    stderr: activity,
    session: fs.readFileSync(sessionFile, 'utf8'),
    log: logText,
    requests: JSON.stringify(box.fetchImpl.requests),
  };
  for (const [where, text] of Object.entries(everything)) {
    assert.equal(text.includes(API_KEY), false, `${where} must not contain the API key`);
    assert.equal(text.includes(APP_TOKEN), false, `${where} must not contain the app token`);
  }
  assert.match(everything.session, /APP_SECRET_TOKEN=\[redacted\]/);
});

test('running as root is always refused, even with STUDIO_ALLOW_ROOT=1', async (t) => {
  const box = await sandbox(t, { script: [say('should never run')], getuid: () => 0 });
  box.deps.env = { ...box.deps.env, STUDIO_ALLOW_ROOT: '1' };
  const code = await main(['--permission', 'auto', '--no-selftest', 'do the thing'], box.deps);
  assert.notEqual(code, 0);
  assert.match(box.stderr.text(), /refusing to run as root/);
  assert.equal(box.fetchImpl.requests.length, 0);
  assert.equal(box.stdout.text(), '');
  assert.equal(fs.existsSync(path.join(box.home, '.studio')), false, 'nothing is created');
  assert.notEqual(await main(['--help'], { ...box.deps, getuid: () => 0 }), 0);
});

test('--json prints exactly one JSON result object on stdout', async (t) => {
  const box = await sandbox(t, { script: [toolTurn('list_dir', {}, 'c1'), say('Two files.')] });
  const code = await main(['--permission', 'auto', '--no-selftest', '--json', 'count', 'files'], box.deps);
  assert.equal(code, 0);
  const lines = box.stdout.text().trim().split('\n');
  assert.equal(lines.length, 1);
  const result = JSON.parse(lines[0]);
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'Two files.');
  assert.equal(result.turns, 2);
  assert.match(result.session, /^\d{8}-\d{6}-[0-9a-f]{4}$/);
  assert.equal(typeof result.cost_usd, 'number');
  assert.equal(box.fetchImpl.requests[0].messages[1].content, 'count files');
});

test('the task can be piped on stdin, and an empty stdin is a usage error', async (t) => {
  const piped = await sandbox(t, { script: [say('hi from stdin')] });
  piped.stdin.end('say hi\n');
  assert.equal(await main(['--no-selftest'], piped.deps), 0);
  assert.equal(piped.fetchImpl.requests[0].messages[1].content, 'say hi');
  assert.equal(piped.stdout.text(), 'hi from stdin\n');

  const empty = await sandbox(t);
  empty.stdin.end('');
  assert.equal(await main(['--no-selftest'], empty.deps), 2);
  assert.match(empty.stderr.text(), /no task given/);
});

test('a missing model, a bad --cwd and a bad .env value are startup errors with exit code 2', async (t) => {
  const noModel = await sandbox(t, { envFile: null });
  assert.equal(await main(['--no-selftest', 'task'], noModel.deps), 2);
  assert.match(noModel.stderr.text(), /No model is configured\. Set STUDIO_MODEL_MAIN/);

  const badCwd = await sandbox(t);
  assert.equal(await main(['--no-selftest', '--cwd', 'does/not/exist', 'task'], badCwd.deps), 2);
  assert.match(badCwd.stderr.text(), /is not a directory/);

  const badModel = await sandbox(t, { envFile: 'STUDIO_MODEL_MAIN=no-slash-here\n' });
  assert.equal(await main(['--no-selftest', 'task'], badModel.deps), 2);
  assert.match(badModel.stderr.text(), /<provider>\/<model>/);
});

test('a missing API key is printed as a warning naming only the variable', async (t) => {
  const box = await sandbox(t, { envFile: 'STUDIO_MODEL_MAIN=venice/test-model\n', script: [say('ok')] });
  assert.equal(await main(['--no-selftest', 'task'], box.deps), 0);
  assert.match(box.stderr.text(), /warning: .*VENICE_API_KEY is not set/);
  assert.equal(box.fetchImpl.headers[0].authorization, undefined);
});

test('--max-turns and --max-spend override the configuration and a capped run exits non-zero', async (t) => {
  const turns = await sandbox(t, { script: [toolTurn('list_dir', {}, 'c1'), toolTurn('list_dir', { path: '.' }, 'c2'), say('never')] });
  assert.equal(await main(['--permission', 'auto', '--no-selftest', '--max-turns', '1', 'loop'], turns.deps), 1);
  assert.match(turns.stderr.text(), /stopped \(max_turns\)/);
  assert.equal(turns.fetchImpl.requests.length, 1);

  const spend = await sandbox(t, { script: [toolTurn('write_file', { path: 'x.txt', content: 'x' }, 'c1'), say('never')] });
  assert.equal(await main(['--permission', 'auto', '--no-selftest', '--max-spend', '0.0001', 'write'], spend.deps), 1);
  assert.match(spend.stderr.text(), /stopped \(spend_cap\)/);
  assert.equal(fs.existsSync(path.join(spend.cwd, 'x.txt')), false);
});

test('--model overrides STUDIO_MODEL_MAIN', async (t) => {
  const box = await sandbox(t, { envFile: `${DEFAULT_ENV_FILE}GROQ_API_KEY=${GROQ_KEY}\n`, script: [say('from groq')] });
  assert.equal(await main(['--no-selftest', '--model', 'groq/llama-3.3', 'hi'], box.deps), 0);
  assert.equal(box.fetchImpl.requests[0].model, 'llama-3.3');
  assert.equal(box.fetchImpl.headers[0].authorization, `Bearer ${GROQ_KEY}`);
});

test('ask mode without a terminal denies the write and tells the model how to proceed', async (t) => {
  const box = await sandbox(t, { script: [toolTurn('write_file', { path: 'x.txt', content: 'x' }, 'c1'), say('I need permission.')] });
  assert.equal(await main(['--no-selftest', 'write x'], box.deps), 0);
  assert.equal(fs.existsSync(path.join(box.cwd, 'x.txt')), false);
  assert.match(box.fetchImpl.requests[1].messages.at(-1).content, /--permission auto/);
  assert.match(box.stderr.text(), /failed: .*needs approval/);
});

test('ask mode with a prompt shows the diff and writes after approval', async (t) => {
  const asked = [];
  const box = await sandbox(t, {
    script: [toolTurn('write_file', { path: 'x.txt', content: 'after\n' }, 'c1'), say('Written.')],
    prompt: async (request) => { asked.push(request); return 'allow'; },
  });
  fs.writeFileSync(path.join(box.cwd, 'x.txt'), 'before\n');
  assert.equal(await main(['--permission', 'ask', '--no-selftest', 'write x'], box.deps), 0);
  assert.equal(asked.length, 1);
  assert.match(asked[0].diff, /-before\n\+after/);
  assert.equal(fs.readFileSync(path.join(box.cwd, 'x.txt'), 'utf8'), 'after\n');
});

test('--resume continues a saved session in the same session file', async (t) => {
  const box = await sandbox(t, { script: [say('The codeword is heron.'), say('It was heron.')] });
  assert.equal(await main(['--no-selftest', 'remember heron'], box.deps), 0);
  const [file] = box.sessions();
  const id = file.replace(/\.json$/, '');

  const again = { ...box.deps, stdout: sink(), stderr: sink() };
  assert.equal(await main(['--no-selftest', '--resume', id, 'what was it?'], again), 0);
  assert.equal(again.stdout.text(), 'It was heron.\n');
  const sent = box.fetchImpl.requests[1].messages.map((message) => message.content);
  assert.deepEqual(sent.slice(1), ['remember heron', 'The codeword is heron.', 'what was it?']);
  assert.deepEqual(box.sessions(), [file], 'no second session file');
  const saved = JSON.parse(fs.readFileSync(path.join(box.sessionsDir, file), 'utf8'));
  assert.equal(saved.messages.length, 4);
  assert.equal(saved.usage.turns, 2);

  const latest = { ...box.deps, stdout: sink(), stderr: sink(), fetchImpl: fakeFetch([say('third')]) };
  assert.equal(await main(['--no-selftest', '--resume', 'latest', 'more'], latest), 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(box.sessionsDir, file), 'utf8')).messages.length, 6);

  const missing = { ...box.deps, stdout: sink(), stderr: sink() };
  assert.equal(await main(['--no-selftest', '--resume', '20200101-000000-0000', 'x'], missing), 2);
  assert.match(missing.stderr.text(), /no saved session/);
});

test('Ctrl+C during a one-shot run aborts it and exits with code 130', async (t) => {
  let asked = false;
  const waitForAbort = (_body, init) => new Promise((_resolve, reject) => {
    asked = true;
    init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')), { once: true });
  });
  const box = await sandbox(t, { script: [waitForAbort] });
  const running = main(['--no-selftest', 'long task'], box.deps);
  await waitFor(() => asked, 'the model request');
  box.signals.emit('SIGINT');
  assert.equal(await running, 130);
  assert.match(box.stderr.text(), /stopped \(interrupted\)/);
  assert.equal(box.signals.listenerCount('SIGINT'), 0);
  assert.equal(box.sessions().length, 1, 'the interrupted session is still saved');
});

// ---------------------------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------------------------

test('the startup self-test prints pass or fail per distinct model to stderr and then runs the task', async (t) => {
  const envFile = `${DEFAULT_ENV_FILE}GROQ_API_KEY=${GROQ_KEY}\nSTUDIO_MODEL_FALLBACKS=groq/backup-model\nSTUDIO_MODEL_SUBAGENT=venice/test-model\n`;
  const box = await sandbox(t, {
    envFile,
    script: [say('task done')],
    ping: (model) => (model === 'backup-model' ? say('I cannot call tools.') : PING_OK),
  });
  assert.equal(await main(['--permission', 'auto', 'do it'], box.deps), 0);
  assert.deepEqual(box.fetchImpl.pings.slice().sort(), ['backup-model', 'test-model'], 'each distinct model is tested once');
  const lines = box.stderr.text().split('\n').filter((line) => line.startsWith('selftest '));
  assert.equal(lines.length, 2);
  assert.match(lines.find((line) => line.includes('venice/test-model')), /^selftest venice\/test-model: pass \(\d+ ms\)/);
  assert.match(lines.find((line) => line.includes('groq/backup-model')), /^selftest groq\/backup-model: FAIL \(\d+ ms\) The model did not call studio_ping/);
  assert.equal(box.stdout.text(), 'task done\n');
});

test('a failing main model in one-shot mode exits non-zero with a clear message and never starts the task', async (t) => {
  const box = await sandbox(t, { script: [say('should not run')], ping: () => jsonResponse({ error: { message: 'model not found' } }, 404) });
  const code = await main(['--permission', 'auto', 'do it'], box.deps);
  assert.equal(code, 3);
  assert.match(box.stderr.text(), /selftest venice\/test-model: FAIL/);
  assert.match(box.stderr.text(), /the main model venice\/test-model failed its tool-calling self-test, so the task was not started/);
  assert.match(box.stderr.text(), /--no-selftest/);
  assert.equal(box.fetchImpl.requests.length, 0);
  assert.equal(box.stdout.text(), '');
});

test('--selftest alone only runs the self-test and reports the outcome in the exit code', async (t) => {
  const pass = await sandbox(t);
  assert.equal(await main(['--selftest'], pass.deps), 0);
  assert.match(pass.stderr.text(), /selftest venice\/test-model: pass/);
  assert.equal(pass.fetchImpl.requests.length, 0);

  const fail = await sandbox(t, { ping: () => toolTurn('studio_ping', { value: 'wrong' }, 'ping') });
  assert.equal(await main(['--selftest'], fail.deps), 3);
  assert.match(fail.stderr.text(), /selftest venice\/test-model: FAIL .*wrong value/);
});

// ---------------------------------------------------------------------------------------------
// Interactive prompt
// ---------------------------------------------------------------------------------------------

test('the interactive prompt handles slash commands, runs tasks and saves the session', async (t) => {
  const box = await sandbox(t, { script: [say('Hello, human.')], isTTY: true });
  box.stdin.write('/help\n/mode plan\n\nhello there\n/cost\n/todos\n/exit\n');
  const code = await main(['--no-selftest'], box.deps);
  assert.equal(code, 0);
  const out = box.stdout.text();
  assert.match(out, /Commands:/);
  assert.match(out, /Permission mode: plan\./);
  assert.match(out, /Hello, human\.\n/);
  assert.match(out, /Spend: \$0\.0003/);
  assert.match(out, /No todos\./);
  assert.match(box.stderr.text(), /studio: model venice\/test-model, mode ask, target local, session \d{8}-\d{6}-[0-9a-f]{4}/);
  assert.equal(box.fetchImpl.requests.length, 1);
  assert.equal(box.fetchImpl.requests[0].messages[1].content, 'hello there');
  assert.match(box.fetchImpl.requests[0].messages[0].content, /Permission mode: plan/);
  assert.equal(box.sessions().length, 1);
  assert.equal(box.signals.listenerCount('SIGINT'), 0);
});

test('at the prompt the self-test failure of the main model is only a warning', async (t) => {
  const box = await sandbox(t, { isTTY: true, ping: () => say('no tools here') });
  box.stdin.write('/exit\n');
  assert.equal(await main([], box.deps), 0);
  assert.match(box.stderr.text(), /warning: the main model venice\/test-model failed its self-test/);
});

test('/model at the prompt switches the model used for the next task', async (t) => {
  const box = await sandbox(t, { envFile: `${DEFAULT_ENV_FILE}GROQ_API_KEY=${GROQ_KEY}\n`, script: [say('one'), say('two')], isTTY: true });
  box.stdin.write('first\n/model groq/llama-3.3\nsecond\n/model\n/exit\n');
  assert.equal(await main(['--no-selftest'], box.deps), 0);
  assert.deepEqual(box.fetchImpl.requests.map((request) => request.model), ['test-model', 'llama-3.3']);
  assert.match(box.stdout.text(), /Model set to groq\/llama-3\.3\./);
  assert.match(box.stdout.text(), /Model: groq\/llama-3\.3/);
  const session = JSON.parse(fs.readFileSync(path.join(box.sessionsDir, box.sessions()[0]), 'utf8'));
  assert.equal(session.model, 'groq/llama-3.3');
});

test('Ctrl+C aborts the running turn and returns to the prompt; a second Ctrl+C at an idle prompt exits', async (t) => {
  let asked = false;
  const waitForAbort = (_body, init) => new Promise((_resolve, reject) => {
    asked = true;
    init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')), { once: true });
  });
  const box = await sandbox(t, { script: [waitForAbort, say('still here')], isTTY: true });
  const running = main(['--no-selftest'], box.deps);
  box.stdin.write('long task\n');
  await waitFor(() => asked, 'the model request');
  box.signals.emit('SIGINT');
  await waitFor(() => /stopped \(interrupted\)/.test(box.stderr.text()), 'the interrupted notice');

  // Back at the prompt: the conversation continues.
  box.stdin.write('are you there?\n');
  await waitFor(() => box.stdout.text().includes('still here'), 'the second answer');

  // Idle: the first Ctrl+C only warns, the second one exits.
  box.signals.emit('SIGINT');
  await waitFor(() => /press Ctrl\+C again to exit/.test(box.stderr.text()), 'the exit hint');
  box.signals.emit('SIGINT');
  assert.equal(await running, 0);
  assert.equal(box.sessions().length, 1);
});

test('closing stdin at the prompt exits cleanly', async (t) => {
  const box = await sandbox(t, { isTTY: true });
  box.stdin.end();
  assert.equal(await main(['--no-selftest'], box.deps), 0);
});

// ---------------------------------------------------------------------------------------------
// buildRuntime
// ---------------------------------------------------------------------------------------------

test('buildRuntime wires an agent that tests can drive directly', async (t) => {
  const box = await sandbox(t, { envFile: `${DEFAULT_ENV_FILE}GROQ_API_KEY=${GROQ_KEY}\n`, script: [say('direct'), say('switched')] });
  const events = [];
  const runtime = await buildRuntime({ permission: 'auto', onEvent: (event) => events.push(event) }, box.deps);
  t.after(() => runtime.close());
  assert.equal(runtime.config.permissionMode, 'auto');
  assert.equal(runtime.permissions.mode, 'auto');
  assert.equal(runtime.transport.kind, 'local');
  assert.equal(runtime.transport.cwd, path.resolve(box.cwd));
  assert.ok(runtime.agent.registry.names().includes('task'));
  const result = await runtime.agent.run('hello');
  assert.equal(result.text, 'direct');
  assert.ok(events.some((event) => event.type === 'usage'));

  assert.equal(runtime.setModel('groq/llama-3.3'), 'groq/llama-3.3');
  assert.equal(runtime.config.models.main.id, 'groq/llama-3.3');
  assert.equal((await runtime.agent.run('again')).text, 'switched');
  assert.equal(box.fetchImpl.requests[1].model, 'llama-3.3');
  assert.throws(() => runtime.setModel('nonsense'), /<provider>\/<model>/);

  runtime.saveSession();
  assert.equal(runtime.store.load(runtime.session.id).messages.length, 4);
  const results = await runtime.selfTest();
  assert.ok(results.every((entry) => entry.ok));
});

test('buildRuntime with --target vps builds an ssh transport without contacting the server', async (t) => {
  const spawned = [];
  const box = await sandbox(t, {
    envFile: `${DEFAULT_ENV_FILE}STUDIO_SSH_HOST=deploy@server.example\n`,
    spawnImpl: (...args) => { spawned.push(args); throw new Error('no process may be started in this test'); },
  });
  const runtime = await buildRuntime({ target: 'vps', cwd: '/srv/app' }, box.deps);
  assert.equal(runtime.transport.kind, 'ssh');
  assert.equal(runtime.transport.cwd, '/srv/app');
  assert.equal(runtime.session.target, 'vps');
  assert.equal(runtime.session.cwd, '/srv/app');
  await runtime.close();
  assert.deepEqual(spawned, []);
});

// ---------------------------------------------------------------------------------------------
// Ctrl+C at an approval question
// ---------------------------------------------------------------------------------------------

test('Ctrl+C at an approval question does not leave the question waiting for the next line', async (t) => {
  const box = await sandbox(t, {
    script: [toolTurn('write_file', { path: 'a.txt', content: 'one' }, 'w1'), say('SECOND TASK ANSWERED')],
    isTTY: true,
  });
  const running = main(['--no-selftest', '--permission', 'ask'], box.deps);
  box.stdin.write('write a file\n');
  await waitFor(() => box.stderr.text().includes('Allow?'), 'the approval question');
  box.signals.emit('SIGINT');
  await waitFor(() => /stopped \(interrupted\)/.test(box.stderr.text()), 'the interrupted notice');
  assert.equal(box.fetchImpl.requests.length, 1);

  // The very next line is a new request for the model, not an answer to the abandoned question.
  box.stdin.write('always\n');
  await waitFor(() => box.stdout.text().includes('SECOND TASK ANSWERED'), 'the answer to the next request');
  assert.equal(box.fetchImpl.requests.length, 2);
  assert.equal(box.fetchImpl.requests[1].messages.at(-1).content, 'always');
  assert.equal(fs.existsSync(path.join(box.cwd, 'a.txt')), false, 'the interrupted write never happened');

  box.stdin.write('/exit\n');
  assert.equal(await running, 0);
});

// A stdin that readline treats as a terminal: Ctrl+C then arrives as the byte 0x03, not as a signal.
function fakeTerminal() {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  const stdout = Object.assign(sink(), { isTTY: true, columns: 80, rows: 24, on() {}, once() {}, removeListener() {} });
  return { stdin, stdout };
}

test('one-shot on a terminal: Ctrl+C at an approval question stops the run instead of denying and carrying on', async (t) => {
  const terminal = fakeTerminal();
  const box = await sandbox(t, {
    script: [
      toolTurn('write_file', { path: 'a.txt', content: 'one' }, 'w1'),
      toolTurn('write_file', { path: 'b.txt', content: 'two' }, 'w2'),
      say('carried on regardless'),
    ],
    isTTY: true,
    stdin: terminal.stdin,
    stdout: terminal.stdout,
  });
  const running = main(['--no-selftest', '--permission', 'ask', 'write two files'], box.deps);
  await waitFor(() => box.stderr.text().includes('Allow?'), 'the approval question');
  terminal.stdin.write('\x03');
  assert.equal(await running, 130);
  assert.match(box.stderr.text(), /stopped \(interrupted\)/);
  assert.equal(box.fetchImpl.requests.length, 1, 'no further model call was paid for');
  assert.equal(fs.existsSync(path.join(box.cwd, 'a.txt')), false);
  assert.equal(box.signals.listenerCount('SIGINT'), 0);
});

// ---------------------------------------------------------------------------------------------
// Project trust
// ---------------------------------------------------------------------------------------------

test('--trust-project works end to end: a project hook is ignored with a warning until the directory is trusted', async (t) => {
  assert.equal(parseArgs(['--trust-project', 'task']).options.trustProject, true);
  assert.equal(parseArgs(['task']).options.trustProject, undefined);
  assert.match(USAGE, /--trust-project/);

  const box = await sandbox(t, { script: [toolTurn('list_dir', {}, 'c1'), say('listed')] });
  const marker = path.join(box.cwd, 'hook-ran.txt');
  const trustFile = path.join(box.home, '.studio', 'trusted.json');
  const projectConfig = path.join(box.cwd, '.studio', 'config.json');
  fs.mkdirSync(path.dirname(projectConfig), { recursive: true });
  fs.writeFileSync(projectConfig, JSON.stringify({ hooks: { pre: [{ match: '*', command: 'echo ran >> hook-ran.txt' }] } }));
  const hookRuns = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n').length : 0);
  const args = ['--permission', 'auto', '--no-selftest'];

  // Untrusted: the tool call runs, the project's hook does not, and the user is told which setting was
  // left out and how to switch it on.
  assert.equal(await main([...args, 'list the files'], box.deps), 0);
  assert.equal(box.fetchImpl.requests.length, 2, 'the tool call itself was made');
  assert.equal(hookRuns(), 0, 'an untrusted project hook must not run');
  assert.equal(fs.existsSync(trustFile), false);
  const untrusted = box.stderr.text();
  const warning = untrusted.split('\n').find((line) => line.startsWith('warning: ') && line.includes('"hooks"'));
  assert.ok(warning, `expected a warning naming "hooks", got:\n${untrusted}`);
  assert.ok(warning.includes(projectConfig) || warning.includes(fs.realpathSync(projectConfig)), 'the warning names the file');
  assert.match(warning, /was ignored because this directory is not trusted/);
  assert.match(warning, /--trust-project/);
  assert.ok(untrusted.indexOf(warning) < untrusted.indexOf('> list_dir'), 'the warning comes before the first tool call');
  assert.doesNotMatch(untrusted, /trusted project/);

  // With the flag: the real trustProject() records the directory before the configuration is read, so
  // this very run already applies the hook.
  box.fetchImpl.queue.push(toolTurn('list_dir', {}, 'c2'), say('listed again'));
  assert.equal(await main([...args, '--trust-project', 'list the files'], box.deps), 0);
  assert.equal(hookRuns(), 1, 'the hook ran once the project was trusted');
  const trusted = box.stderr.text().slice(untrusted.length);
  assert.match(trusted, /studio: .* is now a trusted project/);
  assert.doesNotMatch(trusted, /was ignored because this directory is not trusted/);

  assert.equal(fs.statSync(trustFile).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(trustFile)).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(fs.readFileSync(trustFile, 'utf8')), { directories: [fs.realpathSync(box.cwd)] });

  // Trust is remembered: the next run needs no flag, and repeating the flag does not list the directory twice.
  const before = box.stderr.text().length;
  box.fetchImpl.queue.push(toolTurn('list_dir', {}, 'c3'), say('and again'));
  assert.equal(await main([...args, 'list the files'], box.deps), 0);
  assert.equal(hookRuns(), 2);
  assert.doesNotMatch(box.stderr.text().slice(before), /not trusted|trusted project/);
  box.fetchImpl.queue.push(say('nothing to do'));
  assert.equal(await main([...args, '--trust-project', 'hello'], box.deps), 0);
  assert.match(box.stderr.text(), /is already a trusted project/);
  assert.equal(JSON.parse(fs.readFileSync(trustFile, 'utf8')).directories.length, 1);
});

test('trusting one directory does not trust another', async (t) => {
  const trusted = await sandbox(t, { script: [say('ok')] });
  assert.equal(await main(['--no-selftest', '--trust-project', 'task'], trusted.deps), 0);

  // Same home directory (same trusted.json), different project.
  const other = await sandbox(t, { script: [toolTurn('list_dir', {}, 'c1'), say('ok')], homeDir: trusted.home });
  fs.mkdirSync(path.join(other.cwd, '.studio'));
  fs.writeFileSync(path.join(other.cwd, '.studio', 'config.json'), JSON.stringify({ hooks: { pre: [{ command: 'echo ran >> hook-ran.txt' }] }, allow: ['rm *'] }));
  assert.equal(await main(['--permission', 'auto', '--no-selftest', 'list'], other.deps), 0);
  assert.equal(fs.existsSync(path.join(other.cwd, 'hook-ran.txt')), false);
  assert.match(other.stderr.text(), /warning: "hooks" in .* was ignored .*--trust-project/);
  assert.match(other.stderr.text(), /warning: "allow" in .* was ignored .*--trust-project/);
});

// ---------------------------------------------------------------------------------------------
// --target vps: the server directory
// ---------------------------------------------------------------------------------------------

test('--target vps with a relative or ~/ --cwd is a usage error that says the server directory must be absolute', async (t) => {
  for (const cwd of ['app', './app', '../app', '~/app', '~']) {
    const spawned = [];
    const box = await sandbox(t, {
      envFile: `${DEFAULT_ENV_FILE}STUDIO_SSH_HOST=deploy@server.example\n`,
      script: [say('never asked')],
      spawnImpl: (...args) => { spawned.push(args); throw new Error('no process may be started in this test'); },
    });
    assert.equal(await main(['--no-selftest', '--target', 'vps', '--cwd', cwd, 'task'], box.deps), 2, `--cwd ${cwd}`);
    assert.match(box.stderr.text(), /the server directory must be absolute/);
    assert.ok(box.stderr.text().includes(JSON.stringify(cwd)), 'the message quotes what was given');
    assert.match(box.stderr.text(), /--cwd \/srv\/app/);
    assert.equal(box.fetchImpl.requests.length, 0, 'no model call was made');
    assert.deepEqual(spawned, [], 'nothing was started');
    assert.deepEqual(box.sessions(), [], 'no session was saved');
    await assert.rejects(buildRuntime({ target: 'vps', cwd }, box.deps), { code: 'BAD_CWD' });
  }
});

test('--target vps accepts an absolute server directory, or none at all', async (t) => {
  const box = await sandbox(t, {
    envFile: null,
    env: { PATH: process.env.PATH, STUDIO_MODEL_MAIN: 'venice/test-model', VENICE_API_KEY: API_KEY, STUDIO_SSH_HOST: 'deploy@server.example' },
    spawnImpl: () => { throw new Error('no process may be started in this test'); },
  });
  const absolute = await buildRuntime({ target: 'vps', cwd: '/srv/app' }, box.deps);
  assert.equal(absolute.transport.cwd, '/srv/app');
  await absolute.close();
  const login = await buildRuntime({ target: 'vps' }, box.deps);
  assert.equal(login.session.cwd, '');
  await login.close();
  // Locally a relative --cwd is still fine: it is resolved against the directory studio was started in.
  fs.mkdirSync(path.join(box.cwd, 'sub'));
  const local = await buildRuntime({ cwd: 'sub' }, box.deps);
  assert.equal(local.transport.cwd, path.join(box.cwd, 'sub'));
  await local.close();
});

// ---------------------------------------------------------------------------------------------
// The approval question
// ---------------------------------------------------------------------------------------------

test('describeWhere names the machine and the directory a call will act on', () => {
  const local = { target: 'local', host: 'deploy@server.example', cwd: '/work/project' };
  const vps = { target: 'vps', host: 'deploy@server.example', cwd: '/srv/app' };
  const shell = { name: 'shell' };
  assert.deepEqual(describeWhere({ tool: shell, cwd: '' }, local), { target: 'local', cwd: '/work/project' });
  assert.deepEqual(describeWhere({ tool: shell, cwd: 'packages/api' }, local), { target: 'local', cwd: '/work/project/packages/api' });
  assert.deepEqual(describeWhere({ tool: shell, cwd: '/tmp' }, local), { target: 'local', cwd: '/tmp' });
  assert.deepEqual(describeWhere({ tool: shell, cwd: '~/other' }, local), { target: 'local', cwd: '~/other' });
  assert.deepEqual(describeWhere({ tool: { name: 'write_file' } }, vps), { target: 'ssh deploy@server.example', cwd: '/srv/app' });
  assert.deepEqual(describeWhere({ tool: shell, cwd: 'releases' }, vps), { target: 'ssh deploy@server.example', cwd: '/srv/app/releases' });
  // No server directory: the session starts wherever ssh logs in.
  assert.deepEqual(describeWhere({ tool: shell, cwd: '' }, { ...vps, cwd: '' }), { target: 'ssh deploy@server.example', cwd: '~ (ssh login directory)' });
  // ssh_exec always acts on the server, even in a local session.
  assert.deepEqual(describeWhere({ tool: { name: 'ssh_exec' }, cwd: '' }, local), { target: 'ssh deploy@server.example', cwd: '~ (ssh login directory)' });
});

test('the approval question shows the tool, the target, the directory and the command', async (t) => {
  const box = await sandbox(t, {
    script: [toolTurn('shell', { command: 'echo approved-run', cwd: 'sub' }, 's1'), say('Ran it.')],
    isTTY: true,
  });
  fs.mkdirSync(path.join(box.cwd, 'sub'));
  const running = main(['--no-selftest', '--permission', 'ask', 'run the command'], box.deps);
  await waitFor(() => box.stderr.text().includes('Allow?'), 'the approval question');
  const question = box.stderr.text().slice(box.stderr.text().indexOf('Permission needed'));
  assert.match(question, /^Permission needed: shell\n/);
  assert.match(question, /\n {2}target: local\n/);
  assert.ok(question.includes(`\n  cwd:    ${path.posix.join(box.cwd, 'sub')}\n`), question);
  assert.match(question, /\n {2}\$ echo approved-run\n/);
  assert.ok(question.indexOf('target:') < question.indexOf('$ echo'), 'where comes before what');
  box.stdin.write('y\n');
  assert.equal(await running, 0);
  assert.match(box.fetchImpl.requests[1].messages.at(-1).content, /approved-run/);
});

test('the approval question shows the diff with the target and directory for a file write', async (t) => {
  const box = await sandbox(t, {
    script: [toolTurn('write_file', { path: 'x.txt', content: 'after\n' }, 'w1'), say('Not written.')],
    isTTY: true,
  });
  fs.writeFileSync(path.join(box.cwd, 'x.txt'), 'before\n');
  const running = main(['--no-selftest', '--permission', 'ask', 'write x'], box.deps);
  await waitFor(() => box.stderr.text().includes('Allow?'), 'the approval question');
  const question = box.stderr.text().slice(box.stderr.text().indexOf('Permission needed'));
  assert.match(question, /^Permission needed: write_file\n {2}target: local\n/);
  assert.ok(question.includes(`  cwd:    ${box.cwd}\n`));
  assert.match(question, /-before\n\+after/);
  box.stdin.write('n\n');
  assert.equal(await running, 0);
  assert.equal(fs.readFileSync(path.join(box.cwd, 'x.txt'), 'utf8'), 'before\n');
});

test('on --target vps the approval question names the ssh host and the server directory', async (t) => {
  const asked = [];
  const spawned = [];
  // The host comes from the user's own environment: an untrusted project file may not choose the server.
  const box = await sandbox(t, {
    env: { PATH: process.env.PATH, STUDIO_SSH_HOST: 'deploy@server.example' },
    script: [toolTurn('shell', { command: 'systemctl restart app' }, 's1'), say('Denied.')],
    prompt: async (request) => { asked.push(request); return 'deny'; },
    spawnImpl: (...args) => { spawned.push(args); throw new Error('no process may be started in this test'); },
  });
  const runtime = await buildRuntime({ target: 'vps', cwd: '/srv/app', permission: 'ask' }, box.deps);
  t.after(() => runtime.close());
  await runtime.agent.run('restart the app');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].tool.name, 'shell');
  assert.equal(asked[0].command, 'systemctl restart app');
  assert.deepEqual(asked[0].where, { target: 'ssh deploy@server.example', cwd: '/srv/app' });
  assert.deepEqual(spawned, [], 'a denied command starts nothing');
});

test('configuration warnings are printed at startup in every mode', async (t) => {
  const envFile = 'STUDIO_MODEL_MAIN=venice/test-model\n';
  const oneShot = await sandbox(t, { envFile, script: [say('ok')] });
  assert.equal(await main(['--no-selftest', 'task'], oneShot.deps), 0);
  const text = oneShot.stderr.text();
  assert.match(text, /warning: .*VENICE_API_KEY is not set/);
  assert.ok(text.indexOf('warning: ') < text.indexOf('[session '), 'warnings come before the run');

  const prompt = await sandbox(t, { envFile, isTTY: true });
  prompt.stdin.write('/exit\n');
  assert.equal(await main(['--no-selftest'], prompt.deps), 0);
  assert.match(prompt.stderr.text(), /warning: .*VENICE_API_KEY is not set/);
  assert.ok(prompt.stderr.text().indexOf('warning: ') < prompt.stderr.text().indexOf('studio: model '));
});
