'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');

// Raw Venice /models shapes, before Studio's normalization.
// https://docs.venice.ai/api-reference/endpoint/models/list
const prices = (input = 1, output = 2) => ({ input: { usd: input, diem: input }, output: { usd: output, diem: output } });
const raw = (id = 'venice-fixture', spec = {}) => ({ id, type: 'text', model_spec: {
  name: 'Venice fixture', availableContextTokens: 65536, privacy: 'private', offline: false,
  capabilities: { supportsFunctionCalling: true }, pricing: prices(), ...spec
} });
const model = (id, spec) => provider.normalizeModel(raw(id, spec));
const freeModel = (id = 'venice-free-fixture', spec = {}) => model(id, { pricing: prices(0, 0), ...spec });
const paidPolicy = { mode: 'auto_paid', allow_paid: true, budget_usd: 1 };
const fixedRoute = value => provider.selectRoute({ models: [value], routing: { mode: 'fixed_paid', model_id: value.id, allow_paid: true, budget_usd: 5 } });
const env = { VENICE_API_KEY: 'synthetic-venice-inference-key', OPENROUTER_API_KEY: 'synthetic-retired-provider-key' };
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const frame = value => 'data: ' + JSON.stringify(value) + '\n\n';
function stream(values, { cancel, keepOpen = false } = {}) {
  const bytes = Buffer.from(values.map(frame).join('') + 'data: [DONE]\n\n');
  return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); if (!keepOpen) controller.close(); }, cancel }), { headers: { 'Content-Type': 'text/event-stream' } });
}
const answer = (extra = {}) => [{ id: 'venice-generation-fixture', model: 'venice-fixture', choices: [{ delta: { content: 'A useful answer.' }, finish_reason: 'stop' }], ...extra }];

test('Venice raw text models normalize per-million pricing and advertised capabilities', () => {
  const value = model('qwen-fixture', { name: 'Reasoning fixture', availableContextTokens: 131072, maxCompletionTokens: 4096,
    capabilities: { supportsFunctionCalling: true, supportsVision: true, supportsAudioInput: true, supportsReasoning: true, supportsReasoningEffort: true, supportsResponseSchema: true, optimizedForCode: true },
    pricing: { input: { usd: 0.25, diem: 0.5 }, output: { usd: 1.5, diem: 2 }, cache_input: { usd: 0.05, diem: 0.1 } }
  });
  assert.equal(value.provider, 'venice'); assert.equal(value.id, 'qwen-fixture'); assert.equal(value.name, 'Reasoning fixture'); assert.equal(value.context_length, 131072);
  assert.equal(value.top_provider.max_completion_tokens, 4096);
  assert.deepEqual(value.architecture, { input_modalities: ['text', 'image', 'audio'], output_modalities: ['text'] });
  for (const capability of ['tools', 'tool_choice', 'parallel_tool_calls', 'reasoning', 'reasoning_effort', 'response_format']) assert.ok(value.supported_parameters.includes(capability), capability);
  assert.equal(value.optimized_for_code, true); assert.equal(value.pricing.prompt, 0.25 / 1e6); assert.equal(value.pricing.completion, 1.5 / 1e6);
  assert.equal(value.pricing.input_cache_read, 0.05 / 1e6); assert.equal(value.pricing_bounds.prompt, 0.5 / 1e6); assert.equal(value.pricing_bounds.completion, 2 / 1e6);
  assert.equal(value.pricing_bounds.input_cache_read, 0.1 / 1e6); assert.equal(value.free, false);
});

test('free eligibility requires zero prices across currencies, caches, and extended tiers', () => {
  const allZero = { ...prices(0, 0), cache_input: { usd: 0, diem: 0 }, cache_write: { usd: 0, diem: 0 }, cache_write_1h: { usd: 0, diem: 0 }, extended: { context_token_threshold: 32768, ...prices(0, 0), cache_write: { usd: 0, diem: 0 } } };
  assert.equal(model('ordinary-id-with-zero-prices', { pricing: allZero }).free, true, 'Venice free eligibility does not require an OpenRouter ID suffix');
  for (const pricing of [
    { ...prices(0, 0), input: { usd: 0, diem: 1 } },
    { ...prices(0, 0), output: { usd: 0, diem: 0, other_currency: 0 } },
    { ...prices(0, 0), cache_write_1h: { usd: 0.1, diem: 0.1 } },
    { ...prices(0, 0), extended: { context_token_threshold: 32768, ...prices(0, 1) } },
    { input: { usd: 0 }, output: { usd: 0 } },
    { input: { usd: 0 }, output: { usd: null } },
    { ...prices(0, 0), request_fee: { usd: 1 } }
  ]) assert.equal(model('venice-zero-check', { pricing }).free, false);
  assert.equal(model('old-style:free', { pricing: prices(1, 1) }).free, false, 'a historical free suffix cannot authorize credit use');
});

