'use strict';
const brand = require('../config/brand.json');

const { assertAdmin, ownerHash } = require('./admin-auth');
const provider = require('./studio-provider');
const projectContext = require('./studio-project-context');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MODEL = /^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,199}$/;
const FOCUSES = new Set(['general', 'suppliers', 'logistics', 'fulfillment', 'strategy']);
const SAFE_ERROR = Symbol('studio-error');
const FAILURE_CODES = new Set(['STOPPED', 'PROVIDER_TIMEOUT', 'OUTPUT_LIMIT', 'MODEL_REQUEST_REJECTED', 'PROVIDER_AUTH',
  'PROVIDER_CREDITS', 'PROVIDER_ACCESS', 'PROVIDER_PRIVACY_POLICY', 'MODEL_UNAVAILABLE', 'CONTEXT_TOO_LARGE', 'PROVIDER_RATE_LIMIT',
  'PROVIDER_UNAVAILABLE', 'PROVIDER_RESPONSE', 'STREAM_INTERRUPTED', 'RESPONSE_FILTERED', 'UNSUPPORTED_OUTPUT',
  'EMPTY_RESPONSE', 'STORAGE_UNAVAILABLE', 'LEASE_EXPIRED', 'UNEXPECTED_PROVIDER_COST', 'PROVIDER_COST_CHANGED', 'PROVIDER_PARAMETER_MISMATCH', 'PROVIDER_RATE_LIMITED', 'FREE_CAPACITY_UNAVAILABLE']);
const LIMITS = Object.freeze({ title: 120, focus: 32, context: 12000, message: 16000,
  assistant: 64000, assistant_bytes: 64000, model: 200, threads: 1000, messages: 200, history_bytes: 262144 });
const SYSTEM = 'You are ' + brand.name + ' Studio, a private planning assistant for the business owner. Help with brainstorming, strategy, suppliers, logistics, and fulfillment. Use the conversation, maintained project brief, and saved context supplied by the owner. You have no access to live business records and no ability to send messages, modify orders or inventory, make payments, or perform external actions. Give useful analysis and editable drafts. State assumptions and ask for missing information; never claim an action has been performed.';

