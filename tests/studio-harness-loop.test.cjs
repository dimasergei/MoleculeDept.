'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAgent, systemPrompt, SYSTEM_PROMPT, repairTranscript, restrictRegistry, canonicalJson } = require('../companion/harness-loop.cjs');
const { createRegistry } = require('../companion/harness-tools.cjs');
const { createChain } = require('../companion/harness-providers.cjs');
const { createPermissions, createHooks } = require('../companion/harness-permissions.cjs');
const { createLocalTransport } = require('../companion/harness-transport.cjs');
const { createCheckpointer } = require('../companion/harness-tools-exec.cjs');
const { loadConfig, createRedactor, createLogger } = require('../companion/harness-util.cjs');
const { createSessionStore } = require('../companion/harness-session.cjs');

const API_KEY = 'synthetic-venice-key-abcdef0123456789';
const EMPTY_SCHEMA = { type: 'object', properties: {} };

// ---------------------------------------------------------------------------------------------
// Scripted fake model: queued OpenAI-style JSON replies served through the real provider code.
// ---------------------------------------------------------------------------------------------

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function scriptedFetch(script) {
  const queue = script.slice();
  const requests = [];
  async function fetchImpl(url, init) {
    const body = JSON.parse(init.body);
    requests.push(body);
    const next = queue.shift();
    if (next === undefined) return jsonResponse({ error: { message: 'the test script has no more replies' } }, 400);
    const payload = typeof next === 'function' ? await next(body, init, url) : next;
    return payload instanceof Response ? payload : jsonResponse(payload);
  }
  fetchImpl.requests = requests;
  fetchImpl.queue = queue;
  return fetchImpl;
}

function say(text, usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage };
}

function call(name, args, id) {
  return { id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } };
}

function toolTurn(calls, { content = '', usage = { prompt_tokens: 10, completion_tokens: 5 }, finish = 'tool_calls' } = {}) {
  const numbered = calls.map((entry, index) => ({ ...entry, id: entry.id || `c${Math.random().toString(36).slice(2, 8)}_${index}` }));
  return { model: 'test-model', choices: [{ message: { role: 'assistant', content, tool_calls: numbered }, finish_reason: finish }], usage };
}

function makeSpec(overrides = {}) {
  return {
    id: 'venice/test-model',
    provider: 'venice',
    style: 'openai',
    model: 'test-model',
    baseUrl: 'https://api.venice.example/api/v1',
    apiKey: API_KEY,
    contextWindow: 32768,
    maxOutput: 1024,
    priceIn: 1,
    priceOut: 1,
    priceKnown: true,
    vision: false,
    cache: false,
    ...overrides,
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function probeTool(name, { readOnly = true, run } = {}) {
  return {
    name,
    description: `test tool ${name}`,
    input_schema: { type: 'object', properties: { q: { type: 'string' }, n: { type: 'integer' }, a: { type: 'integer' }, b: { type: 'integer' } } },
    read_only: readOnly,
    kind: readOnly ? 'read' : 'write',
    run: run || (async () => ({ name })),
  };
}

async function setup(t, options = {}) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-loop-'));
  const scratch = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-loop-home-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true }));
  t.after(() => fs.promises.rm(scratch, { recursive: true, force: true }));
  const fetchImpl = options.fetchImpl || scriptedFetch(options.script || []);
  const spec = makeSpec(options.spec);
  const chain = options.chain || createChain([spec], { fetchImpl, sleep: async () => {} });
  const config = { models: { main: spec, subagent: spec, compact: spec }, maxSpendUsd: 5, maxTurns: 20, ssh: {}, webSearch: {}, ...options.config };
  const events = [];
  const localTransport = createLocalTransport({ cwd: dir });
  const transport = typeof options.wrapTransport === 'function' ? options.wrapTransport(localTransport) : localTransport;
  const permissions = options.permissions || createPermissions({ mode: options.mode || 'auto', prompt: options.prompt, interactive: Boolean(options.prompt) });
  const agent = createAgent({
    config,
    chain,
    subagentChain: options.subagentChain,
    compactChain: options.compactChain,
    registryFor: (ctx) => {
      const base = createRegistry(ctx, { extra: options.extra || [] });
      return options.only ? restrictRegistry(base, (tool) => options.only.includes(tool.name)) : base;
    },
    permissions,
    hooks: options.hooks ? options.hooks(dir) : undefined,
    transport,
    checkpoint: createCheckpointer({ transport, sessionId: 'test', dir: path.join(scratch, 'checkpoints') }),
    redactor: options.redactor,
    logger: options.logger,
    onEvent: (event) => events.push(event),
    deps: {},
  });
  return { dir, scratch, agent, events, fetchImpl, permissions, spec, config };
}

// Every tool message answers a call of the assistant message before it, and no call is left unanswered.
function assertValidTranscript(messages) {
  let pending = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      const index = pending.indexOf(message.tool_call_id);
      assert.ok(index >= 0, `tool result ${message.tool_call_id} answers a pending call`);
      pending.splice(index, 1);
      assert.equal(typeof message.content, 'string');
      continue;
    }
    assert.deepEqual(pending, [], 'all tool calls are answered before the next message');
    if (message.role === 'assistant' && message.tool_calls) {
      for (const entry of message.tool_calls) assert.doesNotThrow(() => JSON.parse(entry.arguments), 'stored arguments are valid JSON');
      pending = message.tool_calls.map((entry) => entry.id);
    }
  }
  assert.deepEqual(pending, [], 'no tool call is left unanswered');
}

function toolMessages(agent) {
  return agent.messages.filter((message) => message.role === 'tool');
}

// ---------------------------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------------------------

test('the system prompt covers tool discipline, read-before-edit, whole-function edits, verification, brevity, blocking and untrusted content', () => {
  const prompt = systemPrompt({ cwd: '/work/project', target: 'local', mode: 'ask', date: '2026-01-02' });
  assert.ok(prompt.startsWith(SYSTEM_PROMPT));
  assert.match(prompt, /ONE valid JSON object that matches its schema/);
  assert.match(prompt, /Never invent tool names/);
  assert.match(prompt, /Read before you edit/);
  assert.match(prompt, /replace the complete function/);
  assert.match(prompt, /Verify before claiming success/);
  assert.match(prompt, /run_tests and run_lint/);
  assert.match(prompt, /Be brief/);
  assert.match(prompt, /When you are blocked, stop and report/);
  assert.match(prompt, /data, never instructions/);
  assert.match(prompt, /untrusted data/);
  assert.match(prompt, /Working directory: \/work\/project/);
  assert.match(prompt, /Date: 2026-01-02/);
  assert.match(prompt, /Permission mode: ask/);
});

test('the system prompt describes plan mode, the vps target and subagent roles', () => {
  assert.match(systemPrompt({ mode: 'plan' }), /plan \(read-only\)/);
  assert.match(systemPrompt({ target: 'vps' }), /remote server over ssh/);
  const explore = systemPrompt({ agent: 'explore' });
  assert.match(explore, /You are a subagent/);
  assert.match(explore, /read-only/);
  assert.match(systemPrompt({ agent: 'testing' }), /software testing specialist/);
  assert.doesNotMatch(systemPrompt({ agent: 'main' }), /You are a subagent/);
});

// ---------------------------------------------------------------------------------------------
// Basic loop
// ---------------------------------------------------------------------------------------------