test('only online text entries become routes and E2EE capability is recorded without implying encryption', () => {
  for (const type of ['image', 'video', 'tts', 'embedding', undefined]) assert.equal(provider.normalizeModel({ ...raw(), type }), null);
  assert.equal(provider.normalizeModel(raw('offline-fixture', { offline: true })), null);
  const capable = model('ordinary-private-model', { privacy: 'private', capabilities: { supportsFunctionCalling: true, supportsE2EE: true } });
  assert.equal(capable.e2ee_capable, true); assert.equal(fixedRoute(capable).model_id, capable.id, 'capable models remain available through the explicitly unencrypted standard transport');
  assert.equal(provider.normalizeModel({ id: 'missing-model-spec', type: 'text' }), null);
  const plain = model('plain-fixture', { capabilities: { supportsE2EE: false } });
  assert.equal(plain.e2ee_capable, false);
  assert.deepEqual(plain.architecture.input_modalities, ['text']); assert.equal(plain.supported_parameters.includes('tools'), false); assert.equal(plain.supported_parameters.includes('reasoning'), false);
});

test('Venice maxCompletionTokens caps routing and the outgoing request below the default limit', () => {
  for (const cap of [1, 1024, 4096, 8191, 32768]) {
    const value = model('completion-cap-fixture', { maxCompletionTokens: cap }), route = fixedRoute(value);
    assert.equal(value.top_provider.max_completion_tokens, cap); assert.equal(route.max_tokens, Math.min(cap, 8192));
    assert.equal(provider.requestBody({ route, messages: [{ role: 'user', content: 'Answer briefly.' }] }).max_completion_tokens, Math.min(cap, 8192));
  }
  const narrow = model('narrow-context-fixture', { availableContextTokens: 2048, maxCompletionTokens: 4096 });
  assert.equal(fixedRoute(narrow).max_tokens, 1024, 'the declared completion cap still respects the available context bound');
});

test('invalid or missing Venice completion caps cannot propagate into model requests', () => {
  for (const cap of [undefined, null, '1024', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const value = model('invalid-completion-cap-fixture', { maxCompletionTokens: cap });
    assert.equal(value.top_provider.max_completion_tokens, null);
    const route = fixedRoute(value), body = provider.requestBody({ route, messages: [] });
    assert.equal(route.max_tokens, 8192); assert.equal(body.max_completion_tokens, 8192); assert.ok(Number.isSafeInteger(body.max_completion_tokens));
  }
});

test('cache writes and extended USD/DIEM tiers reserve their maximum possible rates', () => {
  const value = model('extended-fixture', { capabilities: { supportsVision: true }, pricing: {
    input: { usd: 1, diem: 2 }, output: { usd: 2, diem: 3 }, cache_input: { usd: 0.1, diem: 0.2 },
    cache_write: { usd: 4, diem: 5 }, cache_write_1h: { usd: 6, diem: 7 },
    extended: { context_token_threshold: 32768, input: { usd: 3, diem: 4 }, output: { usd: 7, diem: 8 },
      cache_input: { usd: 1, diem: 2 }, cache_write: { usd: 9, diem: 10 }, cache_write_1h: { usd: 8, diem: 9 } }
  } });
  assert.equal(value.pricing.prompt, 1 / 1e6); assert.equal(value.pricing.completion, 2 / 1e6);
  assert.deepEqual(value.pricing_bounds, { prompt: 4 / 1e6, completion: 8 / 1e6, input_cache_read: 2 / 1e6, input_cache_write: 10 / 1e6 });
  const route = fixedRoute(value), messages = [{ role: 'user', content: [{ type: 'text', text: 'Review this image.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,fixture' } }] }];
  const expected = (65536 * 10 + 8192 * 8) / 1e6;
  assert.ok(provider.estimateCost(route, messages) >= expected); assert.ok(provider.estimateCost(route, messages) < expected + 0.000002);
});

