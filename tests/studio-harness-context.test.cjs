'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createFileCache, createContext, SUMMARY_MARKER } = require('../companion/harness-context.cjs');
const { estimateTokens } = require('../companion/harness-util.cjs');

// limit = 10000 tokens: compaction triggers above 7500 and aims below 6000.
const SPEC = { contextWindow: 12000, maxOutput: 2000 };
const ELIDED = '[tool output elided during compaction:';

function user(text) {
  return { role: 'user', content: text };
}

function assistant(text) {
  return { role: 'assistant', content: text };
}

// One assistant message issuing `count` tool calls followed by their results.
function toolTurn(id, { count = 1, size = 100, name = 'read_file', args } = {}) {
  const calls = [];
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const callId = `call_${id}_${index}`;
    calls.push({ id: callId, name, arguments: JSON.stringify(args || { path: `src/file-${id}-${index}.js` }) });
    results.push({ role: 'tool', tool_call_id: callId, name, content: `result ${callId}\n${'x'.repeat(size)}` });
  }
  return [{ role: 'assistant', content: '', tool_calls: calls }, ...results];
}

// Throws unless every tool message directly follows its assistant message (or a sibling result) and
// every tool call of a kept assistant message still has its result.
function assertValidTranscript(messages) {
  let open = null;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role === 'tool') {
      assert.ok(open, `tool message at index ${index} has no assistant tool_calls message before it`);
      assert.ok(open.has(message.tool_call_id), `tool message at index ${index} answers an unknown call ${message.tool_call_id}`);
      open.delete(message.tool_call_id);
      continue;
    }
    assert.ok(!open || open.size === 0, `message at index ${index} arrives before all tool results were given`);
    open = message.role === 'assistant' && Array.isArray(message.tool_calls)
      ? new Set(message.tool_calls.map((call) => call.id))
      : null;
  }
  assert.ok(!open || open.size === 0, 'the transcript ends with unanswered tool calls');
}

function isSummary(message) {
  return message.role === 'user' && typeof message.content === 'string' && message.content.startsWith(SUMMARY_MARKER);
}

// Small deterministic generator so the randomised test is reproducible.
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------

test('the file cache remembers a hash per path and range', () => {
  const cache = createFileCache();
  assert.equal(cache.seen('/a.js', 'h1'), false);
  cache.record('/a.js', 'h1');
  assert.equal(cache.seen('/a.js', 'h1'), true);
  assert.equal(cache.seen('/a.js', 'h2'), false, 'a changed file is not "seen"');
  assert.equal(cache.seen('/a.js', 'h1', 1, 50), false, 'a different range is a different entry');
  cache.record('/a.js', 'h1', 1, 50);
  assert.equal(cache.seen('/a.js', 'h1', 1, 50), true);
  assert.equal(cache.seen('/a.js', 'h1', 1, 51), false);
  assert.equal(cache.seen('/b.js', 'h1'), false);
  assert.equal(cache.key('/a.js', 1, 50), cache.key('/a.js', 1, 50));
  assert.notEqual(cache.key('/a.js', 1, 50), cache.key('/a.js', 15, 0));
  assert.notEqual(cache.key('/a.js', undefined, undefined), cache.key('/a.js', 0, 0));
  assert.equal(cache.key('/a.js'), cache.key('/a.js', undefined, null));
});

test('the file cache invalidates every range of one path and reset clears everything', () => {
  const cache = createFileCache();
  cache.record('/a.js', 'h1');
  cache.record('/a.js', 'h1', 1, 50);
  cache.record('/a.js.bak', 'h3');
  cache.record('/b.js', 'h2');
  cache.invalidate('/a.js');
  assert.equal(cache.seen('/a.js', 'h1'), false);
  assert.equal(cache.seen('/a.js', 'h1', 1, 50), false);
  assert.equal(cache.seen('/a.js.bak', 'h3'), true, 'a path that merely starts the same is untouched');
  assert.equal(cache.seen('/b.js', 'h2'), true);
  cache.reset();
  assert.equal(cache.seen('/b.js', 'h2'), false);
  assert.equal(cache.seen('/a.js.bak', 'h3'), false);
});

// ---------------------------------------------------------------------------------------------