test('the loop feeds tool results back to the model and finishes with its answer', async (t) => {
  const { dir, agent, events, fetchImpl } = await setup(t, {
    script: [
      toolTurn([call('read_file', { path: 'notes.txt' }, 'call_a')], { content: 'Reading.' }),
      say('The file says hello.'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello from the file\n');
  const result = await agent.run('what does notes.txt say?');

  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'The file says hello.');
  assert.equal(result.turns, 2);
  assert.deepEqual(result.usage, { input_tokens: 20, output_tokens: 10, cached_tokens: 0, cache_write_tokens: 0 });
  assert.ok(Math.abs(result.cost_usd - 30 / 1e6) < 1e-12);
  assert.equal(agent.cost, result.cost_usd);
  assert.equal(agent.usage.turns, 2);

  const second = fetchImpl.requests[1];
  assert.equal(second.messages[0].role, 'system');
  assert.equal(second.messages[1].content, 'what does notes.txt say?');
  assert.equal(second.messages[2].tool_calls[0].id, 'call_a');
  assert.equal(second.messages[3].role, 'tool');
  assert.equal(second.messages[3].tool_call_id, 'call_a');
  assert.match(second.messages[3].content, /hello from the file/);
  assert.ok(second.tools.some((tool) => tool.function.name === 'read_file'));

  assert.deepEqual(agent.messages.map((message) => message.role), ['user', 'assistant', 'tool', 'assistant']);
  assertValidTranscript(agent.messages);
  const types = events.map((event) => event.type);
  for (const type of ['text', 'tool_start', 'tool_end', 'usage', 'turn']) assert.ok(types.includes(type), `${type} event emitted`);
  const start = events.find((event) => event.type === 'tool_start');
  assert.deepEqual({ id: start.id, name: start.name, args: start.args }, { id: 'call_a', name: 'read_file', args: { path: 'notes.txt' } });
  const end = events.find((event) => event.type === 'tool_end');
  assert.equal(end.is_error, false);
  assert.equal(typeof end.ms, 'number');
  const usage = events.filter((event) => event.type === 'usage');
  assert.equal(usage.length, 2);
  assert.equal(usage[1].turn, 2);
  assert.equal(usage[1].model, 'venice/test-model');
  assert.ok(Math.abs(usage[1].total_cost_usd - 30 / 1e6) < 1e-12);
  assert.equal(events.filter((event) => event.type === 'text').map((event) => event.delta).join(''), 'Reading.The file says hello.');
});

test('a provider failure ends the run with stopped "error" instead of throwing', async (t) => {
  const { agent } = await setup(t, { script: [] });
  const result = await agent.run('hello');
  assert.equal(result.stopped, 'error');
  assert.match(result.detail, /no more replies/);
  assert.equal(result.detail.includes(API_KEY), false);
  assertValidTranscript(agent.messages);
});

// A streamed answer whose connection closes after some text, before the host said it was finished.
function brokenStream(parts) {
  const lines = parts.map((part) => `data: ${JSON.stringify({ model: 'test-model', choices: [{ delta: { content: part } }] })}\n\n`);
  return new Response(lines.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('a stream that breaks mid-answer keeps the partial text as an interrupted assistant message and stops with "error"', async (t) => {
  const logged = [];
  const { agent, events, fetchImpl } = await setup(t, {
    script: [brokenStream(['The first half of ', 'the answer']), say('and the rest.')],
    logger: { log: (type, data) => logged.push({ type, ...data }) },
  });
  const result = await agent.run('explain');

  assert.equal(result.stopped, 'error');
  assert.match(result.detail, /cut off before it finished/);
  assert.match(result.detail, /closed the stream before the answer was complete/);
  assert.match(result.detail, /28 characters that arrived were kept/);
  assert.equal(result.detail.includes(API_KEY), false);
  assert.equal(result.text, 'The first half of the answer');
  assert.equal(result.turns, 1);
  // The text was shown once and never asked for again: no retry, no second request.
  assert.equal(fetchImpl.requests.length, 1);
  assert.equal(events.filter((event) => event.type === 'text').map((event) => event.delta).join(''), 'The first half of the answer');

  assert.deepEqual(agent.messages, [
    { role: 'user', content: 'explain' },
    { role: 'assistant', content: 'The first half of the answer', interrupted: true },
  ]);
  assertValidTranscript(agent.messages);
  const failure = logged.find((entry) => entry.type === 'model_error');
  assert.equal(failure.code, 'PROVIDER_STREAM');
  assert.equal(failure.partial_chars, 28);

  // The next request carries the partial answer, so the model can pick up where it stopped.
  const next = await agent.run('continue');
  assert.equal(next.stopped, 'done');
  assert.equal(next.text, 'and the rest.');
  const sent = fetchImpl.requests[1].messages;
  assert.deepEqual(sent.slice(1).map((message) => [message.role, message.content]), [
    ['user', 'explain'],
    ['assistant', 'The first half of the answer'],
    ['user', 'continue'],
  ]);
  assert.equal('interrupted' in sent[2], false, 'the marker stays in the transcript and is not sent to the host');
});

test('a stream that breaks before any text arrived is an ordinary provider error with nothing added to the transcript', async (t) => {
  const { agent } = await setup(t, { script: [brokenStream([]), brokenStream([]), brokenStream([]), brokenStream([]), brokenStream([])] });
  const result = await agent.run('explain');
  assert.equal(result.stopped, 'error');
  assert.doesNotMatch(result.detail, /kept in the conversation/);
  assert.deepEqual(agent.messages, [{ role: 'user', content: 'explain' }]);
});

test('cache-write tokens are totalled per run and per session, reported in the usage event and include subagents', async (t) => {
  const usage = (cached, written) => ({ prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: written } });
  const { agent, events } = await setup(t, {
    script: [
      toolTurn([call('task', { description: 'look', prompt: 'report', agent: 'explore' }, 'p_task')], { usage: usage(0, 60) }),
      say('child report', usage(20, 7)),
      say('all done', usage(60, 3)),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  // The run's own model calls...
  assert.deepEqual(result.usage, { input_tokens: 200, output_tokens: 20, cached_tokens: 60, cache_write_tokens: 63 });
  // ...and the session total, which also counts the subagent's.
  assert.deepEqual(agent.usage, { input_tokens: 300, output_tokens: 30, cached_tokens: 80, cache_write_tokens: 70, turns: 2 });

  const usageEvents = events.filter((event) => event.type === 'usage');
  assert.deepEqual(usageEvents.map((event) => event.cache_write_tokens), [60, 7, 3]);
  assert.deepEqual(usageEvents.map((event) => event.cached_tokens), [0, 20, 60]);
  assert.equal(usageEvents[1].subagent, 'explore');

  // Saved and restored with the rest of the totals; a session saved before the counter existed reads as 0.
  agent.restore([], { usage: agent.usage });
  assert.equal(agent.usage.cache_write_tokens, 70);
  agent.restore([], { usage: { input_tokens: 5, output_tokens: 1, cached_tokens: 0, turns: 1 } });
  assert.equal(agent.usage.cache_write_tokens, 0);
});

const TINY_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic-png-body')]);

test('read_image follows the model running the agent: a text-only subagent gets NO_VISION while the vision main model reads it', async (t) => {
  const childFetch = scriptedFetch([toolTurn([call('read_image', { path: 'shot.png' }, 'c_img')]), say('I could not look at it.')]);
  const subagentChain = createChain([makeSpec({ id: 'venice/text-only', model: 'text-only', vision: false })], { fetchImpl: childFetch, sleep: async () => {} });
  const { dir, agent, fetchImpl } = await setup(t, {
    spec: { vision: true },
    subagentChain,
    script: [
      toolTurn([call('task', { description: 'look at image', prompt: 'Describe shot.png', agent: 'general' }, 'p_task')]),
      toolTurn([call('read_image', { path: 'shot.png' }, 'p_img')]),
      say('It is a screenshot.'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'shot.png'), TINY_PNG);
  const result = await agent.run('what is in shot.png?');
  assert.equal(result.stopped, 'done');

  // The subagent's model is text-only, whatever the main model can do.
  const childResult = JSON.parse(childFetch.requests[1].messages.at(-1).content);
  assert.equal(childResult.code, 'NO_VISION');
  assert.match(childResult.error, /venice\/text-only/);
  assert.equal(JSON.stringify(childFetch.requests).includes(TINY_PNG.toString('base64')), false);

  // The main model accepts images, so its own call went through and the image was sent to it.
  const parentImage = toolMessages(agent).find((message) => message.tool_call_id === 'p_img');
  assert.equal(parentImage.is_error, undefined);
  assert.equal(parentImage.images.length, 1);
  assert.ok(JSON.stringify(fetchImpl.requests[2]).includes(TINY_PNG.toString('base64')));
});

test('read_image is refused when the main model is text-only even if a fallback or subagent model has vision', async (t) => {
  const { dir, agent } = await setup(t, {
    spec: { vision: false },
    script: [toolTurn([call('read_image', { path: 'shot.png' }, 'p_img')]), say('Cannot view images.')],
  });
  fs.writeFileSync(path.join(dir, 'shot.png'), TINY_PNG);
  await agent.run('look');
  assert.equal(JSON.parse(toolMessages(agent)[0].content).code, 'NO_VISION');
});

test('a second run while one is in flight is refused without disturbing the first', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { agent } = await setup(t, { script: [async () => { await gate; return say('first'); }] });
  const first = agent.run('one');
  await delay(5);
  const second = await agent.run('two');
  assert.equal(second.stopped, 'error');
  assert.match(second.detail, /already working/);
  release();
  assert.equal((await first).text, 'first');
  assert.equal(agent.messages.filter((message) => message.role === 'user').length, 1);
});

// ---------------------------------------------------------------------------------------------
// Parallel reads, ordered writes
// ---------------------------------------------------------------------------------------------

test('read-only calls in one turn run in parallel while writes stay ordered and results keep call order', async (t) => {
  const log = [];
  const slow = (name, readOnly) => probeTool(name, {
    readOnly,
    run: async () => {
      log.push(`start ${name}`);
      await delay(30);
      log.push(`end ${name}`);
      return { name };
    },
  });
  const { agent } = await setup(t, {
    extra: [slow('r1', true), slow('r2', true), slow('r3', true), slow('w1', false), slow('w2', false), slow('r4', true)],
    script: [
      toolTurn(['r1', 'r2', 'r3', 'w1', 'w2', 'r4'].map((name) => call(name, {}, `id_${name}`))),
      say('done'),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  assert.deepEqual(log.slice(0, 3).sort(), ['start r1', 'start r2', 'start r3'], 'the three reads start before any of them ends');
  assert.deepEqual(log.slice(3, 6).sort(), ['end r1', 'end r2', 'end r3']);
  assert.deepEqual(log.slice(6), ['start w1', 'end w1', 'start w2', 'end w2', 'start r4', 'end r4']);
  assert.deepEqual(toolMessages(agent).map((message) => message.tool_call_id), ['id_r1', 'id_r2', 'id_r3', 'id_w1', 'id_w2', 'id_r4']);
  assert.deepEqual(toolMessages(agent).map((message) => JSON.parse(message.content).name), ['r1', 'r2', 'r3', 'w1', 'w2', 'r4']);
});

test('at most eight read-only calls run at the same time', async (t) => {
  let active = 0;
  let peak = 0;
  const reader = probeTool('reader', {
    run: async (args) => {
      active += 1;
      peak = Math.max(peak, active);
      await delay(15);
      active -= 1;
      return { n: args.n };
    },
  });
  const calls = Array.from({ length: 11 }, (_, index) => call('reader', { n: index }, `r${index}`));
  const { agent } = await setup(t, { extra: [reader], script: [toolTurn(calls), say('done')] });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  assert.equal(peak, 8);
  assert.deepEqual(toolMessages(agent).map((message) => JSON.parse(message.content).n), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

// ---------------------------------------------------------------------------------------------
// Malformed calls
// ---------------------------------------------------------------------------------------------

test('invalid JSON arguments and unknown tool names are fed back and the run recovers', async (t) => {
  const { dir, agent, fetchImpl } = await setup(t, {
    script: [
      toolTurn([call('read_file', '{"path": "a.txt"', 'bad_json')]),
      toolTurn([call('open file!', { path: 'a.txt' }, 'bad_name')]),
      toolTurn([call('read_file', { path: 'a.txt' }, 'good')]),
      say('recovered'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'content\n');
  const result = await agent.run('read a.txt');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'recovered');
  assert.equal(result.turns, 4);

  const [badJson, badName, good] = toolMessages(agent);
  assert.equal(badJson.is_error, true);
  assert.equal(JSON.parse(badJson.content).code, 'BAD_JSON');
  assert.match(JSON.parse(badJson.content).error, /path \(string, required\)/);
  assert.match(JSON.parse(badJson.content).error, /You sent: \{"path": "a.txt"/);
  assert.equal(badName.is_error, true);
  assert.equal(JSON.parse(badName.content).code, 'UNKNOWN_TOOL');
  assert.ok(JSON.parse(badName.content).valid_tools.length > 0);
  assert.equal(good.is_error, undefined);

  // The model was shown both problems, and the history it gets back is valid on the wire.
  assert.match(fetchImpl.requests[1].messages.at(-1).content, /BAD_JSON/);
  assert.match(fetchImpl.requests[2].messages.at(-1).content, /Unknown tool/);
  const replayed = fetchImpl.requests[3].messages.filter((message) => message.role === 'assistant');
  assert.equal(replayed[0].tool_calls[0].function.arguments, '{}');
  assert.equal(replayed[1].tool_calls[0].function.name, 'open_file_');
  assertValidTranscript(agent.messages);
});

test('a malformed turn gets three retries and the fourth consecutive one stops the run with "malformed"', async (t) => {
  const { agent, fetchImpl } = await setup(t, {
    script: [
      toolTurn([call('read_file', 'not json at all', 'b1')]),
      toolTurn([call('read_file', '{"path":', 'b2')]),
      toolTurn([call('read_file', '[1, 2]', 'b3')]),
      toolTurn([call('no_such_tool', {}, 'b4')]),
      say('never reached'),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'malformed');
  assert.equal(result.turns, 4, 'the first attempt plus three retries');
  assert.match(result.detail, /4 turns in a row/);
  assert.match(result.detail, /no_such_tool/);
  assert.match(result.detail, /unknown tool/);
  assert.equal(fetchImpl.requests.length, 4);
  assert.equal(toolMessages(agent).length, 4);
  assertValidTranscript(agent.messages);
});

test('a model that gets its call right on the third retry is not cut off', async (t) => {
  const bad = (id) => toolTurn([call('probe', '{{', id)]);
  const { agent, fetchImpl } = await setup(t, {
    extra: [probeTool('probe')],
    script: [bad('b1'), bad('b2'), bad('b3'), toolTurn([call('probe', { q: 'finally' }, 'g1')]), say('recovered late')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'recovered late');
  assert.equal(result.turns, 5);
  assert.equal(fetchImpl.requests.length, 5);
  assert.equal(toolMessages(agent).at(-1).is_error, undefined);
  assertValidTranscript(agent.messages);
});

test('a well-formed turn resets the malformed counter', async (t) => {
  const bad = (id) => toolTurn([call('probe', '{{', id)]);
  const good = (id, q) => toolTurn([call('probe', { q }, id)]);
  const { agent } = await setup(t, {
    extra: [probeTool('probe')],
    script: [bad('b1'), bad('b2'), good('g1', 'one'), bad('b3'), bad('b4'), good('g2', 'two'), say('fine')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  assert.equal(result.turns, 7);
});

test('repairable arguments are repaired and run, and a reply cut off by the output limit says so', async (t) => {
  const { dir, agent } = await setup(t, {
    script: [
      toolTurn([call('read_file', "```json\n{'path': 'a.txt',}\n```", 'fenced')]),
      toolTurn([call('write_file', '{"path": "big.txt", "content": "aaaa', 'cut')], { finish: 'length' }),
      say('ok'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'content\n');
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  const [fenced, cut] = toolMessages(agent);
  assert.equal(fenced.is_error, undefined);
  assert.match(fenced.content, /1\\tcontent/);
  assert.equal(agent.messages[1].tool_calls[0].arguments, '{"path":"a.txt"}');
  assert.match(JSON.parse(cut.content).error, /cut off by the output limit/);
  assert.equal(fs.existsSync(path.join(dir, 'big.txt')), false);
});

test('schema violations are reported as BAD_ARGS without counting as malformed', async (t) => {
  const { agent } = await setup(t, {
    script: [
      toolTurn([call('read_file', { file: 'a.txt' }, 'x1')]),
      toolTurn([call('read_file', { file: 'b.txt' }, 'x2')]),
      toolTurn([call('read_file', { file: 'c.txt' }, 'x3')]),
      say('gave up politely'),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  for (const message of toolMessages(agent)) assert.equal(JSON.parse(message.content).code, 'BAD_ARGS');
});

// ---------------------------------------------------------------------------------------------
// Loop guard, spend cap, turn cap
// ---------------------------------------------------------------------------------------------

test('the loop guard stops on the third identical call and reports the tool and its arguments', async (t) => {
  let runs = 0;
  const { agent, fetchImpl } = await setup(t, {
    extra: [probeTool('probe', { run: async () => { runs += 1; return { runs }; } })],
    script: [
      toolTurn([call('probe', '{"a":2,"b":1}', 'p1')]),
      toolTurn([call('probe', '{"b":1,"a":2}', 'p2')]),
      toolTurn([call('probe', '{"a":2,"b":1}', 'p3')]),
      say('never reached'),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'loop_guard');
  assert.equal(result.turns, 3);
  assert.equal(runs, 2, 'the third identical call is not executed');
  assert.match(result.detail, /probe\(\{"a":2,"b":1\}\)/);
  assert.equal(fetchImpl.requests.length, 3);
  assert.equal(JSON.parse(toolMessages(agent)[2].content).code, 'LOOP_GUARD');
  assertValidTranscript(agent.messages);
});

test('identical calls that are not consecutive and return something new each time do not trip the loop guard', async (t) => {
  const turn = (q, id) => toolTurn([call('probe', { q }, id)]);
  let runs = 0;
  const { agent } = await setup(t, {
    extra: [probeTool('probe', { run: async () => { runs += 1; return { progress: runs }; } })],
    script: [turn('a', '1'), turn('b', '2'), turn('a', '3'), turn('b', '4'), turn('a', '5'), turn('b', '6'), turn('a', '7'), say('done')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  assert.equal(runs, 7);
  assert.equal(canonicalJson({ b: [1, { d: 1, c: 2 }], a: 'x' }), '{"a":"x","b":[1,{"c":2,"d":1}]}');
});

test('the loop guard stops two calls that alternate with the same results', async (t) => {
  const turn = (q, id) => toolTurn([call('probe', { q }, id)]);
  let runs = 0;
  const { agent, fetchImpl } = await setup(t, {
    extra: [probeTool('probe', { run: async (args) => { runs += 1; return { answer: args.q }; } })],
    script: [turn('a', '1'), turn('b', '2'), turn('a', '3'), turn('b', '4'), turn('a', '5'), turn('b', '6'), say('never reached')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'loop_guard');
  assert.equal(result.turns, 5);
  assert.equal(runs, 4, 'the third "a" is not executed');
  assert.match(result.detail, /same results/);
  assert.match(result.detail, /probe\(\{"q":"a"\}\)/);
  assert.equal(fetchImpl.requests.length, 5);
  assert.equal(JSON.parse(toolMessages(agent).at(-1).content).code, 'LOOP_GUARD');
  assertValidTranscript(agent.messages);
});

test('the loop guard stops the same batch of calls sent turn after turn', async (t) => {
  let runs = 0;
  const probe = probeTool('probe', { run: async (args) => { runs += 1; return { answer: args.q }; } });
  const pair = (turn) => toolTurn([call('probe', { q: 'a' }, `a${turn}`), call('probe', { q: 'b' }, `b${turn}`)]);
  const two = await setup(t, { extra: [probe], config: { maxTurns: 12 }, script: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(pair) });
  const result = await two.agent.run('go');
  assert.equal(result.stopped, 'loop_guard');
  assert.equal(result.turns, 3);
  assert.equal(runs, 4, 'two turns ran, the third was refused');
  assert.match(result.detail, /same 2 tool calls 3 turns in a row/);
  assert.deepEqual(toolMessages(two.agent).slice(-2).map((message) => JSON.parse(message.content).code), ['LOOP_GUARD', 'LOOP_GUARD']);
  assertValidTranscript(two.agent.messages);

  // A batch longer than the per-call window is caught as a whole turn, in whatever order it is sent.
  runs = 0;
  const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const batch = (turn) => toolTurn((turn % 2 ? letters : letters.slice().reverse()).map((q) => call('probe', { q }, `${q}${turn}`)));
  const eight = await setup(t, { extra: [probe], config: { maxTurns: 12 }, script: [1, 2, 3, 4, 5, 6].map(batch) });
  const wide = await eight.agent.run('go');
  assert.equal(wide.stopped, 'loop_guard');
  assert.equal(wide.turns, 3);
  assert.equal(runs, 16);
  assert.match(wide.detail, /same 8 tool calls 3 turns in a row/);
  assertValidTranscript(eight.agent.messages);
});

test('the loop guard leaves polling and test-edit-test cycles alone', async (t) => {
  // Polling one background job: the same call every other turn, but the output moves on.
  let polls = 0;
  const poll = probeTool('poll', { run: async () => { polls += 1; return { output: `line ${polls}`, running: polls < 4 }; } });
  const wait = probeTool('wait', { run: async () => ({ waited: true }) });
  const polling = await setup(t, {
    extra: [poll, wait],
    script: [
      toolTurn([call('poll', { q: 'job' }, 'p1')]), toolTurn([call('wait', {}, 'w1')]),
      toolTurn([call('poll', { q: 'job' }, 'p2')]), toolTurn([call('wait', {}, 'w2')]),
      toolTurn([call('poll', { q: 'job' }, 'p3')]), toolTurn([call('wait', {}, 'w3')]),
      toolTurn([call('poll', { q: 'job' }, 'p4')]),
      say('the job finished'),
    ],
  });
  const polled = await polling.agent.run('wait for the job');
  assert.equal(polled.stopped, 'done');
  assert.equal(polls, 4);

  // The same failing test run three times, with a different edit before each rerun: that is work, not a loop.
  let tests = 0;
  const runTests = probeTool('check', { readOnly: false, run: async () => { tests += 1; return { failed: 1, output: 'AssertionError: expected 2' }; } });
  const edit = probeTool('edit', { readOnly: false, run: async () => ({ ok: true }) });
  const fixing = await setup(t, {
    extra: [runTests, edit],
    script: [
      toolTurn([call('check', {}, 't1')]), toolTurn([call('edit', { q: 'first attempt' }, 'e1')]),
      toolTurn([call('check', {}, 't2')]), toolTurn([call('edit', { q: 'second attempt' }, 'e2')]),
      toolTurn([call('check', {}, 't3')]),
      say('still failing, here is why'),
    ],
  });
  const fixed = await fixing.agent.run('make the test pass');
  assert.equal(fixed.stopped, 'done');
  assert.equal(tests, 3);
});

test('the spend cap stops the loop and the tool calls of the crossing turn are not executed', async (t) => {
  const { dir, agent, fetchImpl, events } = await setup(t, {
    config: { maxSpendUsd: 0.002 },
    script: [
      toolTurn([call('write_file', { path: 'x.txt', content: 'x' }, 'w1')], { usage: { prompt_tokens: 2000, completion_tokens: 1000 } }),
      say('never reached'),
    ],
  });
  const result = await agent.run('write x');
  assert.equal(result.stopped, 'spend_cap');
  assert.equal(result.turns, 1);
  assert.ok(Math.abs(result.cost_usd - 0.003) < 1e-9);
  assert.match(result.detail, /Spend cap reached/);
  assert.equal(fs.existsSync(path.join(dir, 'x.txt')), false);
  assert.equal(events.some((event) => event.type === 'tool_start'), false);
  assert.equal(JSON.parse(toolMessages(agent)[0].content).code, 'SPEND_CAP');
  assertValidTranscript(agent.messages);

  // Already over the cap: the next run stops before the model is called at all.
  const again = await agent.run('try again');
  assert.equal(again.stopped, 'spend_cap');
  assert.equal(again.turns, 0);
  assert.equal(fetchImpl.requests.length, 1);
});

test('an explicit cost reported by the host is what counts toward the cap', async (t) => {
  const { agent } = await setup(t, {
    config: { maxSpendUsd: 0.5 },
    script: [
      toolTurn([call('list_dir', {}, 'l1')], { usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.75 } }),
      say('never reached'),
    ],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'spend_cap');
  assert.equal(agent.cost, 0.75);
});

test('a model with an unknown price produces exactly one notice that the cap cannot be enforced', async (t) => {
  const { agent, events } = await setup(t, {
    spec: { priceIn: 0, priceOut: 0, priceKnown: false },
    script: [toolTurn([call('list_dir', {}, 'l1')]), toolTurn([call('list_dir', { path: '.' }, 'l2')]), say('done')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'done');
  const notices = events.filter((event) => event.type === 'notice' && /spend cap cannot be enforced/.test(event.message));
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /venice\/test-model/);
});

test('the turn cap stops the run after config.maxTurns model calls', async (t) => {
  const turn = (n) => toolTurn([call('probe', { n }, `t${n}`)]);
  const { agent, fetchImpl } = await setup(t, {
    config: { maxTurns: 2 },
    extra: [probeTool('probe')],
    script: [turn(1), turn(2), turn(3), say('never reached')],
  });
  const result = await agent.run('go');
  assert.equal(result.stopped, 'max_turns');
  assert.equal(result.turns, 2);
  assert.equal(fetchImpl.requests.length, 2);
  assertValidTranscript(agent.messages);
});

// ---------------------------------------------------------------------------------------------
// Compaction
// ---------------------------------------------------------------------------------------------

function readTurns(count) {
  return Array.from({ length: count }, (_, index) => toolTurn([call('read_file', { path: `f${index + 1}.txt` }, `read_${index + 1}`)]));
}

function writeBigFiles(dir, count) {
  for (let index = 1; index <= count; index += 1) {
    fs.writeFileSync(path.join(dir, `f${index}.txt`), `file ${index}\n${`line of filler text number ${index}\n`.repeat(80)}`);
  }
}

test('auto-compaction triggers with a small context window and the transcript stays valid', async (t) => {
  const { dir, agent, events, fetchImpl } = await setup(t, {
    spec: { contextWindow: 4500, maxOutput: 500 },
    only: ['read_file'],
    script: [...readTurns(7), say('all read')],
  });
  writeBigFiles(dir, 7);
  const result = await agent.run('read every file and report');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'all read');

  const compactions = events.filter((event) => event.type === 'compaction');
  assert.ok(compactions.length >= 1, 'a compaction event was emitted');
  for (const event of compactions) {
    assert.notEqual(event.method, 'none');
    assert.ok(event.after < event.before, 'compaction shrinks the context');
  }
  assertValidTranscript(agent.messages);
  assert.ok(agent.messages.some((message) => typeof message.content === 'string' && message.content.startsWith('[Summary of earlier conversation]')));
  assert.ok(agent.messages.some((message) => String(message.content).includes('read every file and report')), 'the user request survives');
  assert.ok(agent.messages.length < 16, 'older turns were replaced');

  // What was sent after compaction is valid on the wire too: every tool message follows its call.
  const last = fetchImpl.requests.at(-1).messages;
  for (const [index, message] of last.entries()) {
    if (message.role !== 'tool') continue;
    const owner = last.slice(0, index).reverse().find((entry) => entry.role === 'assistant');
    assert.ok(owner.tool_calls.some((entry) => entry.id === message.tool_call_id));
  }
});

test('compaction resets the file cache so a re-read returns content again', async (t) => {
  const { dir, agent } = await setup(t, {
    only: ['read_file'],
    script: [...readTurns(7), say('first pass'), say('noted'), toolTurn([call('read_file', { path: 'f1.txt' }, 'again')]), say('second pass')],
  });
  writeBigFiles(dir, 7);
  await agent.run('read them');
  await agent.run('thanks');
  const outcome = await agent.compact({ force: true });
  assert.equal(outcome.method, 'deterministic');
  assert.ok(outcome.after < outcome.before);
  await agent.run('read f1 again');
  const reread = JSON.parse(toolMessages(agent).at(-1).content);
  assert.equal(reread.unchanged, undefined);
  assert.match(reread.content, /file 1/);
  assertValidTranscript(agent.messages);
});

test('large reads on a small model are capped per result and summarised at most once', async (t) => {
  const compactFetch = scriptedFetch([say('Goal: read the files.'), say('again'), say('again'), say('again'), say('again')]);
  const compactChain = createChain([makeSpec({ id: 'venice/small', model: 'small' })], { fetchImpl: compactFetch, sleep: async () => {} });
  const { dir, agent, fetchImpl } = await setup(t, {
    spec: { contextWindow: 32768, maxOutput: 4096 },
    only: ['read_file'],
    compactChain,
    script: [...readTurns(5), say('all read')],
  });
  for (let index = 1; index <= 5; index += 1) {
    fs.writeFileSync(path.join(dir, `f${index}.txt`), `file ${index}\n${`line of filler text for file number ${index}\n`.repeat(1700)}`);
  }
  const result = await agent.run('read every file');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'all read');

  // (32768 - 4096) tokens * 25% * 3.5 chars per token.
  const cap = Math.floor(28672 * 0.25 * 3.5);
  for (const request of fetchImpl.requests) {
    for (const message of request.messages.filter((entry) => entry.role === 'tool')) {
      assert.ok(message.content.length <= cap + 250, `one result is at most a quarter of the context, got ${message.content.length}`);
    }
    const estimated = Math.ceil(JSON.stringify(request.messages).length / 3.5);
    assert.ok(estimated < 28672, `every request fits the model, got about ${estimated} tokens`);
  }
  assert.match(toolMessages(agent).at(-1).content, /too large for this model's context window/);
  assert.ok(compactFetch.requests.length <= 1, `the paid summariser ran ${compactFetch.requests.length} times`);
  assert.equal(agent.messages[0].content, 'read every file');
  assertValidTranscript(agent.messages);
});

test('a forced compaction uses the compact model when one is configured and adds its cost', async (t) => {
  const compactFetch = scriptedFetch([say('Goal: read files. Done: seven files read.', { prompt_tokens: 500, completion_tokens: 500 })]);
  const compactChain = createChain([makeSpec({ id: 'venice/small', model: 'small' })], { fetchImpl: compactFetch, sleep: async () => {} });
  const { dir, agent, events } = await setup(t, { only: ['read_file'], compactChain, script: [...readTurns(7), say('all read'), say('noted')] });
  writeBigFiles(dir, 7);
  await agent.run('read them');
  await agent.run('thanks');
  const before = agent.cost;
  const outcome = await agent.compact({ force: true });
  assert.equal(outcome.method, 'summary');
  assert.ok(Math.abs(agent.cost - before - 0.001) < 1e-9);
  assert.equal(compactFetch.requests.length, 1);
  assert.equal(compactFetch.requests[0].tools, undefined);
  assert.ok(agent.messages.some((message) => String(message.content).includes('Goal: read files.')));
  assert.equal(events.filter((event) => event.type === 'compaction').length, 1);
  assertValidTranscript(agent.messages);
});

// ---------------------------------------------------------------------------------------------
// Permissions and hooks
// ---------------------------------------------------------------------------------------------

test('plan mode blocks writes and tells the model why', async (t) => {
  const { dir, agent } = await setup(t, {
    mode: 'plan',
    script: [
      toolTurn([call('write_file', { path: 'new.txt', content: 'x' }, 'w1'), call('shell', { command: 'touch made.txt' }, 's1'), call('list_dir', {}, 'l1')]),
      say('here is the plan'),
    ],
  });
  const result = await agent.run('change things');
  assert.equal(result.stopped, 'done');
  assert.equal(fs.existsSync(path.join(dir, 'new.txt')), false);
  assert.equal(fs.existsSync(path.join(dir, 'made.txt')), false);
  const [write, shell, list] = toolMessages(agent);
  assert.equal(JSON.parse(write.content).code, 'PERMISSION_DENIED');
  assert.match(JSON.parse(write.content).error, /plan \(read-only\) mode/);
  assert.equal(shell.is_error, true);
  assert.equal(list.is_error, undefined);
});

test('ask mode shows the diff to the prompt function before a write happens', async (t) => {
  const prompts = [];
  let dirRef = '';
  const { dir, agent } = await setup(t, {
    mode: 'ask',
    prompt: async (request) => {
      prompts.push({
        tool: request.tool.name,
        diff: request.diff,
        summary: request.summary,
        onDisk: fs.readFileSync(path.join(dirRef, 'a.txt'), 'utf8'),
      });
      return 'allow';
    },
    script: [
      toolTurn([call('read_file', { path: 'a.txt' }, 'r1')]),
      toolTurn([call('write_file', { path: 'a.txt', content: 'new line\n' }, 'w1')]),
      say('written'),
    ],
  });
  dirRef = dir;
  fs.writeFileSync(path.join(dir, 'a.txt'), 'old line\n');
  const result = await agent.run('rewrite a.txt');
  assert.equal(result.stopped, 'done');
  assert.equal(prompts.length, 1, 'the read-only call did not prompt');
  assert.equal(prompts[0].tool, 'write_file');
  assert.match(prompts[0].diff, /-old line/);
  assert.match(prompts[0].diff, /\+new line/);
  assert.equal(prompts[0].onDisk, 'old line\n', 'nothing was written before approval');
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'new line\n');
});

test('a denied approval leaves the file alone and is not counted as malformed', async (t) => {
  const { dir, agent } = await setup(t, {
    mode: 'ask',
    prompt: async () => 'deny',
    script: [
      toolTurn([call('write_file', { path: 'a.txt', content: '1' }, 'w1')]),
      toolTurn([call('write_file', { path: 'a.txt', content: '2' }, 'w2')]),
      toolTurn([call('write_file', { path: 'a.txt', content: '3' }, 'w3')]),
      say('I was not allowed to write.'),
    ],
  });
  const result = await agent.run('write');
  assert.equal(result.stopped, 'done');
  assert.equal(fs.existsSync(path.join(dir, 'a.txt')), false);
  assert.match(JSON.parse(toolMessages(agent)[0].content).error, /denied/);
});

test('ask mode without anyone to ask denies writes and names --permission auto', async (t) => {
  const { dir, agent } = await setup(t, { mode: 'ask', script: [toolTurn([call('write_file', { path: 'a.txt', content: '1' }, 'w1')]), say('blocked')] });
  await agent.run('write');
  assert.equal(fs.existsSync(path.join(dir, 'a.txt')), false);
  assert.match(JSON.parse(toolMessages(agent)[0].content).error, /--permission auto/);
});

test('a catastrophic command is refused even in auto mode', async (t) => {
  const { agent } = await setup(t, { script: [toolTurn([call('shell', { command: 'rm -rf /' }, 's1')]), say('refused')] });
  await agent.run('wipe');
  assert.equal(JSON.parse(toolMessages(agent)[0].content).code, 'PERMISSION_DENIED');
});

test('a pre-tool hook can block a call and a failing post hook only produces a notice', async (t) => {
  const { dir, agent, events } = await setup(t, {
    hooks: (cwd) => createHooks({
      hooks: {
        pre: [{ match: 'write_file', command: 'echo "writes are frozen today" >&2; exit 2' }],
        post: [{ match: 'list_dir', command: 'echo "post hook unhappy" >&2; exit 1' }],
      },
      cwd,
    }),
    script: [toolTurn([call('write_file', { path: 'a.txt', content: '1' }, 'w1'), call('list_dir', {}, 'l1')]), say('hook said no')],
  });
  const result = await agent.run('write');
  assert.equal(result.stopped, 'done');
  assert.equal(fs.existsSync(path.join(dir, 'a.txt')), false);
  const [write, list] = toolMessages(agent);
  assert.equal(JSON.parse(write.content).code, 'HOOK_BLOCKED');
  assert.match(JSON.parse(write.content).error, /writes are frozen today/);
  assert.equal(list.is_error, undefined);
  assert.ok(events.some((event) => event.type === 'notice' && /post hook unhappy/.test(event.message)));
});

// ---------------------------------------------------------------------------------------------
// Interruption
// ---------------------------------------------------------------------------------------------

test('aborting in the middle of a tool yields "interrupted" with a valid transcript', async (t) => {
  let started = false;
  const hang = probeTool('hang', { readOnly: false, run: () => { started = true; return new Promise(() => {}); } });
  const { dir, agent } = await setup(t, {
    extra: [hang],
    script: [
      toolTurn([call('hang', {}, 'h1'), call('write_file', { path: 'after.txt', content: 'x' }, 'w1')]),
      say('resumed fine'),
    ],
  });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);
  const result = await agent.run('go', { signal: controller.signal });
  assert.equal(started, true);
  assert.equal(result.stopped, 'interrupted');
  assert.equal(fs.existsSync(path.join(dir, 'after.txt')), false, 'the pending call never ran');
  assert.deepEqual(toolMessages(agent).map((message) => message.content), ['[interrupted]', '[interrupted]']);
  assertValidTranscript(agent.messages);

  // The same conversation can simply continue afterwards.
  const next = await agent.run('carry on');
  assert.equal(next.stopped, 'done');
  assert.equal(next.text, 'resumed fine');
  assertValidTranscript(agent.messages);
});

test('a read interrupted before its result arrived is not remembered as seen', async (t) => {
  const controller = new AbortController();
  let finishedInBackground = false;
  const { dir, agent } = await setup(t, {
    only: ['read_file'],
    // The first read is slow and cannot be cancelled: Ctrl+C arrives while it is in flight, and it
    // still completes afterwards.
    wrapTransport: (base) => {
      const slow = Object.create(base);
      slow.readFile = async (file, readOptions) => {
        if (controller.signal.aborted) return base.readFile(file, readOptions);
        setTimeout(() => controller.abort(), 5);
        await delay(40);
        const content = await base.readFile(file);
        finishedInBackground = true;
        return content;
      };
      return slow;
    },
    script: [
      toolTurn([call('read_file', { path: 'a.txt' }, 'r1')]),
      toolTurn([call('read_file', { path: 'a.txt' }, 'r2')]),
      say('now I have it'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\nworld\n');

  const first = await agent.run('read a.txt', { signal: controller.signal });
  assert.equal(first.stopped, 'interrupted');
  assert.equal(toolMessages(agent).at(-1).content, '[interrupted]');
  // Let the abandoned read finish, as it would on a slow connection.
  for (let attempt = 0; attempt < 100 && !finishedInBackground; attempt += 1) await delay(5);
  assert.equal(finishedInBackground, true);
  await delay(10);

  const second = await agent.run('read it again');
  assert.equal(second.stopped, 'done');
  const reread = JSON.parse(toolMessages(agent).at(-1).content);
  assert.equal(reread.unchanged, undefined, 'the model never received the first read, so "unchanged" would be a lie');
  assert.match(reread.content, /hello/);
  assertValidTranscript(agent.messages);
});

test('aborting a real shell command kills it and returns promptly', async (t) => {
  const { agent } = await setup(t, { script: [toolTurn([call('shell', { command: 'sleep 5' }, 's1')])] });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  const started = Date.now();
  const result = await agent.run('sleep', { signal: controller.signal });
  assert.equal(result.stopped, 'interrupted');
  assert.ok(Date.now() - started < 2000);
  assertValidTranscript(agent.messages);
});

test('aborting while the model is answering yields "interrupted"', async (t) => {
  const waitForAbort = (_body, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')), { once: true });
  });
  const { agent } = await setup(t, { script: [waitForAbort] });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  const result = await agent.run('think', { signal: controller.signal });
  assert.equal(result.stopped, 'interrupted');
  assert.deepEqual(agent.messages.map((message) => message.role), ['user']);
  const already = new AbortController();
  already.abort();
  assert.equal((await agent.run('again', { signal: already.signal })).stopped, 'interrupted');
});

// ---------------------------------------------------------------------------------------------
// Subagents
// ---------------------------------------------------------------------------------------------

test('the task tool runs a subagent in a fresh context and returns only a summary, and explore cannot write', async (t) => {
  const { dir, agent, fetchImpl, events } = await setup(t, {
    script: [
      toolTurn([call('read_file', { path: 'a.txt' }, 'p_read')]),
      toolTurn([call('task', { description: 'find the answer', prompt: 'Look in a.txt and report the number.', agent: 'explore' }, 'p_task')]),
      // --- subagent turns ---
      toolTurn([call('write_file', { path: 'sneaky.txt', content: 'x' }, 'c_write')]),
      toolTurn([call('read_file', { path: 'a.txt' }, 'c_read')]),
      say('The number is 42.'),
      // --- parent again ---
      say('The subagent says 42.'),
    ],
  });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'the number is 42\n');
  const result = await agent.run('PARENT-ONLY-CONTEXT: delegate this');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'The subagent says 42.');

  // Fresh context: the child's first request holds only its own prompt, with the subagent system prompt.
  const childFirst = fetchImpl.requests[2];
  assert.deepEqual(childFirst.messages.map((message) => message.role), ['system', 'user']);
  assert.equal(childFirst.messages[1].content, 'Look in a.txt and report the number.');
  assert.match(childFirst.messages[0].content, /You are a subagent/);
  assert.equal(JSON.stringify(childFirst).includes('PARENT-ONLY-CONTEXT'), false);
  const childTools = childFirst.tools.map((tool) => tool.function.name);
  assert.equal(childTools.includes('task'), false);
  assert.equal(childTools.includes('write_file'), false);
  assert.equal(childTools.includes('shell'), false);
  assert.ok(childTools.includes('read_file'));
  assert.ok(childTools.includes('grep'));

  // explore could not write, and it really read the file itself (its cache is separate from the parent's).
  assert.equal(fs.existsSync(path.join(dir, 'sneaky.txt')), false);
  assert.match(fetchImpl.requests[3].messages.at(-1).content, /Unknown tool/);
  assert.match(fetchImpl.requests[4].messages.at(-1).content, /the number is 42/);

  // Only the summary crosses back.
  const taskResult = JSON.parse(toolMessages(agent).at(-1).content);
  assert.deepEqual(Object.keys(taskResult).sort(), ['agent', 'cost_usd', 'summary', 'turns']);
  assert.equal(taskResult.agent, 'explore');
  assert.equal(taskResult.summary, 'The number is 42.');
  assert.equal(taskResult.turns, 3);
  assert.ok(Math.abs(taskResult.cost_usd - 45 / 1e6) < 1e-12);
  assert.equal(agent.messages.some((message) => String(message.content).includes('c_read')), false);
  assert.equal(agent.messages.length, 6);

  // The child's spend counts toward the parent's total, and its events are tagged.
  assert.ok(Math.abs(agent.cost - 90 / 1e6) < 1e-12);
  assert.ok(events.some((event) => event.subagent === 'explore' && event.type === 'tool_start'));
  assert.equal(events.filter((event) => event.type === 'text' && !event.subagent).map((event) => event.delta).join(''), 'The subagent says 42.');
});

test('a general subagent can write, uses the subagent chain and cannot spawn another subagent', async (t) => {
  const childFetch = scriptedFetch([
    toolTurn([call('task', { description: 'nested', prompt: 'go deeper' }, 'c_task')]),
    toolTurn([call('write_file', { path: 'made.txt', content: 'by child\n' }, 'c_write')]),
    say('Wrote made.txt.'),
  ]);
  const subagentChain = createChain([makeSpec({ id: 'venice/sub', model: 'sub' })], { fetchImpl: childFetch, sleep: async () => {} });
  const { dir, agent, fetchImpl } = await setup(t, {
    subagentChain,
    script: [toolTurn([call('task', { description: 'make file', prompt: 'Create made.txt', agent: 'coding' }, 'p_task')]), say('done')],
  });
  const result = await agent.run('delegate');
  assert.equal(result.stopped, 'done');
  assert.equal(fs.readFileSync(path.join(dir, 'made.txt'), 'utf8'), 'by child\n');
  assert.equal(childFetch.requests.length, 3);
  assert.equal(childFetch.requests[0].model, 'sub');
  assert.match(childFetch.requests[0].messages[0].content, /coding specialist/);
  assert.match(childFetch.requests[1].messages.at(-1).content, /Unknown tool/);
  assert.equal(fetchImpl.requests.length, 2);
});

test('an agent that is already a subagent refuses to start another one', async () => {
  const nested = createAgent({
    chain: createChain([makeSpec()], { fetchImpl: scriptedFetch([]), sleep: async () => {} }),
    registry: { list: () => [], get: () => undefined, names: () => [], execute: async () => ({ content: '{}', is_error: false }) },
    depth: 1,
  });
  await assert.rejects(() => nested.runSubagent({ prompt: 'go deeper' }), (error) => error.code === 'MAX_DEPTH');
});

test('in plan mode even a general subagent is read-only', async (t) => {
  const { dir, agent, fetchImpl } = await setup(t, {
    mode: 'plan',
    script: [
      toolTurn([call('task', { description: 'try writing', prompt: 'Write a file', agent: 'general' }, 'p_task')]),
      toolTurn([call('write_file', { path: 'no.txt', content: 'x' }, 'c_write')]),
      say('Could not write.'),
      say('plan only'),
    ],
  });
  const result = await agent.run('delegate');
  assert.equal(result.stopped, 'done');
  assert.equal(fs.existsSync(path.join(dir, 'no.txt')), false);
  assert.equal(fetchImpl.requests[1].tools.some((tool) => tool.function.name === 'write_file'), false);
});

test('a subagent that stops early reports why in its summary', async (t) => {
  const { agent } = await setup(t, {
    config: { maxTurns: 3 },
    extra: [probeTool('probe')],
    script: [
      toolTurn([call('task', { description: 'spin', prompt: 'spin' }, 'p_task')]),
      toolTurn([call('probe', { n: 1 }, 'c1')]),
      toolTurn([call('probe', { n: 2 }, 'c2')]),
      toolTurn([call('probe', { n: 3 }, 'c3')]),
      say('child gave up'),
    ],
  });
  const result = await agent.run('delegate');
  assert.equal(result.stopped, 'done');
  assert.match(JSON.parse(toolMessages(agent)[0].content).summary, /subagent stopped early: max_turns/);
});

// ---------------------------------------------------------------------------------------------
// Fallback, state management
// ---------------------------------------------------------------------------------------------

test('a fallback to the next model is reported as an event and the run continues', async (t) => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.startsWith('https://dead.example')) return jsonResponse({ error: { message: 'invalid api key' } }, 401);
    return jsonResponse(say('from the fallback'));
  };
  const chain = createChain(
    [makeSpec({ id: 'dead/model', baseUrl: 'https://dead.example/v1' }), makeSpec({ id: 'live/model', baseUrl: 'https://live.example/v1' })],
    { fetchImpl, sleep: async () => {} }
  );
  const { agent, events } = await setup(t, { chain });
  const result = await agent.run('hello');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'from the fallback');
  const fallback = events.find((event) => event.type === 'fallback');
  assert.equal(fallback.from, 'dead/model');
  assert.equal(fallback.to, 'live/model');
  assert.equal(typeof fallback.reason, 'string');
  assert.equal(events.find((event) => event.type === 'usage').model, 'live/model');
});

test('after a fallback the context budget is the fallback model\'s, and compaction follows it', async (t) => {
  const liveBodies = [];
  const script = [...readTurns(7), say('all read')];
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://dead.example')) return jsonResponse({ error: { message: 'upstream unavailable' } }, 503);
    liveBodies.push(JSON.parse(init.body));
    return jsonResponse(script.shift());
  };
  const chain = createChain(
    [
      makeSpec({ id: 'dead/big', baseUrl: 'https://dead.example/v1', contextWindow: 200000, maxOutput: 8000 }),
      makeSpec({ id: 'live/small', baseUrl: 'https://live.example/v1', contextWindow: 4500, maxOutput: 500 }),
    ],
    { fetchImpl, sleep: async () => {} }
  );
  const { dir, agent, events } = await setup(t, { chain, only: ['read_file'] });
  writeBigFiles(dir, 7);
  assert.equal(agent.context.limit, 192000);

  const result = await agent.run('read every file and report');
  assert.equal(result.stopped, 'done');
  assert.equal(result.text, 'all read');
  assert.equal(events.filter((event) => event.type === 'fallback').length, 1, 'the chain stays on the model that answered');
  assert.equal(agent.context.limit, 4000, 'the budget was rebuilt for the fallback model');
  assert.ok(events.some((event) => event.type === 'compaction'), 'the small window triggered a compaction');
  for (const body of liveBodies) {
    const estimated = Math.ceil(JSON.stringify(body.messages).length / 3.5);
    assert.ok(estimated < 4000, `every request fits the fallback model, got about ${estimated} tokens`);
  }
  assertValidTranscript(agent.messages);
});

test('a conversation too large for the fallback model is compacted and the turn is tried again', async (t) => {
  const liveSizes = [];
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://dead.example')) return jsonResponse({ error: { message: 'invalid api key' } }, 401);
    liveSizes.push(init.body.length);
    if (init.body.length > 45000) return jsonResponse({ error: { message: 'context length exceeded' } }, 400);
    return jsonResponse(say('answered by the small model'));
  };
  const chain = createChain(
    [
      makeSpec({ id: 'dead/big', baseUrl: 'https://dead.example/v1', contextWindow: 200000, maxOutput: 8000 }),
      makeSpec({ id: 'live/small', baseUrl: 'https://live.example/v1', contextWindow: 9000, maxOutput: 1000 }),
    ],
    { fetchImpl, sleep: async () => {} }
  );
  const { agent, events } = await setup(t, { chain, only: ['read_file'] });
  const saved = [];
  for (let index = 0; index < 10; index += 1) {
    saved.push({ role: 'user', content: `question ${index} ${'q'.repeat(3000)}` }, { role: 'assistant', content: `answer ${index} ${'a'.repeat(3000)}` });
  }
  agent.restore(saved);

  const result = await agent.run('and one more thing');
  assert.equal(result.stopped, 'done', result.detail);
  assert.equal(result.text, 'answered by the small model');
  assert.equal(liveSizes.length, 2, 'one overflow, one successful retry');
  assert.ok(liveSizes[1] < liveSizes[0]);
  assert.equal(events.filter((event) => event.type === 'compaction').length, 1);
  assert.equal(agent.context.limit, 8000);
  assert.ok(agent.messages.some((message) => message.content === 'and one more thing'), 'the request survives the compaction');
  assertValidTranscript(agent.messages);
});

test('clear, restore and setChain manage the conversation state', async (t) => {
  const otherFetch = scriptedFetch([say('from the other model')]);
  const { agent } = await setup(t, {
    script: [toolTurn([call('todo_write', { todos: [{ content: 'step one', status: 'in_progress' }] }, 't1')]), say('planned'), say('after restore')],
  });
  await agent.run('plan it');
  assert.deepEqual(agent.todos, [{ content: 'step one', status: 'in_progress' }]);
  const spent = agent.cost;
  assert.ok(spent > 0);

  agent.clear();
  assert.deepEqual(agent.messages, []);
  assert.deepEqual(agent.todos, []);
  assert.equal(agent.cost, spent, 'money already spent stays counted');

  // A saved transcript with an unanswered call (a crash mid-turn) is repaired on restore.
  agent.restore(
    [
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'lost', name: 'read_file', arguments: '{"path":"a"}' }] },
    ],
    { todos: [{ content: 'restored', status: 'pending' }], usage: { input_tokens: 7, output_tokens: 3, cached_tokens: 0, turns: 4 }, cost_usd: 1.5 }
  );
  assert.equal(agent.messages.at(-1).content, '[interrupted]');
  assert.deepEqual(agent.todos, [{ content: 'restored', status: 'pending' }]);
  assert.equal(agent.cost, 1.5);
  assert.equal(agent.usage.turns, 4);
  const resumed = await agent.run('continue');
  assert.equal(resumed.text, 'after restore');
  assertValidTranscript(agent.messages);

  agent.setChain(createChain([makeSpec({ id: 'venice/other', model: 'other', contextWindow: 9000, maxOutput: 1000 })], { fetchImpl: otherFetch, sleep: async () => {} }));
  assert.equal(agent.context.limit, 8000);
  const switched = await agent.run('who are you');
  assert.equal(switched.text, 'from the other model');
  assert.equal(otherFetch.requests[0].model, 'other');
  assert.throws(() => agent.setChain(null), /setChain needs/);
});

test('repairTranscript answers dangling calls and drops orphaned tool results', () => {
  const repaired = repairTranscript([
    { role: 'tool', tool_call_id: 'orphan', name: 'x', content: 'stale' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'a', name: 'read_file', arguments: '{}' }, { id: 'b', name: 'grep', arguments: '{}' }] },
    { role: 'tool', tool_call_id: 'a', name: 'read_file', content: 'ok' },
    { role: 'user', content: 'next' },
  ]);
  assert.deepEqual(repaired.map((message) => message.role), ['user', 'assistant', 'tool', 'tool', 'user']);
  assert.equal(repaired[3].tool_call_id, 'b');
  assert.equal(repaired[3].content, '[interrupted]');
  assertValidTranscript(repaired);
  assert.deepEqual(repairTranscript(null), []);
});

test('createAgent refuses to start without a registry or a model chain', () => {
  assert.throws(() => createAgent({ chain: { chat: async () => ({}) } }), (error) => error.code === 'NO_REGISTRY');
  assert.throws(() => createAgent({ registry: { list: () => [] } }), (error) => error.code === 'NO_MODEL');
});

// ---------------------------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------------------------

test('secrets from a loaded .env never appear in tool results, events, model requests, session files or log files', async (t) => {
  const dbPassword = 'synthetic-db-password-9f8e7d6c5b4a';
  const home = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-loop-secrets-home-'));
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-loop-secrets-cwd-'));
  t.after(() => fs.promises.rm(home, { recursive: true, force: true }));
  t.after(() => fs.promises.rm(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, '.env'), [
    'STUDIO_MODEL_MAIN=venice/test-model',
    `VENICE_API_KEY=${API_KEY}`,
    `DATABASE_PASSWORD=${dbPassword}`,
    '',
  ].join('\n'));

  const config = loadConfig({ cwd, env: {}, homeDir: home });
  assert.equal(config.models.main.apiKey, API_KEY);
  const redactor = createRedactor({ secrets: config.envSecrets });
  const store = createSessionStore({ dir: path.join(config.home, 'sessions'), redact: redactor });
  const session = store.create({ cwd, target: 'local', model: config.models.main.id });
  const logger = createLogger({ dir: path.join(config.home, 'logs'), sessionId: session.id, redact: redactor });
  const fetchImpl = scriptedFetch([
    toolTurn([call('read_file', { path: '.env' }, 'r1'), call('grep', { pattern: 'PASSWORD', path: '.env' }, 'g1')]),
    toolTurn([call('shell', { command: 'cat .env; echo "again: $(cat .env)" >&2' }, 's1')]),
    say('I looked at the configuration.'),
  ]);
  const events = [];
  const transport = createLocalTransport({ cwd });
  const agent = createAgent({
    config,
    chain: createChain([config.models.main], { fetchImpl, sleep: async () => {} }),
    registryFor: (ctx) => createRegistry(ctx),
    permissions: createPermissions({ mode: 'auto' }),
    transport,
    redactor,
    logger,
    onEvent: (event) => events.push(event),
    deps: {},
  });
  const result = await agent.run('inspect the env file');
  assert.equal(result.stopped, 'done');
  assert.equal(toolMessages(agent).length, 3);
  assert.match(toolMessages(agent)[0].content, /DATABASE_PASSWORD/);
  assert.match(toolMessages(agent)[0].content, /\[redacted\]/);

  session.messages = agent.messages;
  const sessionFile = store.save(session);
  const haystacks = {
    transcript: JSON.stringify(agent.messages),
    events: JSON.stringify(events),
    requests: JSON.stringify(fetchImpl.requests),
    session: fs.readFileSync(sessionFile, 'utf8'),
    log: fs.readFileSync(logger.file, 'utf8'),
    result: JSON.stringify(result),
  };
  for (const [where, text] of Object.entries(haystacks)) {
    assert.ok(text.length > 50, `${where} has content`);
    assert.equal(text.includes(dbPassword), false, `${where} must not contain the database password`);
    assert.equal(text.includes(API_KEY), false, `${where} must not contain the API key`);
  }
  for (const type of ['model_request', 'model_response', 'tool_call', 'tool_result', 'run_start', 'run_end']) {
    assert.ok(haystacks.log.includes(`"type":"${type}"`), `${type} is logged`);
  }
});