test('malformed extended tiers and unknown extra rates cannot be selected as bounded paid models', () => {
  for (const pricing of [
    { ...prices(), extended: null },
    { ...prices(), extended: { context_token_threshold: '32768', ...prices() } },
    { ...prices(), extended: { context_token_threshold: 32768, input: { usd: 1, diem: 1 } } },
    { ...prices(), input: { usd: 1 } },
    { ...prices(0, 0), input: { usd: 0, diem: 0, other_currency: 10 } },
    { ...prices(), cache_write_1h: { usd: null, diem: 2 } },
    { ...prices(), request_fee: { usd: 1, diem: 1 } }
  ]) {
    const value = model('unbounded-fixture', { pricing }); assert.equal(value.free, false);
    assert.throws(() => fixedRoute(value), { code: 'UNBOUNDED_MODEL' });
  }
});

test('auto_paid requires explicit credit selection, supports an optional limit, and never pins a model ID', () => {
  for (const routing of [{ mode: 'auto_paid' }, { mode: 'auto_paid', allow_paid: false, budget_usd: 1 }, { mode: 'auto_paid', allow_paid: true, budget_usd: '1' },
    ...[0, -1, NaN, Infinity].map(budget_usd => ({ mode: 'auto_paid', allow_paid: true, budget_usd }))
  ]) assert.throws(() => provider.normalizeRouting(routing), { code: 'PAID_CONSENT_REQUIRED' });
  assert.deepEqual(provider.normalizeRouting({ mode: 'auto_paid', allow_paid: true, budget_usd: 0.1234567, model_id: 'ignored-old-provider/model' }), { mode: 'auto_paid', allow_paid: true, budget_usd: 0.123456 });
  assert.deepEqual(provider.normalizeRouting({ mode: 'auto_paid', allow_paid: true }), { mode: 'auto_paid', allow_paid: true, budget_usd: null });
  assert.equal(provider.normalizeRouting({ mode: 'auto_paid', allow_paid: true, budget_usd: 25 }).budget_usd,25);
  assert.deepEqual(provider.normalizeRouting({}), { mode: 'auto_free', allow_paid: false, budget_usd: 0 });
  assert.throws(() => provider.normalizeRouting({ mode: 'auto_free', allow_paid: true, budget_usd: 1 }), { code: 'INVALID_ROUTING' });
});

test('automatic Venice credit routing selects a compatible model within the approved budget', () => {
  const models = [
    model('cheap-no-tools', { capabilities: {}, pricing: prices(0.01, 0.01) }),
    model('too-small-context', { availableContextTokens: 1000, pricing: prices(0.01, 0.01) }),
    model('expensive-reasoner', { capabilities: { supportsFunctionCalling: true, supportsReasoning: true }, pricing: prices(100, 100) }),
    model('affordable-tools', { pricing: prices(0.5, 1) })
  ];
  const route = provider.selectRoute({ models, routing: { mode: 'auto_paid', allow_paid: true, budget_usd: 0.02 }, requirements: { tools: true, context_tokens: 10000 }, task: 'Analyze the supplier options.' });
  assert.equal(route.model_id, 'affordable-tools'); assert.equal(route.provider, 'venice'); assert.equal(route.cost_kind, 'paid'); assert.equal(Object.hasOwn(route.policy, 'model_id'), false);
  assert.match(route.reason, /approved credit budget/);
  assert.throws(() => provider.selectRoute({ models, routing: { mode: 'auto_paid', allow_paid: true, budget_usd: 0.000001 }, requirements: { tools: true, context_tokens: 10000 } }), { code: 'BUDGET_EXCEEDED' });
  assert.throws(() => provider.selectRoute({ models, routing: { mode: 'auto_free' } }), { code: 'FREE_CAPACITY_UNAVAILABLE' });
});

test('task capabilities choose reasoning/code support only among affordable compatible Venice models', () => {
  const ordinary = model('ordinary-tools', { pricing: prices(0.1, 0.1) });
  const coding = model('coding-tools', { capabilities: { supportsFunctionCalling: true, supportsReasoning: true, optimizedForCode: true }, pricing: prices(0.2, 0.2) });
  const route = provider.selectRoute({ models: [ordinary, coding], routing: paidPolicy, requirements: { tools: true, context_tokens: 10000 }, task: 'Debug this JavaScript code.' });
  assert.equal(route.model_id, coding.id);
});

