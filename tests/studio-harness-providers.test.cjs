'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ProviderError,
  createProvider,
  createChain,
  selfTest,
  repairJson,
} = require('../companion/harness-providers.cjs');
const { HarnessError } = require('../companion/harness-util.cjs');

const OPENAI_KEY = 'synthetic-openai-key-0123456789';
const ANTHROPIC_KEY = 'synthetic-anthropic-key-0123456789';
const PNG = { media_type: 'image/png', data: 'aGVsbG8=' };

function openaiSpec(overrides = {}) {
  return {
    id: 'venice/test-model',
    provider: 'venice',
    style: 'openai',
    model: 'test-model',
    baseUrl: 'https://api.venice.example/api/v1',
    apiKey: OPENAI_KEY,
    contextWindow: 32768,
    maxOutput: 1024,
    priceIn: 2,
    priceOut: 10,
    priceKnown: true,
    vision: true,
    cache: false,
    ...overrides,
  };
}

function anthropicSpec(overrides = {}) {
  return {
    id: 'anthropic/claude-test',
    provider: 'anthropic',
    style: 'anthropic',
    model: 'claude-test',
    baseUrl: 'https://api.anthropic.example/',
    apiKey: ANTHROPIC_KEY,
    contextWindow: 200000,
    maxOutput: 2048,
    priceIn: 3,
    priceOut: 15,
    priceKnown: true,
    vision: true,
    cache: true,
    ...overrides,
  };
}