function fail(status, code, message, retryable = false) {
  const error = new Error(message); Object.assign(error, { status, code, retryable, [SAFE_ERROR]: true }); throw error;
}
function clean(value, maximum = 200) { return typeof value === 'string' ? [...value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')].slice(0, maximum).join('') : ''; }
function integer(value, maximum = 1e9) { return Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null; }
function apiKey(env) {
  const key = require('./studio-openai').key(env) || (typeof env.VENICE_API_KEY === 'string' ? env.VENICE_API_KEY.trim() : '');
  return key && key.length <= 4096 && !/\s/.test(key) ? key : '';
}
function publicError(error) {
  return error?.[SAFE_ERROR] || error?.studioSafe ? { code: error.code, message: error.message, retryable: error.retryable === true }
    : { code: 'UNAVAILABLE', message: 'Studio is temporarily unavailable. Please try again.', retryable: true };
}
async function storage(db, name, args) {
  const result = await db.rpc('pure_admin_studio_' + name, args);
  if (result.error) {
    if (result.error.code === '54000' && result.error.message === 'Conversation limit reached') fail(409, 'CONVERSATION_LIMIT', 'Studio has reached its conversation limit. Save any notes you need, then delete an old conversation before creating another.');
    const errors = {
      '42501': [403, 'ACCESS_DENIED', 'Only the signed-in ADMIN owner can use Studio.'],
      P0002: [404, 'THREAD_NOT_FOUND', 'This conversation is unavailable. Refresh the conversation list.'],
      '40001': [409, 'CONFLICT', 'This conversation changed or has a reply in progress. Refresh it before trying again.'],
      PT409: [409, 'CONFLICT', 'This conversation changed or has a reply in progress. Refresh it before trying again.'],
      '23505': [409, 'REQUEST_CONFLICT', 'This request ID was already used. Refresh the conversation before retrying.'],
      '22023': [400, 'INVALID_REQUEST', 'Check the conversation details and try again.'],
      '22P02': [400, 'INVALID_REQUEST', 'Choose a valid conversation.'],
      '54000': [409, 'THREAD_LIMIT', 'This conversation has reached its history limit. Start a new conversation and copy over the context you need.']
    };
    const [status, code, message] = errors[result.error.code] || [503, 'STORAGE_UNAVAILABLE', 'Conversation storage is temporarily unavailable. Refresh before retrying.'];
    fail(status, code, message, status === 503);
  }
  return result.data;
}
function usage(value) {
  const result = {};
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) if (integer(value?.[key]) !== null) result[key] = value[key];
  if (typeof value?.cost === 'number' && Number.isFinite(value.cost) && value.cost >= 0 && value.cost <= 1e6) result.cost = value.cost;
  return result;
}
function publicThread(value, includeMessages = true) {
  if (!value || !UUID.test(value.id) || !Number.isSafeInteger(value.version) || value.version < 1) fail(503, 'STORAGE_UNAVAILABLE', 'Conversation storage is temporarily unavailable.', true);
  const result = { id: value.id, title: clean(value.title, LIMITS.title), focus: FOCUSES.has(value.focus) ? value.focus : 'general',
    model: clean(value.model, LIMITS.model), context: clean(value.context, LIMITS.context), version: value.version,
    active_request: UUID.test(value.active_request || '') ? value.active_request : null,
    active_run_id: UUID.test(value.active_run_id || '') ? value.active_run_id : null,
    project_id: UUID.test(value.project_id || '') ? value.project_id : null,
    ...(UUID.test(value.branch_info?.id || '') ? { branch_info: { id: value.branch_info.id, title: clean(value.branch_info.title, LIMITS.title), count: integer(value.branch_info.count, 200), mode: value.branch_info.mode === 'work' ? 'work' : 'chat' } } : {}),
    pinned: value.pinned === true, archived: value.archived === true,
    history_version: value.history_version === 2 ? 2 : 1,
    lease_expires_at: typeof value.lease_expires_at === 'string' ? value.lease_expires_at : null,
    created_at: typeof value.created_at === 'string' ? value.created_at : null,
    updated_at: typeof value.updated_at === 'string' ? value.updated_at : null };
  if (includeMessages) result.messages = (Array.isArray(value.messages) ? value.messages : []).filter(row => ['user', 'assistant'].includes(row?.role)).map(row => ({
    ...(UUID.test(row.id || '') ? { id: row.id } : {}), role: row.role, content: clean(row.content, 64000),
    request_id: UUID.test(row.request_id || '') ? row.request_id : null,
    model: clean(row.model, LIMITS.model), status: ['completed', 'failed', 'stopped', 'pending'].includes(row.status) ? row.status : 'completed',
    created_at: typeof row.created_at === 'string' ? row.created_at : null, usage: usage(row.usage),
    ...(row.model?.startsWith('local/') ? require('./studio-local-history').publicMetadata(row) : {}),
    ...(row.reason === 'lease_expired' ? { reason: 'lease_expired' } : FAILURE_CODES.has(row.usage?.studio_error) ? { reason: row.usage.studio_error } : {})
  }));
  return result;
}
function bodyFor(req, allowed) {
  if (String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'JSON_REQUIRED', 'Send a JSON request.');
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(raw) > 131072) fail(413, 'REQUEST_TOO_LARGE', 'This Studio request is too large.');
  let body; try { body = JSON.parse(raw); } catch { fail(400, 'INVALID_REQUEST', 'This Studio request is invalid.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) fail(400, 'INVALID_REQUEST', 'This Studio request contains unsupported fields.');
  return body;
}
function macPacket(value) {
  // Leave room under the 65,536-byte JSONB record limit. The server only
  // handles opaque ciphertext, never a model, prompt, URL or pairing code.
  return typeof value === 'string' && value.length >= 40 && value.length <= 62000 &&
    /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, 'base64url').toString('base64url') === value;
}
async function macMailbox(req, res, action, actor, db, deps) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use POST for Mac messages.'); }
  const send = action === 'mac_send';
  const { slot, packet } = bodyFor(req, send ? ['slot', 'packet'] : ['slot']);
  if (typeof slot !== 'string' || !/^[a-f0-9]{64}$/.test(slot) || (send && !macPacket(packet))) {
    fail(400, 'INVALID_REQUEST', 'Invalid Mac message.');
  }
  // This namespace supports expiring, atomic takes. Its other keys are
  // hashes or refresh locks, disjoint from the fixed Mac slot prefix.
  const store = require('./studio-store').createStudioStore({ db, ownerHash: actor.owner_hash });
  const ref = { namespace: 'oauth', key: 'mac-' + slot };
  const row = send
    ? await store.recordPut({ ...ref, version: null, expiresAt: new Date((deps.now || Date.now)() + 75000).toISOString(), value: { packet } })
    : await store.recordTake(ref);
  if (!send && row === null) return res.status(200).json({ packet: null });
  if (row?.namespace !== ref.namespace || row.key !== ref.key || !macPacket(row.value?.packet) || (send && row.value.packet !== packet)) {
    fail(503, 'STORAGE_UNAVAILABLE', 'Mac messaging is temporarily unavailable.');
  }
  return res.status(200).json(send ? { ok: true } : { packet: row.value.packet });
}
function textField(value, maximum, label, allowEmpty = true) {
  if (typeof value !== 'string' || [...value].length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || (!allowEmpty && !value.trim())) fail(400, 'INVALID_REQUEST', 'Check the ' + label + ' and its length.');
  return value.trim();
}
function threadIdentity(body, allowNew = false) {
  if (allowNew && body.thread_id === null && body.version === null) return;
  if (!UUID.test(body.thread_id || '') || !Number.isSafeInteger(body.version) || body.version < 1) fail(400, 'INVALID_REQUEST', 'Choose a conversation and refresh its version.');
}
function price(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? String(value).slice(0, 40) : null;
}
function freeCatalogRow(row) {
  return row?.provider === 'free' && row.free_catalog === true && row.free === true &&
    typeof row.id === 'string' && MODEL.test(row.id) && row.id.startsWith('free/' + row.provider_id + '/') &&
    !row.dynamic && row.pricing?.prompt === 0 && row.pricing?.completion === 0 &&
    Object.values(row.pricing).every(n => n === 0) && Object.values(row.pricing_bounds || {}).every(n => n === 0);
}
function modelRecord(row) {
  const free = row?.provider === 'free';
  if (free && !freeCatalogRow(row)) return null;
  const normalized = [provider.PROVIDER_ID, 'openai', 'free'].includes(row?.provider) && typeof row.free === 'boolean' ? row : provider.normalizeModel(row);
  if (!normalized) return null;
  return { id: normalized.id, name: clean(normalized.name || normalized.id, 200), description: clean(normalized.description, 1600),
    provider: free ? clean(row.provider_name, 80) : normalized.provider === 'openai' ? 'OpenAI' : 'Venice AI',
    free_eligible: normalized.free === true, cost_kind: normalized.free === true ? 'free' : 'paid', context_length: integer(normalized.context_length, 1e8),
    // Only the display projection reaches the picker. Keep provider credentials,
    // request details and private connection configuration on the server.
    ...(free ? { free_catalog: true, standard: row.standard === true, provider_id: clean(row.provider_id, 48), available: row.available === true,
      ...(require('./studio-free-auto').approved(row) ? { auto_eligible: true } : {}),
      availability_label: clean(row.availability_label, 160), free_limit: clean(row.free_limit, 300), privacy_notice: clean(row.privacy_notice, 1200),
      key_required: row.key_required === true, key_saved: row.key_saved === true,
      signup_url: typeof row.signup_url === 'string' && /^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~\/-]*)?$/i.test(row.signup_url) ? row.signup_url : null } : {}),
    architecture: free ? { input_modalities: ['text'], output_modalities: ['text'] } : normalized.architecture,
    pricing: { prompt: price(normalized.pricing?.prompt), completion: price(normalized.pricing?.completion),
      request: price(normalized.pricing?.request), input_cache_read: price(normalized.pricing?.input_cache_read), dynamic: normalized.dynamic === true },
    top_provider: { max_completion_tokens: integer(normalized.top_provider?.max_completion_tokens, 1e8) },
    supported_parameters: normalized.supported_parameters, optimized_for_code: normalized.optimized_for_code === true,
    ...(Array.isArray(normalized.reasoning_effort_options) ? { reasoning_effort_options: provider.REASONING_EFFORTS.filter(value => normalized.reasoning_effort_options.includes(value)) } : {}) };
}
function providerLabel(dual, includeFree) {
  if (includeFree) return { id: 'multi', name: 'OpenAI + Venice AI + Free' };
  return dual ? { id: 'multi', name: 'OpenAI + Venice AI' } : { id: provider.PROVIDER_ID, name: 'Venice AI' };
}
async function discoverCatalog(deps, signal, includeFree) {
  if (!includeFree) return provider.discoverProviders(deps, signal);
  // Keep account health independent of free-pool discovery and vice versa.
  const [accounts, free] = await Promise.allSettled([
    provider.discoverProviders(deps, signal), require('./studio-free-catalog').list(deps, signal)
  ]);
  if (signal?.aborted) fail(499, 'STOPPED', 'The catalog check was stopped.');
  const found = accounts.status === 'fulfilled' ? accounts.value : { providers: [], models: [] };
  const rows = free.status === 'fulfilled' && Array.isArray(free.value) ? free.value.filter(freeCatalogRow) : [];
  const status = { id: 'free', name: 'Free', configured: true, connected: rows.some(row => row.available === true) };
  if (!status.connected) status.error = { code: 'MODEL_UNAVAILABLE', message: 'No Free models are available right now. Refresh the catalog or connect a free account.', retryable: true };
  return { providers: [...found.providers, status], models: [...found.models, ...rows] };
}
async function modelCatalog(deps, signal, includeFree) {
  const configured = includeFree || Boolean(apiKey(deps.env || process.env));
  const dual = Boolean(require('./studio-openai').key(deps.env || process.env));
  const found = dual || includeFree ? await discoverCatalog(deps, signal, includeFree) : null;
  const models = (found ? found.models : configured ? await provider.catalog(deps, signal) : []).map(modelRecord).filter(Boolean);
  return { models: models.sort((a, b) => a.name.localeCompare(b.name)), configured, ...(found ? { providers: found.providers } : {}), provider: providerLabel(dual, includeFree),
    catalog: 'account', updated_at: new Date((deps.now || Date.now)()).toISOString() };
}
function promptMessages(thread, requestId, env) {
  const answered = new Set(thread.messages.filter(row => row.role === 'assistant' && row.content).map(row => row.request_id));
  const history = thread.messages.filter(row => !row.model?.startsWith('studio-compute/') && row.content && (row.role === 'assistant' || row.request_id === requestId || !row.request_id || answered.has(row.request_id)))
    .map(row => ({ role: row.role, content: row.content }));
  return [{ role: 'system', content: SYSTEM + '\n\n' + projectContext.systemContext({ mode: 'chat', env }) + '\nCurrent focus: ' + thread.focus + '\nSaved business context supplied by the owner:\n' + (thread.context || '(No saved context.)') }, ...history];
}
function eventStream(res) {
  res.status(200); res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store, no-transform'); res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (name, data) => {
    if (res.writableEnded || res.destroyed) return false;
    try { res.write('event: ' + name + '\ndata: ' + JSON.stringify(data) + '\n\n'); return true; } catch { return false; }
  };
}
async function chat(req, res, body, actor, db, deps) {
  threadIdentity(body);
  if (!UUID.test(body.request_id || '')) fail(400, 'INVALID_REQUEST', 'Use a unique request ID for this message.');
  const message = textField(body.message, LIMITS.message, 'message', false), modelId = textField(body.model, LIMITS.model, 'model', false);
  if (!MODEL.test(modelId)) fail(400, 'INVALID_REQUEST', 'Choose a model from the catalog.');
  if (modelId.startsWith('free/')) fail(400, 'INVALID_ROUTING', 'Select a Free model in Studio and confirm the sharing notice before sending.');
  const env = deps.env || process.env, key = apiKey(env);
  if (!key) fail(503, 'NOT_CONFIGURED', 'Add the server Venice AI API key to connect Studio. Saved conversations and context are available now.');
  const threadId = body.thread_id.toLowerCase(), requestId = body.request_id.toLowerCase(), controller = new AbortController();
  let abortReason = null, started = false, emit = null, thread = null, content = '', bytes = 0, totals = {}, heartbeat, meter;
  const charges=require('./studio-compute/service-usage');
  const abort = reason => { if (!controller.signal.aborted) { abortReason = reason; controller.abort(); } };
  const disconnected = () => { if (!res.writableEnded) abort('client'); };
  const requestAborted = () => abort('client');
  req.on?.('aborted', requestAborted); res.on?.('close', disconnected);
  deps.signal?.addEventListener('abort', requestAborted, { once: true });
  if (req.aborted || deps.signal?.aborted) abort('client');
  const timer = setTimeout(() => abort('timeout'), Math.max(1, Math.min(250000, deps.timeoutMs || 250000))); timer.unref?.();
  const finish = async status => {
    const saved = publicThread(await storage(db, 'finish_turn', { p_actor_owner_hash: actor.owner_hash, p_thread_id: threadId,
      p_request_id: requestId, p_content: content, p_model: modelId, p_status: status, p_usage: totals }));
    const answer = saved.messages.find(row => row.request_id === requestId && row.role === 'assistant');
    if (!answer || answer.status !== status) fail(409, 'LEASE_EXPIRED', 'The reply lease expired or its conversation changed. Refresh the saved history before retrying.');
    return saved;
  };
  try {
    if (controller.signal.aborted) fail(499, 'STOPPED', 'The reply was stopped.', true);
    const begin = await storage(db, 'begin_turn', { p_actor_owner_hash: actor.owner_hash, p_thread_id: threadId,
      p_expected_version: body.version, p_request_id: requestId, p_user_text: message, p_model: modelId });
    thread = publicThread(begin?.thread);
    if (begin.started !== true) {
      if (begin.status === 'running') fail(409, 'THREAD_BUSY', 'This request already has a reply in progress. Refresh the conversation to check its status.');
      emit = eventStream(res); emit('start', { thread_id: threadId, request_id: requestId, version: thread.version, replayed: true });
      if (begin.status === 'completed') emit('done', { thread, request_id: requestId, replayed: true,
        usage: thread.messages.find(row => row.request_id === requestId && row.role === 'assistant')?.usage || {} });
      else emit('error', { code: 'REQUEST_FINISHED', message: 'This request already ended. Review its saved reply, then retry with a new request.', retryable: true, request_id: requestId, thread });
      return res.end();
    }
    started = true; emit = eventStream(res);
    if (!emit('start', { thread_id: threadId, request_id: requestId, version: thread.version })) abort('client');
    heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) return abort('client');
      try { res.write(': heartbeat\n\n'); } catch { abort('client'); }
    }, 15000); heartbeat.unref?.();
    if (controller.signal.aborted) throw new Error('Aborted');
    const models = await provider.catalog({ ...deps, catalogProvider: modelId.startsWith('openai/') ? 'openai' : 'venice', requireRunnable: true }, controller.signal);
    const route = provider.selectRoute({ models, routing: { mode: body.allow_paid === true ? 'fixed_paid' : 'fixed_free',
      model_id: modelId, ...(body.allow_paid !== undefined ? { allow_paid: body.allow_paid } : {}), ...(body.budget_usd !== undefined ? { budget_usd: body.budget_usd } : {}) } });
    const messages = promptMessages(thread, requestId, env);
    const reserve = provider.estimateCost(route, messages);
    if (route.policy.budget_usd != null && reserve > route.policy.budget_usd) fail(409, 'BUDGET_EXCEEDED', 'The maximum cost of this reply exceeds the budget you approved.');
    if (controller.signal.aborted) throw new Error('Aborted');
    meter=await charges.begin(db,actor,{service:'chat',request:requestId,group:requestId,model:modelId,reserve,limit:reserve});
    if (controller.signal.aborted) throw new Error('Aborted');
    meter.dispatch();
    const result = await provider.streamTurn({ route, messages, signal: controller.signal,
      onEvent: event => {
        if (event.type !== 'text_delta') return;
        let text = event.text.replace(/\u0000/g, '\ufffd'), exceeded = false;
        if (bytes + Buffer.byteLength(text) > LIMITS.assistant_bytes) {
          exceeded = true; let kept = '', remaining = LIMITS.assistant_bytes - bytes;
          for (const character of text) { const size = Buffer.byteLength(character); if (size > remaining) break; kept += character; remaining -= size; }
          text = kept;
        }
        content += text; bytes += Buffer.byteLength(text);
        if (text && !emit('delta', { text })) abort('client');
        if (exceeded) fail(409, 'OUTPUT_LIMIT', 'The reply reached the Studio response limit. Its partial answer has been saved; you can ask it to continue.', true);
      }
    }, deps);
    totals = usage(result.usage);
    await meter.finish(charges.chatReceipt(totals,modelId),true,bytes);
    if (route.cost_kind === 'free' && totals.cost > 0) fail(409, 'UNEXPECTED_PROVIDER_COST', 'The provider reported a charge on a free-only reply. Review the account before continuing.');
    if (route.cost_kind === 'paid' && totals.cost > reserve + 0.000001) fail(409, 'PROVIDER_COST_CHANGED', 'The provider reported a charge above its published estimate. Review the saved reply and account usage before continuing.');
    if (controller.signal.aborted) throw new Error('Aborted');
    if (!content.trim()) fail(502, 'EMPTY_RESPONSE', 'The model returned no text. Try another model or a more specific request.', true);
    clearTimeout(timer);
    thread = await finish('completed');
    emit('done', { thread, request_id: requestId, replayed: false, usage: totals });
  } catch (caught) {
    if (!started) throw caught;
    if (caught?.usage) totals = { ...totals, ...usage(caught.usage) };
    // Preserve a hold after interrupted generation unless the provider
    // supplied a charge. The same request never restarts a generation.
    if(meter)await meter.finish(charges.chatReceipt(totals,modelId),false,bytes).catch(()=>{});
    let error = caught?.[SAFE_ERROR] || caught?.studioSafe ? publicError(caught) : { code: 'PROVIDER_UNAVAILABLE', message: 'The model connection failed. Any partial reply has been saved; please try again.', retryable: true };
    if (abortReason) error = abortReason === 'timeout'
      ? { code: 'PROVIDER_TIMEOUT', message: 'The reply reached the time limit. Any partial answer has been saved; you can retry or choose another model.', retryable: true }
      : { code: 'STOPPED', message: 'The reply was stopped. Any partial answer has been saved.', retryable: true };
    const status = ['STOPPED', 'PROVIDER_TIMEOUT', 'OUTPUT_LIMIT'].includes(error.code) ? 'stopped' : 'failed';
    totals = { ...totals, studio_error: error.code };
    try { thread = await finish(status); }
    catch { error = { code: 'STORAGE_UNAVAILABLE', message: 'The reply could not be confirmed in saved history. Refresh this conversation before retrying.', retryable: false }; }
    emit?.('error', { ...error, request_id: requestId, ...(thread ? { thread } : {}) });
  } finally {
    clearTimeout(timer); clearInterval(heartbeat); controller.abort();
    req.removeListener?.('aborted', requestAborted); res.removeListener?.('close', disconnected);
    deps.signal?.removeEventListener('abort', requestAborted);
    if (emit && !res.writableEnded && !res.destroyed) res.end();
  }
}

