'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../lib/studio-free-catalog');
const free = require('../lib/studio-free');
const provider = require('../lib/studio-provider');

const publicModel = Object.freeze({
  id: 'free/apisfreellm/free-ai', providerId: 'apisfreellm', upstream: 'free-ai',
  endpoint: 'https://api.apisfreellm.com/v1/chat/completions', key: null,
  tools: false, maxOutput: 2048, context: 32768, stream: false
});
const keyed = Object.freeze({
  id: 'free/inferway/qwen/qwen4-35b-a3b-uncensored', providerId: 'inferway', upstream: 'qwen/qwen4-35b-a3b-uncensored',
  endpoint: 'https://api.inferway.ai/v1/chat/completions', key: 'fixture-inferway',
  tools: true, maxOutput: 4096, context: 1000000, stream: true
});
const tool = { type: 'function', function: { name: 'clock', description: 'Read time', parameters: { type: 'object', properties: {} } } };
const call = { id: 'call1', type: 'function', function: { name: 'clock', arguments: '{}' } };
const messages = [{ role: 'user', content: 'Hello' }];
const route = spec => ({ provider: 'free', model_id: spec.id, cost_kind: 'free', max_tokens: 8192,
  model: { id: spec.id, free: true, available: true }, policy: { mode: 'fixed_free', model_id: spec.id, allow_paid: false, budget_usd: 0 } });
const sse = frames => new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n',
  { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
const answer = (content, usage) => Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage });
const fixture = (t, spec, reply) => {
  const posts = [], events = [];
  t.mock.method(catalog, 'resolveForRun', async id => spec.id === id ? spec : null);
  const deps = { env: { OPENAI_API_KEY: 'openai-only', VENICE_API_KEY: 'venice-only' },
    fetchImpl: async (url, init) => { posts.push({ url, ...init }); return reply(); } };
  return { deps, posts, events, run: (extra = {}) => free.streamTurn({ route: route(spec), messages, onEvent: e => events.push(e), ...extra }, deps) };
};

const row = {
  id: publicModel.id, provider: 'free', free_catalog: true, free: true, available: true,
  pricing: { prompt: 0, completion: 0 }, pricing_bounds: { prompt: 0, completion: 0 },
  architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: [],
  context_length: publicModel.context, top_provider: { max_completion_tokens: publicModel.maxOutput }
};

test('the shared router resolves only the requested Free model and dispatches to its adapter', async t => {
  const f = fixture(t, publicModel, () => answer('Hello'));
  const deps = { ...f.deps, catalogProvider: 'free', catalogModelId: publicModel.id };
  const signal = new AbortController().signal;
  const load = t.mock.method(catalog, 'modelForRun', async () => row);
  await assert.rejects(provider.catalog({ ...deps, catalogModelId: 'other' }), { code: 'INVALID_ROUTING' });
  await assert.rejects(provider.catalog({ ...deps, catalogModelId: keyed.id }), { code: 'MODEL_UNAVAILABLE' });
  const models = await provider.catalog(deps, signal);
  assert.deepEqual(models, [row]);
  assert.deepEqual(load.mock.calls.at(-1).arguments, [row.id, deps, signal]);
  const selected = provider.selectRoute({ models, routing: { mode: 'fixed_free', model_id: publicModel.id } });
  assert.equal(selected.provider, 'free');
  assert.equal(selected.max_tokens, 2048);
  assert.equal(provider.estimateCost(selected, messages), 0);
  for (const wrong of ['venice', 'openai']) {
    await assert.rejects(provider.streamTurn({ route: { ...selected, provider: wrong }, messages }, deps), { code: 'PAID_MODEL_BLOCKED' });
  }
  const result = await provider.streamTurn({ route: selected, messages, signal }, deps);
  assert.equal(result.assistant.provider, 'free');
  assert.deepEqual(f.posts.map(r => r.url), [publicModel.endpoint]);
});

