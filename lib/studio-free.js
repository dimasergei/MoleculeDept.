'use strict';

// The catalogue, never a client request or a provider response, binds each
// model to an exact destination, credential, free-tier policy and output cap.
const base = require('./studio-provider');
const catalog = require('./studio-free-catalog');
const { error, StudioError } = base;
const MAX_BYTES = 2 * 1024 * 1024;

function validateRoute(route) {
  const policy = route?.policy;
  if (route?.provider !== 'free' || route.cost_kind !== 'free' || policy?.mode !== 'fixed_free' ||
      policy.allow_paid !== false || policy.budget_usd !== 0 || policy.model_id !== route.model_id ||
      typeof route.model_id !== 'string' || !route.model_id.startsWith('free/') ||
      route.model?.id !== route.model_id || route.model.free !== true || route.model.available !== true) {
    error(403, 'PAID_MODEL_BLOCKED', 'Choose an available Free model explicitly with a zero spending limit.');
  }
  if (policy.reasoning_effort) error(400, 'PROVIDER_PARAMETER_MISMATCH', 'This route does not support a custom reasoning level.');
}

function requestBody(spec, route, messages, tools) {
  if (!spec || spec.id !== route.model_id || spec.id !== 'free/' + spec.providerId + '/' + spec.upstream ||
      !spec.endpoint || spec.endpoint !== catalog.chatEndpoint(spec.providerId) ||
      !Number.isSafeInteger(spec.maxOutput) || spec.maxOutput < 1 || typeof spec.stream !== 'boolean' ||
      (spec.key !== null && (typeof spec.key !== 'string' || !/^[!-~]{1,4096}$/.test(spec.key)))) {
    error(503, 'MODEL_UNAVAILABLE', 'The Free model configuration is unavailable.');
  }
  if (!Number.isSafeInteger(route.max_tokens) || route.max_tokens < 1) error(400, 'INVALID_ROUTING', 'Choose a valid output limit.');
  if (!Array.isArray(tools) || (tools.length && spec.tools !== true) ||
      tools.some(t => t?.type !== 'function' || !/^[A-Za-z0-9_-]{1,64}$/.test(t.function?.name || ''))) {
    error(400, 'PROVIDER_PARAMETER_MISMATCH', 'The selected Free model does not support these tools.');
  }
  // Leave foreign private continuation fields and unfinished tool calls behind.
  const cleaned = base.wireMessages(messages, '');
  for (const message of cleaned) {
    if (Array.isArray(message.content)) {
      if (message.content.some(p => p.type !== 'text')) error(400, 'PROVIDER_PARAMETER_MISMATCH', 'Free models accept text only.');
      message.content = message.content.map(p => p.text).join('\n');
    }
    if (!spec.tools && (message.role === 'tool' || message.tool_calls?.length)) {
      error(400, 'PROVIDER_PARAMETER_MISMATCH', 'Start a text-only conversation for this Free model.');
    }
  }
  if (spec.maxInput && base.estimateContextTokens(cleaned, tools, 0) > spec.maxInput) {
    error(413, 'CONTEXT_TOO_LARGE', 'The conversation exceeds this Free model’s input limit.');
  }
  const body = { model: spec.upstream, messages: cleaned, stream: spec.stream, max_tokens: Math.min(spec.maxOutput, route.max_tokens) };
  if (spec.providerId === 'groq') {
    body.max_completion_tokens = body.max_tokens;
    delete body.max_tokens;
  }
  if (spec.providerId === 'hfjolly') body.think = false;
  if (spec.stream) body.stream_options = { include_usage: true };
  if (tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  return body;
}

function rateLimit(headers) {
  const now = Date.now(), after = headers.get('retry-after') || '', reset = headers.get('x-ratelimit-reset') || '';
  const stamp = value => /^\d{10}$/.test(value) ? Number(value) * 1000 : Date.parse(value);
  const until = /^\d+(?:\.\d+)?$/.test(after) ? now + 1000 * Number(after) : stamp(after || reset);
  const next = until > now && until <= now + 7 * 86400000 ? until : now + 60000;
  return Object.assign(new StudioError(429, 'PROVIDER_RATE_LIMITED', 'The free quota or request limit was reached. Try again later.', true),
    { limit_source: 'unknown', retry_at: new Date(next).toISOString() });
}
function providerError(status, headers) {
  if (status === 429) return rateLimit(headers);
  if (status === 401) return new StudioError(401, 'PROVIDER_AUTH', 'The Free provider did not accept its server key.');
  if (status === 402) return new StudioError(402, 'PROVIDER_CREDITS', 'The provider requires payment. Studio stopped the free-only request.');
  if (status === 403) return new StudioError(403, 'PROVIDER_ACCESS', 'The provider denied this free request.');
  if (status === 404) return new StudioError(404, 'MODEL_UNAVAILABLE', 'This Free model is unavailable.');
  if (status === 413) return new StudioError(413, 'CONTEXT_TOO_LARGE', 'The Free provider rejected the request size. Try a shorter message or another model.');
  if (status === 400 || status === 422) return new StudioError(status, 'MODEL_REQUEST_REJECTED', 'The Free provider rejected the request.');
  // Avoid the durable scheduler's automatic retries for unknown POST outcomes.
  return new StudioError(503, 'FREE_CAPACITY_UNAVAILABLE', 'Free inference could not complete. Retry or choose another model.', true);
}
function errorForChunk(detail, headers) {
  // Some providers send an HTTP 200 with a typed error in a JSON or SSE body.
  // Only classify known codes. Never copy the upstream message into run state.
  const code = detail?.code ?? detail?.type;
  if (['free_quota_exhausted', 'free_tier_limit', 'rate_limited', 'rate_limit_exceeded', 'insufficient_quota'].includes(code)) return rateLimit(headers);
  if (['payment_required', 'insufficient_credits', 'insufficient_balance'].includes(code)) return providerError(402, headers);
  if (['invalid_api_key', 'authentication_error'].includes(code)) return providerError(401, headers);
  if (code === 'context_length_exceeded') return providerError(413, headers);
  return providerError(Number(code), headers);
}

function costForChunk(chunk) {
  // Preserve a positive charge even if an earlier/later usage event has zero.
  // Omitted costs remain unknown. The shared run ledger stops on nonzero cost.
  const values = [chunk.cost, chunk.cost_usd, chunk.usage?.cost, chunk.usage?.cost_usd, chunk.cost?.usd];
  const amounts = values.map(value => typeof value === 'string' && value.trim() ? Number(value) : value)
    .filter(value => Number.isFinite(value) && value >= 0);
  if (amounts.length) return Math.max(...amounts);
}

async function readJson(response, signal, limit) {
  const reader = response.body.getReader(), chunks = [];
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) error(502, 'PROVIDER_RESPONSE', 'The Free provider response exceeded its size limit.');
      chunks.push(value);
    }
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { error(502, 'PROVIDER_RESPONSE', 'The Free provider returned invalid JSON.'); }
  } finally { signal?.removeEventListener('abort', cancel); cancel(); }
}