test('the context limit is the window minus the output reservation', () => {
  assert.equal(createContext({ spec: SPEC }).limit, 10000);
  assert.equal(createContext({ spec: { contextWindow: 32768, maxOutput: 4096 } }).limit, 28672);
  assert.ok(createContext({ spec: { contextWindow: 4000, maxOutput: 8000 } }).limit > 0);
  assert.ok(createContext({}).limit > 0);
});

test('tokens counts the system prompt, the messages and the tool schemas', () => {
  const context = createContext({ spec: SPEC });
  const messages = [user('x'.repeat(700))];
  const tools = [{ name: 'shell', description: 'd'.repeat(350), input_schema: { type: 'object' }, run: () => {} }];
  const base = context.tokens('', messages, []);
  assert.equal(base, estimateTokens(messages));
  assert.equal(context.tokens('s'.repeat(350), messages, []), base + 100);
  assert.ok(context.tokens('', messages, tools) >= base + 100);
  assert.equal(context.tokens(undefined, undefined, undefined), 0);
});

test('needsCompaction is true only above 75 percent of the limit', () => {
  const context = createContext({ spec: SPEC });
  assert.equal(context.needsCompaction('', [user('x'.repeat(26000))], []), false);
  assert.equal(context.needsCompaction('', [user('x'.repeat(26400))], []), true);
  assert.equal(context.needsCompaction('s'.repeat(26400), [user('hi')], []), true);
});

test('compact does nothing below 60 percent and returns a copy of the list', async () => {
  const context = createContext({ spec: SPEC, compact: async () => { throw new Error('must not be called'); } });
  const messages = [user('hello'), assistant('hi'), ...toolTurn(1), assistant('done')];
  const result = await context.compact(messages);
  assert.equal(result.method, 'none');
  assert.equal(result.summary, '');
  assert.equal(result.cost_usd, 0);
  assert.equal(result.before, result.after);
  assert.deepEqual(result.messages, messages);
  assert.notEqual(result.messages, messages);
});

test('compact first elides all but the newest six tool outputs', async () => {
  const context = createContext({ spec: SPEC, compact: async () => { throw new Error('must not be called'); } });
  const messages = [user('refactor the parser')];
  for (let turn = 0; turn < 10; turn += 1) messages.push(...toolTurn(turn, { size: 3000 }));
  messages[2].images = [{ media_type: 'image/png', data: 'AAAA' }];
  messages[2].is_error = true;
  const snapshot = JSON.parse(JSON.stringify(messages));

  const result = await context.compact(messages);
  assert.equal(result.method, 'elide');
  assert.equal(result.summary, '');
  assert.equal(result.messages.length, messages.length);
  assert.ok(result.after < result.before);
  assert.ok(result.after < 6000);
  assert.deepEqual(messages, snapshot, 'the input list and its messages are not mutated');

  const tools = result.messages.filter((message) => message.role === 'tool');
  const stubs = tools.filter((message) => message.content.startsWith(ELIDED));
  assert.equal(stubs.length, 4);
  assert.deepEqual(tools.slice(0, 4), stubs, 'the oldest outputs are the ones elided');
  const originalLength = snapshot[2].content.length;
  assert.equal(
    result.messages[2].content,
    `[tool output elided during compaction: ${originalLength} chars. First line: result call_0_0]`
  );
  assert.equal(result.messages[2].tool_call_id, 'call_0_0');
  assert.equal(result.messages[2].name, 'read_file');
  assert.equal(result.messages[2].is_error, true);
  assert.equal('images' in result.messages[2], false, 'images of elided outputs are dropped');
  for (const kept of tools.slice(4)) assert.equal(kept.content.length, 3000 + 'result call_0_0\n'.length);
  assertValidTranscript(result.messages);
});

test('eliding caps the quoted first line at 160 characters and skips outputs too short to gain', async () => {
  const context = createContext({ spec: SPEC });
  const messages = [user('go')];
  for (let turn = 0; turn < 12; turn += 1) messages.push(...toolTurn(turn, { size: 2500 }));
  messages[2].content = 'y'.repeat(4000);
  messages[4].content = 'ok';
  const result = await context.compact(messages);
  assert.equal(result.messages[2].content, `${ELIDED} 4000 chars. First line: ${'y'.repeat(160)}]`);
  assert.equal(result.messages[4].content, 'ok');
  assertValidTranscript(result.messages);
});