test('live eligibility is checked again immediately before a keyed Free request', async () => {
  const model = { model_name: 'particle-1-uncensored:free', model_ratio: 0, model_price: 0,
    enable_groups: ['free'], supported_endpoint_types: ['openai'] };
  const model_id = 'free/crowllm/' + model.model_name, requests = [];
  const deps = {
    catalogProvider: 'free', catalogModelId: model_id,
    env: { STUDIO_FREE_CROWLLM_API_KEY: 'fixture-crow', VENICE_API_KEY: 'venice-only' },
    fetchImpl: async (url, init) => {
      requests.push({ url, ...init });
      return init.method === 'GET' ? Response.json({ data: [model] }) : answer('OK');
    }
  };
  const models = await provider.catalog(deps);
  const selected = provider.selectRoute({ models, routing: { mode: 'fixed_free', model_id } });
  model.model_price = 1;
  await assert.rejects(provider.streamTurn({ route: selected, messages }, deps), { code: 'MODEL_UNAVAILABLE' });
  assert.deepEqual(requests.map(r => r.method), ['GET', 'GET']);
  model.model_price = 0;
  await provider.streamTurn({ route: selected, messages }, deps);
  assert.deepEqual(requests.map(r => r.method), ['GET', 'GET', 'GET', 'POST']);
  assert.ok(requests.slice(0, -1).every(r => r.url === 'https://crowllm.com/api/pricing' && !r.headers.Authorization));
  assert.equal(requests.at(-1).url, 'https://crowllm.com/v1/chat/completions');
  assert.equal(requests.at(-1).headers.Authorization, 'Bearer fixture-crow');
});

test('Free models never enter auto or funded routes, and legacy zero-price Venice models remain routable', () => {
  const venice = { ...row, provider: 'venice', free_catalog: false, id: 'legacy-free' };
  const mislabelled = [{ ...venice, free_catalog: true, id: 'other' }, { ...venice, id: row.id }, { ...row, id: 'wrong-prefix' }];
  for (const mode of ['auto_free', 'auto_paid', 'fixed_paid']) {
    const routing = { mode, allow_paid: mode.endsWith('_paid') };
    assert.throws(() => provider.normalizeRouting({ ...routing, model_id: row.id }), { code: 'INVALID_ROUTING' });
    if (mode === 'fixed_paid') continue;
    assert.throws(() => provider.selectRoute({ models: [row, ...mislabelled], routing }),
      { code: mode === 'auto_free' ? 'FREE_CAPACITY_UNAVAILABLE' : 'MODEL_UNAVAILABLE' });
    assert.equal(provider.selectRoute({ models: [row, venice], routing }).model_id, venice.id);
  }
  const fixed = { mode: 'fixed_free', model_id: venice.id };
  assert.equal(provider.selectRoute({ models: [row, venice], routing: fixed }).provider, 'venice');
  for (const model of [...mislabelled, { ...row, available: false }, { ...row, free: false },
    { ...row, pricing: { prompt: 0, completion: 1 } }, { ...row, pricing_bounds: { request: 0.01 } }]) {
    assert.throws(() => provider.selectRoute({ models: [model], routing: { ...fixed, model_id: model.id } }), { code: 'MODEL_UNAVAILABLE' });
  }
  for (const requirements of [{ tools: true }, { image: true }, { context_tokens: publicModel.context + 1 }]) {
    assert.throws(() => provider.selectRoute({ models: [row], requirements, routing: { ...fixed, model_id: row.id } }), { code: 'MODEL_UNAVAILABLE' });
  }
});

test('Venice catalogues cannot introduce a model with a reserved provider prefix', async () => {
  const data = ['openai/example', publicModel.id, 'legacy'].map(id => ({ id, type: 'text', model_spec: {} }));
  const models = await provider.catalog({ env: { VENICE_API_KEY: 'fixture' }, catalogProvider: 'venice',
    fetchImpl: async () => Response.json({ data }) });
  assert.deepEqual(models.map(r => r.id), ['legacy']);
});

