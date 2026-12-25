'use strict';

// Shared by durable tasks and the original chat route.
// https://docs.venice.ai/api-reference/endpoint/models/list
// https://docs.venice.ai/api-reference/endpoint/chat/completions
const PROVIDER_ID = 'venice';
const freeAuto = require('./studio-free-auto');
const registry = require('./studio-compute/registry');
const ORIGIN = 'https://api.venice.ai';
const MODEL = /^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,199}$/;
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const REASONING_EFFORTS = Object.freeze(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const VENICE_PARAMETERS = Object.freeze({ include_venice_system_prompt: false, enable_web_search: 'off', enable_web_scraping: false, enable_web_citations: false, enable_x_search: false, enable_e2ee: false });

class StudioError extends Error {
  constructor(status, code, message, retryable = false) { super(message); Object.assign(this, { status, code, retryable, studioSafe: true }); }
}
function error(status, code, message, retryable) { throw new StudioError(status, code, message, retryable); }
function apiKey(env = process.env) {
  const key = typeof env.VENICE_API_KEY === 'string' ? env.VENICE_API_KEY.trim() : '';
  if (!key || key.length > 4096 || /\s/.test(key)) error(503, 'NOT_CONFIGURED', 'Connect Venice AI before starting a task.');
  return key;
}
function safeText(value, maximum = 200) { return typeof value === 'string' ? [...value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')].slice(0, maximum).join('') : ''; }
function validPrice(value) {
  if (!['string', 'number'].includes(typeof value) || (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value))) return null;
  const number = Number(value); return Number.isFinite(number) && number >= 0 && number <= 1000 ? number : null;
}
function normalizeModel(row) {
  if (!row || typeof row.id !== 'string' || !MODEL.test(row.id) || row.type !== 'text') return null;
  const spec = row.model_spec, capabilities = spec?.capabilities || {};
  if (!spec || typeof spec !== 'object' || spec.offline === true) return null;
  const inputs = ['text'];
  if (capabilities.supportsVision === true) inputs.push('image');
  if (capabilities.supportsAudioInput === true) inputs.push('audio');
  const parameters = ['max_completion_tokens', 'max_tokens', 'temperature', 'top_p', 'stop', 'seed'];
  if (capabilities.supportsFunctionCalling === true) parameters.push('tools', 'tool_choice', 'parallel_tool_calls');
  if (capabilities.supportsReasoning === true) parameters.push('reasoning');
  if (capabilities.supportsReasoningEffort === true) parameters.push('reasoning_effort');
  if (capabilities.supportsResponseSchema === true) parameters.push('response_format');
  const raw = spec.pricing || {}, perToken = value => { const price = validPrice(value?.usd); return price === null ? null : price / 1e6; };
  const pricing = { prompt: perToken(raw.input), completion: perToken(raw.output) };
  const rateNames = { input: 'prompt', output: 'completion', cache_input: 'input_cache_read', cache_write: 'input_cache_write', cache_write_1h: 'input_cache_write' };
  const tiers = [raw];
  if (Object.hasOwn(raw, 'extended')) {
    if (!raw.extended || typeof raw.extended !== 'object' || !Number.isFinite(raw.extended.context_token_threshold) || raw.extended.context_token_threshold < 0) pricing.unbounded_extra = null;
    else tiers.push(raw.extended);
  }
  const bounds = { ...pricing }; let zeroCurrencies = true;
  for (const tier of tiers) {
    if (Object.keys(tier).some(key => !Object.hasOwn(rateNames, key) && !(tier === raw ? key === 'extended' : key === 'context_token_threshold'))) bounds.unbounded_extra = null;
    for (const [name, target] of Object.entries(rateNames)) {
      if (!Object.hasOwn(tier, name)) { if (['input', 'output'].includes(name)) bounds[target] = null; continue; }
      const usd = validPrice(tier[name]?.usd), diem = validPrice(tier[name]?.diem);
      if (!tier[name] || Object.keys(tier[name]).some(currency => !['usd', 'diem'].includes(currency))) bounds.unbounded_extra = null;
      const value = usd === null || diem === null ? null : Math.max(usd, diem) / 1e6;
      if (value === null || bounds[target] === null) bounds[target] = null;
      else bounds[target] = Math.max(bounds[target] || 0, value);
      if (tier === raw && !['input', 'output'].includes(name)) pricing[target] = value === null || pricing[target] === null ? null : Math.max(pricing[target] || 0, perToken(tier[name]));
      if (usd !== 0 || diem !== 0 || Object.keys(tier[name] || {}).some(currency => !['usd', 'diem'].includes(currency))) zeroCurrencies = false;
    }
  }
  const free = zeroCurrencies && pricing.prompt === 0 && pricing.completion === 0 && Object.values(bounds).every(value => value === 0);
  return { id: row.id, provider: PROVIDER_ID, name: safeText(spec.name || row.id),
    context_length: Number.isSafeInteger(spec.availableContextTokens) && spec.availableContextTokens > 0 ? spec.availableContextTokens : null,
    architecture: { input_modalities: inputs, output_modalities: ['text'] }, supported_parameters: parameters, pricing, pricing_bounds: bounds, free, dynamic: false,
    optimized_for_code: capabilities.optimizedForCode === true,
    e2ee_capable: capabilities.supportsE2EE === true,
    ...(capabilities.supportsReasoningEffort === true && Array.isArray(capabilities.reasoningEffortOptions) ? { reasoning_effort_options: REASONING_EFFORTS.filter(value => capabilities.reasoningEffortOptions.includes(value)) } : {}),
    top_provider: { max_completion_tokens: Number.isSafeInteger(spec.maxCompletionTokens) && spec.maxCompletionTokens > 0 ? spec.maxCompletionTokens : null } };
}
const freeId = id => typeof id === 'string' && id.startsWith('free/');
const freeCatalogRow = row => row?.provider === 'free' || row?.free_catalog || freeId(row?.id);
const eligibleFreeModel = (row, id) => row?.provider === 'free' && row.id === id && freeId(id) &&
  row.available === true && row.free === true && !row.dynamic && row.pricing?.prompt === 0 && row.pricing?.completion === 0 &&
  Object.values(row.pricing).every(price => price === 0) && Object.values(row.pricing_bounds || {}).every(price => price === 0);
function normalizeRouting(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['mode', 'model_id', 'allow_paid', 'budget_usd', 'provider_scope', 'reasoning_effort', 'free_context', 'price_lock', 'scope_lock'].includes(key))) error(400, 'INVALID_ROUTING', 'Choose a valid routing mode.');
  const mode = value.mode || 'auto_free';
  if (!['auto_free', 'auto_paid', 'fixed_free', 'fixed_paid'].includes(mode)) error(400, 'INVALID_ROUTING', 'Choose automatic routing or a specific model.');
  if (value.reasoning_effort !== undefined && (!REASONING_EFFORTS.includes(value.reasoning_effort) || mode.startsWith('auto_'))) error(400, 'INVALID_ROUTING', 'Choose a compatible model and reasoning level.');
  const reasoning = value.reasoning_effort === undefined ? {} : { reasoning_effort: value.reasoning_effort };
  const model = typeof value.model_id === 'string' ? value.model_id.trim() : '';
  if (value.free_context !== undefined && (typeof value.free_context !== 'boolean' || mode !== 'fixed_free' || !freeId(model)))
    error(400, 'INVALID_ROUTING', 'Conversation context is only available on a selected Free route.');
  if (model.startsWith('free/auto/') && (!freeAuto.scope(model) || reasoning.reasoning_effort ||
      (value.allow_paid !== undefined && value.allow_paid !== false)))
    error(400, 'INVALID_ROUTING', 'Choose a valid Free Auto pool with paid routing off.');
  if (freeId(model) && (mode !== 'fixed_free' || !/^free\/[a-z0-9_-]+\/[A-Za-z0-9~]/.test(model))) error(400, 'INVALID_ROUTING', 'Choose a specific model from Free with paid routing off.');
  if (value.provider_scope !== undefined && (mode !== 'auto_paid' || !['venice','openai','both'].includes(value.provider_scope))) error(400, 'INVALID_ROUTING', 'Choose an explicitly approved provider scope.');
  if (!mode.startsWith('auto_') && !MODEL.test(model)) error(400, 'INVALID_ROUTING', 'Choose a model from the live catalogue.');
  if (value.scope_lock !== undefined && (mode !== 'auto_paid' || !value.provider_scope || value.budget_usd == null ||
      typeof value.scope_lock !== 'string' || !/^[a-f0-9]{64}$/.test(value.scope_lock)))
    error(400, 'INVALID_ROUTING', 'Review the automatic provider scope and set a limit for each run.');
  if (value.price_lock !== undefined && (mode !== 'fixed_paid' || /^(studio-compute|local)\//.test(model) ||
      typeof value.price_lock !== 'string' || !/^[a-f0-9]{64}$/.test(value.price_lock)))
    error(400, 'INVALID_ROUTING', 'A price review belongs to one selected hosted model.');
  if (mode === 'fixed_paid' || mode === 'auto_paid') {
    // Choosing a paid route authorizes provider credits. A missing/null budget
    // means no local dollar ceiling; historic explicit budgets remain supported.
    if (value.allow_paid !== true) error(400, 'PAID_CONSENT_REQUIRED', 'Choose a credit-funded model or automatic credit route.');
    const budget = value.budget_usd;
    if (budget != null && (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0.000001 || !Number.isFinite(budget * 1e6))) error(400, 'PAID_CONSENT_REQUIRED', 'An optional spending limit must be a positive finite dollar amount.');
    return { mode, ...(mode === 'fixed_paid' ? { model_id: model } : {}), ...(value.price_lock ? { price_lock: value.price_lock } : {}),
      ...(value.scope_lock ? { scope_lock: value.scope_lock } : {}), ...(value.provider_scope ? { provider_scope: value.provider_scope } : {}), ...reasoning, allow_paid: true, budget_usd: budget == null ? null : Number(budget.toFixed(6)) === budget ? budget : Math.floor(budget * 1e6) / 1e6 };
  }
  if (value.allow_paid === true || (value.budget_usd !== undefined && value.budget_usd !== 0)) error(400, 'INVALID_ROUTING', 'Free routing does not allow paid requests.');
  return { mode, ...(mode === 'fixed_free' ? { model_id: model } : {}), ...reasoning,
    ...(value.free_context === undefined ? {} : { free_context: value.free_context }), allow_paid: false, budget_usd: 0 };
}
function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const value = typeof headers.get === 'function' ? headers.get(name) : Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  return typeof value === 'string' && value.length <= 100 ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}
function rateLimitInfo(value, headers, now = Date.now()) {
  const header = name => headerValue(headers, name);
  const retryAfter = header('Retry-After');
  const validFuture = time => Number.isFinite(time) && time > now && time <= now + 7 * 86400000;
  let retryAt = /^\d+(?:\.\d+)?$/.test(retryAfter) ? now + Math.max(1, Number(retryAfter)) * 1000 : retryAfter ? Date.parse(retryAfter) : NaN;
  if (!validFuture(retryAt)) {
    const resets = ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens'].map(name => header(name)).filter(value => /^\d{12,16}$/.test(value)).map(Number).filter(validFuture);
    retryAt = resets.length ? Math.max(...resets) : now + 60000;
  }
  return { limit_source: 'venice_rate_limit', retry_at: new Date(retryAt).toISOString() };
}
function classifyUpstreamError(status, detail, { headers, now = Date.now() } = {}) {
  const raw = detail?.error !== undefined ? detail.error : detail;
  const value = typeof raw === 'string' ? { message: raw } : raw;
  // Upstream text may contain prompts or credentials. Inspect only a bounded
  // message for known categories; return fixed text and never retain raw fields.
  const message = typeof value?.message === 'string' ? value.message.slice(0, 4096).toLowerCase() : '';
  const type = typeof value?.metadata?.error_type === 'string' ? value.metadata.error_type.slice(0, 100) : typeof value?.error_type === 'string' ? value.error_type.slice(0, 100) : typeof value?.code === 'string' ? value.code.slice(0, 100) : '';
  const statusCode = [400, 401, 402, 403, 404, 408, 413, 422, 429, 503, 504].includes(status) ? status : 502;
  const fixed = (code, text, retryable = false) => ({ status: statusCode, code, message: text, retryable });
  if (status === 429 || type === 'rate_limit_exceeded') {
    const info = rateLimitInfo(value, headers, now);
    return { ...fixed('PROVIDER_RATE_LIMITED', 'Venice AI is rate limited. Your task is saved; wait until the retry time.', true), ...info };
  }
  if (status === 401 && /pro_only_model|paid plan|subscription|plan.restricted/.test(message + type.toLowerCase())) return fixed('PROVIDER_ACCESS', 'This Venice model requires a plan your account does not currently have. Choose another available model.');
  if ([400, 403, 404, 422].includes(status)) {
    if (/context.*(?:length|limit|exceed)|too many tokens/.test(message)) return fixed('CONTEXT_TOO_LARGE', 'The task context exceeds the selected model limit.');
    if (/privacy|model_privacy_restricted|end.to.end.encrypted|e2ee/.test(message + type.toLowerCase())) return fixed('PROVIDER_PRIVACY_POLICY', 'The Venice key or model privacy settings do not permit this request. Choose a compatible model or review the key settings.');
    if (/unsupported (?:request )?parameters?|parameters?.*(?:not supported|unsupported|not available)|does not support.*(?:tool|parameter)|tool.*(?:not supported|unsupported)|(?:required|requested) parameters?|parallel_tool_calls|tool_choice|(?:support|supports|supported) tool (?:use|calling)|require_parameters/.test(message)) return fixed('PROVIDER_PARAMETER_MISMATCH', 'The selected Venice model does not support the requested parameters or tool capability. Refresh the catalogue or choose another compatible model.');
    if (/model.*(?:not found|not available|offline)|unknown model|invalid model/.test(message)) return fixed('MODEL_UNAVAILABLE', 'The selected Venice model is unavailable. Refresh the catalogue or choose another compatible model.', true);
  }
  const typed = {
    context_length_exceeded: ['CONTEXT_TOO_LARGE', 'The task context exceeds the selected model limit.', false],
    string_too_long: ['CONTEXT_TOO_LARGE', 'A task message exceeds the selected provider limit.', false],
    max_tokens_exceeded: ['OUTPUT_LIMIT', 'The model reached its output limit. Saved partial text is available.', true],
    token_limit_exceeded: ['PROVIDER_CREDITS', 'Venice AI cannot serve this request under the account token or credit limits.', false],
    authentication: ['PROVIDER_AUTH', 'Venice AI did not accept the configured server key.', false],
    permission_denied: ['PROVIDER_ACCESS', 'The key or provider policy does not permit this request.', false],
    payment_required: ['PROVIDER_CREDITS', 'Venice AI needs available credits or a higher key spending limit for this request.', false],
    provider_overloaded: ['PROVIDER_UNAVAILABLE', 'The model provider is temporarily overloaded. Saved progress has been retained.', true],
    provider_unavailable: ['PROVIDER_UNAVAILABLE', 'The model provider is unavailable. Saved progress has been retained.', true],
    invalid_request: ['MODEL_REQUEST_REJECTED', 'The selected model could not process the supplied request parameters.', false],
    invalid_prompt: ['MODEL_REQUEST_REJECTED', 'The selected model could not process the task message format.', false],
    not_found: ['MODEL_UNAVAILABLE', 'The selected model or requested resource is unavailable. Refresh the catalogue.', true]
  };
  const map = {
    400: ['MODEL_REQUEST_REJECTED', 'The selected model could not process this task. Try a different compatible model.', false],
    401: ['PROVIDER_AUTH', 'Venice AI did not accept the configured server key. Check its validity and access.', false],
    402: ['PROVIDER_CREDITS', 'Venice AI needs available credits or a higher key spending limit for this request.', false],
    403: ['PROVIDER_ACCESS', 'The key or provider policy does not permit this request.', false],
    404: ['MODEL_UNAVAILABLE', 'The selected model is no longer available. Refresh the catalogue.', true],
    408: ['PROVIDER_TIMEOUT', 'The model timed out. Its saved progress is available.', true],
    413: ['CONTEXT_TOO_LARGE', 'The task context exceeds the selected model limit.', false],
    422: ['MODEL_REQUEST_REJECTED', 'Venice AI could not process the supplied request parameters.', false],
    504: ['PROVIDER_TIMEOUT', 'Venice AI timed out. Saved progress is available.', true]
  };
  const [code, text, retryable] = (Object.hasOwn(typed, type) ? typed[type] : null) || map[status] || ['PROVIDER_UNAVAILABLE', 'The model provider is unavailable. Saved progress has been retained.', true];
  return fixed(code, text, retryable);
}
function upstreamError(status, detail, options) {
  const failure = classifyUpstreamError(status, detail, options);
  throw Object.assign(new StudioError(failure.status, failure.code, failure.message, failure.retryable),
    failure.limit_source ? { limit_source: failure.limit_source, retry_at: failure.retry_at } : {});
}
async function responseError(response, { signal, errorTimeoutMs = 1500 } = {}) {
  let value = null, reader, timer, stop;
  try {
    if (signal?.aborted) return upstreamError(response.status, null, { headers: response.headers });
    reader = response.body?.getReader();
    if (reader) {
      const chunks = []; let bytes = 0;
      const stopped = new Promise((resolve, reject) => {
        stop = () => reject(new Error('Stopped error-body read'));
        signal?.addEventListener('abort', stop, { once: true });
        timer = setTimeout(stop, Math.max(1, Math.min(2000, errorTimeoutMs))); timer.unref?.();
      });
      for (;;) {
        const part = await Promise.race([reader.read(), stopped]); if (part.done) break;
        bytes += part.value.byteLength; if (bytes > 16384) throw new Error('Error body limit');
        chunks.push(Buffer.from(part.value));
      }
      value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
  } catch { /* Fixed status-based fallback; never expose malformed/raw bodies. */ }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); if (reader) void reader.cancel().catch(() => {}); }
  upstreamError(response.status, value, { headers: response.headers });
}
async function readJson(response, limit = 16777216) {
  if (!response.body?.getReader) error(502, 'PROVIDER_RESPONSE', 'Venice AI returned an unreadable response.', true);
  const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength;
      if (bytes > limit) error(502, 'PROVIDER_RESPONSE', 'The provider response exceeded its size limit.'); chunks.push(Buffer.from(value)); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { error(502, 'PROVIDER_RESPONSE', 'Venice AI returned invalid data.', true); }
  } finally { await reader.cancel().catch(() => {}); }
}
async function veniceCatalog(deps = {}, signal) {
  const key = apiKey(deps.env || process.env), controller = new AbortController();
  const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  const timer = setTimeout(abort, Math.max(1, Math.min(30000, deps.catalogTimeoutMs || 15000))); timer.unref?.();
  try {
    const response = await (deps.fetchImpl || fetch)(ORIGIN + '/api/v1/models?type=text', { method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    if (!response.ok) await responseError(response, { signal: controller.signal, errorTimeoutMs: deps.errorTimeoutMs });
    const value = await readJson(response);
    if (!Array.isArray(value?.data) || value.data.length > 10000) error(502, 'PROVIDER_RESPONSE', 'The Venice model catalogue is unavailable.', true);
    const rows = new Map();
    for (const row of value.data) {
      if (row?.type !== 'text' || typeof row.id !== 'string' || row.id.startsWith('openai/') || freeId(row.id)) continue;
      // Keep the ambiguity through the entire response, including further
      // duplicates and conflicting offline or incomplete entries.
      rows.set(row.id, rows.has(row.id) ? null : normalizeModel(row));
    }
    return [...rows.values()].filter(Boolean);
  } catch (caught) {
    if (caught?.studioSafe) throw caught;
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    error(502, controller.signal.aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE', 'Venice AI could not be reached. Try again later.', true);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
async function accountLimits(deps = {}, signal) {
  const key = apiKey(deps.env || process.env), controller = new AbortController();
  const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  const timer = setTimeout(abort, Math.max(1, Math.min(15000, deps.limitsTimeoutMs || 10000))); timer.unref?.();
  try {
    // Unlike the public model list, this read-only endpoint authenticates an
    // Inference Only key and reports whether that account can make requests.
    const response = await (deps.fetchImpl || fetch)(ORIGIN + '/api/v1/api_keys/rate_limits', { method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    if (!response.ok) await responseError(response, { signal: controller.signal, errorTimeoutMs: deps.errorTimeoutMs });
    const value = (await readJson(response, 1048576))?.data;
    if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.accessPermitted !== 'boolean') error(502, 'PROVIDER_AUTH', 'Venice AI could not verify the configured inference key.');
    const balance = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12 ? value : null;
    const reset = typeof value.nextEpochBegins === 'string' && value.nextEpochBegins.length < 50 ? Date.parse(value.nextEpochBegins) : NaN;
    const now = Date.now(), tiers = new Set(['anonymous', 'free', 'paid', 'default', 'partner', 'pro', 'plus', 'max', 'staked']);
    return { provider: PROVIDER_ID, access_permitted: value.accessPermitted,
      api_tier: tiers.has(value.apiTier?.id) ? value.apiTier.id : 'unknown', is_charged: typeof value.apiTier?.isCharged === 'boolean' ? value.apiTier.isCharged : null,
      balances: { usd: balance(value.balances?.USD), diem: balance(value.balances?.DIEM), bundled_credits: balance(value.balances?.BUNDLED_CREDITS) },
      next_reset_at: Number.isFinite(reset) && reset > now && reset <= now + 7 * 86400000 ? new Date(reset).toISOString() : null,
      checked_at: new Date(now).toISOString() };
  } catch (caught) {
    if (caught?.studioSafe) throw caught;
    if (signal?.aborted) error(499, 'STOPPED', 'The account check was stopped.');
    error(502, controller.signal.aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE', 'Venice AI account limits could not be checked. Try again later.', true);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
// Independent connection checks: one unavailable account never hides the other.
async function discoverProviders(deps = {}, signal) {
  const env = deps.env || process.env, openai = require('./studio-openai');
  const safe = caught => ({code:caught?.studioSafe?caught.code:'PROVIDER_UNAVAILABLE',message:caught?.studioSafe?caught.message:'The provider could not be reached.',retryable:caught?.retryable===true});
  const loadVenice = async () => {
    const configured=typeof env.VENICE_API_KEY==='string'&&Boolean(env.VENICE_API_KEY.trim());
    const status={id:'venice',name:'Venice AI',configured,connected:false};
    if(!configured)return {status,models:[]};
    // Catalogue visibility and inference permission are independent.
    // A valid catalogue remains useful in the picker even when the
    // account is out of credits or its inference permission is off.
    const [limitsResult,catalogResult]=await Promise.allSettled([
      accountLimits(deps,signal),veniceCatalog(deps,signal)
    ]);
    const models=catalogResult.status==='fulfilled'?catalogResult.value:[];
    status.catalog_verified=catalogResult.status==='fulfilled';
    status.inference_verified=limitsResult.status==='fulfilled';
    if(limitsResult.status==='fulfilled'){
      status.limits=limitsResult.value;
      if(!limitsResult.value.access_permitted)status.error={code:'PROVIDER_ACCESS',message:'Venice API credits or inference access are required to run these models.',retryable:false};
    }else status.error=safe(limitsResult.reason);
    if(catalogResult.status==='rejected'&&!status.error)status.error=safe(catalogResult.reason);
    status.connected=limitsResult.status==='fulfilled'&&limitsResult.value.access_permitted===true&&models.length>0;
    if(!status.connected&&!status.error)status.error={code:'MODEL_UNAVAILABLE',message:'No compatible Venice text models were returned.'};
    return {status,models};
  };
  const loadOpenAI = async () => {
    const status={id:'openai',name:'OpenAI',configured:Boolean(openai.key(env)),connected:false};
    if(!status.configured)return {status,models:[]};
    try{
      const models=await openai.catalog(deps,signal);status.connected=models.length>0;
      status.catalog_verified=true;status.inference_verified=false;
      if(!status.connected)status.error={code:'MODEL_UNAVAILABLE',message:'The OpenAI key is accepted, but none of the reviewed Studio models are available to this project.'};
      return {status,models};
    }catch(e){status.error=safe(e);return {status,models:[]};}
  };
  const rows=await Promise.all([loadVenice(),loadOpenAI()]);
  if(signal?.aborted)error(499,'STOPPED','The account check was stopped.');
  return {providers:rows.map(r=>r.status),models:rows.flatMap(r=>r.models)};
}
async function runnableVeniceCatalog(deps = {}, signal) {
  // Execution routing must verify inference independently from catalogue
  // visibility. This keeps denied/out-of-credit models out of automatic
  // and fixed routes while the picker can still explain their state.
  const [limits,models]=await Promise.all([accountLimits(deps,signal),veniceCatalog(deps,signal)]);
  if(!limits.access_permitted)error(403,'PROVIDER_ACCESS','Venice API credits or inference access are required to run these models.');
  if(!models.length)error(503,'MODEL_UNAVAILABLE','No compatible Venice text models were returned.');
  return models;
}
async function catalog(deps = {}, signal) {
  const env=deps.env||process.env, openai=require('./studio-openai'), scope=deps.catalogProvider, requireRunnable=deps.requireRunnable===true;
  if(scope==='free'){
    const id=deps.catalogModelId;
    if(!freeId(id))error(400,'INVALID_ROUTING','Choose a specific model from Free.');
    const pool = freeAuto.scope(id);
    if (pool) return require('./studio-free-catalog').list({ ...deps,
      freeDiscoveryTimeoutMs: deps.freeDiscoveryTimeoutMs || 2200 }, signal, pool);
    const model=await require('./studio-free-catalog').modelForRun(id,deps,signal);
    if(!eligibleFreeModel(model,id))error(503,'MODEL_UNAVAILABLE','This Free model is unavailable.');
    return [model];
  }
  if(scope==='openai')return openai.catalog(deps,signal);
  // A Venice-only catalogue can remain visibility-first for the picker and
  // diagnostics. Execution opts into the independent account-access check.
  if(scope==='venice'||!openai.key(env))return requireRunnable?runnableVeniceCatalog(deps,signal):veniceCatalog(deps,signal);
  // In a dual-provider installation this function is the routing catalogue.
  // Broad picker visibility comes from discoverProviders(), which intentionally
  // retains unavailable rows and their provider status.
  const found=await discoverProviders(deps,signal), wanted=new Set(scope==='both'||!scope?['venice','openai']:[scope]);
  const connected=new Set(found.providers.filter(item=>item.connected&&wanted.has(item.id)).map(item=>item.id));
  const models=found.models.filter(model=>connected.has(model.provider==='openai'?'openai':'venice'));
  if(!models.length){const failure=found.providers.find(item=>wanted.has(item.id)&&item.configured&&item.error)?.error;error(503,failure?.code||'MODEL_UNAVAILABLE',failure?.message||'No configured model provider is available.',failure?.retryable);}
  return models;
}
function supports(model, requirements = {}) {
  // This adapter consumes a text completion stream. Media inputs do not
  // imply support for media output, even on fixed or free routes.
  const outputs = model.architecture?.output_modalities;
  return (requirements.output_modality === undefined || requirements.output_modality === 'text') &&
    Array.isArray(outputs) && outputs.length > 0 && outputs.every(value => value === 'text') &&
    registry.compatible(registry.hosted({provider:PROVIDER_ID,...model}),{
      output:'text',inputs:['image','audio','file'].filter(k=>requirements[k]),
      tools:!!requirements.tools,structured_output:!!requirements.structured_output,
      // Historic providers with an unreported context window use their own request limit.
      tokens:model.context_length?requirements.context_tokens:undefined
    });
}
function selectRoute({ models, routing = {}, requirements = {}, task = '', failedModels, preferredId, observations = {}, inputBounds, remainingUsd }) {
  const tokenLimit = model => freeAuto.outputCap(model, requirements);
  const policy = normalizeRouting(routing), scope = freeAuto.scope(policy.model_id);
  const identities = new Map();
  for (const row of models) if (row) identities.set(row.id, (identities.get(row.id) || 0) + 1);
  const candidates = models.filter(row => {
    if (!row || identities.get(row.id) !== 1) return false;
    if ((scope || policy.mode.startsWith('auto_')) && Object.hasOwn(observations, row.id) &&
        Date.parse(observations[row.id]?.cooldown_until) > Date.now()) return false;
    if (scope && !freeAuto.eligible(row, scope)) return false;
    // Allow only known namespaces. A free quote does not give another
    // provider permission to receive this prompt.
    if (freeCatalogRow(row)) {
      if (policy.mode !== 'fixed_free' || !eligibleFreeModel(row, scope ? row.id : policy.model_id)) return false;
    } else {
      const source = row.provider ?? PROVIDER_ID;
      if (typeof row.id !== 'string' || ![PROVIDER_ID, 'openai'].includes(source)) return false;
      if (row.id.startsWith('openai/') && source !== 'openai') return false;
      // The shared auto router also serves trusted catalogues with bare
      // provider IDs. Only explicit provider scope can select those records.
      if (source === 'openai' && !row.id.startsWith('openai/') && policy.mode !== 'auto_paid') return false;
      if (policy.mode === 'auto_free' && source !== PROVIDER_ID) return false;
      if (policy.mode === 'auto_paid' && policy.provider_scope !== 'both' && source !== (policy.provider_scope || PROVIDER_ID)) return false;
      if (row.free && [row.pricing, row.pricing_bounds || {}].some(rates => !rates ||
          Object.values(rates).some(rate => validPrice(rate) !== 0))) return false;
    }
    // The caller can include a provisional output allowance in its total.
    // Replace that portion alone with the actual cap sent to this model.
    // Keep every input message, tool, media reservation and system instruction.
    const { output_tokens: reserved, context_tokens: total } = requirements;
    if (reserved !== undefined) {
      if (!Number.isSafeInteger(reserved) || reserved < 0 || !Number.isSafeInteger(total) || total < reserved) return false;
      return supports(row, { ...requirements, context_tokens: total - reserved + tokenLimit(row) });
    }
    return supports(row, requirements);
  });
  if (scope) {
    const [row] = freeAuto.rank(candidates, { scope, task, requirements, failedModels, preferredId });
    if (!row) error(503, 'FREE_AUTO_EXHAUSTED', 'No compatible Free Auto model is available in this pool. Try again later or choose another free model.');
    // Resolve to a concrete zero-budget policy before reserving or contacting
    // anything. The stored conversation choice remains the Auto pool.
    const route = selectRoute({ models: [row], routing: { mode: 'fixed_free', model_id: row.id }, requirements });
    route.reason = (failedModels?.length ? 'Free Auto switched to ' : 'Free Auto selected ') + row.name + ' · ' + row.provider_name + '.';
    return route;
  }
  const bounded = model => !model.dynamic && validPrice(model.pricing?.prompt) !== null && validPrice(model.pricing?.completion) !== null && Object.values(model.pricing_bounds || model.pricing).every(value => validPrice(value) !== null);
  let selected;
  if (!policy.mode.startsWith('auto_')) {
    selected = candidates.find(row => row.id === policy.model_id);
    if (!selected) {
      // Diagnose context failures without mislabeling missing keys or other
      // capabilities as quota problems. A fixed model is never switched.
      const row = models.find(candidate => candidate?.id === policy.model_id);
      const { context_tokens: total, output_tokens: reserved } = requirements;
      if (requirements.compact_output === true && policy.mode === 'fixed_free' && identities.get(policy.model_id) === 1 &&
          freeAuto.eligible(row) && supports(row, { ...requirements, context_tokens: undefined }) &&
          Number.isSafeInteger(total) && Number.isSafeInteger(reserved) && reserved >= 0 &&
          total >= reserved && total - reserved + tokenLimit(row) > row.context_length)
        error(400, 'CONTEXT_TOO_LARGE', 'This Work request needs an estimated ' + (total - reserved) +
          ' input tokens plus at least ' + tokenLimit(row) + ' output tokens; the selected free model permits ' +
          row.context_length + ' total. Choose a larger-context free model or a Free Auto pool that you approve. No provider switch was made.');
      if (!row) error(400, 'MODEL_UNAVAILABLE', 'The chosen model is no longer in the live catalogue, or your provider key cannot use it. Choose another model.');
      if (requirements.tools && Array.isArray(row.supported_parameters) && !row.supported_parameters.includes('tools'))
        error(400, 'MODEL_UNAVAILABLE', 'The chosen model cannot use tools, which Work tasks need. Choose another model or switch to Chat.');
      if (['image', 'audio', 'file'].some(kind => requirements[kind]) && supports(row, { ...requirements, image: false, audio: false, file: false }))
        error(400, 'MODEL_UNAVAILABLE', 'The chosen model cannot read the attachments in this conversation. Choose a model that accepts them.');
      if (row.context_length && Number.isSafeInteger(total) && supports(row, { ...requirements, context_tokens: undefined }))
        error(400, 'MODEL_UNAVAILABLE', 'This conversation is too long for the chosen model (about ' + total.toLocaleString('en-US') + ' tokens; it accepts ' + row.context_length.toLocaleString('en-US') + '). Choose a larger-context model or start a new conversation.');
      error(400, 'MODEL_UNAVAILABLE', 'The chosen model is unavailable or does not support this task.');
    }
    if (!bounded(selected)) error(400, 'UNBOUNDED_MODEL', 'Choose a Venice model with fully published pricing for a bounded task.');
    if (policy.mode === 'fixed_free' && !selected.free) error(403, 'PAID_MODEL_BLOCKED', 'This model uses Venice credits. Choose a verified free model or explicitly approve credit use.');
  } else {
    const reasoning = /\b(plan|strategy|reason|compare|analy[sz]e?|analysis|debug|code|research|calculate)\b/i.test(task);
    const coding = /\b(code|debug|program|software|typescript|javascript|python|sql)\b/i.test(task);
    const score = model => (reasoning && model.supported_parameters.includes('reasoning') ? 4 : 0) + (coding && model.optimized_for_code ? 4 : 0) + Math.min(3, Math.log2(Math.max(1, (model.context_length || 8192) / 8192)));
    const measured = row => {
      const stats = Object.hasOwn(observations, row.id) ? observations[row.id] : null;
      if (!stats || !(stats.successes + stats.failures >= 3)) return 0;
      return stats.successes / (stats.successes + stats.failures) - 0.5 - Math.min(0.4, (stats.mean_ms || 0)/300000);
    };
    const estimates = new Map();
    const estimated = model => {
      if (estimates.has(model)) return estimates.get(model);
      let amount = 0;
      if (!model.free) {
        if (inputBounds) {
          try {
            amount = estimateFromBounds({ model, policy, provider: model.provider || PROVIDER_ID, max_tokens: tokenLimit(model) }, inputBounds);
          } catch (e) {
            if (e.code !== 'UNBOUNDED_MODEL') throw e;
            amount = Infinity;
          }
        } else {
          const rates = model.pricing_bounds || model.pricing;
          amount = (requirements.context_tokens || 8192) * Math.max(rates.prompt, rates.input_cache_read || 0, rates.input_cache_write || 0) +
            tokenLimit(model) * Math.max(rates.completion, rates.internal_reasoning || 0) + Number(rates.request || 0);
        }
      }
      estimates.set(model, amount);
      return amount;
    };
    const available = Math.min(policy.budget_usd ?? Infinity, remainingUsd ?? Infinity);
    selected = candidates.filter(row => bounded(row) &&
      (policy.mode === 'auto_free' ? row.free : Number.isFinite(estimated(row)) && estimated(row) <= available)).sort((a, b) =>
      score(b) - score(a) || measured(b) - measured(a) || estimated(a) - estimated(b) || a.id.localeCompare(b.id))[0];
    if (!selected) {
      if (policy.mode === 'auto_free') error(503, 'FREE_CAPACITY_UNAVAILABLE', 'No verified zero-price Venice model supports this task. Choose a credit-funded model or automatic credit route to continue.', true);
      if (policy.budget_usd === null) error(503, 'MODEL_UNAVAILABLE', 'No compatible priced model is available from your selected provider.', true);
      error(409, 'BUDGET_EXCEEDED', 'No compatible model from your approved provider scope fits the credit budget. Choose another model or adjust the budget.');
    }
  }
  if (policy.reasoning_effort && !selected.reasoning_effort_options?.includes(policy.reasoning_effort)) error(400, 'PROVIDER_PARAMETER_MISMATCH', 'This model does not support the selected reasoning level. Choose an available level or turn Think harder off.');
  return { provider: selected.provider || PROVIDER_ID, model_id: selected.id, model: selected, cost_kind: selected.free ? 'free' : 'paid', policy,
    reason: policy.mode === 'auto_free' ? 'Selected a verified free Venice model for the required capabilities and context.' : policy.mode === 'auto_paid' ? 'Selected a compatible ' + (selected.provider === 'openai' ? 'OpenAI' : 'Venice') + (policy.budget_usd === null ? ' model using provider credits.' : ' model within your approved credit budget.') : 'Selected by you.',
    max_tokens: tokenLimit(selected) };
}
// Calculate request sizes once. Routing only needs these counts, never
// another copy of the prompt or tool arguments for each candidate.
function costInputBounds(messages, tools = []) {
  const parts = messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
  return { multimedia: parts.some(part => part.type !== 'text'), images: parts.filter(part => part.type === 'image_url').length,
    bytes: Buffer.byteLength(JSON.stringify(messages) + JSON.stringify(tools)), count: messages.length };
}
function estimateCost(route, messages, tools = []) {
  if (route.cost_kind === 'free') return 0;
  return estimateFromBounds(route, costInputBounds(messages, tools));
}
// A reservation should resemble the likely charge: provider tokenizers average
// about four bytes per token, so two bytes per token is already cautious. The
// byte-for-byte ceiling remains the test for an impossible provider charge.
function costCeiling(route, messages, tools = []) {
  if (route.cost_kind === 'free') return 0;
  return estimateFromBounds(route, costInputBounds(messages, tools), true);
}
function estimateFromBounds(route, { multimedia, images, bytes, count }, ceiling = false) {
  const model = route.model, rates = model.pricing_bounds || model.pricing;
  if (!route.policy.allow_paid) error(403, 'PAID_MODEL_BLOCKED', 'Paid model use was not enabled for this task.');
  const tokens = ceiling ? (route.provider === 'openai' ? 2 : 1) * bytes : Math.ceil(bytes / 2);
  const input = multimedia ? model.context_length : route.provider === 'openai' ?
    Math.min(model.context_length, tokens + count * 64 + 8192) : tokens + count * 32 + 1024;
  if (!Number.isSafeInteger(input) || input < 1) error(400, 'UNBOUNDED_MODEL', 'This input cannot be priced safely for the selected model.');
  const unsupported = Object.entries(rates).some(([name, value]) => !['prompt', 'completion', 'request', 'image', 'input_cache_read', 'input_cache_write', 'internal_reasoning'].includes(name) && value !== 0);
  if (unsupported || Object.values(rates).some(value => value === null)) error(400, 'UNBOUNDED_MODEL', 'This model has additional pricing that Studio cannot bound yet.');
  const promptRate = Math.max(rates.prompt, rates.input_cache_read || 0, rates.input_cache_write || 0);
  const outputRate = Math.max(rates.completion, rates.internal_reasoning || 0);
  const total = input * promptRate + route.max_tokens * outputRate + Number(rates.request || 0) + images * (rates.image || 0);
  return Math.ceil(total * 1e6) / 1e6;
}

function estimateContextTokens(messages, tools = [], outputTokens = 8192) {
  let bytes = Buffer.byteLength(JSON.stringify(tools)), media = 0;
  for (const message of messages) {
    bytes += 64;
    if (typeof message.content === 'string') bytes += Buffer.byteLength(message.content);
    else if (Array.isArray(message.content)) for (const part of message.content) {
      if (part.type === 'text') bytes += Buffer.byteLength(part.text || '');
      else if (part.type === 'image_url') media += part.image_url?.detail === 'low' ? 256 : 8192;
      else if (part.type === 'input_audio') media += 16000;
      else if (part.type === 'file') media += 32000;
    }
    if (message.tool_calls) bytes += Buffer.byteLength(JSON.stringify(message.tool_calls));
  }
  return Math.ceil(bytes / 2) + media + outputTokens;
}
function usage(value, cost) {
  const result = {};
  for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens']) if (Number.isSafeInteger(value?.[field]) && value[field] >= 0) result[field] = value[field];
  const cached = value?.prompt_tokens_details?.cached_tokens;
  if (Number.isSafeInteger(cached) && cached >= 0) result.cached_tokens = cached;
  // Venice splits actual spend by billing currency. Both DIEM and bundled/USD
  // credits have dollar-equivalent purchasing power; omitted costs stay unknown.
  if (cost && typeof cost === 'object' && !Array.isArray(cost) && [Object.prototype, null].includes(Object.getPrototypeOf(cost)) &&
    Object.keys(cost).every(key => ['usd', 'diem'].includes(key)) && ['usd', 'diem'].every(key => typeof cost[key] === 'number' && Number.isFinite(cost[key]) && cost[key] >= 0) && cost.usd + cost.diem <= 1e6) result.cost = cost.usd + cost.diem;
  return result;
}
const CONTINUATION_FIELDS = ['reasoning_content', 'reasoning_details', 'thought_signature', 'extra_content'];
const DETAIL_FIELDS = new Set(['type', 'data', 'format', 'id', 'index', 'text', 'summary', 'signature']);
const DETAIL_FRAGMENTS = new Set(['text', 'summary']);
const continuationObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function invalidContinuation() { error(502, 'INVALID_CONTINUATION', 'The saved private notes of this model can no longer be sent back to it.'); }
function atomicContinuation(target, key, value) {
  if (value !== null && typeof value !== 'string') invalidContinuation();
  // Null is a streaming placeholder. Signed strings are opaque complete values.
  if (value === null) { if (!Object.hasOwn(target, key)) target[key] = null; return; }
  if (Object.hasOwn(target, key) && target[key] !== null && target[key] !== value) invalidContinuation();
  target[key] = value;
}
function mergeContinuation(target, source, { stream = false, reasoningContent = true } = {}) {
  if (reasoningContent && Object.hasOwn(source, 'reasoning_content') && source.reasoning_content !== null) {
    if (typeof source.reasoning_content !== 'string') invalidContinuation();
    target.reasoning_content = stream ? (target.reasoning_content || '') + source.reasoning_content : source.reasoning_content;
  }
  if (Object.hasOwn(source, 'thought_signature')) atomicContinuation(target, 'thought_signature', source.thought_signature);
  if (Object.hasOwn(source, 'extra_content') && source.extra_content !== null) {
    if (!continuationObject(source.extra_content)) invalidContinuation();
    const google = source.extra_content.google;
    if (google !== undefined && google !== null) {
      if (!continuationObject(google)) invalidContinuation();
      if (Object.hasOwn(google, 'thought_signature')) {
        target.extra_content ||= { google: {} };
        atomicContinuation(target.extra_content.google, 'thought_signature', google.thought_signature);
      }
    }
  }
  const direct = target.thought_signature, nested = target.extra_content?.google?.thought_signature;
  if (typeof direct === 'string' && typeof nested === 'string' && direct !== nested) invalidContinuation();
  mergeReasoningDetails(target, source, stream);
}
function mergeReasoningDetails(target, source, stream) {
  if (!Object.hasOwn(source, 'reasoning_details') || source.reasoning_details === null) return;
  if (!Array.isArray(source.reasoning_details)) invalidContinuation();
  if (source.reasoning_details.length > 64) error(409, 'OUTPUT_LIMIT', 'The model continuation exceeded its size limit.');
  target.reasoning_details ||= [];
  for (const detail of source.reasoning_details) {
    if (!continuationObject(detail) || !Object.keys(detail).length || Object.keys(detail).some(key => !DETAIL_FIELDS.has(key))) invalidContinuation();
    const incoming = {};
    for (const [key, value] of Object.entries(detail)) {
      // Gateways send null for a field that has no value yet.
      if (value === null) continue;
      if (key === 'index' ? !Number.isSafeInteger(value) || value < 0 : typeof value !== 'string') invalidContinuation();
      if (key === 'type' && !value) invalidContinuation();
      incoming[key] = value;
    }
    if (!Object.keys(incoming).length) continue;
    const indexed = Object.hasOwn(incoming, 'index') ? target.reasoning_details.find(row => row.index === incoming.index) : undefined;
    const identified = incoming.id ? target.reasoning_details.find(row => row.id === incoming.id) : undefined;
    if (indexed && identified && indexed !== identified) invalidContinuation();
    const previous = indexed || identified;
    if (previous) {
      // Readable reasoning arrives in fragments under one index. Signatures and
      // encrypted data are opaque: merge only identical or complementary values.
      for (const [key, value] of Object.entries(incoming)) {
        if (stream && DETAIL_FRAGMENTS.has(key) && Object.hasOwn(previous, key)) { previous[key] += value; continue; }
        if (Object.hasOwn(previous, key) && previous[key] !== value) invalidContinuation();
        previous[key] = value;
      }
    } else {
      if (!Object.hasOwn(incoming, 'index') && !incoming.id && !incoming.type) invalidContinuation();
      target.reasoning_details.push(incoming);
    }
  }
}
function checkContinuations(message, calls = [], complete = false) {
  let bytes = 0, entries = 0;
  for (const source of [message, ...calls]) {
    const metadata = Object.fromEntries(CONTINUATION_FIELDS.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]));
    if (Object.keys(metadata).length) bytes += Buffer.byteLength(JSON.stringify(metadata));
    entries += source.reasoning_details?.length || 0;
    if (complete && source.reasoning_details?.some(detail => typeof detail.type !== 'string' || !detail.type)) invalidContinuation();
  }
  if (bytes > 131072 || entries > 64) error(409, 'OUTPUT_LIMIT', 'The model continuation exceeded its size limit.');
}
async function consumeTurn(response, { signal, onEvent = async () => {}, costForChunk, errorForChunk, keepContinuation = true } = {}) {
  if (!response.body?.getReader || !/text\/event-stream/i.test(response.headers?.get('content-type') || '')) error(502, 'PROVIDER_RESPONSE', 'The model did not return a valid stream.');
  const reader = response.body.getReader(), decoder = new TextDecoder('utf8', { fatal: true });
  let buffer = '', data = [], received = 0, doneMarker = false, finishReason = null, content = '', contentBytes = 0, totals = {}, generationId = null, actualModel = null;
  const calls = new Map(), aliases = new Map(), continuation = {};
  // Private continuation data only helps the same model pick up its own line of
  // thought. When a reply carries data that cannot be kept exactly as it was
  // sent, all of it is left out of that reply. Nothing altered ever goes back
  // to the model, and a finished answer that was paid for is not thrown away.
  let keeping = keepContinuation, omitted = null;
  const keep = action => {
    if (!keeping) return;
    try { action(); } catch (caught) {
      if (!['INVALID_CONTINUATION', 'OUTPUT_LIMIT'].includes(caught?.code)) throw caught;
      keeping = false; omitted = caught.code;
      for (const row of [continuation, ...calls.values()]) for (const field of CONTINUATION_FIELDS) delete row[field];
    }
  };
  const finished = call => { try { return Boolean(JSON.parse(call.function.arguments)); } catch { return false; } };
  // Some models omit the call index or reuse one index for several complete
  // calls. Give each call its own slot, keyed by the identifier they do send.
  function slot(call) {
    if (call.index !== undefined && call.index !== null && (!Number.isSafeInteger(call.index) || call.index < 0)) error(502, 'INVALID_TOOL_CALL', 'The model returned an invalid tool request.');
    const known = call.id ? [...calls].find(([, row]) => row.id === call.id) : null;
    if (known) return known[0];
    const last = calls.size ? Math.max(...calls.keys()) : -1;
    if (!Number.isSafeInteger(call.index)) return call.id || last < 0 ? last + 1 : last;
    const index = aliases.get(call.index) ?? call.index, previous = calls.get(index);
    if (previous?.id && call.id && finished(previous)) { aliases.set(call.index, last + 1); return last + 1; }
    return index;
  }
  async function dispatch() {
    if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    if (!data.length) return;
    const raw = data.join('\n').trim(); data = [];
    if (raw === '[DONE]') { doneMarker = true; return; }
    let value; try { value = JSON.parse(raw); } catch { error(502, 'PROVIDER_RESPONSE', 'The model returned an invalid stream.'); }
    const choice = value.choices?.[0];
    const upstreamFailure = value.error || choice?.error;
    if (upstreamFailure || choice?.finish_reason === 'error') {
      if (errorForChunk) throw errorForChunk(upstreamFailure, response.headers);
      upstreamError(Number(upstreamFailure?.code) || 502, upstreamFailure, { headers: response.headers });
    }
    if (typeof value.id === 'string') generationId = safeText(value.id, 200);
    if (typeof value.model === 'string' && MODEL.test(value.model)) actualModel = value.model;
    if (value.usage || value.cost) totals = { ...totals, ...usage(value.usage, costForChunk ? undefined : value.cost) };
    if (costForChunk) {
      const amount = costForChunk(value);
      if (Number.isFinite(amount) && amount >= 0) totals.cost = Math.max(totals.cost || 0, amount);
    }
    if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason;
    const delta = choice?.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      const text = delta.content.replace(/\u0000/g, '\ufffd');
      if (contentBytes + Buffer.byteLength(text) > 64000) {
        let kept = '', remaining = 64000 - contentBytes;
        for (const character of text) { const size = Buffer.byteLength(character); if (size > remaining) break; kept += character; remaining -= size; }
        if (kept) { content += kept; await onEvent({ type: 'text_delta', text: kept }); }
        error(409, 'OUTPUT_LIMIT', 'The response reached its size limit. Saved partial text is available.', true);
      }
      content += text; contentBytes += Buffer.byteLength(text); await onEvent({ type: 'text_delta', text });
      if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
    }
    keep(() => mergeContinuation(continuation, delta, { stream: true }));
    if (Array.isArray(delta.tool_calls)) for (const call of delta.tool_calls) {
      const index = slot(call);
      // One turn runs at most 16 calls. The model sees which ones ran and can
      // request the rest next, which is better than discarding all its work.
      if (index >= 16) continue;
      const previous = calls.get(index) || { id: '', type: 'function', function: { name: '', arguments: '' } };
      if (call.type && call.type !== 'function') error(502, 'INVALID_TOOL_CALL', 'The model requested an unsupported tool type.');
      if (call.id) { if (previous.id && previous.id !== call.id) error(502, 'INVALID_TOOL_CALL', 'The model changed a tool request identifier.'); previous.id = safeText(call.id, 200); }
      if (call.function?.name && previous.function.name !== call.function.name) previous.function.name += call.function.name;
      if (typeof call.function?.arguments === 'string') previous.function.arguments += call.function.arguments;
      if (Buffer.byteLength(previous.function.arguments) > 32768 || previous.function.name.length > 64) error(502, 'INVALID_TOOL_CALL', 'The tool request exceeded its size limit.');
      calls.set(index, previous);
      keep(() => mergeContinuation(previous, call, { stream: true, reasoningContent: false }));
    }
    keep(() => checkContinuations(continuation, [...calls.values()]));
  }
  async function line(text) {
    if (text.endsWith('\r')) text = text.slice(0, -1);
    if (!text) return dispatch(); if (text.startsWith(':')) return;
    if (text.startsWith('data:')) { data.push(text.slice(5).replace(/^ /, '')); if (data.reduce((sum, row) => sum + row.length, 0) > 1048576) error(502, 'PROVIDER_RESPONSE', 'The provider stream event was too large.'); }
  }
  const abort = () => { reader.cancel().catch(() => {}); }; signal?.addEventListener('abort', abort, { once: true });
  try {
    while (!doneMarker) {
      if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
      const { done, value } = await reader.read(); if (signal?.aborted) error(499, 'STOPPED', 'The task was stopped.');
      if (done) { buffer += decoder.decode(); if (buffer) await line(buffer); await dispatch(); break; }
      received += value.byteLength; if (received > 4194304) error(502, 'PROVIDER_RESPONSE', 'The provider stream exceeded its size limit.');
      buffer += decoder.decode(value, { stream: true }); let index;
      while (!doneMarker && (index = buffer.indexOf('\n')) >= 0) { await line(buffer.slice(0, index)); buffer = buffer.slice(index + 1); }
      if (buffer.length > 1048576) error(502, 'PROVIDER_RESPONSE', 'The provider stream event was too large.');
    }
    if (!doneMarker) error(502, 'STREAM_INTERRUPTED', 'The model disconnected before completing its response.', true);
    if (finishReason === 'length') error(409, 'OUTPUT_LIMIT', 'The model reached its output limit. Saved partial text is available.', true);
    if (finishReason === 'content_filter') error(400, 'RESPONSE_FILTERED', 'The provider did not complete this response under its content policy.');
    const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call), ids = new Set();
    for (const [position, call] of toolCalls.entries()) {
      if (!call.id && call.function.name) call.id = 'call_' + (generationId || 'turn').replace(/[^A-Za-z0-9_-]/g, '').slice(-40) + '_' + position;
      if (!call.function.arguments.trim()) call.function.arguments = '{}';
      if (!call.id || ids.has(call.id) || !TOOL_NAME.test(call.function.name)) error(502, 'INVALID_TOOL_CALL', 'The model returned an invalid tool request.');
      ids.add(call.id); try { const args = JSON.parse(call.function.arguments); if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(); } catch { error(502, 'INVALID_TOOL_CALL', 'The model returned incomplete tool arguments.'); }
    }
    keep(() => checkContinuations(continuation, toolCalls, true));
    if (!toolCalls.length && !content.trim()) error(502, 'EMPTY_RESPONSE', 'The model returned no answer or tool request.');
    return { assistant: { role: 'assistant', provider: PROVIDER_ID, ...(actualModel ? { model: actualModel } : {}), content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}), ...continuation },
      usage: totals, generation_id: generationId, actual_model: actualModel, finish_reason: finishReason, ...(omitted ? { continuation_omitted: omitted } : {}) };
  } catch (caught) { caught.partial_text = content; caught.usage = totals; caught.generation_id = generationId; throw caught; }
  finally { signal?.removeEventListener('abort', abort); await reader.cancel().catch(() => {}); }
}
function wireMessages(messages, targetModelId, { keepContinuation = true } = {}) {
  if (!Array.isArray(messages)) error(400, 'INVALID_MESSAGES', 'The conversation message format is invalid.');
  const cleaned = messages.map(message => {
    if (!message || !['system', 'user', 'assistant', 'tool'].includes(message.role)) error(400, 'INVALID_MESSAGES', 'The conversation contains an unsupported message role.');
    const clean = { role: message.role, content: typeof message.content === 'string' ? message.content : null };
    if (Array.isArray(message.content)) clean.content = message.content.map(part => {
      if (part?.type === 'text' && typeof part.text === 'string') return { type: 'text', text: part.text };
      if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') return { type: 'image_url', image_url: { url: part.image_url.url, ...(['auto', 'low', 'high'].includes(part.image_url.detail) ? { detail: part.image_url.detail } : {}) } };
      if (part?.type === 'input_audio' && typeof part.input_audio?.data === 'string' && typeof part.input_audio?.format === 'string') return { type: 'input_audio', input_audio: { data: part.input_audio.data, format: part.input_audio.format } };
      error(400, 'PROVIDER_PARAMETER_MISMATCH', 'This attachment format must be extracted before sending it to Venice AI.');
    });
    if (typeof message.name === 'string' && TOOL_NAME.test(message.name)) clean.name = message.name;
    if (message.role === 'tool' && typeof message.tool_call_id === 'string') clean.tool_call_id = message.tool_call_id;
    // Continuations belong to the exact native model that produced them. An old
    // provider or a new model can read the visible transcript and tool results,
    // but receives no foreign signed or private continuation metadata.
    const native = keepContinuation && message.role === 'assistant' && message.provider === PROVIDER_ID &&
      typeof targetModelId === 'string' && MODEL.test(targetModelId) && message.model === targetModelId;
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) clean.tool_calls = message.tool_calls.map(call => {
      const value = { id: call.id, type: 'function', function: { name: call.function?.name, arguments: call.function?.arguments } };
      if (native) mergeContinuation(value, call, { reasoningContent: false });
      return value;
    });
    if (native) { mergeContinuation(clean, message); checkContinuations(clean, clean.tool_calls || [], true); }
    return clean;
  });
  // A stopped historical run can contain an unfinished tool batch. Only send
  // complete call/result pairs to the new provider. This changes the wire copy,
  // never the saved transcript, and cannot repeat or invent a tool action.
  const result = [];
  for (let index = 0; index < cleaned.length; index++) {
    const message = cleaned[index];
    if (message.role === 'tool') continue;
    if (message.role !== 'assistant' || !message.tool_calls?.length) { result.push(message); continue; }
    let end = index + 1;
    while (end < cleaned.length && cleaned[end].role === 'tool') end++;
    const replies = cleaned.slice(index + 1, end), callCounts = new Map(), replyCounts = new Map();
    for (const call of message.tool_calls) callCounts.set(call.id, (callCounts.get(call.id) || 0) + 1);
    for (const reply of replies) replyCounts.set(reply.tool_call_id, (replyCounts.get(reply.tool_call_id) || 0) + 1);
    const completed = message.tool_calls.filter(call => typeof call.id === 'string' && call.id &&
      callCounts.get(call.id) === 1 && replyCounts.get(call.id) === 1 && TOOL_NAME.test(call.function?.name || '') && typeof call.function?.arguments === 'string');
    const ids = new Set(completed.map(call => call.id));
    if (completed.length) result.push({ ...message, tool_calls: completed });
    else if (typeof message.content === 'string' ? message.content.trim() : message.content?.length) {
      const { tool_calls, ...text } = message; result.push(text);
    }
    result.push(...replies.filter(reply => ids.has(reply.tool_call_id)));
    index = end - 1;
  }
  return result;
}
function requestBody({ route, messages, tools = [], cacheKey }) {
  if (route.cost_kind !== 'free' && !route.policy.allow_paid) error(403, 'PAID_MODEL_BLOCKED', 'Paid model use was not enabled.');
  // Text-only models cannot consume historical structured tool turns. Keep
  // their actual final assistant replies and current labeled source evidence;
  // do not send function calls or unmatched tool messages to those providers.
  const plain = Array.isArray(route.model?.supported_parameters) && !route.model.supported_parameters.includes('tools');
  const source = plain ? messages.filter(m=>m.role!=='tool').map(m=>{
    if(m.role!=='assistant'||!m.tool_calls)return m;
    return {role:'assistant',content:m.content};
  }).filter(m=>m.role!=='assistant'||m.content) : messages;
  const payload = { model: route.model_id, messages: wireMessages(source, route.model_id, { keepContinuation: !route.plain_continuation }), stream: true, stream_options: { include_usage: true }, max_completion_tokens: route.max_tokens,
    venice_parameters: { ...VENICE_PARAMETERS } };
  // An opaque hint that sends one conversation to the same warm prompt cache.
  if (typeof cacheKey === 'string' && /^[a-f0-9]{16,64}$/.test(cacheKey)) payload.prompt_cache_key = cacheKey;
  if (route.policy.reasoning_effort) {
    if (!REASONING_EFFORTS.includes(route.policy.reasoning_effort) || !route.model.reasoning_effort_options?.includes(route.policy.reasoning_effort)) error(400, 'PROVIDER_PARAMETER_MISMATCH', 'This model does not support the selected reasoning level.');
    payload.reasoning_effort = route.policy.reasoning_effort;
  }
  if (tools.length) {
    if (!route.model.supported_parameters.includes('tools')) error(400, 'PROVIDER_PARAMETER_MISMATCH', 'The selected model does not advertise tool support. Choose a compatible model.');
    payload.tools = tools;
    if (route.model.supported_parameters.includes('tool_choice')) payload.tool_choice = 'auto';
    if (route.model.supported_parameters.includes('parallel_tool_calls')) payload.parallel_tool_calls = true;
  }
  return payload;
}
async function streamTurn({ route, messages, tools = [], signal, onEvent, cacheKey }, deps = {}) {
  if (route.provider === 'free' || freeId(route.model_id) || freeCatalogRow(route.model)) return require('./studio-free').streamTurn({ route, messages, tools, signal, onEvent }, deps);
  if (route.provider === 'openai') return require('./studio-openai').streamTurn({ route, messages, tools, signal, onEvent }, deps);
  // A failed network request may already have been billed. Never auto-retry it.
  const key = apiKey(deps.env || process.env), payload = requestBody({ route, messages, tools, cacheKey });
  try {
    const response = await (deps.fetchImpl || fetch)(ORIGIN + '/api/v1/chat/completions', { method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(payload) });
    if (!response.ok) await responseError(response, { signal, errorTimeoutMs: deps.errorTimeoutMs });
    const result = await consumeTurn(response, { signal, onEvent, keepContinuation: !route.plain_continuation });
    // Persist the selected public catalogue ID, even if an upstream chunk uses
    // an internal model alias, so the next tool turn has an exact replay scope.
    result.assistant.model = route.model_id;
    return result;
  } catch (caught) {
    if (caught?.studioSafe) throw caught;
    const converted = new StudioError(signal?.aborted ? 499 : 502, signal?.aborted ? 'STOPPED' : 'PROVIDER_UNAVAILABLE', signal?.aborted ? 'The task was stopped.' : 'The model connection failed. Saved progress has been retained.', true);
    Object.assign(converted, { partial_text: caught?.partial_text || '', usage: caught?.usage || {}, generation_id: caught?.generation_id || null }); throw converted;
  }
}

module.exports = { PROVIDER_ID, ORIGIN, VENICE_PARAMETERS, REASONING_EFFORTS, apiKey, StudioError, error, safeText, validPrice, normalizeModel, normalizeRouting, catalog, discoverProviders, accountLimits, selectRoute, costInputBounds, estimateCost, costCeiling, estimateFromBounds, estimateContextTokens, requestBody, wireMessages, consumeTurn, streamTurn, classifyUpstreamError };