// A real Response whose SSE body arrives in small chunks, so events are split mid-line like on a real socket.
function sseResponse(text, { chunkSize = 17, status = 200 } = {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

function openaiSse(chunks) {
  return `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
}

function anthropicSse(events) {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// Serves the queued replies in order and records every request for wire assertions.
function fakeFetch(replies) {
  const queue = [...replies];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body), headers: init.headers });
    if (!queue.length) throw new Error('fakeFetch: no reply queued');
    const reply = queue.shift();
    const value = typeof reply === 'function' ? await reply(url, init) : reply;
    if (value instanceof Error) throw value;
    return value;
  };
  return { fetchImpl, calls };
}

function recordingSleep() {
  const delays = [];
  return { delays, sleep: async (ms) => { delays.push(ms); } };
}

function openaiTextReply(text = 'ok') {
  return sseResponse(openaiSse([
    { choices: [{ delta: { content: text } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } },
  ]));
}

function anthropicTextReply(text = 'ok') {
  return sseResponse(anthropicSse([
    { type: 'message_start', message: { model: 'claude-test', usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ]));
}

const CONVERSATION = [
  { role: 'user', content: 'read both files' },
  {
    role: 'assistant',
    content: 'Reading.',
    tool_calls: [
      { id: 'call_a', name: 'read_file', arguments: '{"path":"a.txt"}' },
      { id: 'call_b', name: 'read_file', arguments: '{"path": broken' },
    ],
  },
  { role: 'tool', tool_call_id: 'call_a', name: 'read_file', content: '{"content":"A"}', images: [PNG] },
  { role: 'tool', tool_call_id: 'call_b', name: 'read_file', content: '{"error":"bad json"}', is_error: true },
  { role: 'user', content: [{ type: 'text', text: 'and this picture' }, { type: 'image', ...PNG }] },
];

const TOOLS = [
  { name: 'read_file', description: 'Read a file', input_schema: { type: 'object', properties: { path: { type: 'string' } } }, read_only: true },
  { name: 'write_file', description: 'Write a file', input_schema: { type: 'object', properties: {} }, run: () => ({}) },
];

// ---------------------------------------------------------------------------------------------------------------
// OpenAI style
// ---------------------------------------------------------------------------------------------------------------

test('openai style translates every canonical message kind to the chat-completions wire format', async () => {
  const { fetchImpl, calls } = fakeFetch([openaiTextReply()]);
  const provider = createProvider(openaiSpec(), { fetchImpl });
  await provider.chat({ system: 'You are Studio.', messages: CONVERSATION, tools: TOOLS });

  assert.equal(calls.length, 1);
  const { url, headers, body, init } = calls[0];
  assert.equal(url, 'https://api.venice.example/api/v1/chat/completions');
  assert.equal(init.method, 'POST');
  assert.equal(headers.authorization, `Bearer ${OPENAI_KEY}`);
  assert.equal(body.model, 'test-model');
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.max_tokens, 1024);
  assert.deepEqual(body.tools, [
    { type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: TOOLS[0].input_schema } },
    { type: 'function', function: { name: 'write_file', description: 'Write a file', parameters: TOOLS[1].input_schema } },
  ]);

  const dataUrl = 'data:image/png;base64,aGVsbG8=';
  assert.deepEqual(body.messages[0], { role: 'system', content: 'You are Studio.' });
  assert.deepEqual(body.messages[1], { role: 'user', content: 'read both files' });
  assert.deepEqual(body.messages[2], {
    role: 'assistant',
    content: 'Reading.',
    tool_calls: [
      { id: 'call_a', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
      // Invalid JSON is sent back verbatim, never "fixed".
      { id: 'call_b', type: 'function', function: { name: 'read_file', arguments: '{"path": broken' } },
    ],
  });
  assert.deepEqual(body.messages[3], { role: 'tool', tool_call_id: 'call_a', content: '{"content":"A"}' });
  assert.deepEqual(body.messages[4], { role: 'tool', tool_call_id: 'call_b', content: '{"error":"bad json"}' });
  // Tool images follow the whole run of tool results as one user message.
  assert.equal(body.messages[5].role, 'user');
  assert.equal(body.messages[5].content[0].type, 'text');
  assert.deepEqual(body.messages[5].content[1], { type: 'image_url', image_url: { url: dataUrl } });
  assert.deepEqual(body.messages[6], {
    role: 'user',
    content: [{ type: 'text', text: 'and this picture' }, { type: 'image_url', image_url: { url: dataUrl } }],
  });
  assert.equal(body.messages.length, 7);
});

test('openai style omits tools when none are given, honours maxOutput and sends no auth header without a key', async () => {
  const { fetchImpl, calls } = fakeFetch([openaiTextReply()]);
  const provider = createProvider(openaiSpec({ apiKey: '', baseUrl: 'http://127.0.0.1:11434/v1/' }), { fetchImpl });
  await provider.chat({ system: '', messages: [{ role: 'user', content: 'hi' }], tools: [], maxOutput: 77 });
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal('tools' in calls[0].body, false);
  assert.equal(calls[0].body.max_tokens, 77);
  assert.equal('authorization' in calls[0].headers, false);
  assert.deepEqual(calls[0].body.messages, [{ role: 'user', content: 'hi' }]);
});

test('openai style streams text deltas and assembles fragmented tool calls with raw argument strings', async () => {
  const reply = sseResponse(`: keep-alive comment\n\n${openaiSse([
    { model: 'test-model-v2', choices: [{ delta: { role: 'assistant', content: 'Let me ' } }] },
    { choices: [{ delta: { content: 'look.' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_one', type: 'function', function: { name: 'read_file', arguments: '' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"pa' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'glob', arguments: '{"pattern":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a.txt"}' } }] } }] },
    // The second call is deliberately left as invalid JSON.
    { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: ' "*.js' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } } },
  ])}`, { chunkSize: 7 });
  const { fetchImpl } = fakeFetch([reply]);
  const deltas = [];
  const provider = createProvider(openaiSpec(), { fetchImpl });
  const result = await provider.chat({
    system: 's',
    messages: [{ role: 'user', content: 'go' }],
    tools: TOOLS,
    onText: (delta) => deltas.push(delta),
  });

  assert.deepEqual(deltas, ['Let me ', 'look.']);
  assert.equal(result.content, 'Let me look.');
  assert.equal(result.stop_reason, 'tool_calls');
  assert.equal(result.model, 'test-model-v2');
  assert.equal(result.tool_calls.length, 2);
  assert.deepEqual(result.tool_calls[0], { id: 'call_one', name: 'read_file', arguments: '{"path":"a.txt"}' });
  assert.equal(result.tool_calls[1].name, 'glob');
  assert.equal(result.tool_calls[1].arguments, '{"pattern": "*.js');
  assert.match(result.tool_calls[1].id, /^call_[a-z0-9]+$/);
  assert.deepEqual(result.usage, { input_tokens: 1000, output_tokens: 200, cached_tokens: 400, cache_write_tokens: 0 });
  // 600 uncached at $2, 400 cached at half price, 200 out at $10: (600 * 2 + 400 * 1 + 200 * 10) / 1e6
  assert.equal(result.cost_usd, 0.0036);
  assert.equal(result.cost_known, true);
});

test('openai style gives distinct ids to tool calls that arrive without one', async () => {
  const reply = () => sseResponse(openaiSse([
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'a', arguments: '{}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'b', arguments: '{}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]));
  const { fetchImpl } = fakeFetch([reply(), reply()]);
  const provider = createProvider(openaiSpec(), { fetchImpl });
  const first = await provider.chat({ messages: [{ role: 'user', content: 'x' }] });
  const second = await provider.chat({ messages: [{ role: 'user', content: 'x' }] });
  const ids = [...first.tool_calls, ...second.tool_calls].map((call) => call.id);
  assert.equal(new Set(ids).size, 4);
  for (const id of ids) assert.match(id, /^call_/);
});

test('openai style prefers an explicit usage.cost and marks the cost as known', async () => {
  const reply = sseResponse(openaiSse([
    { choices: [{ delta: { content: 'hi' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 50, completion_tokens: 5, cost: 0.0123 } },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const provider = createProvider(openaiSpec({ priceIn: 0, priceOut: 0, priceKnown: false }), { fetchImpl });
  const result = await provider.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.cost_usd, 0.0123);
  assert.equal(result.cost_known, true);
  assert.equal(result.stop_reason, 'stop');
});

test('an unknown price yields zero cost with cost_known false', async () => {
  const { fetchImpl } = fakeFetch([openaiTextReply()]);
  const provider = createProvider(openaiSpec({ priceIn: 0, priceOut: 0, priceKnown: false }), { fetchImpl });
  const result = await provider.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.cost_usd, 0);
  assert.equal(result.cost_known, false);
  assert.deepEqual(result.usage, { input_tokens: 10, output_tokens: 2, cached_tokens: 0, cache_write_tokens: 0 });
});

test('openai style reports length when the answer was cut off and estimates usage when the host sends none', async () => {
  const reply = sseResponse(openaiSse([
    { choices: [{ delta: { content: 'partial answer' } }] },
    { choices: [{ delta: {}, finish_reason: 'length' }] },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const provider = createProvider(openaiSpec(), { fetchImpl });
  const result = await provider.chat({ system: 'sys', messages: [{ role: 'user', content: 'a long question' }] });
  assert.equal(result.stop_reason, 'length');
  assert.equal(result.usage.estimated, true);
  assert.ok(result.usage.input_tokens > 0);
  assert.ok(result.usage.output_tokens > 0);
});

test('openai style accepts a non-stream JSON body', async () => {
  const { fetchImpl } = fakeFetch([jsonResponse({
    model: 'test-model',
    choices: [{
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: 'Calling.',
        tool_calls: [{ id: 'call_j', type: 'function', function: { name: 'read_file', arguments: '{"path":"x"}' } }],
      },
    }],
    usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 30 } },
  })]);
  const deltas = [];
  const provider = createProvider(openaiSpec(), { fetchImpl });
  const result = await provider.chat({ messages: [{ role: 'user', content: 'x' }], onText: (d) => deltas.push(d) });
  assert.equal(result.content, 'Calling.');
  assert.deepEqual(deltas, ['Calling.']);
  assert.deepEqual(result.tool_calls, [{ id: 'call_j', name: 'read_file', arguments: '{"path":"x"}' }]);
  assert.deepEqual(result.usage, { input_tokens: 100, output_tokens: 10, cached_tokens: 30, cache_write_tokens: 0 });
  assert.equal(result.stop_reason, 'tool_calls');
});

// ---------------------------------------------------------------------------------------------------------------
// Anthropic style
// ---------------------------------------------------------------------------------------------------------------

test('anthropic style translates every canonical message kind and places cache_control for prompt caching', async () => {
  const { fetchImpl, calls } = fakeFetch([anthropicTextReply()]);
  const provider = createProvider(anthropicSpec(), { fetchImpl });
  await provider.chat({ system: 'You are Studio.', messages: CONVERSATION, tools: TOOLS });

  const { url, headers, body } = calls[0];
  const cache = { type: 'ephemeral' };
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } };
  assert.equal(url, 'https://api.anthropic.example/v1/messages');
  assert.equal(headers['x-api-key'], ANTHROPIC_KEY);
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.equal('authorization' in headers, false);
  assert.equal(body.model, 'claude-test');
  assert.equal(body.max_tokens, 2048);
  assert.equal(body.stream, true);
  assert.deepEqual(body.system, [{ type: 'text', text: 'You are Studio.', cache_control: cache }]);
  assert.deepEqual(body.tools, [
    { name: 'read_file', description: 'Read a file', input_schema: TOOLS[0].input_schema },
    { name: 'write_file', description: 'Write a file', input_schema: TOOLS[1].input_schema, cache_control: cache },
  ]);

  assert.equal(body.messages.length, 4);
  assert.deepEqual(body.messages[0], { role: 'user', content: [{ type: 'text', text: 'read both files' }] });
  assert.deepEqual(body.messages[1], {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Reading.' },
      { type: 'tool_use', id: 'call_a', name: 'read_file', input: { path: 'a.txt' } },
      // Unparseable arguments become an empty input object.
      { type: 'tool_use', id: 'call_b', name: 'read_file', input: {} },
    ],
  });
  // Consecutive tool messages are merged into ONE user message.
  assert.deepEqual(body.messages[2], {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 'call_a', content: [{ type: 'text', text: '{"content":"A"}' }, image] },
      { type: 'tool_result', tool_use_id: 'call_b', content: '{"error":"bad json"}', is_error: true },
    ],
  });
  // The cache breakpoint sits on the last block of the last message only.
  assert.deepEqual(body.messages[3], {
    role: 'user',
    content: [{ type: 'text', text: 'and this picture' }, { ...image, cache_control: cache }],
  });
  const marked = JSON.stringify(body.messages).split('cache_control').length - 1;
  assert.equal(marked, 1);
});

test('anthropic style sends a plain system string and no cache_control when the spec disables caching', async () => {
  const { fetchImpl, calls } = fakeFetch([anthropicTextReply()]);
  const provider = createProvider(anthropicSpec({ cache: false }), { fetchImpl });
  await provider.chat({ system: 'Plain.', messages: CONVERSATION, tools: TOOLS, maxOutput: 99 });
  assert.equal(calls[0].body.system, 'Plain.');
  assert.equal(calls[0].body.max_tokens, 99);
  assert.equal(JSON.stringify(calls[0].body).includes('cache_control'), false);
});

test('anthropic style does not mutate the canonical messages it was given', async () => {
  const { fetchImpl } = fakeFetch([anthropicTextReply()]);
  const before = JSON.stringify(CONVERSATION);
  await createProvider(anthropicSpec(), { fetchImpl }).chat({ system: 's', messages: CONVERSATION, tools: TOOLS });
  assert.equal(JSON.stringify(CONVERSATION), before);
});

test('anthropic style parses content blocks, raw input_json_delta fragments and cumulative usage', async () => {
  const reply = sseResponse(anthropicSse([
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        model: 'claude-test-20260101',
        usage: { input_tokens: 100, cache_creation_input_tokens: 50, cache_read_input_tokens: 800, output_tokens: 1 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'ping' },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Okay, ' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'checking.' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: ' "a.txt"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_2', name: 'git_status', input: {} } },
    { type: 'content_block_stop', index: 2 },
    { type: 'some_future_event', index: 9 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 60 } },
    { type: 'message_stop' },
  ]), { chunkSize: 11 });
  const { fetchImpl } = fakeFetch([reply]);
  const deltas = [];
  const provider = createProvider(anthropicSpec(), { fetchImpl });
  const result = await provider.chat({
    system: 's',
    messages: [{ role: 'user', content: 'go' }],
    tools: TOOLS,
    onText: (delta) => deltas.push(delta),
  });

  assert.deepEqual(deltas, ['Okay, ', 'checking.']);
  assert.equal(result.content, 'Okay, checking.');
  assert.equal(result.stop_reason, 'tool_calls');
  assert.equal(result.model, 'claude-test-20260101');
  assert.deepEqual(result.tool_calls, [
    { id: 'toolu_1', name: 'read_file', arguments: '{"path": "a.txt"}' },
    // A tool called without input still yields parseable arguments.
    { id: 'toolu_2', name: 'git_status', arguments: '{}' },
  ]);
  // input_tokens counts everything the model read: 100 fresh + 50 cache writes + 800 cache reads.
  assert.deepEqual(result.usage, { input_tokens: 950, output_tokens: 60, cached_tokens: 800, cache_write_tokens: 50 });
  // Fresh input at $3, cache reads at 10% of it, cache writes at 125% of it.
  assert.ok(Math.abs(result.cost_usd - (100 * 3 + 800 * 0.3 + 50 * 3.75 + 60 * 15) / 1e6) < 1e-12);
  assert.equal(result.cost_known, true);
});

test('anthropic style keeps truncated tool input as the raw invalid string and reports length', async () => {
  const reply = sseResponse(anthropicSse([
    { type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_x', name: 'write_file', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a","content":"unfinis' } },
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 2048 } },
    { type: 'message_stop' },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const result = await createProvider(anthropicSpec(), { fetchImpl }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.stop_reason, 'length');
  assert.equal(result.tool_calls[0].arguments, '{"path":"a","content":"unfinis');
  assert.equal(repairJson(result.tool_calls[0].arguments).ok, false);
});

test('anthropic style accepts a non-stream JSON body', async () => {
  const { fetchImpl } = fakeFetch([jsonResponse({
    type: 'message',
    model: 'claude-test',
    content: [
      { type: 'text', text: 'Done.' },
      { type: 'tool_use', id: 'toolu_j', name: 'read_file', input: { path: 'x' } },
    ],
    stop_reason: 'tool_use',
    usage: { input_tokens: 20, cache_read_input_tokens: 5, output_tokens: 7 },
  })]);
  const result = await createProvider(anthropicSpec(), { fetchImpl }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'Done.');
  assert.deepEqual(result.tool_calls, [{ id: 'toolu_j', name: 'read_file', arguments: '{"path":"x"}' }]);
  assert.deepEqual(result.usage, { input_tokens: 25, output_tokens: 7, cached_tokens: 5, cache_write_tokens: 0 });
  assert.equal(result.stop_reason, 'tool_calls');
});

test('anthropic style retries an overloaded error event that arrives before any text', async () => {
  const overloaded = sseResponse(
    'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
  );
  const { fetchImpl, calls } = fakeFetch([overloaded, anthropicTextReply('recovered')]);
  const { sleep, delays } = recordingSleep();
  const result = await createProvider(anthropicSpec(), { fetchImpl, sleep }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'recovered');
  assert.equal(calls.length, 2);
  assert.equal(delays.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Retry, errors, abort
// ---------------------------------------------------------------------------------------------------------------

test('a 429 is retried after the Retry-After delay and a 500 after exponential backoff', async () => {
  const { fetchImpl, calls } = fakeFetch([
    jsonResponse({ error: { message: 'slow down' } }, 429, { 'retry-after': '7' }),
    jsonResponse({ error: { message: 'boom' } }, 500),
    jsonResponse({ error: { message: 'boom' } }, 503),
    openaiTextReply('finally'),
  ]);
  const { sleep, delays } = recordingSleep();
  const provider = createProvider(openaiSpec(), { fetchImpl, sleep, baseDelayMs: 100, random: () => 1 });
  const result = await provider.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'finally');
  assert.equal(calls.length, 4);
  // Retry-After wins on the first wait; then base * 2^attempt with full jitter factor 1.
  assert.deepEqual(delays, [7000, 200, 400]);
});

test('backoff jitter keeps every delay between half and the whole exponential step', async () => {
  const { fetchImpl } = fakeFetch([
    jsonResponse({}, 500), jsonResponse({}, 500), jsonResponse({}, 500), openaiTextReply(),
  ]);
  const { sleep, delays } = recordingSleep();
  await createProvider(openaiSpec(), { fetchImpl, sleep, baseDelayMs: 100 }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(delays.length, 3);
  delays.forEach((delay, attempt) => {
    const step = 100 * 2 ** attempt;
    assert.ok(delay >= step / 2 && delay <= step, `delay ${delay} outside ${step / 2}..${step}`);
  });
});

test('Retry-After is capped at thirty seconds', async () => {
  const { fetchImpl } = fakeFetch([jsonResponse({}, 429, { 'retry-after': '600' }), openaiTextReply()]);
  const { sleep, delays } = recordingSleep();
  await createProvider(openaiSpec(), { fetchImpl, sleep }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.deepEqual(delays, [30000]);
});

test('408 and 409 are retried too', async () => {
  const { fetchImpl, calls } = fakeFetch([jsonResponse({}, 408), jsonResponse({}, 409), openaiTextReply()]);
  const { sleep } = recordingSleep();
  await createProvider(openaiSpec(), { fetchImpl, sleep }).chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(calls.length, 3);
});

test('a 400 throws a non-retryable ProviderError immediately without sleeping', async () => {
  const { fetchImpl, calls } = fakeFetch([jsonResponse({ error: { message: 'tools.0: bad schema' } }, 400)]);
  const { sleep, delays } = recordingSleep();
  const provider = createProvider(openaiSpec(), { fetchImpl, sleep });
  await assert.rejects(provider.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
    assert.ok(error instanceof ProviderError);
    assert.ok(error instanceof HarnessError);
    assert.equal(error.code, 'PROVIDER_HTTP');
    assert.equal(error.status, 400);
    assert.equal(error.retryable, false);
    assert.match(error.message, /HTTP 400/);
    assert.match(error.message, /tools\.0: bad schema/);
    return true;
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test('retries stop after maxRetries and the last retryable error is thrown', async () => {
  const { fetchImpl, calls } = fakeFetch([
    jsonResponse({}, 502), jsonResponse({}, 502), jsonResponse({}, 502),
  ]);
  const { sleep, delays } = recordingSleep();
  const provider = createProvider(openaiSpec(), { fetchImpl, sleep, maxRetries: 2 });
  await assert.rejects(provider.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.status, 502);
    assert.equal(error.retryable, true);
    return true;
  });
  assert.equal(calls.length, 3);
  assert.equal(delays.length, 2);
});

test('network errors are retried and surface as a retryable ProviderError', async () => {
  const failure = () => Object.assign(new TypeError('fetch failed'), { cause: new Error('ECONNRESET') });
  const recovering = fakeFetch([failure(), openaiTextReply('back')]);
  const first = recordingSleep();
  const result = await createProvider(openaiSpec(), { fetchImpl: recovering.fetchImpl, sleep: first.sleep })
    .chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'back');
  assert.equal(first.delays.length, 1);

  const dead = fakeFetch([failure(), failure()]);
  const provider = createProvider(openaiSpec(), { fetchImpl: dead.fetchImpl, sleep: first.sleep, maxRetries: 1 });
  await assert.rejects(provider.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.code, 'PROVIDER_NETWORK');
    assert.equal(error.retryable, true);
    assert.match(error.message, /ECONNRESET/);
    return true;
  });
});

test('a stream that breaks after text was shown is not retried, so nothing is printed twice', async () => {
  const broken = () => {
    const encoder = new TextEncoder();
    let step = 0;
    const body = new ReadableStream({
      pull(controller) {
        step += 1;
        if (step === 1) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'half' } }] })}\n\n`));
        else controller.error(new Error('socket hang up'));
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const { fetchImpl, calls } = fakeFetch([broken(), openaiTextReply()]);
  const { sleep, delays } = recordingSleep();
  const deltas = [];
  const provider = createProvider(openaiSpec(), { fetchImpl, sleep });
  await assert.rejects(
    provider.chat({ messages: [{ role: 'user', content: 'x' }], onText: (d) => deltas.push(d) }),
    (error) => error instanceof ProviderError && error.retryable === false,
  );
  assert.deepEqual(deltas, ['half']);
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test('API keys never appear in thrown error messages for either style', async () => {
  const leakyBody = (key) => ({ error: { message: `Incorrect API key provided: ${key}. Header was Authorization: Bearer ${key}` } });
  const cases = [
    [openaiSpec(), OPENAI_KEY, 401],
    [anthropicSpec(), ANTHROPIC_KEY, 403],
    [openaiSpec(), OPENAI_KEY, 500],
  ];
  for (const [spec, key, status] of cases) {
    const { fetchImpl } = fakeFetch([jsonResponse(leakyBody(key), status)]);
    const { sleep } = recordingSleep();
    const provider = createProvider(spec, { fetchImpl, sleep, maxRetries: 0 });
    await assert.rejects(provider.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.status, status);
      assert.equal(error.message.includes(key), false);
      assert.equal(JSON.stringify(error).includes(key), false);
      assert.equal(String(error.stack).includes(key), false);
      return true;
    });
  }

  const network = fakeFetch([new Error(`connect failed for Bearer ${OPENAI_KEY}`)]);
  const provider = createProvider(openaiSpec(), { fetchImpl: network.fetchImpl, maxRetries: 0 });
  await assert.rejects(provider.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
    assert.equal(error.message.includes(OPENAI_KEY), false);
    return true;
  });
});