test('compact summarises older messages when eliding is not enough', async () => {
  const requests = [];
  const controller = new AbortController();
  const context = createContext({
    spec: SPEC,
    compact: async (request) => {
      requests.push(request);
      return { text: 'Goal: build the parser.\nDone: wrote lexer.', cost_usd: 0.0123 };
    },
  });
  const messages = [
    user(`first request ${'a'.repeat(9000)}`),
    assistant(`first answer ${'b'.repeat(9000)}`),
    user(`second request ${'c'.repeat(9000)}`),
    assistant(`second answer ${'d'.repeat(9000)}`),
    user('third request'),
    assistant('third answer'),
    user('fourth request'),
    assistant('fourth answer'),
    user('the latest request'),
    assistant('the latest answer'),
  ];
  const snapshot = JSON.parse(JSON.stringify(messages));
  const result = await context.compact(messages, { signal: controller.signal });

  assert.equal(result.method, 'summary');
  assert.equal(result.summary, 'Goal: build the parser.\nDone: wrote lexer.');
  assert.equal(result.cost_usd, 0.0123);
  assert.ok(result.after < result.before);
  assert.deepEqual(result.messages[0], {
    role: 'user',
    content: '[Summary of earlier conversation]\nGoal: build the parser.\nDone: wrote lexer.',
  });
  // Exactly one summary, then the newest six messages untouched.
  assert.equal(result.messages.filter(isSummary).length, 1);
  assert.deepEqual(result.messages.slice(1), messages.slice(4));
  assert.deepEqual(messages, snapshot);

  assert.equal(requests.length, 1);
  assert.equal(typeof requests[0].system, 'string');
  assert.ok(requests[0].system.length > 50);
  assert.equal(requests[0].signal, controller.signal);
  assert.equal(requests[0].messages.length, 1);
  assert.equal(requests[0].messages[0].role, 'user');
  assert.ok(requests[0].messages[0].content.includes('first request'));
  assert.ok(requests[0].messages[0].content.includes('second answer'));
  assert.ok(!requests[0].messages[0].content.includes('third request'), 'kept messages are not sent for summarising');
});

test('compact keeps the last user message and everything after it even when that is more than six', async () => {
  const context = createContext({ spec: SPEC, compact: async () => ({ text: 'summary', cost_usd: 0 }) });
  const messages = [
    user(`old request ${'a'.repeat(14000)}`),
    assistant(`old answer ${'b'.repeat(14000)}`),
    user('current request'),
  ];
  for (let turn = 0; turn < 5; turn += 1) messages.push(...toolTurn(turn, { size: 50 }));
  messages.push(assistant('finished'));
  const result = await context.compact(messages);
  assert.equal(result.method, 'summary');
  assert.equal(isSummary(result.messages[0]), true);
  assert.deepEqual(result.messages.slice(1), messages.slice(2));
  assertValidTranscript(result.messages);
});

test('compact falls back to a deterministic summary when no summariser is usable', async () => {
  const older = [
    user('Please add a --json flag to the export command'),
    {
      role: 'assistant',
      content: 'I will edit the CLI.',
      tool_calls: [
        { id: 'c1', name: 'read_file', arguments: '{"path":"cli/export.js"}' },
        { id: 'c2', name: 'read_file', arguments: '{"path":"cli/args.js"}' },
      ],
    },
    { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: 'x'.repeat(12000) },
    { role: 'tool', tool_call_id: 'c2', name: 'read_file', content: 'x'.repeat(12000) },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'c3', name: 'edit_file', arguments: '{"path":"cli/export.js","edits":[]}' },
        { id: 'c4', name: 'write_file', arguments: '{"path":"docs/export.md","content":"..."}' },
        { id: 'c5', name: 'shell', arguments: 'not json at all' },
      ],
    },
    { role: 'tool', tool_call_id: 'c3', name: 'edit_file', content: 'x'.repeat(100) },
    { role: 'tool', tool_call_id: 'c4', name: 'write_file', content: 'x'.repeat(100) },
    { role: 'tool', tool_call_id: 'c5', name: 'shell', content: 'x'.repeat(100) },
    assistant(`The flag is wired up. ${'z'.repeat(9000)}`),
    user([{ type: 'text', text: 'Now also document it' }, { type: 'image', media_type: 'image/png', data: 'AAAA' }]),
    assistant(`Documented. ${'w'.repeat(9000)}`),
  ];
  const tail = [user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3')];
  const summarisers = [
    undefined,
    async () => { throw new Error('model offline'); },
    async () => null,
    async () => ({ text: '   ', cost_usd: 0.5 }),
  ];
  for (const compact of summarisers) {
    const context = createContext({ spec: SPEC, compact });
    const result = await context.compact([...older, ...tail]);
    assert.equal(result.method, 'deterministic');
    assert.deepEqual(result.messages.slice(1), tail);
    assert.equal(result.messages[0].content, `${SUMMARY_MARKER}\n${result.summary}`);
    assert.match(result.summary, /User requests:\n- Please add a --json flag to the export command\n- Now also document it/);
    assert.match(result.summary, /Tools called: read_file x2, edit_file x1, write_file x1, shell x1/);
    assert.match(result.summary, /Files written\/edited: cli\/export\.js, docs\/export\.md/);
    assert.match(result.summary, /Last assistant message:\nDocumented\. w+/);
    assert.ok(result.summary.length < 13000);
    assertValidTranscript(result.messages);
  }
  // An empty reply still costs what the provider charged.
  const charged = await createContext({ spec: SPEC, compact: summarisers[3] }).compact([...older, ...tail]);
  assert.equal(charged.cost_usd, 0.5);
});