test('all provider requests use the fixed Venice origin, and generation disables unrequested provider searches', async () => {
  const route = provider.selectRoute({ models: [freeModel()] }), calls = [];
  const tool = { type: 'function', function: { name: 'lookup', description: 'Read fixture data', parameters: { type: 'object', properties: {} } } };
  const result = await provider.streamTurn({ route, messages: [{ role: 'user', content: 'Read the current record.' }], tools: [tool] }, {
    env: { ...env, VENICE_API_URL: 'https://untrusted.example.test', OPENROUTER_BASE_URL: 'https://openrouter.ai' },
    fetchImpl: async (url, init) => {
      calls.push(url); assert.equal(url, 'https://api.venice.ai/api/v1/chat/completions'); assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer ' + env.VENICE_API_KEY); assert.equal(JSON.stringify(init).includes(env.OPENROUTER_API_KEY), false);
      const body = JSON.parse(init.body);
      assert.deepEqual(body.venice_parameters, { include_venice_system_prompt: false, enable_web_search: 'off', enable_web_scraping: false, enable_web_citations: false, enable_x_search: false, enable_e2ee: false });
      assert.equal(body.stream, true); assert.deepEqual(body.stream_options, { include_usage: true }); assert.equal(body.max_completion_tokens, route.max_tokens);
      assert.deepEqual(body.tools, [tool]); assert.equal(body.tool_choice, 'auto'); assert.equal(body.parallel_tool_calls, false);
      for (const field of ['provider', 'plugins', 'models', 'route', 'transforms', 'reasoning', 'max_tokens']) assert.equal(Object.hasOwn(body, field), false, field);
      assert.equal(Object.hasOwn(init.headers, 'HTTP-Referer'), false); assert.equal(Object.hasOwn(init.headers, 'X-Title'), false);
      return stream(answer({ usage: { prompt_tokens: 4, completion_tokens: 4 }, cost: { usd: 0, diem: 0 } }));
    }
  });
  assert.equal(calls.length, 1); assert.equal(result.assistant.provider, 'venice'); assert.equal(result.usage.cost, 0);
});

test('an old OpenRouter key alone cannot configure Venice or cause a request', async () => {
  let calls = 0; const deps = { env: { OPENROUTER_API_KEY: 'synthetic-old-key-only' }, fetchImpl: async () => { calls++; throw Error('Must not fetch'); } };
  assert.throws(() => provider.apiKey(deps.env), { code: 'NOT_CONFIGURED' });
  await assert.rejects(provider.catalog(deps), { code: 'NOT_CONFIGURED' });
  await assert.rejects(provider.accountLimits(deps), { code: 'NOT_CONFIGURED' });
  await assert.rejects(provider.streamTurn({ route: provider.selectRoute({ models: [freeModel()] }), messages: [] }, deps), { code: 'NOT_CONFIGURED' });
  assert.equal(calls, 0);
});

test('key verification uses authenticated Venice rate_limits and returns only sanitized account fields', async () => {
  const secret = 'synthetic-private-label', nextEpoch = new Date(Date.now() + 3600000).toISOString(), calls = [];
  const deps = { env, fetchImpl: async (url, init) => {
    calls.push(url); assert.equal(new URL(url).origin, 'https://api.venice.ai'); assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'error'); assert.equal(init.headers.Authorization, 'Bearer ' + env.VENICE_API_KEY);
    if (new URL(url).pathname === '/api/v1/models') { assert.equal(new URL(url).searchParams.get('type'), 'text'); return json({ data: [raw()] }); }
    assert.equal(new URL(url).pathname, '/api/v1/api_keys/rate_limits');
    return json({ data: { accessPermitted: true, apiTier: { id: 'pro', isCharged: true, name: secret }, balances: { USD: 4.5, DIEM: 2, BUNDLED_CREDITS: 10, secret }, nextEpochBegins: nextEpoch, key: env.VENICE_API_KEY, label: secret, requests: [{ prompt: secret }] } });
  } };
  assert.equal((await provider.catalog(deps)).length, 1); assert.equal(calls.length, 1, 'catalogue discovery is separate from credential validation');
  const limits = await provider.accountLimits(deps);
  assert.deepEqual(Object.keys(limits).sort(), ['access_permitted', 'api_tier', 'balances', 'checked_at', 'is_charged', 'next_reset_at', 'provider']);
  assert.equal(limits.provider, 'venice'); assert.equal(limits.access_permitted, true); assert.equal(limits.api_tier, 'pro'); assert.equal(limits.is_charged, true);
  assert.deepEqual(limits.balances, { usd: 4.5, diem: 2, bundled_credits: 10 }); assert.equal(limits.next_reset_at, nextEpoch);
  assert.ok(Number.isFinite(Date.parse(limits.checked_at))); assert.equal(JSON.stringify(limits).includes(secret), false); assert.equal(JSON.stringify(limits).includes(env.VENICE_API_KEY), false);
  assert.equal(calls.length, 2);
});