test('short-context Free models reserve their own completion limit exactly once', () => {
  const routing = { mode: 'fixed_free', model_id: row.id };
  const requirements = { context_tokens: provider.estimateContextTokens(messages, [], 1024), output_tokens: 1024 };
  assert.equal(provider.estimateContextTokens(messages), requirements.context_tokens - 1024 + 8192);
  for (const cap of [512, 1024, 2048, 4096]) {
    const model = { ...row, context_length: 2 * cap, top_provider: { max_completion_tokens: cap } };
    const select = context_tokens => provider.selectRoute({ models: [model], routing, requirements: { ...requirements, context_tokens } });
    assert.equal(select(requirements.context_tokens).max_tokens, cap);
    assert.equal(select(1024 + cap).max_tokens, cap);
    assert.throws(() => select(1024 + cap + 1), { code: 'MODEL_UNAVAILABLE' });
  }
});

test('free-only route validates provider, explicit model, eligibility, budget and consent before dispatch', async t => {
  const f = fixture(t, publicModel, () => answer('no'));
  const selected = route(publicModel);
  for (const changes of [
    { provider: 'venice' }, { cost_kind: 'paid' }, { model: { available: false } },
    { policy: { ...selected.policy, mode: 'auto_free' } }, { policy: { ...selected.policy, mode: 'fixed_paid' } },
    { policy: { ...selected.policy, allow_paid: true } }, { policy: { ...selected.policy, budget_usd: 1 } },
    { policy: { ...selected.policy, model_id: keyed.id } }
  ]) {
    await assert.rejects(f.run({ route: { ...selected, ...changes } }), { code: 'PAID_MODEL_BLOCKED' });
  }
  await assert.rejects(f.run({ route: route({ id: 'free/apisfreellm/unknown' }) }), { code: 'MODEL_UNAVAILABLE' });
  await assert.rejects(f.run({ signal: AbortSignal.abort() }), { code: 'STOPPED' });
  await assert.rejects(f.run({ tools: [tool] }), { code: 'PROVIDER_PARAMETER_MISMATCH' });
  for (const part of [{ type: 'image_url', image_url: { url: 'https://example.org/photo' } }, { type: 'input_audio', input_audio: { data: 'YWJj', format: 'wav' } }]) {
    await assert.rejects(f.run({ messages: [{ role: 'user', content: [part] }] }), { code: 'PROVIDER_PARAMETER_MISMATCH' });
  }
  assert.equal(f.posts.length, 0);
});

test('anonymous JSON completion only uses the registered URL and model, even if route fields are forged', async t => {
  const f = fixture(t, publicModel, () => answer('Hello ☕', { prompt_tokens: 15, completion_tokens: 4 }));
  const chosen = route(publicModel);
  chosen.model.endpoint = 'https://example.org/v1/chat/completions';
  chosen.model.key = 'ignore-me';
  const output = await f.run({ route: chosen, messages: [
    { role: 'assistant', content: 'Before', provider: 'venice', model: 'private', reasoning_content: 'private continuation', openai_items: [{ id: 'openai-only' }] },
    { role: 'user', content: [{ type: 'text', text: 'Hello' }] }
  ] });
  assert.equal(f.posts.length, 1);
  const req = f.posts[0];
  assert.equal(req.url, publicModel.endpoint);
  assert.equal(req.redirect, 'error');
  assert.equal(req.method, 'POST');
  assert.equal(req.credentials, 'omit');
  assert.equal(req.headers.Authorization, undefined);
  assert.doesNotMatch(JSON.stringify(req), /openai-only|venice-only|ignore-me|private continuation|example.org/);
  assert.deepEqual(JSON.parse(req.body), { model: 'free-ai', messages: [{ role: 'assistant', content: 'Before' }, ...messages], stream: false, max_tokens: 2048 });
  assert.deepEqual(f.events, [{ type: 'text_delta', text: 'Hello ☕' }]);
  assert.equal(output.assistant.model, publicModel.id);
  assert.equal(output.assistant.provider, 'free');
  assert.deepEqual(output.usage, { prompt_tokens: 15, completion_tokens: 4 });
});