test('the deterministic summary is the same every time and caps long user requests', async () => {
  const messages = [
    user(`long request ${'r'.repeat(30000)}`),
    assistant('ok'),
    user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3'),
  ];
  const first = await createContext({ spec: SPEC }).compact(messages);
  const second = await createContext({ spec: SPEC }).compact(messages);
  assert.equal(first.method, 'deterministic');
  assert.equal(first.summary, second.summary);
  assert.ok(first.summary.includes('...[truncated'));
  assert.ok(first.summary.length < 1200);
});

test('a cut never separates a tool result from the assistant message that called the tool', async () => {
  const context = createContext({ spec: SPEC, compact: async () => ({ text: 'summary', cost_usd: 0 }) });
  // The "newest six" boundary falls on the first tool result of a three-call turn.
  const messages = [
    user(`first ${'a'.repeat(15000)}`),
    assistant(`reply ${'b'.repeat(15000)}`),
    user('second'),
    ...toolTurn('t', { count: 3, size: 50 }),
    assistant('all three read'),
    user('third'),
    assistant('answer'),
  ];
  assert.equal(messages[messages.length - 6].role, 'tool');
  const result = await context.compact(messages);
  assert.equal(result.method, 'summary');
  assertValidTranscript(result.messages);
  assert.equal(result.messages[1].role, 'assistant');
  assert.equal(result.messages[1].tool_calls.length, 3);
  assert.deepEqual(result.messages.slice(1), messages.slice(3));
});

test('force always summarises when there is anything older than the kept tail', async () => {
  let calls = 0;
  const context = createContext({ spec: SPEC, compact: async () => { calls += 1; return { text: 'tiny summary', cost_usd: 0.001 }; } });
  const messages = [
    user('one'), assistant('two'), user('three'), assistant('four'),
    user('five'), assistant('six'), user('seven'), assistant('eight'),
  ];
  const relaxed = await context.compact(messages);
  assert.equal(relaxed.method, 'none');
  assert.equal(calls, 0);
  const forced = await context.compact(messages, { force: true });
  assert.equal(forced.method, 'summary');
  assert.equal(calls, 1);
  assert.equal(forced.summary, 'tiny summary');
  assert.deepEqual(forced.messages.slice(1), messages.slice(2));
  assert.equal(forced.messages.length, 7);
});

test('force with nothing older than the kept tail changes nothing and calls no model', async () => {
  let calls = 0;
  const context = createContext({ spec: SPEC, compact: async () => { calls += 1; return { text: 's', cost_usd: 0 }; } });
  const short = [user('one'), assistant('two'), user('three')];
  const result = await context.compact(short, { force: true });
  assert.equal(result.method, 'none');
  assert.deepEqual(result.messages, short);
  assert.equal(calls, 0);
  const empty = await context.compact([], { force: true });
  assert.deepEqual(empty.messages, []);
  assert.equal(empty.method, 'none');
});