test('public catalogue success cannot disguise an invalid key; unavailable balances stay unknown', async () => {
  const deps = { env, fetchImpl: async url => new URL(url).pathname === '/api/v1/models' ? json({ data: [raw()] }) : json({ error: 'synthetic-private-key-error' }, 401) };
  assert.equal((await provider.catalog(deps)).length, 1); await assert.rejects(provider.accountLimits(deps), error => error.code === 'PROVIDER_AUTH' && !error.message.includes('synthetic-private'));
  const unavailable = await provider.accountLimits({ env, fetchImpl: async () => json({ data: { accessPermitted: false, apiTier: { id: 'unrecognized-private-tier', isCharged: 'yes' }, balances: { USD: '10', DIEM: -2, BUNDLED_CREDITS: Infinity }, nextEpochBegins: 'not-a-date' } }) });
  assert.equal(unavailable.access_permitted, false); assert.equal(unavailable.api_tier, 'unknown'); assert.equal(unavailable.is_charged, null);
  assert.deepEqual(unavailable.balances, { usd: null, diem: null, bundled_credits: null }); assert.equal(unavailable.next_reset_at, null);
  await assert.rejects(provider.accountLimits({ env, fetchImpl: async () => json({ data: { balances: { USD: 10 } } }) }), { code: 'PROVIDER_AUTH' });
});

test('streamed top-level Venice cost sums USD and DIEM while absent costs remain unknown', async () => {
  const withCost = await provider.consumeTurn(stream(answer({ usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, cost: 99, private: 'omit' }, cost: { usd: 0.002, diem: 0.003 } })));
  assert.deepEqual(withCost.usage, { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, cost: 0.005 });
  for (const extra of [{ usage: { prompt_tokens: 4, completion_tokens: 2 } }, { cost: { usd: 1 } }, { cost: { usd: -1, diem: 0 } }, { cost: { usd: '1', diem: 0 } }]) {
    const result = await provider.consumeTurn(stream(answer(extra))); assert.equal(Object.hasOwn(result.usage, 'cost'), false);
  }
  assert.equal((await provider.consumeTurn(stream(answer({ cost: { usd: 0, diem: 0 } })))).usage.cost, 0);
});

