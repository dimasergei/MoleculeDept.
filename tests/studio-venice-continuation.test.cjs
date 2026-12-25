'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');
const MODEL = 'venice-continuation-fixture';
const frame = value => 'data: ' + JSON.stringify(value) + '\n\n';
const call = (extra = {}) => ({ index: 0, id: 'call_lookup', type: 'function', function: { name: 'lookup', arguments: '{}' }, ...extra });
const delta = (value, finish = null) => ({ choices: [{ delta: value, ...(finish ? { finish_reason: finish } : {}) }] });
function stream(values) {
  const data = Buffer.from(values.map(frame).join('') + 'data: [DONE]\n\n');
  return new Response(new ReadableStream({ start(controller) {
    for (let index = 0; index < data.length; index += 37) controller.enqueue(data.subarray(index, index + 37));
    controller.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
function route(id = MODEL) {
  const model = provider.normalizeModel({ id, type: 'text', model_spec: { availableContextTokens: 262144, capabilities: { supportsFunctionCalling: true }, pricing: { input: { usd: 0, diem: 0 }, output: { usd: 0, diem: 0 } } } });
  return provider.selectRoute({ models: [model] });
}
const reply = { role: 'tool', tool_call_id: 'call_lookup', content: 'Verified record.' };
const detail = (index, data = 'opaque+/=') => ({ type: 'reasoning.encrypted', index, id: 'detail_' + index, data, format: 'google-gemini-v1' });
// A reply whose private data could not be kept exactly: every bit of that data
// is gone, the reply itself is whole and can be sent back in the next request.
function withoutPrivateData(result, code) {
  const { provider: source, model, ...assistant } = result.assistant;
  assert.equal(result.continuation_omitted, code);
  assert.deepEqual(assistant, { role: 'assistant', content: null, tool_calls: [{ id: 'call_lookup', type: 'function', function: { name: 'lookup', arguments: '{}' } }] });
  const body = provider.requestBody({ route: route(), messages: [{ ...result.assistant, model: MODEL }, reply] });
  assert.deepEqual(body.messages, [assistant, reply]);
}
const native = extra => ({ role: 'assistant', provider: 'venice', model: MODEL, content: null, tool_calls: [{ id: 'call_lookup', type: 'function', function: { name: 'lookup', arguments: '{}' } }], ...extra });

test('native message and call continuations survive streaming, durable model stamping, and an exact-model tool round trip', async () => {
  const messageSignature = 'message+/=\nunchanged', callSignature = 'call+/= untouched', events = [];
  const chunks = [
    { ...delta({ reasoning_content: 'Private ', thought_signature: null, reasoning_details: [{ index: 3, id: 'detail_3', type: 'reasoning.encrypted' }], tool_calls: [call({ function: { name: 'lookup', arguments: '{"id":' }, thought_signature: callSignature })] }), model: 'upstream-internal-alias' },
    delta({ reasoning_content: 'continuation', thought_signature: messageSignature, extra_content: { google: { thought_signature: messageSignature, ignored: 'omit' }, other: 'omit' }, reasoning_details: [{ index: 3, data: 'encrypted+/=', format: 'google-gemini-v1' }], tool_calls: [{ index: 0, function: { name: 'lookup', arguments: '"a"}' }, thought_signature: callSignature, extra_content: { google: { thought_signature: callSignature } }, reasoning_details: [detail(0)] }] }),
    delta({ thought_signature: messageSignature, reasoning_details: [detail(3, 'encrypted+/=')], tool_calls: [{ index: 0, function: { name: 'lookup', arguments: '' }, extra_content: { google: { thought_signature: callSignature } }, reasoning_details: [detail(0)] }] }, 'tool_calls'),
    { choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }, cost: { usd: 0, diem: 0 } }
  ];
  const result = await provider.streamTurn({ route: route(), messages: [{ role: 'user', content: 'Look up a record.' }], onEvent: event => events.push(event) }, { env: { VENICE_API_KEY: 'synthetic-key' }, fetchImpl: async () => stream(chunks) });
  assert.equal(result.assistant.provider, 'venice'); assert.equal(result.assistant.model, MODEL); assert.equal(result.actual_model, 'upstream-internal-alias');
  assert.equal(result.assistant.reasoning_content, 'Private continuation'); assert.equal(result.assistant.thought_signature, messageSignature);
  assert.deepEqual(result.assistant.reasoning_details, [detail(3, 'encrypted+/=')]);
  assert.deepEqual(result.assistant.extra_content, { google: { thought_signature: messageSignature } });
  assert.equal(Object.hasOwn(result, 'continuation_omitted'), false);
  const tool = result.assistant.tool_calls[0]; assert.equal(tool.function.name, 'lookup'); assert.equal(tool.function.arguments, '{"id":"a"}'); assert.equal(tool.thought_signature, callSignature); assert.deepEqual(tool.reasoning_details, [detail(0)]);
  assert.deepEqual(events, [], 'continuation fields are never public text deltas');
  const before = structuredClone(result.assistant), body = provider.requestBody({ route: route(), messages: [result.assistant, reply] });
  const { provider: ignoredProvider, model: ignoredModel, ...expected } = before;
  assert.deepEqual(body.messages[0], expected); assert.deepEqual(result.assistant, before); assert.deepEqual(body.messages[1], reply);
});

test('changed models, legacy providers, and missing origin stamps strip continuation metadata without mutating saved messages', () => {
  const signature = { thought_signature: 'private-signature', extra_content: { google: { thought_signature: 'private-signature' } }, reasoning_details: [detail(0)] };
  const message = native({ ...signature, reasoning_content: 'private-text' }); Object.assign(message.tool_calls[0], signature);
  for (const source of [message, { ...message, provider: 'openrouter' }, { ...message, model: undefined }, { ...message, provider: undefined }]) {
    const before = structuredClone(source), target = source === message ? route('another-model') : route();
    const body = provider.requestBody({ route: target, messages: [source, reply] });
    assert.doesNotMatch(JSON.stringify(body), /private-signature|private-text|reasoning_details|thought_signature|extra_content/);
    assert.equal(body.messages[0].tool_calls[0].function.name, 'lookup'); assert.deepEqual(source, before);
  }
  assert.doesNotMatch(JSON.stringify(provider.wireMessages([message, reply])), /private-signature|private-text/);
});

test('indexed reasoning fragments merge only complementary fields and retain first-seen order', async () => {
  const result = await provider.consumeTurn(stream([
    delta({ reasoning_details: [{ index: 9, id: 'nine' }, { type: 'reasoning.text', text: 'Unindexed complete entry.' }] }),
    delta({ reasoning_details: [{ id: 'nine', type: 'reasoning.encrypted', data: 'complete-signature' }] }),
    delta({ reasoning_details: [{ index: 9, format: 'fixture' }], tool_calls: [call()] }, 'tool_calls')
  ]));
  assert.deepEqual(result.assistant.reasoning_details, [{ index: 9, id: 'nine', type: 'reasoning.encrypted', data: 'complete-signature', format: 'fixture' }, { type: 'reasoning.text', text: 'Unindexed complete entry.' }]);
});

test('ambiguous signature changes and reasoning fragment conflicts leave out all private data and keep the reply', async () => {
  const conflicting = [
    [{ thought_signature: 'first' }, { thought_signature: 'second' }],
    [{ extra_content: { google: { thought_signature: 'first' } } }, { extra_content: { google: { thought_signature: 'second' } } }],
    [{ thought_signature: 'first' }, { extra_content: { google: { thought_signature: 'second' } } }],
    [{ reasoning_details: [detail(0, 'first')] }, { reasoning_details: [{ index: 0, data: 'second' }] }],
    [{ reasoning_details: [detail(0), detail(1)] }, { reasoning_details: [{ index: 0, id: 'detail_1' }] }]
  ];
  for (const [first, second] of conflicting) for (const placement of ['message', 'call']) {
    const values = placement === 'message'
      ? [delta({ ...first, tool_calls: [call()] }), delta(second, 'tool_calls')]
      : [delta({ tool_calls: [call(first)] }), delta({ tool_calls: [{ index: 0, ...second }] }, 'tool_calls')];
    withoutPrivateData(await provider.consumeTurn(stream(values)), 'INVALID_CONTINUATION');
  }
});

test('a reply with unusable private data still streams its text, books its real cost and collects no more private data', async () => {
  const events = [], result = await provider.streamTurn({ route: route(), messages: [{ role: 'user', content: 'Look up a record.' }], onEvent: event => events.push(event) }, {
    env: { VENICE_API_KEY: 'synthetic-key' }, fetchImpl: async () => stream([
      delta({ reasoning_details: [detail(0, 'first')], content: 'Looking ' }),
      delta({ reasoning_details: [detail(0, 'second')], content: 'it up.' }),
      delta({ reasoning_content: 'Later private text', thought_signature: 'later-signature', reasoning_details: [detail(1)], tool_calls: [call({ thought_signature: 'later-signature' })] }, 'tool_calls'),
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }, cost: { usd: .08, diem: 0 } }
    ]) });
  assert.deepEqual(result.assistant, { role: 'assistant', provider: 'venice', model: MODEL, content: 'Looking it up.', tool_calls: [{ id: 'call_lookup', type: 'function', function: { name: 'lookup', arguments: '{}' } }] });
  assert.equal(result.usage.cost, .08); assert.equal(result.finish_reason, 'tool_calls'); assert.equal(result.continuation_omitted, 'INVALID_CONTINUATION');
  assert.equal(events.map(event => event.text).join(''), 'Looking it up.');
  assert.doesNotMatch(JSON.stringify([result, events]), /private text|signature|opaque|first|second/i);
});

test('unusable private data never excuses a broken tool request or a reply that says nothing', async () => {
  const clash = [delta({ thought_signature: 'first' }), delta({ thought_signature: 'second' })];
  await assert.rejects(provider.consumeTurn(stream([...clash, delta({ tool_calls: [call({ function: { name: 'lookup', arguments: '{"id":' } })] }, 'tool_calls')])), { code: 'INVALID_TOOL_CALL' });
  await assert.rejects(provider.consumeTurn(stream([...clash, delta({}, 'stop')])), { code: 'EMPTY_RESPONSE' });
});

test('combined message and tool continuations enforce the exact byte ceiling without truncation', async () => {
  const reasoning = 'r'.repeat(65536), overhead = Buffer.byteLength(JSON.stringify({ reasoning_content: reasoning })) + Buffer.byteLength(JSON.stringify({ thought_signature: '' }));
  const signature = 's'.repeat(131072 - overhead);
  const accepted = await provider.consumeTurn(stream([delta({ reasoning_content: reasoning, tool_calls: [call({ thought_signature: signature })] }, 'tool_calls')]));
  assert.equal(accepted.assistant.reasoning_content, reasoning); assert.equal(accepted.assistant.tool_calls[0].thought_signature, signature);
  withoutPrivateData(await provider.consumeTurn(stream([delta({ reasoning_content: reasoning, tool_calls: [call({ thought_signature: signature + 'x' })] }, 'tool_calls')])), 'OUTPUT_LIMIT');
  const source = native({ reasoning_content: reasoning }); source.tool_calls[0].thought_signature = signature + 'x';
  const before = structuredClone(source); assert.throws(() => provider.requestBody({ route: route(), messages: [source, reply] }), { code: 'OUTPUT_LIMIT' }); assert.deepEqual(source, before);
});

test('the 64-entry ceiling is shared across message and tool reasoning details', async () => {
  const messageDetails = Array.from({ length: 32 }, (_, index) => detail(index));
  const toolDetails = Array.from({ length: 32 }, (_, index) => detail(index));
  const accepted = await provider.consumeTurn(stream([delta({ reasoning_details: messageDetails, tool_calls: [call({ reasoning_details: toolDetails })] }, 'tool_calls')]));
  assert.equal(accepted.assistant.reasoning_details.length + accepted.assistant.tool_calls[0].reasoning_details.length, 64);
  withoutPrivateData(await provider.consumeTurn(stream([delta({ reasoning_details: messageDetails, tool_calls: [call({ reasoning_details: [...toolDetails, detail(32)] })] }, 'tool_calls')])), 'OUTPUT_LIMIT');
  withoutPrivateData(await provider.consumeTurn(stream([delta({ reasoning_details: Array.from({ length: 65 }, (_, index) => detail(index)), tool_calls: [call()] }, 'tool_calls')])), 'OUTPUT_LIMIT');
  // One entry for every small fragment is how some gateways send reasoning.
  const fragments = Array.from({ length: 200 }, () => delta({ reasoning_details: [{ type: 'reasoning.summary', summary: 'word ' }] }));
  withoutPrivateData(await provider.consumeTurn(stream([...fragments, delta({ tool_calls: [call()] }, 'tool_calls')])), 'OUTPUT_LIMIT');
});

test('malformed or incomplete native metadata is left out whole, and never sent back altered from a saved message', async () => {
  for (const metadata of [
    { thought_signature: { value: 'invalid' } },
    { extra_content: { google: { thought_signature: 1 } } },
    { extra_content: { google: [] } },
    { reasoning_content: 1 },
    { reasoning_details: [{ index: 0, data: 'no required type' }] },
    { reasoning_details: [{ type: 'reasoning.encrypted', index: -1 }] },
    { reasoning_details: [{ type: 'reasoning.encrypted', index: 1.5 }] },
    { reasoning_details: [{ type: 'reasoning.encrypted', unexpected: 'undocumented' }] }
  ]) {
    withoutPrivateData(await provider.consumeTurn(stream([delta({ ...metadata, tool_calls: [call()] }, 'tool_calls')])), 'INVALID_CONTINUATION');
    const message = native(metadata), before = structuredClone(message);
    assert.throws(() => provider.requestBody({ route: route(), messages: [message, reply] }), { code: 'INVALID_CONTINUATION' }); assert.deepEqual(message, before);
    assert.doesNotThrow(() => provider.requestBody({ route: route('another-model'), messages: [message, reply] }), 'foreign continuations are stripped before validation');
  }
});

test('native top-level billing settles cost while legacy or ambiguous billing stays unknown', async () => {
  for (const extra of [{}, { cost: { usd: 0 } }, { cost: { usd: 0, diem: '0' } }, { cost: { usd: 0, diem: -1 } }, { cost: { usd: 0, diem: 0, unknown_currency: 1 } }, { cost: [] }, { cost: { usd: Number.MAX_VALUE, diem: Number.MAX_VALUE } }]) {
    const result = await provider.consumeTurn(stream([delta({ content: 'Ready' }, 'stop'), { choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, cost: 0 }, ...extra }]));
    assert.deepEqual(result.usage, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 });
  }
  const billed = await provider.consumeTurn(stream([delta({ content: 'Ready' }, 'stop'), { choices: [], usage: { cost: 99 }, cost: { usd: .002, diem: .003 } }]));
  assert.equal(billed.usage.cost, .005);
});

test('null continuation placeholders allow later complete fields and final answers retain metadata privately', async () => {
  const events = [], result = await provider.consumeTurn(stream([
    delta({ reasoning_content: null, reasoning_details: null, thought_signature: null, extra_content: null }),
    delta({ reasoning_content: 'Private context', thought_signature: 'opaque+/=', extra_content: { google: { thought_signature: 'opaque+/=' } }, reasoning_details: [detail(0)] }),
    delta({ content: 'Visible answer.', reasoning_details: null }, 'stop')
  ]), { onEvent: event => events.push(event) });
  assert.equal(result.assistant.tool_calls, undefined); assert.equal(result.assistant.thought_signature, 'opaque+/='); assert.deepEqual(result.assistant.reasoning_details, [detail(0)]);
  assert.deepEqual(events, [{ type: 'text_delta', text: 'Visible answer.' }]);
});