test('one long task is still compacted: the request stays verbatim and old turns are summarised', async () => {
  const seen = [];
  const context = createContext({
    spec: SPEC,
    compact: async (request) => { seen.push(request); return { text: 'Progress so far: 40 files written.', cost_usd: 0.002 }; },
  });
  const request = user('Generate the whole fixture set under fixtures/');
  const messages = [request];
  for (let turn = 0; turn < 40; turn += 1) {
    messages.push(...toolTurn(turn, { name: 'write_file', args: { path: `fixtures/f${turn}.json`, content: 'j'.repeat(1500) }, size: 20 }));
  }
  assert.equal(context.needsCompaction('', messages, []), true);
  const result = await context.compact(messages);

  assert.equal(result.method, 'summary');
  assert.equal(seen.length, 1, 'the summariser is called once');
  assert.equal(result.messages[0], request);
  assert.equal(result.messages[1].content, `${SUMMARY_MARKER}\nProgress so far: 40 files written.`);
  assert.deepEqual(result.messages.slice(2), messages.slice(messages.length - 6));
  assert.equal(result.messages.filter(isSummary).length, 1);
  assertValidTranscript(result.messages);
  assert.equal(context.needsCompaction('', result.messages, []), false, 'compaction must not be needed again straight away');
});

test('compacting twice carries the earlier summary forward', async () => {
  const context = createContext({ spec: SPEC });
  const first = [
    user(`build the importer ${'a'.repeat(16000)}`),
    assistant(`done ${'b'.repeat(16000)}`),
    user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3'),
  ];
  const once = await context.compact(first);
  assert.equal(once.method, 'deterministic');
  const second = [
    ...once.messages,
    user(`now the exporter ${'c'.repeat(16000)}`),
    assistant(`exported ${'d'.repeat(16000)}`),
    user('q4'), assistant('a4'), user('q5'), assistant('a5'), user('q6'), assistant('a6'),
  ];
  const twice = await context.compact(second);
  assert.equal(twice.method, 'deterministic');
  assert.equal(twice.messages.filter(isSummary).length, 1);
  assert.match(twice.summary, /Earlier summary:/);
  assert.match(twice.summary, /build the importer/);
  assert.match(twice.summary, /now the exporter/);
});

test('compaction accounts for the system prompt and tool schemas measured last', async () => {
  const context = createContext({ spec: SPEC });
  const messages = [
    user(`one ${'a'.repeat(5000)}`), assistant(`two ${'b'.repeat(5000)}`),
    user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3'),
  ];
  assert.equal((await context.compact(messages)).method, 'none');
  // The same messages with a 5000-token system prompt are over the target.
  assert.equal(context.needsCompaction('s'.repeat(17500), messages, []), true);
  const result = await context.compact(messages);
  assert.equal(result.method, 'deterministic');
  assert.ok(result.before > 7500);
  assert.ok(result.after < result.before);
});

test('an over-long summary is capped so it cannot refill the context', async () => {
  const context = createContext({ spec: SPEC, compact: async () => ({ text: 'S'.repeat(50000), cost_usd: 0 }) });
  const messages = [
    user(`one ${'a'.repeat(15000)}`), assistant(`two ${'b'.repeat(15000)}`),
    user('q1'), assistant('a1'), user('q2'), assistant('a2'), user('q3'), assistant('a3'),
  ];
  const result = await context.compact(messages);
  assert.equal(result.method, 'summary');
  assert.ok(result.summary.length < 12100);
  assert.ok(result.summary.endsWith('chars]'));
});