test('wire messages strip old-provider continuations and replay native Venice fields only to the same model', () => {
  const old = { role: 'assistant', provider: 'openrouter', content: 'Previous reply', reasoning: 'old-private-reasoning', reasoning_content: 'old-private-continuation', reasoning_details: [{ signature: 'old-signature' }], signature: 'old-signature', id: 'provider-message-id', tool_calls: [{ id: 'call_old', type: 'function', function: { name: 'lookup', arguments: '{}' }, signature: 'tool-signature' }] };
  const details = [{ type: 'reasoning.encrypted', id: 'reasoning_1', index: 0, data: 'opaque+/=', format: 'google-gemini-v1' }];
  const venice = { role: 'assistant', provider: 'venice', model: 'venice-fixture', content: null, reasoning_content: 'Venice continuation', reasoning_details: details,
    thought_signature: 'message+/=', extra_content: { google: { thought_signature: 'message+/=' } },
    tool_calls: [{ id: 'call_venice', type: 'function', function: { name: 'lookup', arguments: '{}' }, thought_signature: 'tool+/=', extra_content: { google: { thought_signature: 'tool+/=' } } }] };
  const source = [old, venice, { role: 'tool', content: 'Record', tool_call_id: 'call_venice', signature: 'tool-signature' }, { role: 'user', content: [{ type: 'text', text: 'Continue', signature: 'omit' }] }];
  const result = provider.wireMessages(source, 'venice-fixture');
  assert.deepEqual(result[0], { role: 'assistant', content: 'Previous reply' });
  assert.equal(result[1].reasoning_content, 'Venice continuation'); assert.equal(Object.hasOwn(result[1], 'provider'), false); assert.equal(Object.hasOwn(result[1], 'model'), false);
  assert.deepEqual(result[1].reasoning_details, details); assert.equal(result[1].thought_signature, 'message+/='); assert.deepEqual(result[1].extra_content, { google: { thought_signature: 'message+/=' } });
  assert.equal(result[1].tool_calls[0].thought_signature, 'tool+/='); assert.deepEqual(result[1].tool_calls[0].extra_content, { google: { thought_signature: 'tool+/=' } });
  assert.deepEqual(result[2], { role: 'tool', content: 'Record', tool_call_id: 'call_venice' }); assert.deepEqual(result[3].content, [{ type: 'text', text: 'Continue' }]);
  assert.doesNotMatch(JSON.stringify(result), /old-private|old-signature|tool-signature|provider-message-id/);
  const changedModel = provider.wireMessages(source, 'different-venice-model');
  assert.doesNotMatch(JSON.stringify(changedModel), /reasoning_content|reasoning_details|thought_signature|extra_content|opaque/);
  assert.equal(changedModel[1].tool_calls[0].id, 'call_venice'); assert.equal(changedModel[2].content, 'Record');
});

test('partial historical tool batches and orphan results are not carried across a new user turn or replayed', () => {
  const call = id => ({ id, type: 'function', function: { name: 'update_record', arguments: JSON.stringify({ id, status: 'complete' }) } });
  const source = [
    { role: 'assistant', provider: 'openrouter', content: 'Saved fulfillment plan.', reasoning_details: [{ signature: 'old-private-signature' }], tool_calls: [call('completed_old'), call('unresolved_old')] },
    { role: 'tool', tool_call_id: 'completed_old', content: 'The first record was updated.' },
    { role: 'tool', tool_call_id: 'orphan_result', content: 'Unrelated old tool result.' },
    { role: 'user', content: 'Start a new task using the saved plan.' },
    { role: 'assistant', provider: 'venice', model: 'venice-fixture', content: null, reasoning_content: 'Current Venice continuation.', tool_calls: [call('current_venice')] },
    { role: 'tool', tool_call_id: 'current_venice', content: 'Current verified result.' }
  ];
  const before = JSON.parse(JSON.stringify(source)), result = provider.wireMessages(source, 'venice-fixture');
  assert.deepEqual(source, before, 'normalizing provider context must not rewrite saved conversations');
  assert.deepEqual(provider.wireMessages(source, 'venice-fixture'), result, 're-reading saved context must not append a replay');
  assert.equal(result[0].content, 'Saved fulfillment plan.');
  assert.ok(result.some(message => message.role === 'user' && message.content === 'Start a new task using the saved plan.'));
  const calls = result.flatMap(message => message.tool_calls || []), results = result.filter(message => message.role === 'tool');
  assert.equal(calls.some(value => value.id === 'unresolved_old'), false); assert.equal(results.some(value => value.tool_call_id === 'orphan_result'), false);
  assert.equal(calls.filter(value => value.id === 'current_venice').length, 1); assert.equal(results.filter(value => value.tool_call_id === 'current_venice').length, 1);
  assert.equal(result.find(message => message.tool_calls?.some(value => value.id === 'current_venice')).reasoning_content, 'Current Venice continuation.');
  for (const item of calls) assert.equal(results.filter(value => value.tool_call_id === item.id).length, 1, 'every forwarded call has one saved result');
  for (const item of results) assert.equal(calls.filter(value => value.id === item.tool_call_id).length, 1, 'every forwarded result has one saved call');
});