async function handle(req, res, params, deps = {}) {
  const env = deps.env || process.env;
  res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Vary', 'Cookie');
  params ||= new URL(req.url || '/', 'https://studio.internal').searchParams;
  const publicAction = params.get('studio');
  if (require('./studio-connections').PUBLIC_ACTIONS.has(publicAction)) return require('./studio-connections').handle(req,res,params,deps);
  if (require('./studio-devices').PUBLIC_ACTIONS.has(publicAction)) return require('./studio-devices').handle(req,res,params,deps);
  if (publicAction === 'compute_worker') return require('./studio-compute/broker').handle(req,res,deps);
  if (publicAction === 'worker') return require('./studio-scheduler').worker(req,res,deps);
  try {
    const actor = await assertAdmin(req, deps);
    if (actor.method !== 'session') fail(401, 'SESSION_REQUIRED', 'Sign in to your ADMIN account to use Studio.');
    if (actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.owner_hash !== ownerHash(env) || actor.impersonating) fail(403, 'ACCESS_DENIED', 'Studio is available only in your ADMIN workspace.');
    if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST for Studio.'); }
    params ||= new URL(req.url || '/', 'https://studio.internal').searchParams;
    const action = params.get('studio'), includeFree = params.get('include_free') === '1';
    if (['voice_status', 'voice_speech'].includes(action)) return await require('./studio-voice').handle(req, res, params, { ...deps, actor });
    if (req.method === 'GET' && action === 'model_discovery') return res.status(200).json(await require('./studio-discovery').discover(params.get('task'), deps));
    if (req.method === 'GET' && action === 'gpu_quote') return res.status(200).json(await require('./studio-runpod').inspect(params, { ...deps, env }));
    if (req.method === 'GET' && action === 'provider_limits') return res.status(200).json(await provider.accountLimits(deps));
    if (req.method === 'GET' && action === 'status') {
      const workers=(env.STUDIO_COMPUTE_PROFILES||env.STUDIO_COMPUTE_LIBRARIES)?
        Promise.resolve().then(()=>require('./studio-compute/work').readiness({env,actor,db:deps.db||require('./inventory-db').inventoryDb()}))
          .catch(()=>({state:'error',local_free:0,free:0,tasks:[]})):null;
      const configured = includeFree || Boolean(apiKey(env)); let connected = false, error = null;
      const dual = Boolean(require('./studio-openai').key(env)); let providers = null;
      if (dual || includeFree) {
        const result = await discoverCatalog({ ...deps, env, actor }, deps.signal, includeFree); providers = result.providers;
        connected = providers.some(p => p.connected);
        if (!connected) error = { code: 'PROVIDER_ACCESS', message: providers.filter(p=>p.configured&&p.error).map(p=>p.name+': '+p.error.message).join(' ') || 'No model provider is available.', retryable: true };
      } else if (configured) {
        try {
          const value = await provider.accountLimits(deps);
          if (value.access_permitted !== true) fail(403, 'PROVIDER_ACCESS', 'The configured Venice AI key does not currently permit inference. Check its access and credits.');
          connected = true;
        } catch (caught) { error = publicError(caught); }
      } else error = { code: 'NOT_CONFIGURED', message: 'Add the server Venice AI API key to connect Studio. You can prepare conversations and context now.', retryable: false };
      const worker=await workers,work=connected||worker?.state==='ready';
      const workerImages=worker?.tasks.includes('text-to-image');
      const veniceImages=providers?providers.some(p=>p.id==='venice'&&p.connected):connected;
      if(!connected&&worker?.state==='ready'&&error?.code==='NOT_CONFIGURED')error={...error,message:'Hosted models are disconnected. Reviewed workers can run tasks in Work.'};
      return res.status(200).json({ configured, connected, error, ...(providers ? { providers } : {}), provider: providerLabel(dual, includeFree), limits: LIMITS, default_routing: { mode: 'auto_free' }, execution: { background: require('./studio-scheduler').configured(env) }, capabilities: {
        agent: { state: work ? 'ready' : 'needs_connection', actions: work ? ['run_start'] : ['connect_venice'] },
        ...(worker?{workers:worker}:{}),
        hosted_review: { state:'ready', actions:['hosted_quote'] },
        free_routing: { state: connected ? 'ready' : 'needs_connection', actions: ['choose_model'], default: 'auto_free' },
        files: { state: 'ready', actions: ['upload_init'], reason: 'Private uploads, document extraction, images and downloadable artifacts.' },
        projects: { state: 'ready', actions: ['project_save','memory_save'] },
        voice: require('./studio-voice').capability(env),
        cloud_browser: require('./studio-cloud-browser').descriptor(env),
        public_web: { state: 'ready', reason: 'Public page reading and reference search. General web search uses a connected search tool or paired browser.' },
        account_connections: { state: 'needs_connection', actions: ['connection_save'], reason: 'Connect accounts with their own MCP endpoint and authorization.' },
        computer: { state: 'needs_connection', actions: ['device_pair_start'], reason: 'Install and pair the companion on your computer.' },
        scheduled_tasks: { state: require('./studio-scheduler').configured(env) ? 'ready' : 'needs_connection', actions: ['schedule_save'] },
        image_generation: { state: veniceImages||workerImages ? 'ready' : 'needs_connection',
          reason: workerImages?'Choose a verified image worker in Work and review each job before it runs.':
            'Connect an image worker or choose an authorized Venice image route. Paid images require an explicit spending limit.' }
      } });
    }
    if (req.method === 'GET' && action === 'models') return res.status(200).json(await modelCatalog({ ...deps, env, actor }, deps.signal, includeFree));
    const db = deps.db || require('./inventory-db').inventoryDb(), base = { p_actor_owner_hash: actor.owner_hash };
    if (action === 'external_models' || action?.startsWith('external_model_')) {
      const external = require('./studio-external-models');
      if (!Object.hasOwn(external.fields, action)) fail(404, 'UNKNOWN_ACTION', 'Choose a supported Studio action.');
      const method = ['external_models', 'external_model_runpod_status'].includes(action) ? 'GET' : 'POST';
      if (req.method !== method) { res.setHeader('Allow', method); fail(405, 'METHOD_NOT_ALLOWED', 'Use ' + method + ' for this action.'); }
      const body = method === 'POST' ? bodyFor(req, external.fields[action]) : {};
      const controller = new AbortController(), stop = () => controller.abort();
      req.once?.('aborted', stop); res.once?.('close', stop);
      const signal = deps.signal ? AbortSignal.any([controller.signal, deps.signal]) : controller.signal;
      try {
        return res.status(200).json(await external.api(action, body, { ...deps, env, actor, db, signal }));
      } finally {
        req.removeListener?.('aborted', stop); res.removeListener?.('close', stop);
      }
    }
    if (action==='hosted_quote')return res.status(200).json(await require('./studio-compute/hosted-review').quote(req,{...deps,actor,db,env}));
    if (require('./studio-research').actions.has(action)) {
      return res.status(200).json(await require('./studio-research').api(action,req,{...deps,actor,db,env}));
    }
    if (require('./studio-knowledge').actions.has(action)) {
      return res.status(200).json(await require('./studio-knowledge').api(action,req,{...deps,actor,db,env}));
    }
    if (require('./studio-compute/workflows').actions.has(action)) {
      return res.status(200).json(await require('./studio-compute/workflows').api(action,req,{...deps,actor,db,env}));
    }
    if (require('./studio-compute/model-library').actions.has(action)) {
      return res.status(200).json(await require('./studio-compute/model-library').api(action,req,{...deps,actor,db,env}));
    }
    if (require('./studio-capabilities/catalogue').actions.has(action)) {
      return res.status(200).json(await require('./studio-capabilities/catalogue').api(action,req,{...deps,actor,db,env}));
    }
    if (action === 'compute_models') {
      if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Use GET for the connected model catalogue.');
      const context={...deps,actor,db,env};
      return res.status(200).json(await require('./studio-compute/catalogue').read(context,
        ()=>discoverCatalog(context,deps.signal,true)));
    }
    if (action === 'compute_advice') {
      return res.status(200).json(await require('./studio-compute/advice').advise(req,{...deps,actor,db,env},
        ()=>discoverCatalog({...deps,env,actor,db},deps.signal,true)));
    }
    if (action === 'compute_overview' && req.method === 'GET') {
      return res.status(200).json(await require('./studio-compute/work').overview({...deps,actor,db,env}));
    }
    if (action === 'compute_usage') {
      if (req.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED', 'Use GET for Studio usage.');
      const scope = params.get('scope') ?? 'all', before = params.get('before');
      if (!['all','held','charged','device','chat','voice','compute','model','tool'].includes(scope) ||
          (before !== null && !UUID.test(before)) || params.getAll('scope').length > 1 || params.getAll('before').length > 1)
        fail(400, 'INVALID_REQUEST', 'Choose a usage category and valid page.');
      const store = deps.store || require('./studio-store').createStudioStore({db,ownerHash:actor.owner_hash});
      return res.status(200).json(await store.usageHistory({scope,before}));
    }
    if (action === 'resource_limits') {
      const store = deps.store || require('./studio-store').createStudioStore({db,ownerHash:actor.owner_hash});
      return res.status(200).json(await require('./studio-compute/policy').settings(req,store));
    }
    if (['local_save', 'local_context', 'local_clock'].includes(action)) {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use POST for local chat.'); }
      const local = require('./studio-local-history'), options = { ...deps, env, actor, db };
      if (action === 'local_clock') return res.status(200).json(local.clock(bodyFor(req, ['time_zone']), options));
      if (action === 'local_context') return res.status(200).json(await local.context(bodyFor(req, ['thread_id', 'query', 'time_zone']), options));
      const saved = await local.save(bodyFor(req, ['thread_id', 'version', 'request_id', 'model', 'user', 'assistant', 'sources', 'tools', 'elapsed_ms']), options);
      return res.status(200).json({ thread: publicThread(saved.thread), replayed: saved.replayed });
    }
    if (action === 'local_work' || action === 'local_work_close') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use POST for local Work.'); }
      if (action === 'local_work_close') {
        const body = bodyFor(req, ['thread_id', 'task_id']);
        if (![body.thread_id, body.task_id].every(id => typeof id === 'string' && UUID.test(id))) fail(400, 'INVALID_REQUEST', 'Choose a valid local Work session.');
        const result = await require('./studio-local-session').close(body, { ...deps, env, actor, db });
        return res.status(200).json({ closed: result?.closed === true });
      }
      const body = bodyFor(req, ['task_id', 'step', 'thread_id', 'tool', 'args', 'external', 'intent', 'visible', 'linkOnly']);
      const controller = new AbortController(), stop = () => controller.abort();
      req.once?.('aborted', stop); res.once?.('close', stop);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000), ...(deps.signal ? [deps.signal] : [])]);
      try {
        return res.status(200).json(await require('./studio-local-work').execute(body, { ...deps, env, actor, db, signal }));
      } finally {
        req.removeListener?.('aborted', stop); res.removeListener?.('close', stop);
      }
    }
    if (action === 'local_search') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use POST for web search.'); }
      const { query } = bodyFor(req, ['query']);
      const result = await require('./studio-local-search').search(query, { ...deps, env, actor, db });
      return res.status(200).json(result);
    }
    if (action === 'mac_send' || action === 'mac_take') return await macMailbox(req, res, action, actor, db, deps);
    if (action === 'free_provider_save' || action === 'free_provider_delete') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); fail(405, 'METHOD_NOT_ALLOWED', 'Use POST for provider settings.'); }
      const save = action === 'free_provider_save';
      const body = bodyFor(req, save ? ['provider_id', 'api_key', 'unfunded'] : ['provider_id']);
      const keys = require('./studio-free-keys');
      const result = await (save ? keys.save : keys.remove)(body, { ...deps, env, actor, db });
      return res.status(200).json({ ok: true, provider_id: result.provider_id, key_saved: result.key_saved === true });
    }
    if (require('./studio-workspace').ACTIONS.has(action)) return require('./studio-workspace').handle(req,res,params,{...deps,actor,db});
    if (require('./studio-connections').ACTIONS.has(action)) return require('./studio-connections').handle(req,res,params,{...deps,actor,db});
    if (require('./studio-devices').ACTIONS.has(action)) return require('./studio-devices').handle(req,res,params,{...deps,actor,db});
    if (require('./studio-cloud-browser-api').ACTIONS.has(action)) return require('./studio-cloud-browser-api').handle(req,res,params,{...deps,actor,db});
    if (require('./studio-scheduler').ACTIONS.has(action)) return require('./studio-scheduler').handle(req,res,params,{...deps,actor,db});
    if (require('./studio-agent').ACTIONS.has(action)) {
      return await require('./studio-agent').handle(req, res, params, { ...deps, actor, db });
    }
    if (req.method === 'GET' && action === 'threads') {
      const rows = await storage(db, 'list_threads', base);
      if (!Array.isArray(rows)) fail(503, 'STORAGE_UNAVAILABLE', 'Conversation storage is temporarily unavailable.', true);
      return res.status(200).json({ threads: rows.map(row => ({ ...publicThread(row, false), message_count: integer(row.message_count, 200) || 0 })) });
    }
    if (req.method === 'GET' && action === 'thread') {
      if (!UUID.test(params.get('id') || '')) fail(400, 'INVALID_REQUEST', 'Choose a valid conversation.');
      return res.status(200).json({ thread: publicThread(await storage(db, 'get_thread', { ...base, p_thread_id: params.get('id').toLowerCase() })) });
    }
    if (req.method === 'POST' && action === 'thread_organize') {
      const body = bodyFor(req, ['thread_id', 'version', 'operation', 'project_id']);
      threadIdentity(body);
      if (!['pin', 'unpin', 'archive', 'unarchive', 'move', 'unassign'].includes(body.operation) ||
          (body.operation === 'move' ? !UUID.test(body.project_id || '') : body.project_id != null)) {
        fail(400, 'INVALID_REQUEST', 'Choose a valid conversation action.');
      }
      return res.status(200).json({ thread: publicThread(await storage(db, 'organize_thread', {
        ...base, p_thread_id: body.thread_id, p_version: body.version, p_action: body.operation, p_project: body.project_id || null
      })) });
    }
    if (req.method === 'POST' && action === 'thread_branch') {
      const body = bodyFor(req, ['thread_id','version','index','mode']); threadIdentity(body);
      if (integer(body.index,199) === null || !['chat','work'].includes(body.mode)) fail(400,'INVALID_REQUEST','Choose a reply and a branch mode.');
      return res.status(200).json({thread: publicThread(await storage(db,'branch_thread',{...base,p_thread_id:body.thread_id,p_expected_version:body.version,p_index:body.index,p_mode:body.mode}))});
    }
    if (req.method === 'POST' && action === 'thread_save') {
      const body = bodyFor(req, ['thread_id', 'version', 'title', 'focus', 'model', 'context']);
      threadIdentity(body, true);
      const title = textField(body.title, LIMITS.title, 'title', false);
      // List rows omit saved context. For a rename let PostgreSQL retain all
      // other columns under the same optimistic version and owner check.
      if (body.thread_id && !['focus', 'model', 'context'].some(key => Object.hasOwn(body, key))) {
        return res.status(200).json({ thread: publicThread(await storage(db, 'save_thread', {
          ...base, p_thread_id: body.thread_id.toLowerCase(), p_expected_version: body.version, p_title: title
        })) });
      }
      const context = textField(body.context, LIMITS.context, 'saved context');
      const model = textField(body.model, LIMITS.model, 'model');
      if (!FOCUSES.has(body.focus) || (model && !MODEL.test(model))) fail(400, 'INVALID_REQUEST', 'Choose a valid focus and model.');
      return res.status(200).json({ thread: publicThread(await storage(db, 'save_thread', { ...base,
        p_thread_id: body.thread_id?.toLowerCase() || null, p_expected_version: body.version,
        p_title: title, p_focus: body.focus, p_model: model, p_context: context })) });
    }
    if (req.method === 'POST' && action === 'thread_delete') {
      const body = bodyFor(req, ['thread_id', 'version']); threadIdentity(body);
      const deleted = await storage(db, 'delete_thread', { ...base, p_thread_id: body.thread_id.toLowerCase(), p_expected_version: body.version });
      if (deleted !== true) fail(409, 'CONFLICT', 'The conversation could not be deleted. Refresh before trying again.');
      return res.status(200).json({ deleted: true });
    }
    if (req.method === 'POST' && action === 'chat') return await chat(req, res,
      bodyFor(req, ['thread_id', 'version', 'request_id', 'message', 'model', 'allow_paid', 'budget_usd']), actor, db, deps);
    fail(404, 'UNKNOWN_ACTION', 'Choose a supported Studio action.');
  } catch (caught) {
    if (res.headersSent || res.writableEnded || res.destroyed) { if (!res.writableEnded && !res.destroyed) res.end(); return; }
    const authFailure = !caught?.[SAFE_ERROR] && !caught?.studioSafe && [401, 403].includes(caught?.status);
    const error = authFailure ? { code: 'ACCESS_DENIED', message: 'Sign in to the ADMIN workspace to use Studio.', retryable: false } : publicError(caught);
    return res.status(caught?.[SAFE_ERROR] || caught?.studioSafe || authFailure ? caught.status : 503).json({ error: error.message, code: error.code, retryable: error.retryable });
  }
}

module.exports = { handle, LIMITS, modelRecord };