test('randomised transcripts never end up with an orphaned tool message', async () => {
  const random = seededRandom(20261225);
  const pick = (max) => Math.floor(random() * max);
  for (let round = 0; round < 150; round += 1) {
    const messages = [];
    const tasks = 1 + pick(4);
    for (let task = 0; task < tasks; task += 1) {
      messages.push(user(`task ${round}-${task} ${'u'.repeat(pick(3000))}`));
      const turns = pick(9);
      for (let turn = 0; turn < turns; turn += 1) {
        messages.push(...toolTurn(`${round}_${task}_${turn}`, { count: 1 + pick(4), size: pick(4000) }));
      }
      if (pick(4) > 0) messages.push(assistant(`answer ${'t'.repeat(pick(2000))}`));
    }
    const snapshot = JSON.stringify(messages);
    const lastUserText = messages.filter((message) => message.role === 'user').pop().content;
    const window = 3000 + pick(12000);
    const context = createContext({
      spec: { contextWindow: window, maxOutput: 1000 },
      compact: pick(2) === 0 ? undefined : async () => ({ text: 'model summary', cost_usd: 0.001 }),
    });
    for (const force of [false, true]) {
      const result = await context.compact(messages, { force });
      assertValidTranscript(result.messages);
      assert.equal(JSON.stringify(messages), snapshot, 'input must not be mutated');
      assert.ok(['none', 'elide', 'summary', 'deterministic'].includes(result.method));
      assert.ok(result.messages.filter(isSummary).length <= 1);
      assert.ok(result.after <= result.before || result.method === 'none' || force, 'compaction must not grow the context');
      assert.ok(
        result.messages.some((message) => message.role === 'user' && message.content === lastUserText),
        'the last user message survives verbatim'
      );
      const summarised = result.method === 'summary' || result.method === 'deterministic';
      assert.equal(summarised, result.messages.some(isSummary));
      assert.equal(summarised, result.summary !== '');
    }
  }
});

// ---------------------------------------------------------------------------------------------
// Repeated compaction, forced compaction and oversized tails
// ---------------------------------------------------------------------------------------------

function writeTurns(from, count) {
  const turns = [];
  for (let turn = from; turn < from + count; turn += 1) {
    turns.push(...toolTurn(turn, { name: 'write_file', args: { path: `fixtures/f${turn}.json`, content: 'j'.repeat(1500) }, size: 20 }));
  }
  return turns;
}

test('compacting one long task three times keeps the original request first and never nests summaries', async () => {
  const inputs = [];
  const context = createContext({
    spec: SPEC,
    compact: async (request) => {
      inputs.push(request.messages[0].content);
      return { text: `Summary number ${inputs.length}: fixtures written so far.`, cost_usd: 0.001 };
    },
  });
  const request = user('ORIGINAL REQUEST: generate the whole fixture set under fixtures/');
  let messages = [request, ...writeTurns(0, 30)];
  for (let round = 1; round <= 3; round += 1) {
    assert.equal(context.needsCompaction('', messages, []), true, `round ${round} needs compaction`);
    const result = await context.compact(messages);
    assert.equal(result.method, 'summary');
    assert.equal(result.messages[0], request, `round ${round}: the original request is still the first message, word for word`);
    assert.equal(result.messages.filter(isSummary).length, 1, `round ${round}: exactly one summary message`);
    assert.equal(result.messages[1].content, `${SUMMARY_MARKER}\nSummary number ${round}: fixtures written so far.`);
    assertValidTranscript(result.messages);
    messages = [...result.messages, ...writeTurns(round * 100, 30)];
  }
  assert.equal(inputs.length, 3);
  for (const input of inputs) {
    assert.ok(!input.includes(SUMMARY_MARKER), 'a summary is never fed back as a turn of the transcript');
  }
  // The previous summary is handed over to be merged, and the request is not summarised away.
  assert.match(inputs[1], /earlier summary[\s\S]*Summary number 1: fixtures written so far\./i);
  assert.match(inputs[2], /Summary number 2: fixtures written so far\./);
  assert.ok(!inputs[2].includes('Summary number 1'), 'only the latest summary is carried forward');
  assert.ok(!inputs[1].includes('[user]\nORIGINAL REQUEST'), 'the pinned request is not part of the summarised transcript');
});

test('repeated compaction without a model keeps one flat running summary', async () => {
  const context = createContext({ spec: SPEC });
  const request = user('ORIGINAL REQUEST: generate the whole fixture set under fixtures/');
  let messages = [request, ...writeTurns(0, 30)];
  let last = null;
  for (let round = 1; round <= 4; round += 1) {
    last = await context.compact(messages);
    assert.equal(last.method, 'deterministic');
    assert.equal(last.messages[0], request);
    assert.equal(last.messages.filter(isSummary).length, 1);
    messages = [...last.messages, ...writeTurns(round * 100, 30)];
  }
  assert.equal(last.summary.match(/Earlier summary:/g).length, 1, 'earlier summaries are merged, not wrapped in each other');
  assert.ok(!last.summary.includes('(none recorded)'));
  assert.match(last.summary, /fixtures\/f0\.json/, 'facts from the first round are still there');
  assert.match(last.summary, /fixtures\/f3\d\d\.json/, 'and so are the newest ones');
});