test('Venice string and object errors map to safe messages without upstream credentials or prompts', () => {
  const privateText = 'synthetic-secret-and-private-prompt';
  for (const [status, detail, code] of [
    [401, { error: privateText }, 'PROVIDER_AUTH'],
    [401, { error: { message: 'PRO_ONLY_MODEL ' + privateText } }, 'PROVIDER_ACCESS'],
    [402, { error: privateText }, 'PROVIDER_CREDITS'],
    [403, { error: { message: 'MODEL_PRIVACY_RESTRICTED ' + privateText } }, 'PROVIDER_PRIVACY_POLICY'],
    [422, { error: 'This model does not support tools. ' + privateText }, 'PROVIDER_PARAMETER_MISMATCH'],
    [404, { message: 'Unknown model ' + privateText, metadata: { raw: privateText } }, 'MODEL_UNAVAILABLE']
  ]) {
    const failure = provider.classifyUpstreamError(status, detail); assert.equal(failure.code, code); assert.doesNotMatch(JSON.stringify(failure), /synthetic-secret|private-prompt/);
  }
});

test('Venice reset headers control rate-limit waits without assuming an old midnight reset', () => {
  const now = Date.parse('2026-11-29T06:00:00Z');
  const limited = headers => provider.classifyUpstreamError(429, { error: 'synthetic-private-rate-limit' }, { headers, now });
  const resets = limited(new Headers({ 'x-ratelimit-reset-requests': String(now + 30000), 'x-ratelimit-reset-tokens': String(now + 90000) }));
  assert.equal(resets.code, 'PROVIDER_RATE_LIMITED'); assert.equal(resets.limit_source, 'venice_rate_limit'); assert.equal(resets.retry_at, '2026-11-29T06:01:30.000Z');
  assert.equal(limited({ 'Retry-After': '20' }).retry_at, '2026-11-29T06:00:20.000Z');
  assert.equal(limited({ 'retry-after': new Date(now + 120000).toUTCString() }).retry_at, '2026-11-29T06:02:00.000Z');
  assert.equal(limited({ 'x-ratelimit-reset-tokens': 'private-value' }).retry_at, '2026-11-29T06:01:00.000Z');
  const legacy = provider.classifyUpstreamError(429, { error: { message: 'free-models-per-day', metadata: { limit_source: 'openrouter_free_tier_daily' } } }, { now });
  assert.equal(legacy.limit_source, 'venice_rate_limit'); assert.equal(legacy.retry_at, '2026-11-29T06:01:00.000Z');
  const invalid = limited({ 'x-ratelimit-reset-requests': String(now - 1), 'x-ratelimit-reset-tokens': String(now + 8 * 86400000) });
  assert.equal(invalid.retry_at, '2026-11-29T06:01:00.000Z');
});

test('aborting within one transport chunk stops after the first text event', async () => {
  const controller = new AbortController(), events = []; let cancelled = false;
  const response = stream([
    { id: 'generation-before-stop', choices: [{ delta: { content: 'First saved text.' } }] },
    { choices: [{ delta: { content: 'Must never be shown.', tool_calls: [{ index: 0, id: 'do_not_run', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }, finish_reason: 'tool_calls' }], cost: { usd: 1, diem: 0 } }
  ], { keepOpen: true, cancel() { cancelled = true; } });
  await assert.rejects(provider.consumeTurn(response, { signal: controller.signal, onEvent: async event => { events.push(event); controller.abort(); } }), error => {
    assert.equal(error.code, 'STOPPED'); assert.equal(error.partial_text, 'First saved text.'); assert.equal(error.generation_id, 'generation-before-stop'); assert.equal(Object.hasOwn(error.usage, 'cost'), false); return true;
  });
  assert.deepEqual(events, [{ type: 'text_delta', text: 'First saved text.' }]); assert.equal(cancelled, true);
});

test('a conflicting catalogue ID cannot select a price, account or task by row order',async()=>{
  const good=raw('viable',{pricing:prices(0,0)});
  const free=raw('collision',{pricing:prices(0,0)}),paid=raw('collision');
  for(const data of [[free,paid,good],[paid,free,good,free],[raw('collision',{offline:true}),free,good]]){
    const rows=await provider.catalog({env,fetchImpl:async()=>json({data})});
    assert.deepEqual(rows.map(r=>r.id),[good.id]);
  }
  const models=[freeModel('collision'),model('collision')];
  for(const routing of [{mode:'fixed_free',model_id:'collision'},{...paidPolicy,mode:'fixed_paid',model_id:'collision'},
      {mode:'auto_free'},paidPolicy]){
    assert.throws(()=>provider.selectRoute({models,routing}));
  }
  assert.equal(provider.selectRoute({models:[...models,freeModel('trusted')],routing:{mode:'auto_free'}}).model_id,'trusted');
});