test('an already aborted signal rejects with ABORTED before any request is made', async () => {
  const { fetchImpl, calls } = fakeFetch([openaiTextReply()]);
  const controller = new AbortController();
  controller.abort();
  const provider = createProvider(openaiSpec(), { fetchImpl });
  await assert.rejects(
    provider.chat({ messages: [{ role: 'user', content: 'x' }], signal: controller.signal }),
    (error) => error instanceof HarnessError && error.code === 'ABORTED' && !(error instanceof ProviderError),
  );
  assert.equal(calls.length, 0);
});

test('aborting while the request is in flight rejects with ABORTED and is not retried', async () => {
  const controller = new AbortController();
  const hanging = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
  });
  const { fetchImpl, calls } = fakeFetch([hanging, openaiTextReply()]);
  const { sleep, delays } = recordingSleep();
  const pending = createProvider(openaiSpec(), { fetchImpl, sleep })
    .chat({ messages: [{ role: 'user', content: 'x' }], signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, (error) => error.code === 'ABORTED');
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test('aborting mid-stream stops delivery and rejects with ABORTED', async () => {
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const streaming = (url, init) => {
    let sent = false;
    const body = new ReadableStream({
      pull(streamController) {
        if (!sent) {
          sent = true;
          streamController.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'first' } }] })}\n\n`));
          return undefined;
        }
        return new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            streamController.error(new DOMException('aborted', 'AbortError'));
            reject(new DOMException('aborted', 'AbortError'));
          });
        }).catch(() => {});
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const { fetchImpl } = fakeFetch([streaming]);
  const deltas = [];
  const pending = createProvider(openaiSpec(), { fetchImpl }).chat({
    messages: [{ role: 'user', content: 'x' }],
    signal: controller.signal,
    onText: (delta) => { deltas.push(delta); controller.abort(); },
  });
  await assert.rejects(pending, (error) => error.code === 'ABORTED');
  assert.deepEqual(deltas, ['first']);
});

test('aborting during a backoff wait rejects with ABORTED instead of waiting it out', async () => {
  const controller = new AbortController();
  const { fetchImpl, calls } = fakeFetch([jsonResponse({}, 429, { 'retry-after': '30' }), openaiTextReply()]);
  // A sleep that never resolves proves the abort, not the timer, ends the wait.
  const sleep = () => new Promise(() => {});
  const pending = createProvider(openaiSpec(), { fetchImpl, sleep })
    .chat({ messages: [{ role: 'user', content: 'x' }], signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, (error) => error.code === 'ABORTED');
  assert.equal(calls.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Chain
// ---------------------------------------------------------------------------------------------------------------

test('the chain answers from the first provider and reports its spec', async () => {
  const main = openaiSpec();
  const backup = anthropicSpec();
  const { fetchImpl, calls } = fakeFetch([openaiTextReply('primary')]);
  const chain = createChain([main, backup], { fetchImpl });
  assert.deepEqual(chain.specs, [main, backup]);
  assert.equal(chain.current(), main);
  const result = await chain.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(result.content, 'primary');
  assert.equal(result.spec, main);
  assert.equal(calls.length, 1);
});

test('the chain moves to the next model once the first has exhausted its retries', async () => {
  const main = openaiSpec();
  const backup = anthropicSpec();
  const { fetchImpl, calls } = fakeFetch([
    jsonResponse({ error: { message: 'down' } }, 503),
    jsonResponse({ error: { message: 'down' } }, 503),
    anthropicTextReply('from backup'),
    anthropicTextReply('still backup'),
  ]);
  const { sleep, delays } = recordingSleep();
  const fallbacks = [];
  const chain = createChain([main, backup], { fetchImpl, sleep, maxRetries: 1 });
  const result = await chain.chat(
    { messages: [{ role: 'user', content: 'x' }] },
    { onFallback: (info) => fallbacks.push(info) },
  );

  assert.equal(result.content, 'from backup');
  assert.equal(result.spec, backup);
  assert.equal(delays.length, 1);
  assert.equal(calls[0].url, 'https://api.venice.example/api/v1/chat/completions');
  assert.equal(calls[2].url, 'https://api.anthropic.example/v1/messages');
  assert.equal(fallbacks.length, 1);
  assert.equal(fallbacks[0].from, 'venice/test-model');
  assert.equal(fallbacks[0].to, 'anthropic/claude-test');
  assert.match(fallbacks[0].reason, /HTTP 503/);

  // The chain stays on the provider that works instead of re-trying the dead one every turn.
  assert.equal(chain.current(), backup);
  const again = await chain.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(again.content, 'still backup');
  assert.equal(calls.length, 4);
});

test('the chain falls back on a bad key or unknown model (401, 403, 404) without retrying', async () => {
  for (const status of [401, 403, 404]) {
    const { fetchImpl, calls } = fakeFetch([jsonResponse({ error: { message: 'nope' } }, status), anthropicTextReply('ok')]);
    const { sleep, delays } = recordingSleep();
    const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl, sleep });
    const result = await chain.chat({ messages: [{ role: 'user', content: 'x' }] });
    assert.equal(result.spec.id, 'anthropic/claude-test');
    assert.equal(calls.length, 2);
    assert.deepEqual(delays, []);
  }
});

test('the chain does not fall back on a plain 400', async () => {
  const { fetchImpl, calls } = fakeFetch([jsonResponse({ error: { message: 'bad request' } }, 400), anthropicTextReply()]);
  const fallbacks = [];
  const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl });
  await assert.rejects(
    chain.chat({ messages: [{ role: 'user', content: 'x' }] }, { onFallback: (info) => fallbacks.push(info) }),
    (error) => error instanceof ProviderError && error.status === 400,
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(fallbacks, []);
});

test('the chain does not fall back when the request was aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  const { fetchImpl, calls } = fakeFetch([openaiTextReply(), anthropicTextReply()]);
  const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl });
  await assert.rejects(
    chain.chat({ messages: [{ role: 'user', content: 'x' }], signal: controller.signal }),
    (error) => error.code === 'ABORTED',
  );
  assert.equal(calls.length, 0);
});

test('the chain throws the last error when every provider fails', async () => {
  const { fetchImpl } = fakeFetch([jsonResponse({}, 500), jsonResponse({ error: { message: 'also down' } }, 529)]);
  const { sleep } = recordingSleep();
  const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl, sleep, maxRetries: 0 });
  await assert.rejects(chain.chat({ messages: [{ role: 'user', content: 'x' }] }), (error) => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.status, 529);
    assert.match(error.message, /anthropic\/claude-test/);
    return true;
  });
});

test('an empty chain rejects with NO_MODEL and has no current spec', async () => {
  const chain = createChain([], {});
  assert.equal(chain.current(), null);
  await assert.rejects(chain.chat({ messages: [] }), (error) => error instanceof HarnessError && error.code === 'NO_MODEL');
});

// ---------------------------------------------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------------------------------------------

function pingReply(args) {
  return sseResponse(openaiSse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_ping', function: { name: 'studio_ping', arguments: args } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 40, completion_tokens: 8 } },
  ]));
}

test('selfTest passes when the model calls studio_ping with value pong (openai style)', async () => {
  const { fetchImpl, calls } = fakeFetch([pingReply('{"value":"pong"}')]);
  let clock = 1000;
  const report = await selfTest(openaiSpec(), { fetchImpl, now: () => { clock += 25; return clock; } });
  assert.equal(report.id, 'venice/test-model');
  assert.equal(report.ok, true);
  assert.equal(typeof report.detail, 'string');
  assert.ok(report.ms > 0);
  assert.deepEqual(calls[0].body.tools.map((tool) => tool.function.name), ['studio_ping']);
  assert.deepEqual(calls[0].body.tools[0].function.parameters.required, ['value']);
});

test('selfTest passes for the anthropic style', async () => {
  const reply = sseResponse(anthropicSse([
    { type: 'message_start', message: { model: 'claude-test', usage: { input_tokens: 30, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_p', name: 'studio_ping', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"value": "po' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: 'ng"}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
    { type: 'message_stop' },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const report = await selfTest(anthropicSpec(), { fetchImpl });
  assert.equal(report.ok, true);
  assert.equal(report.id, 'anthropic/claude-test');
});

test('selfTest fails when the model answers with text instead of a tool call', async () => {
  const { fetchImpl } = fakeFetch([openaiTextReply('pong')]);
  const report = await selfTest(openaiSpec(), { fetchImpl });
  assert.equal(report.ok, false);
  assert.match(report.detail, /did not call studio_ping/);
});

test('selfTest fails when the tool arguments are not valid JSON', async () => {
  const { fetchImpl } = fakeFetch([pingReply("{value: 'pong'}")]);
  const report = await selfTest(openaiSpec(), { fetchImpl });
  assert.equal(report.ok, false);
  assert.match(report.detail, /not valid JSON/);
});

test('selfTest fails when the value is wrong', async () => {
  const { fetchImpl } = fakeFetch([pingReply('{"value":"ping"}')]);
  const report = await selfTest(openaiSpec(), { fetchImpl });
  assert.equal(report.ok, false);
  assert.match(report.detail, /wrong value/);
});

test('selfTest never throws: provider errors become a failed report without the API key', async () => {
  const { fetchImpl } = fakeFetch([jsonResponse({ error: { message: `invalid key ${OPENAI_KEY}` } }, 401)]);
  const report = await selfTest(openaiSpec(), { fetchImpl });
  assert.equal(report.ok, false);
  assert.match(report.detail, /HTTP 401/);
  assert.equal(report.detail.includes(OPENAI_KEY), false);

  const missing = await selfTest(null, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.id, 'unknown');
});

test('selfTest reports a timeout when the model never answers', async () => {
  const hanging = (url, init) => new Promise((resolve, reject) => {
    // A real request that hangs keeps the process alive through its socket. This stand-in has to do the same,
    // or nothing is left running but the limit's own timer, which is not allowed to hold a process open.
    const held = setInterval(() => {}, 1000);
    init.signal.addEventListener('abort', () => { clearInterval(held); reject(new DOMException('aborted', 'AbortError')); });
  });
  const { fetchImpl } = fakeFetch([hanging]);
  const report = await selfTest(openaiSpec(), { fetchImpl, timeoutMs: 20 });
  assert.equal(report.ok, false);
  assert.match(report.detail, /No answer within 20 ms/);
});

// ---------------------------------------------------------------------------------------------------------------
// repairJson
// ---------------------------------------------------------------------------------------------------------------

test('repairJson returns valid JSON untouched', () => {
  assert.deepEqual(repairJson('{"a":1,"b":[true,null]}'), { ok: true, value: { a: 1, b: [true, null] } });
});

test('repairJson treats an empty argument string as an empty object', () => {
  assert.deepEqual(repairJson(''), { ok: true, value: {} });
  assert.deepEqual(repairJson('   \n'), { ok: true, value: {} });
  assert.deepEqual(repairJson(undefined), { ok: true, value: {} });
});

test('repairJson strips markdown code fences', () => {
  assert.deepEqual(repairJson('```json\n{"path": "a.txt"}\n```'), { ok: true, value: { path: 'a.txt' } });
  assert.deepEqual(repairJson('```\n{"n": 2}\n```'), { ok: true, value: { n: 2 } });
});

test('repairJson removes trailing commas in objects and arrays', () => {
  assert.deepEqual(repairJson('{"a": [1, 2, ], "b": {"c": 3,},}'), { ok: true, value: { a: [1, 2], b: { c: 3 } } });
});

test('repairJson converts single-quoted keys and strings and quotes bare keys', () => {
  assert.deepEqual(repairJson("{'path': 'it\\'s.txt', count: 2, ok: true}"), {
    ok: true,
    value: { path: "it's.txt", count: 2, ok: true },
  });
  assert.deepEqual(repairJson(`{'say': 'he said "hi"'}`), { ok: true, value: { say: 'he said "hi"' } });
});

test('repairJson drops text before and after the outermost object', () => {
  const text = 'Sure, here\'s the call:\n{"command": "ls -la", "nested": {"k": "}"}}\nLet me know!';
  assert.deepEqual(repairJson(text), { ok: true, value: { command: 'ls -la', nested: { k: '}' } } });
});

test('repairJson leaves commas, quotes and keywords inside strings alone', () => {
  const value = repairJson('{"text": "a, } b\'s true: ,]", "list": ["x,", ],}').value;
  assert.deepEqual(value, { text: "a, } b's true: ,]", list: ['x,'] });
});

test('repairJson escapes raw newlines inside string values', () => {
  assert.deepEqual(repairJson('{"content": "line one\nline two",}'), { ok: true, value: { content: 'line one\nline two' } });
});

test('repairJson refuses truncated or hopeless input instead of guessing', () => {
  assert.deepEqual(repairJson('{"path": "a.txt", "content": "unfinis'), { ok: false, value: null });
  assert.deepEqual(repairJson('just some words'), { ok: false, value: null });
  assert.deepEqual(repairJson('{"a": }'), { ok: false, value: null });
});

test('ProviderError is a HarnessError carrying status and retryable', () => {
  const error = new ProviderError('PROVIDER_HTTP', 'synthetic failure', { status: 503, retryable: true });
  assert.ok(error instanceof HarnessError);
  assert.ok(error instanceof Error);
  assert.equal(error.code, 'PROVIDER_HTTP');
  assert.equal(error.status, 503);
  assert.equal(error.retryable, true);
  assert.equal(error.message, 'synthetic failure');
});

// ---------------------------------------------------------------------------------------------------------------
// Regression tests for review findings
// ---------------------------------------------------------------------------------------------------------------

const ASK = [{ role: 'user', content: 'x' }];

async function sentBody(spec, messages, reply) {
  const { fetchImpl, calls } = fakeFetch([reply]);
  await createProvider(spec, { fetchImpl }).chat({ messages });
  return calls[0].body;
}

function cutAnthropicStream(events) {
  // No message_delta / message_stop: the body just ends, as when a proxy drops an idle connection.
  return sseResponse(anthropicSse([
    { type: 'message_start', message: { model: 'claude-test', usage: { input_tokens: 10, output_tokens: 1 } } },
    ...events,
  ]));
}

function cutOpenAiStream(chunks) {
  // No finish_reason and no [DONE].
  return sseResponse(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''));
}

test('providers-2: anthropic style never sends whitespace-only text blocks', async () => {
  const body = await sentBody(anthropicSpec({ cache: false }), [
    { role: 'user', content: '  \n' },
    { role: 'assistant', content: '\n\n', tool_calls: [{ id: 'call_a', name: 'read_file', arguments: '{"path":"a"}' }] },
    { role: 'tool', tool_call_id: 'call_a', name: 'read_file', content: ' \n', images: [PNG] },
    { role: 'assistant', content: ' \t ' },
    { role: 'user', content: [{ type: 'text', text: '\n' }, { type: 'text', text: 'real' }] },
  ], anthropicTextReply());
  assert.deepEqual(body.messages[0].content, [{ type: 'text', text: '(empty message)' }]);
  assert.deepEqual(body.messages[1].content, [
    { type: 'tool_use', id: 'call_a', name: 'read_file', input: { path: 'a' } },
  ]);
  assert.deepEqual(body.messages[2].content[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.data } },
  ]);
  assert.deepEqual(body.messages[3].content, [{ type: 'text', text: '(no content)' }]);
  assert.deepEqual(body.messages[4].content, [{ type: 'text', text: 'real' }]);
  const texts = [];
  JSON.stringify(body.messages, (key, value) => {
    if (value && value.type === 'text') texts.push(value.text);
    return value;
  });
  for (const text of texts) assert.notEqual(text.trim(), '');
});

test('providers-3: anthropic cache reads and writes are priced at their own rates, not the full input price', async () => {
  const reply = () => sseResponse(anthropicSse([
    {
      type: 'message_start',
      message: { usage: { input_tokens: 1000, cache_read_input_tokens: 99000, cache_creation_input_tokens: 2000, output_tokens: 1 } },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 100 } },
    { type: 'message_stop' },
  ]));
  const run = async (overrides) => {
    const { fetchImpl } = fakeFetch([reply()]);
    return createProvider(anthropicSpec(overrides), { fetchImpl }).chat({ messages: ASK });
  };

  const byDefault = await run({});
  // input_tokens still means the whole prompt.
  assert.deepEqual(byDefault.usage, {
    input_tokens: 102000, output_tokens: 100, cached_tokens: 99000, cache_write_tokens: 2000,
  });
  // 1000 * $3 + 99000 * $0.30 + 2000 * $3.75 + 100 * $15, per 1M.
  assert.ok(Math.abs(byDefault.cost_usd - (3000 + 29700 + 7500 + 1500) / 1e6) < 1e-12, String(byDefault.cost_usd));

  const configured = await run({ priceCacheRead: 0.5, priceCacheWrite: 6 });
  assert.ok(Math.abs(configured.cost_usd - (3000 + 99000 * 0.5 + 2000 * 6 + 1500) / 1e6) < 1e-12);

  const free = await run({ priceCacheRead: 0, priceCacheWrite: 0 });
  assert.ok(Math.abs(free.cost_usd - (3000 + 1500) / 1e6) < 1e-12);
});

test('providers-3: openai style prices cached prompt tokens at half the input price unless the spec says otherwise', async () => {
  const reply = () => sseResponse(openaiSse([
    { choices: [{ delta: { content: 'ok' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 8000 } } },
  ]));
  const run = async (overrides) => {
    const { fetchImpl } = fakeFetch([reply()]);
    return createProvider(openaiSpec(overrides), { fetchImpl }).chat({ messages: ASK });
  };
  const byDefault = await run({});
  assert.equal(byDefault.usage.input_tokens, 10000);
  assert.equal(byDefault.usage.cached_tokens, 8000);
  assert.equal(byDefault.usage.cache_write_tokens, 0);
  assert.ok(Math.abs(byDefault.cost_usd - (2000 * 2 + 8000 * 1 + 100 * 10) / 1e6) < 1e-12);
  const configured = await run({ priceCacheRead: 0.2 });
  assert.ok(Math.abs(configured.cost_usd - (2000 * 2 + 8000 * 0.2 + 100 * 10) / 1e6) < 1e-12);
});

test('providers-5: a 400 about max_tokens is retried once with max_completion_tokens and the working shape is remembered', async () => {
  const rejection = jsonResponse({
    error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." },
  }, 400);
  const { fetchImpl, calls } = fakeFetch([rejection, openaiTextReply('one'), openaiTextReply('two')]);
  const { sleep, delays } = recordingSleep();
  const provider = createProvider(openaiSpec(), { fetchImpl, sleep, maxRetries: 0 });

  const first = await provider.chat({ messages: ASK });
  assert.equal(first.content, 'one');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.max_tokens, 1024);
  assert.equal('max_tokens' in calls[1].body, false);
  assert.equal(calls[1].body.max_completion_tokens, 1024);
  // Not a backoff retry: it does not wait and does not use up the retry budget.
  assert.deepEqual(delays, []);

  const second = await provider.chat({ messages: ASK });
  assert.equal(second.content, 'two');
  assert.equal(calls.length, 3);
  assert.equal('max_tokens' in calls[2].body, false);
  assert.equal(calls[2].body.max_completion_tokens, 1024);
});

test('providers-5: a host that rejects stream_options or max_completion_tokens gets the request without them', async () => {
  const noStreamOptions = jsonResponse({ error: { message: 'Unrecognized request argument supplied: stream_options' } }, 400);
  const first = fakeFetch([noStreamOptions, openaiTextReply(), openaiTextReply()]);
  const provider = createProvider(openaiSpec(), { fetchImpl: first.fetchImpl });
  await provider.chat({ messages: ASK });
  await provider.chat({ messages: ASK });
  assert.deepEqual(first.calls[0].body.stream_options, { include_usage: true });
  assert.equal('stream_options' in first.calls[1].body, false);
  assert.equal(first.calls[1].body.max_tokens, 1024);
  assert.equal('stream_options' in first.calls[2].body, false);
  assert.equal(first.calls.length, 3);

  // api.openai.com gets max_completion_tokens from the start; a proxy on that name that rejects it is downgraded.
  const noCompletionTokens = jsonResponse({ error: { message: 'Unknown parameter: max_completion_tokens' } }, 400);
  const second = fakeFetch([noCompletionTokens, openaiTextReply()]);
  const official = openaiSpec({ id: 'openai/gpt-test', baseUrl: 'https://api.openai.com/v1' });
  await createProvider(official, { fetchImpl: second.fetchImpl }).chat({ messages: ASK });
  assert.equal(second.calls[0].body.max_completion_tokens, 1024);
  assert.equal('max_tokens' in second.calls[0].body, false);
  assert.equal(second.calls[1].body.max_tokens, 1024);
  assert.equal('max_completion_tokens' in second.calls[1].body, false);
});

test('providers-5: the parameter swap happens once per call and unrelated 400s are not resent', async () => {
  const about = (name) => jsonResponse({ error: { message: `Unsupported parameter: ${name}` } }, 400);
  const pingPong = fakeFetch([about('max_tokens'), about('max_completion_tokens'), openaiTextReply()]);
  await assert.rejects(
    createProvider(openaiSpec(), { fetchImpl: pingPong.fetchImpl }).chat({ messages: ASK }),
    (error) => error instanceof ProviderError && error.status === 400,
  );
  assert.equal(pingPong.calls.length, 2);

  // The value is wrong, not the parameter name: renaming it could not help.
  const tooLarge = fakeFetch([
    jsonResponse({ error: { message: 'max_tokens is too large: 99999. The limit is 4096.' } }, 400),
    openaiTextReply(),
  ]);
  await assert.rejects(
    createProvider(openaiSpec(), { fetchImpl: tooLarge.fetchImpl }).chat({ messages: ASK }),
    (error) => error.status === 400,
  );
  assert.equal(tooLarge.calls.length, 1);
});

test('providers-6: complete tool calls that all arrive with index 0 stay separate calls', async () => {
  const reply = sseResponse(openaiSse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'read_file', arguments: '{"path":"a"}' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_b', function: { name: 'read_file', arguments: '{"path":"b"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const result = await createProvider(openaiSpec(), { fetchImpl }).chat({ messages: ASK });
  assert.deepEqual(result.tool_calls, [
    { id: 'call_a', name: 'read_file', arguments: '{"path":"a"}' },
    { id: 'call_b', name: 'read_file', arguments: '{"path":"b"}' },
  ]);
});

test('providers-6: a name or id repeated on every fragment of one call is not doubled', async () => {
  const reply = sseResponse(openaiSse([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'read_file', arguments: '{"pa' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'read_file', arguments: 'th":"a"}' } }] } }] },
    // A call whose id only arrives on its second fragment is still one call.
    { choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'glob', arguments: '{"pattern":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_g', function: { arguments: '"*.js"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]));
  const { fetchImpl } = fakeFetch([reply]);
  const result = await createProvider(openaiSpec(), { fetchImpl }).chat({ messages: ASK });
  assert.deepEqual(result.tool_calls, [
    { id: 'call_a', name: 'read_file', arguments: '{"path":"a"}' },
    { id: 'call_g', name: 'glob', arguments: '{"pattern":"*.js"}' },
  ]);
});

test('providers-7: a spec without vision gets a text placeholder instead of image data (openai style)', async () => {
  const body = await sentBody(openaiSpec({ vision: false }), CONVERSATION, openaiTextReply());
  const wire = JSON.stringify(body);
  assert.equal(wire.includes('image_url'), false);
  assert.equal(wire.includes(PNG.data), false);
  const toolA = body.messages.find((message) => message.role === 'tool' && message.tool_call_id === 'call_a');
  assert.equal(toolA.content, '{"content":"A"}\n[image omitted: this model does not accept images]');
  // No separate "images returned by the tool" user message is inserted when there is nothing to show.
  assert.deepEqual(body.messages.map((message) => message.role), ['user', 'assistant', 'tool', 'tool', 'user']);
  assert.deepEqual(body.messages[4].content, [
    { type: 'text', text: 'and this picture' },
    { type: 'text', text: '[image omitted: this model does not accept images]' },
  ]);
});

test('providers-7: a spec without vision gets a text placeholder instead of image data (anthropic style)', async () => {
  const body = await sentBody(anthropicSpec({ vision: false, cache: false }), CONVERSATION, anthropicTextReply());
  const wire = JSON.stringify(body);
  assert.equal(wire.includes('"type":"image"'), false);
  assert.equal(wire.includes(PNG.data), false);
  const results = body.messages[2].content;
  assert.equal(results[0].content, '{"content":"A"}\n[image omitted: this model does not accept images]');
  assert.deepEqual(body.messages[3].content, [
    { type: 'text', text: 'and this picture' },
    { type: 'text', text: '[image omitted: this model does not accept images]' },
  ]);
  // With vision the same transcript still carries the image.
  const seeing = await sentBody(anthropicSpec({ cache: false }), CONVERSATION, anthropicTextReply());
  assert.equal(JSON.stringify(seeing).includes(PNG.data), true);
});

test('providers-8: the chain falls back when the provider is out of credits (402) or the model is gone (410)', async () => {
  for (const status of [402, 410]) {
    const { fetchImpl, calls } = fakeFetch([
      jsonResponse({ error: { message: 'Insufficient credits' } }, status),
      anthropicTextReply('ok'),
    ]);
    const { sleep, delays } = recordingSleep();
    const fallbacks = [];
    const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl, sleep });
    const result = await chain.chat({ messages: ASK }, { onFallback: (info) => fallbacks.push(info) });
    assert.equal(result.spec.id, 'anthropic/claude-test');
    assert.equal(calls.length, 2);
    assert.deepEqual(delays, []);
    assert.equal(fallbacks.length, 1);
    assert.equal(fallbacks[0].error.status, status);
  }
});

test('providers-8: a 400 about the model or the account falls back, a 400 about the request content does not', async () => {
  const outcome = async (message, status = 400) => {
    const { fetchImpl, calls } = fakeFetch([jsonResponse({ error: { message } }, status), anthropicTextReply('ok')]);
    const chain = createChain([openaiSpec(), anthropicSpec()], { fetchImpl });
    try {
      const result = await chain.chat({ messages: ASK });
      return { requests: calls.length, answeredBy: result.spec.id };
    } catch (error) {
      return { requests: calls.length, status: error.status };
    }
  };
  const fellBack = { requests: 2, answeredBy: 'anthropic/claude-test' };
  assert.deepEqual(await outcome('The model `test-model` does not exist or you do not have access to it.'), fellBack);
  assert.deepEqual(await outcome('test-model is not a valid model ID'), fellBack);
  assert.deepEqual(await outcome('The model test-model has been decommissioned and is no longer supported.'), fellBack);
  assert.deepEqual(await outcome('Your credit balance is too low to access the API.'), fellBack);
  assert.deepEqual(await outcome('You exceeded your current quota, please check your plan and billing details.', 422), fellBack);

  const stayed = { requests: 1, status: 400 };
  assert.deepEqual(await outcome('messages.3: text content blocks must contain non-whitespace text'), stayed);
  assert.deepEqual(await outcome("This model's maximum context length is 8192 tokens, you requested 9000."), stayed);
  assert.deepEqual(await outcome('Invalid image data'), stayed);
});

test('providers-9: an anthropic stream that ends without a terminator before any text is retried', async () => {
  const cut = cutAnthropicStream([
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a' } },
  ]);
  const { fetchImpl, calls } = fakeFetch([cut, anthropicTextReply('whole')]);
  const { sleep, delays } = recordingSleep();
  const result = await createProvider(anthropicSpec(), { fetchImpl, sleep }).chat({ messages: ASK });
  assert.equal(result.content, 'whole');
  assert.equal(calls.length, 2);
  assert.equal(delays.length, 1);
});

test('providers-9: a stream cut after text was shown fails with the partial text instead of passing as a finished answer', async () => {
  const anthropicCut = cutAnthropicStream([
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'I will now' } },
  ]);
  const openaiCut = cutOpenAiStream([{ choices: [{ delta: { content: 'I will ' } }] }, { choices: [{ delta: { content: 'now' } }] }]);
  for (const [spec, cut, spare] of [
    [anthropicSpec(), anthropicCut, anthropicTextReply()],
    [openaiSpec(), openaiCut, openaiTextReply()],
  ]) {
    const { fetchImpl, calls } = fakeFetch([cut, spare]);
    const { sleep, delays } = recordingSleep();
    await assert.rejects(
      createProvider(spec, { fetchImpl, sleep }).chat({ messages: ASK }),
      (error) => {
        assert.ok(error instanceof ProviderError);
        assert.equal(error.code, 'PROVIDER_STREAM');
        assert.equal(error.retryable, false);
        assert.equal(error.partial, 'I will now');
        return true;
      },
    );
    assert.equal(calls.length, 1);
    assert.deepEqual(delays, []);
  }
});

test('providers-9: an openai stream with neither finish_reason nor [DONE] is a retryable stream error', async () => {
  const cut = () => cutOpenAiStream([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'read_file', arguments: '{"pa' } }] } }] },
  ]);
  const { fetchImpl, calls } = fakeFetch([cut(), cut()]);
  const { sleep } = recordingSleep();
  await assert.rejects(
    createProvider(openaiSpec(), { fetchImpl, sleep, maxRetries: 1 }).chat({ messages: ASK }),
    (error) => error instanceof ProviderError && error.code === 'PROVIDER_STREAM' && error.retryable === true
      && error.partial === undefined,
  );
  assert.equal(calls.length, 2);

  // Either terminator alone is enough: [DONE] without finish_reason, or finish_reason without [DONE].
  const doneOnly = fakeFetch([sseResponse(openaiSse([{ choices: [{ delta: { content: 'a' } }] }]))]);
  assert.equal((await createProvider(openaiSpec(), { fetchImpl: doneOnly.fetchImpl }).chat({ messages: ASK })).content, 'a');
  const reasonOnly = fakeFetch([cutOpenAiStream([
    { choices: [{ delta: { content: 'b' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ])]);
  assert.equal((await createProvider(openaiSpec(), { fetchImpl: reasonOnly.fetchImpl }).chat({ messages: ASK })).content, 'b');
});

test('providers-10: tool ids are made safe for anthropic, consistently and without collisions', async () => {
  const body = await sentBody(anthropicSpec({ cache: false }), [
    { role: 'user', content: 'go' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'functions.bash:0', name: 'bash', arguments: '{}' },
        { id: 'functions_bash_0', name: 'bash', arguments: '{}' },
        { id: 'functions bash 0', name: 'bash', arguments: '{}' },
        { id: 'toolu_ok-1', name: 'bash', arguments: '{}' },
      ],
    },
    { role: 'tool', tool_call_id: 'functions.bash:0', name: 'bash', content: 'one' },
    { role: 'tool', tool_call_id: 'functions_bash_0', name: 'bash', content: 'two' },
    { role: 'tool', tool_call_id: 'functions bash 0', name: 'bash', content: 'three' },
    { role: 'tool', tool_call_id: 'toolu_ok-1', name: 'bash', content: 'four' },
  ], anthropicTextReply());
  const useIds = body.messages[1].content.map((block) => block.id);
  const resultIds = body.messages[2].content.map((block) => block.tool_use_id);
  for (const id of useIds) assert.match(id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(new Set(useIds).size, 4);
  assert.deepEqual(resultIds, useIds);
  assert.equal(useIds[0], 'functions_bash_0');
  assert.equal(useIds[3], 'toolu_ok-1');
  assert.deepEqual(body.messages[2].content.map((block) => block.content), ['one', 'two', 'three', 'four']);
});

test('providers-10: an error tool result with no text is sent with a placeholder, never empty', async () => {
  const body = await sentBody(anthropicSpec({ cache: false }), [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_a', name: 'bash', arguments: '{}' }, { id: 'call_b', name: 'bash', arguments: '{}' }] },
    { role: 'tool', tool_call_id: 'call_a', name: 'bash', content: '', is_error: true },
    { role: 'tool', tool_call_id: 'call_b', name: 'bash', content: ' \n', is_error: true, images: [PNG] },
  ], anthropicTextReply());
  const [first, second] = body.messages[2].content;
  assert.equal(first.is_error, true);
  assert.equal(first.content, '(the tool failed without any output)');
  assert.equal(second.is_error, true);
  assert.equal(second.content[0].text, '(the tool failed without any output)');
  assert.equal(second.content[1].type, 'image');
});