test('a forced compaction summarises one long task even when it is far below the limit', async () => {
  let calls = 0;
  const context = createContext({
    spec: { contextWindow: 200000, maxOutput: 8000 },
    compact: async () => { calls += 1; return { text: 'Forty fixtures written.', cost_usd: 0.002 }; },
  });
  const request = user('Generate the whole fixture set under fixtures/');
  const messages = [request, ...writeTurns(0, 40)];
  assert.equal((await context.compact(messages)).method, 'none');
  const forced = await context.compact(messages, { force: true });
  assert.equal(forced.method, 'summary');
  assert.equal(calls, 1);
  assert.equal(forced.messages.length, 8);
  assert.equal(forced.messages[0], request);
  assert.equal(forced.messages[1].content, `${SUMMARY_MARKER}\nForty fixtures written.`);
  assert.deepEqual(forced.messages.slice(2), messages.slice(-6));
  assert.ok(forced.after < forced.before);
  assertValidTranscript(forced.messages);
});

test('a forced compaction after an automatic one merges the summaries and keeps the request', async () => {
  const inputs = [];
  const context = createContext({
    spec: SPEC,
    compact: async (request) => { inputs.push(request.messages[0].content); return { text: `summary ${inputs.length}`, cost_usd: 0 }; },
  });
  const request = user('ORIGINAL REQUEST: generate fixtures');
  const first = await context.compact([request, ...writeTurns(0, 30)]);
  assert.deepEqual(first.messages.slice(0, 2), [request, user(`${SUMMARY_MARKER}\nsummary 1`)]);

  const grown = [...first.messages, ...toolTurn('a'), ...toolTurn('b'), ...toolTurn('c')];
  const forced = await context.compact(grown, { force: true });
  assert.equal(forced.method, 'summary');
  assert.equal(forced.messages[0], request);
  assert.equal(forced.messages.filter(isSummary).length, 1);
  assert.equal(forced.messages[1].content, `${SUMMARY_MARKER}\nsummary 2`);
  assert.deepEqual(forced.messages.slice(2), grown.slice(-6));
  assert.match(inputs[1], /summary 1/);
  assert.ok(!inputs[1].includes(SUMMARY_MARKER));

  // Nothing but the request, the summary and the newest turns is left: there is nothing to summarise.
  const again = await context.compact(forced.messages, { force: true });
  assert.equal(again.method, 'none');
  assert.equal(inputs.length, 2);
});