// https://docs.electronhub.ai/api-reference/proxy-validate
// Check the same key and model once, without replaying the prompt or inference.
async function electronAccess(spec, signal, fetchImpl) {
  const timeout = AbortSignal.timeout(3000);
  const check = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetchImpl('https://api.electronhub.ai/v1/auth/proxy/validate', {
      method: 'POST', redirect: 'error', credentials: 'omit', signal: check,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + spec.key },
      body: JSON.stringify({ model: spec.upstream })
    });
    if (response.status !== 200 || !response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
      void response.body?.cancel().catch(() => {});
      return;
    }
    const result = await readJson(response, check, 4096);
    if (typeof result?.valid === 'boolean') return result.valid;
  } catch { /* An inconclusive check leaves the original 403 intact. */ }
}

async function asStream(response, signal) {
  if (/^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) return response;
  if (!response.body || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
    error(502, 'PROVIDER_RESPONSE', 'The Free provider returned an unsupported response.');
  }
  // Normalize a single OpenAI-style JSON response into a bounded stream so all
  // size, argument, tool-ID and finish-reason checks go through the same parser.
  const data = await readJson(response, signal, MAX_BYTES);
  const choice = data?.choices?.[0], delta = choice?.message;
  if (data?.error || choice?.error) throw errorForChunk(data.error || choice.error, response.headers);
  if (data?.choices?.length !== 1 || !delta || delta.role !== 'assistant' || typeof choice.finish_reason !== 'string') {
    error(502, 'PROVIDER_RESPONSE', 'The Free provider returned an incomplete reply.');
  }
  if (Array.isArray(delta.tool_calls)) delta.tool_calls = delta.tool_calls.map((call, index) => ({ ...call, index }));
  data.choices = [{ delta, finish_reason: choice.finish_reason }];
  return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}