test('streaming sends only the dedicated key and preserves usage, while private deltas stay off the client', async t => {
  const f = fixture(t, keyed, () => sse([
    { id: 'gen', model: 'internal', choices: [{ delta: { reasoning_content: 'scratch' } }] },
    { choices: [{ delta: { content: 'Done' }, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7, cost: 0.01 } },
    { choices: [], cost_usd: 0 }
  ]));
  const result = await f.run();
  const req = f.posts[0], body = JSON.parse(req.body);
  assert.equal(req.url, keyed.endpoint);
  assert.equal(req.headers.Authorization, 'Bearer fixture-inferway');
  assert.equal(body.model, keyed.upstream);
  assert.equal(body.max_tokens, 4096);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.doesNotMatch(JSON.stringify(body), /venice|openai|fixture-inferway/);
  assert.deepEqual(f.events, [{ type: 'text_delta', text: 'Done' }]);
  assert.equal(result.assistant.model, keyed.id);
  assert.equal(result.actual_model, keyed.id);
  assert.deepEqual(result.usage, { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7, cost: 0.01 });
});

test('Horde queue keepalives and non-cash worker points do not become text or dollar costs', async t => {
  const spec = { ...publicModel, providerId: 'aihorde', id: 'free/aihorde/fixture', upstream: 'fixture',
    endpoint: 'https://oai.aihorde.net/v1/chat/completions', key: '0000000000', maxOutput: 1024, stream: true };
  const f = fixture(t, spec, async () => {
    const frames = sse([
      { choices: [{ delta: { role: 'assistant' } }] },
      { choices: [{ delta: { content: 'Reply' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], x_horde: { kudos: 12 } },
      { choices: [], usage: { completion_tokens: 1 } }
    ]);
    return new Response(': horde queue_position=7 wait_time=42\n\n' + await frames.text(), { headers: frames.headers });
  });
  const result = await f.run();
  assert.deepEqual(f.events, [{ type: 'text_delta', text: 'Reply' }]);
  assert.deepEqual(result.usage, { completion_tokens: 1 });
  assert.equal(f.posts[0].headers.Authorization, 'Bearer 0000000000');
  assert.equal(JSON.parse(f.posts[0].body).max_tokens, 1024);
});

test('only complete calls to offered tools survive the JSON adapter', async t => {
  const f = fixture(t, keyed, () => Response.json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [call] }, finish_reason: 'tool_calls' }] }));
  await assert.rejects(f.run(), { code: 'INVALID_TOOL_CALL' });
  const result = await f.run({ tools: [tool] });
  assert.deepEqual(result.assistant.tool_calls, [call]);
  assert.deepEqual(JSON.parse(f.posts.at(-1).body).tools, [tool]);
});

test('rate or payment failures never leak raw details, switch accounts or replay the inference request', async t => {
  let status = 429;
  const f = fixture(t, keyed, () => new Response('secret server detail: fixture-inferway', { status, headers: { 'Retry-After': '75' } }));
  for (const [http, code] of [[429, 'PROVIDER_RATE_LIMITED'], [402, 'PROVIDER_CREDITS'], [401, 'PROVIDER_AUTH'], [403, 'PROVIDER_ACCESS'], [503, 'FREE_CAPACITY_UNAVAILABLE']]) {
    const before = f.posts.length, start = Date.now();
    status = http;
    await assert.rejects(f.run(), e => {
      assert.equal(e.code, code);
      assert.doesNotMatch(e.message, /secret|fixture-inferway|Venice/);
      if (http === 429) {
        assert.equal(e.limit_source, 'unknown');
        assert.ok(Date.parse(e.retry_at) >= start + 75000);
      }
      return true;
    });
    assert.equal(f.posts.length, before + 1);
    assert.equal(f.posts.at(-1).url, keyed.endpoint);
  }
});

function electronFixture(validate, status = 403) {
  const requests = [], pricing = { type: 'per_request', coefficient: 1 };
  const model = { id: 'gemma-4-26b-a4b-uncensored:free', object: 'model', owned_by: 'google', pricing,
    premium_model: false, ultimate_model: false, endpoints: ['/v1/chat/completions'], providers: [{ id: 'google', pricing }] };
  const deps = {
    env: { STUDIO_FREE_ELECTRONHUB_API_KEY: 'ek-proxy-fixture' },
    fetchImpl: async (url, init) => {
      requests.push({ url, ...init });
      if (init.method === 'GET') return Response.json({ data: [model] });
      if (requests.length === 2) return Response.json({ message: 'private', model: 'paid', url: 'https://other.example' }, { status });
      return validate();
    }
  };
  const selected = route({ id: 'free/electronhub/' + model.id });
  return { requests, model, deps, run: signal => free.streamTurn({ route: selected, messages, signal }, deps) };
}