test('tool outputs in the kept tail are shortened when the tail alone is over the budget', async () => {
  let calls = 0;
  const context = createContext({
    spec: { contextWindow: 32768, maxOutput: 4096 },
    compact: async () => { calls += 1; return { text: 'Two files read.', cost_usd: 0.01 }; },
  });
  const request = user('read the four big files');
  const messages = [request];
  for (let turn = 0; turn < 4; turn += 1) messages.push(...toolTurn(turn, { size: 58000 }));
  for (const message of messages) {
    if (message.role === 'tool') message.content = `${message.content}\nEND OF ${message.tool_call_id}`;
  }
  const snapshot = JSON.stringify(messages);
  assert.equal(context.needsCompaction('', messages, []), true);

  const result = await context.compact(messages);
  assert.equal(calls, 1);
  assert.ok(result.after <= context.limit * 0.6, `the result fits the target, got ${result.after}`);
  assert.equal(context.needsCompaction('', result.messages, []), false, 'the next turn does not compact again');
  assert.equal(result.messages[0], request);
  assert.equal(JSON.stringify(messages), snapshot, 'the input is not mutated');
  assertValidTranscript(result.messages);

  const outputs = result.messages.filter((message) => message.role === 'tool');
  assert.equal(outputs.length, 3);
  for (const output of outputs) {
    assert.match(output.content, /^\[tool output shortened during compaction: \d+ chars, showing the first \d+ and the last \d+\./);
    assert.ok(output.content.includes(`result ${output.tool_call_id}`), 'the beginning is kept');
    assert.ok(output.content.endsWith(`END OF ${output.tool_call_id}`), 'the end is kept');
    assert.match(output.content, /\.\.\.\[\d+ chars omitted\]\.\.\./);
    assert.ok(output.content.length < 12000);
  }

  // One more small turn must not send the conversation back to the paid summariser.
  const next = [...result.messages, ...toolTurn('small', { size: 200 })];
  if (context.needsCompaction('', next, [])) await context.compact(next);
  assert.equal(calls, 1);
});

test('a context that cannot get under the trigger is not billed for a summary on every turn', async () => {
  let calls = 0;
  const context = createContext({
    spec: { contextWindow: 32768, maxOutput: 4096 },
    compact: async () => { calls += 1; return { text: 'progress summary', cost_usd: 0.01 }; },
  });
  // The request alone is larger than the compaction trigger and can never be summarised away.
  const request = user(`ORIGINAL REQUEST ${'r'.repeat(100000)}`);
  const bigWrites = (from) => {
    const turns = [];
    for (let turn = from; turn < from + 5; turn += 1) {
      turns.push(...toolTurn(turn, { name: 'write_file', args: { path: `out/${turn}.txt`, content: 'c'.repeat(9000) }, size: 20 }));
    }
    return turns;
  };
  let messages = [request, ...bigWrites(0)];
  const methods = [];
  let spent = 0;
  for (let round = 1; round <= 4; round += 1) {
    assert.equal(context.needsCompaction('', messages, []), true);
    const result = await context.compact(messages);
    methods.push(result.method);
    spent += result.cost_usd;
    assert.equal(result.messages[0], request);
    assert.equal(result.messages.filter(isSummary).length, 1);
    assert.ok(result.after < result.before, 'each round still shrinks the conversation');
    assertValidTranscript(result.messages);
    messages = [...result.messages, ...bigWrites(round * 10)];
  }
  assert.equal(calls, 1, 'the paid summariser is called once, not once per turn');
  assert.deepEqual(methods, ['summary', 'deterministic', 'deterministic', 'deterministic']);
  assert.ok(Math.abs(spent - 0.01) < 1e-9);

  // An explicit /compact still gets the model.
  const forced = await context.compact(messages, { force: true });
  assert.equal(forced.method, 'summary');
  assert.equal(calls, 2);
});

test('a few short older messages are not worth a summariser call', async () => {
  let calls = 0;
  const context = createContext({ spec: SPEC, compact: async () => { calls += 1; return { text: 's', cost_usd: 0.01 }; } });
  // Over the target only because of the six newest messages; what is older is two short lines.
  const messages = [user('hi'), assistant('hello'), user('go on')];
  for (let turn = 0; turn < 3; turn += 1) messages.push(...toolTurn(turn, { size: 9000 }));
  const result = await context.compact(messages);
  assert.equal(calls, 0);
  assert.equal(result.cost_usd, 0);
  assert.equal(result.method, 'elide');
  assert.ok(result.after <= 6000);
  assert.deepEqual(result.messages.slice(0, 3), messages.slice(0, 3));
  assertValidTranscript(result.messages);
});

test('a tracked call that is abandoned loses what it recorded and cannot record later', async () => {
  const cache = createFileCache();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slow = cache.track(async () => {
    cache.record('/work/early.js', 'hash-early');
    await gate;
    await new Promise((resolve) => setTimeout(resolve, 1));
    cache.record('/work/late.js', 'hash-late');
    return 'finished in the background';
  });
  const kept = cache.track(async () => {
    cache.record('/work/kept.js', 'hash-kept');
    return 'delivered';
  });
  assert.equal(await kept.promise, 'delivered');
  assert.equal(cache.seen('/work/early.js', 'hash-early'), true);

  slow.abandon();
  assert.equal(cache.seen('/work/early.js', 'hash-early'), false, 'what the abandoned call recorded is taken back');
  release();
  assert.equal(await slow.promise, 'finished in the background');
  assert.equal(cache.seen('/work/late.js', 'hash-late'), false, 'and it records nothing after being abandoned');
  assert.equal(cache.seen('/work/kept.js', 'hash-kept'), true, 'other calls are not affected');

  // Outside any tracked call the cache behaves as before.
  cache.record('/work/plain.js', 'hash-plain');
  assert.equal(cache.seen('/work/plain.js', 'hash-plain'), true);
});
