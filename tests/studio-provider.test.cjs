'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');
const rawModel = (id = 'fixture-general', extra = {}) => ({ id, type: 'text', model_spec: { name: id, availableContextTokens: 131072, offline: false, privacy: 'private', capabilities: { supportsFunctionCalling: true }, pricing: { input: { usd: 0, diem: 0 }, output: { usd: 0, diem: 0 } }, ...extra } });
const free = (id, extra = {}) => provider.normalizeModel(rawModel(id, extra));
const paid = free('fixture-paid', { pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } });
const env = { VENICE_API_KEY: 'synthetic-venice-key', OPENROUTER_API_KEY: 'unused-synthetic-old-key' };
const frame = value => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
function stream(text, size = 5) { const bytes = Buffer.from(text); return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.subarray(i, i + size)); controller.close(); } }), { headers: { 'content-type': 'text/event-stream' } }); }
const textStream = () => stream(frame({ model: 'fixture-general', id: 'gen-fixture', choices: [{ delta: { content: 'Ready café ☀' } }] }) + frame({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 }, cost: { usd: 0, diem: 0 } }) + 'data: [DONE]\r\n\r\n');



test('split UTF-8/CRLF tool streams preserve complete arguments and terminal usage', async () => {
  const events = [], text = ': heartbeat\r\n\r\n' + frame({ id: 'gen-tools', model: 'fixture-general', choices: [{ delta: { content: 'Café ', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"id":' } }] } }] }) + frame({ choices: [{ delta: { content: '☀', tool_calls: [{ index: 0, function: { arguments: '"abc"}' } }] }, finish_reason: 'tool_calls' }] }) + frame({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 10 }, cost: { usd: 0, diem: 0 } }) + 'data: [DONE]\r\n\r\n';
  const value = await provider.consumeTurn(stream(text, 1), { onEvent: event => events.push(event) });
  assert.equal(value.assistant.content, 'Café ☀'); assert.equal(value.assistant.tool_calls[0].function.arguments, '{"id":"abc"}'); assert.equal(value.usage.cost, 0); assert.equal(events.map(row => row.text).join(''), 'Café ☀');
});
test('reasoning is retained privately; EOF or incomplete tool JSON never completes a call', async () => {
  const frames = frame({ choices: [{ delta: { reasoning_content: 'private ' } }] }) + frame({ choices: [{ delta: { reasoning_content: 'continuation', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] });
  const events = []; await assert.rejects(provider.consumeTurn(stream(frames), { onEvent: event => events.push(event) }), { code: 'STREAM_INTERRUPTED' }); assert.deepEqual(events, []);
  assert.equal((await provider.consumeTurn(stream(frames + 'data: [DONE]\n\n'))).assistant.reasoning_content, 'private continuation');
  for (const args of ['{"unfinished":', '"not an object"', JSON.stringify({ payload: 'x'.repeat(33000) })]) await assert.rejects(provider.consumeTurn(stream(frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'lookup', arguments: args } }] }, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n', 4096)), { code: 'INVALID_TOOL_CALL' });
});

test('potentially billed paid connection failures never retry automatically', async () => {
  const route = provider.selectRoute({ models: [paid], routing: { mode: 'fixed_paid', model_id: paid.id, allow_paid: true, budget_usd: 1 } }); let calls = 0;
  await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, fetchImpl: async () => { calls++; throw new Error('private upstream error'); } }), value => value.code === 'PROVIDER_UNAVAILABLE' && !value.message.includes('private')); assert.equal(calls, 1);
});
test('vision context estimation counts image content rather than base64 transport size', () => {
  const make = count => [{ role: 'user', content: [{ type: 'text', text: 'Describe this image' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'a'.repeat(count) } }] }];
  assert.equal(provider.estimateContextTokens(make(100)), provider.estimateContextTokens(make(2000000))); assert.ok(provider.estimateContextTokens(make(2000000)) < 20000);
});



test('typed mid-stream errors use safe categories and preserve partial text without exposing raw provider details', async () => {
  const wire = frame({ choices: [{ delta: { content: 'Saved partial.' } }] }) + frame({ error: { code: 502, message: 'private provider diagnostic', metadata: { error_type: 'context_length_exceeded', raw: 'private-secret' } }, choices: [{ delta: {}, finish_reason: 'error' }] });
  await assert.rejects(provider.consumeTurn(stream(wire)), caught => caught.code === 'CONTEXT_TOO_LARGE' && caught.partial_text === 'Saved partial.' && !JSON.stringify(caught).includes('private'));
  const choiceError = frame({ choices: [{ delta: {}, error: { code: 400, message: 'Private prompt payload', metadata: { error_type: 'invalid_prompt' } }, finish_reason: 'error' }] });
  await assert.rejects(provider.consumeTurn(stream(choiceError)), caught => caught.code === 'MODEL_REQUEST_REJECTED' && !caught.message.includes('Private'));
});

test('malformed, oversized and stalled error bodies stay bounded and fall back to fixed status diagnostics', async () => {
  const route = provider.selectRoute({ models: [free()] });
  for (const body of ['not JSON with synthetic-secret', JSON.stringify({ error: { message: 'synthetic-secret'.repeat(2000) } })]) await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, fetchImpl: async () => new Response(body, { status: 404 }) }), caught => caught.code === 'MODEL_UNAVAILABLE' && !caught.message.includes('synthetic-secret'));
  let cancelled = false; const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, errorTimeoutMs: 10, fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 404 }) }), { code: 'MODEL_UNAVAILABLE' });
    assert.equal(cancelled, true);
  } finally { clearTimeout(keepAlive); }
});

test('text completion routes distinguish vision input from media generation on fixed and automatic routes', () => {
  const model = free('vision',{capabilities:{supportsVision:true}});
  for (const routing of [{mode:'fixed_free',model_id:model.id},{mode:'auto_free'}]) {
    const route = (requirements, models=[model]) => provider.selectRoute({models,routing,requirements});
    assert.equal(route({image:true}).model_id,model.id);
    for (const output_modality of ['video','image','audio']) assert.throws(()=>route({output_modality}));
    assert.throws(()=>route({structured_output:true}));
    assert.throws(()=>route({},[{...model,architecture:{...model.architecture,output_modalities:['video']}}]));
  }
});