test('Electron Hub 403 checks only the verified free model and same key without replaying inference', async () => {
  for (const valid of [false, true]) {
    const f = electronFixture(() => Response.json({ valid, message: 'private ek-proxy-fixture' }));
    await assert.rejects(f.run(), { status: 403, code: 'PROVIDER_ACCESS', retryable: false,
      message: valid ? 'Electron Hub confirmed proxy access but denied this free request.' :
        'The Electron Hub proxy key lacks access to this model from this server.' });
    assert.deepEqual(f.requests.map(r => [r.method, r.url]), [
      ['GET', 'https://api.electronhub.ai/v1/models'],
      ['POST', 'https://api.electronhub.ai/v1/chat/completions'],
      ['POST', 'https://api.electronhub.ai/v1/auth/proxy/validate']
    ]);
    const [discovery, chat, check] = f.requests;
    assert.equal(discovery.headers.Authorization, undefined);
    assert.equal(check.headers.Authorization, 'Bearer ek-proxy-fixture');
    assert.equal(check.headers.Authorization, chat.headers.Authorization);
    assert.equal(check.redirect, 'error');
    assert.equal(check.credentials, 'omit');
    assert.deepEqual(JSON.parse(check.body), { model: JSON.parse(chat.body).model });
    assert.equal(JSON.parse(check.body).model, f.model.id);
    const projected = await catalog.modelForRun('free/electronhub/' + f.model.id, f.deps);
    assert.match(projected.privacy_notice, /train on :free prompts/);
  }
  const changed = electronFixture();
  changed.model.pricing.coefficient = 99;
  await assert.rejects(changed.run(), { code: 'MODEL_UNAVAILABLE' });
  assert.deepEqual(changed.requests.map(r => r.method), ['GET']);
});

test('inconclusive proxy checks preserve the generic 403 and never trust raw provider detail', async () => {
  for (const reply of [
    () => Response.json({ valid: false, message: 'x'.repeat(4096) }),
    () => Response.json({ valid: 'false' }),
    () => Response.json({ valid: false }, { status: 403 }),
    () => new Response('{"valid":false}'),
    () => new Response('{bad', { headers: { 'content-type': 'application/json' } }),
    () => { throw new Error('private details'); }
  ]) {
    const f = electronFixture(reply);
    await assert.rejects(f.run(), { status: 403, code: 'PROVIDER_ACCESS', message: 'The provider denied this free request.' });
    assert.equal(f.requests.length, 3);
  }
  const size = electronFixture(null, 413);
  await assert.rejects(size.run(), { status: 413, code: 'CONTEXT_TOO_LARGE',
    message: 'The Free provider rejected the request size. Try a shorter message or another model.' });
  assert.equal(size.requests.length, 2);
});

test('pending proxy checks stop on the three-second deadline or caller cancellation', { timeout: 2000 }, async t => {
  const deadline = new AbortController(), caller = new AbortController();
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => ms === 3000 ? deadline.signal : timeout(ms));
  for (const controller of [caller, deadline]) {
    const f = electronFixture(() => new Response(new ReadableStream({
      start() { setImmediate(() => controller.abort()); }
    }), { headers: { 'content-type': 'application/json' } }));
    await assert.rejects(f.run(controller === caller ? caller.signal : undefined),
      controller === caller ? { status: 499, code: 'STOPPED' } : { status: 403, code: 'PROVIDER_ACCESS' });
    assert.equal(f.requests.length, 3);
    assert.equal(f.requests[2].signal.aborted, true);
  }
});