async function streamTurn({ route, messages, tools = [], signal, onEvent }, deps = {}) {
  validateRoute(route);
  if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
  try {
    const spec = await catalog.resolveForRun(route.model_id, deps, signal);
    if (spec?.providerId === 'hfspace') return await require('./studio-free-gradio').streamTurn({ route, messages, tools, signal, onEvent }, deps);
    const body = requestBody(spec, route, messages, tools);
    const headers = { 'Content-Type': 'application/json', Accept: spec.stream ? 'text/event-stream, application/json' : 'application/json' };
    if (spec.key) headers.Authorization = 'Bearer ' + spec.key;
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    const response = await (deps.fetchImpl || fetch)(spec.endpoint, {
      method: 'POST', redirect: 'error', credentials: 'omit', signal, headers, body: JSON.stringify(body)
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 403 && spec.providerId === 'electronhub' && spec.key && spec.upstream.endsWith(':free') && !signal?.aborted) {
        const valid = await electronAccess(spec, signal, deps.fetchImpl || fetch);
        if (valid === false) error(403, 'PROVIDER_ACCESS', 'The Electron Hub proxy key lacks access to this model from this server.');
        if (valid === true) error(403, 'PROVIDER_ACCESS', 'Electron Hub confirmed proxy access but denied this free request.');
      }
      throw providerError(response.status, response.headers);
    }
    let confirmed = false;
    const checkChunk = chunk => {
      // CrowLLM includes vendor-specific reasoning metadata on some chat
      // models. This adapter only returns a single, isolated text answer.
      // Retain the finish, cost, error and tool checks in the shared parser.
      if (spec.providerId === 'crowllm' && !spec.tools) {
        const delta = chunk.choices?.[0]?.delta;
        if (delta && typeof delta === 'object') {
          for (const key of ['reasoning_content','reasoning_details','extra_content','thought_signature']) delete delta[key];
        }
      }
      if (spec.strictModel) {
        if (chunk.model === spec.upstream) confirmed = true;
        else if (chunk.model !== undefined || (!confirmed && chunk.choices?.length)) {
          error(503, 'MODEL_UNAVAILABLE', 'The gateway did not confirm the selected model.');
        }
      }
      return costForChunk(chunk);
    };
    const result = await base.consumeTurn(await asStream(response, signal), { signal, onEvent, costForChunk: checkChunk, errorForChunk });
    const offered = new Set(tools.map(t => t.function.name));
    const calls = result.assistant.tool_calls || [];
    if (calls.some(call => !offered.has(call.function.name)) || (calls.length && result.finish_reason !== 'tool_calls')) {
      error(502, 'INVALID_TOOL_CALL', 'The Free model returned an unapproved or incomplete tool request.');
    }
    if (!calls.length && result.finish_reason !== 'stop') error(502, 'PROVIDER_RESPONSE', 'The Free model did not finish its reply.');
    result.assistant.provider = 'free';
    result.assistant.model = route.model_id;
    result.actual_model = route.model_id;
    return result;
  } catch (caught) {
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    if (caught instanceof StudioError) throw caught;
    throw providerError(502);
  }
}

module.exports = { streamTurn };