test('invalid, incomplete and oversized JSON completions are never reported as successes', async t => {
  const replies = [Response.json({ error: { code: 'free_quota_exhausted', message: 'secret' } }),
    Response.json({ choices: [] }), answer('x'.repeat(2100000)), new Response('not JSON', { headers: { 'content-type': 'application/json' } })];
  const f = fixture(t, publicModel, () => replies.shift());
  for (const code of ['PROVIDER_RATE_LIMITED', 'PROVIDER_RESPONSE', 'PROVIDER_RESPONSE', 'PROVIDER_RESPONSE']) await assert.rejects(f.run(), { code });
  assert.equal(f.events.length, 0);
});

test('the JSON reader respects cancellation during a pending body read', { timeout: 3000 }, async t => {
  const controller = new AbortController();
  const f = fixture(t, publicModel, () => new Response(new ReadableStream({
    start() { setImmediate(() => controller.abort()); }
  }), { headers: { 'content-type': 'application/json' } }));
  await assert.rejects(f.run({ signal: controller.signal }), { code: 'STOPPED' });
  assert.equal(f.posts.length, 1);
});

test('malformed registry entries and unexpected credentials stop before network access', async t => {
  const spec = { ...keyed };
  const f = fixture(t, spec, () => answer('no'));
  for (const changes of [
    { providerId: 'kitani' }, { upstream: 'unlisted' }, { key: 'secret\nheader' },
    { endpoint: 'http://api.inferway.ai/v1/chat/completions' },
    { endpoint: 'https://api.electronhub.ai/v1/chat/completions' },
    { endpoint: 'https://kyrune.com/api/v1/chat/completions' },
    { endpoint: 'https://api.inferway.ai@other.example/v1/chat/completions' },
    { endpoint: 'https://api.inferway.ai/v1/chat/completions?redirect=outside' }
  ]) {
    Object.assign(spec, keyed, changes);
    await assert.rejects(f.run(), { code: 'MODEL_UNAVAILABLE' });
  }
  assert.equal(f.posts.length, 0);
});

test('streaming refusal and network failures stay local to the chosen free provider', async t => {
  const codes = [429, 'insufficient_quota', 'insufficient_credits', 'invalid_api_key'];
  const f = fixture(t, keyed, () => {
    if (codes.length) return sse([{ error: { code: codes.shift(), message: 'fixture-inferway' } }]);
    throw new Error('private server detail');
  });
  for (const code of ['PROVIDER_RATE_LIMITED', 'PROVIDER_RATE_LIMITED', 'PROVIDER_CREDITS', 'PROVIDER_AUTH']) {
    await assert.rejects(f.run(), e => e.code === code && !/Venice|fixture-inferway/.test(e.message));
  }
  await assert.rejects(f.run(), e => e.code === 'FREE_CAPACITY_UNAVAILABLE' && !e.message.includes('private server detail'));
  assert.equal(f.posts.length, 5);
  assert.ok(f.posts.every(row => row.url === keyed.endpoint));
});

test('ABUSEGPT reserves 1,024 output tokens separately and limits input before a non-streamed request', async () => {
  const posts = [];
  const deps = {env:{STUDIO_FREE_ABUSEGPT_API_KEY:'fixture-abusegpt'},fetchImpl:async (url, options) => {
    posts.push({url, ...options});
    return answer('OK');
  }};
  const model_id = 'free/abusegpt/qwen3.8-27b-free-uncensored';
  const model = await catalog.modelForRun(model_id, deps);
  const selected = provider.selectRoute({models:[model], routing:{mode:'fixed_free', model_id}});
  assert.equal(model.context_length, 28500 + 1024);
  assert.equal(selected.max_tokens, 1024);
  const atLimit = [{role:'user',content:'x'.repeat(2 * 28500 - 66)}];
  assert.equal(provider.estimateContextTokens(atLimit, [], 0), 28500);
  await free.streamTurn({route:selected, messages:atLimit}, deps);
  assert.equal(posts[0].url, 'https://api.abusegpt.net/v1/chat/completions');
  const body = JSON.parse(posts[0].body);
  assert.equal(body.max_tokens, 1024);
  assert.equal(body.stream, false);
  assert.equal(body.stream_options, undefined);
  atLimit[0].content += 'x';
  await assert.rejects(free.streamTurn({route:selected, messages:atLimit}, deps), {code:'CONTEXT_TOO_LARGE'});
  assert.equal(posts.length, 1);
});
