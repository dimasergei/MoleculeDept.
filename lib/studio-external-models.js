'use strict';

// Dedicated credentials for text-only OpenAI-compatible endpoints. Only the
// fixed managed RunPod adapter can use the server's RunPod credential.
const { randomUUID } = require('node:crypto');
const { publicUrl, request, runpodChat, problem } = require('./studio-network');
const { createStudioStore } = require('./studio-store');
const vault = require('./studio-crypto');
const { presets, provision, setReady, verify: verifyEndpoint } = require('./studio-runpod-presets');
const jobs = require('./studio-runpod-jobs');

const fields = Object.freeze({
  external_models: [],
  external_model_add: ['name', 'base_url', 'model', 'api_key'],
  external_model_test: ['id'],
  external_model_remove: ['id'],
  external_model_chat: ['id', 'messages', 'max_tokens', 'confirm_runpod', 'request_id'],
  external_model_job_status: ['id', 'job'],
  external_model_job_cancel: ['id', 'job'],
  external_model_runpod_status: [],
  external_model_runpod_prepare: ['id', 'version'],
  external_model_runpod: ['enabled', 'version', 'api_key', 'forget', 'model_ids']
});
const ID = /^external-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}):chat$/;
const PREFIX = 'external-model:';
const MAX_MODELS = 100;
const ref = uuid => ({ namespace: 'job', key: PREFIX + uuid });
const listModels = store => store.recordList({ namespace:'job', prefix:PREFIX, limit:MAX_MODELS });
const context = (owner, uuid) => owner + ':' + PREFIX + uuid;
const summary = (uuid, { name, base_url, model }) => ({ id: 'external-' + uuid + ':chat', name, base_url, model });

// All managed routes share the original Qwen settings record and encrypted
// key. Only the fixed preset's validated endpoint ID comes from storage.
const RUNPOD_ID = '764a9453-d3e3-4fd1-8ca0-b98bfbb98816';
const managedId = uuid => 'external-' + uuid + ':chat';
function runpodModel(uuid, name, endpoint, model, inputPrice, outputPrice) {
  return Object.freeze({ id: managedId(uuid), name: name + ' · RunPod', model,
    base_url: 'https://api.runpod.ai/v2/' + endpoint + '/openai/v1', runpod:true, inputPrice, outputPrice });
}
// USD per million tokens, normal uncached rates. See docs.runpod.io/model-apis/models/
// qwen3-32b, moonshot-kimi and glm-5-3. Keep IDs stable for saved conversations.
const RUNPOD_MODELS = Object.freeze([
  runpodModel(RUNPOD_ID, 'Qwen3 32B', 'qwen3-32b-awq', 'Qwen/Qwen3-32B-AWQ', 10, 10),
  runpodModel('65b0b91b-4bb8-490b-8098-390f2dbc2b6b', 'Kimi K2.6', 'moonshot-kimi', 'kimi-k2.6', 0.95, 4),
  runpodModel('05108334-a67e-41ed-b52b-582df8a76eb9', 'Kimi K2.7 Code', 'moonshot-kimi', 'kimi-k2.7-code', 0.95, 4),
  runpodModel('718d0dbe-0e9b-4a21-875f-71709c19ebcf', 'Kimi K3', 'moonshot-kimi', 'kimi-k3', 3, 15),
  runpodModel('cb92a704-0b59-4c05-a2c1-635946ab024a', 'Kimi K3.1 Pro', 'moonshot-kimi', 'kimi-k3.1-pro', 2, 10),
  runpodModel('b03acdf6-d9b1-4104-805c-a517c63aa97d', 'Kimi K3.1 Pro Highspeed', 'moonshot-kimi', 'kimi-k3.1-pro-highspeed', 4, 20),
  runpodModel('7b7be8cf-210c-4e8f-85fa-20ed65cfef5f', 'GLM-5.3', 'b1dd8hy2hqo1nb', 'glm-5.3', 0.77, 2.42)
]);
const RUNPOD_BY_ID = new Map(RUNPOD_MODELS.map(model => [model.id, model]));
const CUSTOM_BY_ID = new Map(presets.map(model => [model.id, model]));
const managedModel = id => RUNPOD_BY_ID.get(id) || CUSTOM_BY_ID.get(id);
const validEndpoint = id => typeof id === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(id);
function endpointMap(endpoints = {}) {
  if (!endpoints || typeof endpoints !== 'object' || Array.isArray(endpoints) ||
      Object.entries(endpoints).some(([id, endpoint]) => !CUSTOM_BY_ID.has(id) || !validEndpoint(endpoint)) ||
      new Set(Object.values(endpoints)).size !== Object.keys(endpoints).length) {
    throw problem('INVALID_MODEL', 'Check the saved RunPod endpoints.', 409);
  }
  return endpoints;
}
function customBase(value, id) {
  const endpoint = value.endpoints[id];
  if (!validEndpoint(endpoint)) throw problem('MODEL_UNAVAILABLE', 'Set up this RunPod model first.', 409);
  return 'https://api.runpod.ai/v2/' + endpoint + '/openai/v1';
}
function selection(ids = [managedId(RUNPOD_ID)], endpoints = {}) {
  if (!Array.isArray(ids) || ids.length > RUNPOD_MODELS.length + presets.length ||
      ids.some(id => !managedModel(id) || managedModel(id).unsupported ||
        (CUSTOM_BY_ID.has(id) && !Object.hasOwn(endpoints, id))) || new Set(ids).size !== ids.length) {
    throw problem('INVALID_MODEL', 'Choose each RunPod model only once from the available list.');
  }
  return ids;
}
const runpodContext = owner => owner + ':runpod-model-key:' + RUNPOD_ID;
const validToken = key => typeof key === 'string' && /^[!-~]{1,4096}$/.test(key);
function runpodRecord(row) {
  if (!row) return { enabled: false, model_ids: selection(), endpoints:{} };
  const value = row.value;
  if (row.key !== ref(RUNPOD_ID).key || value?.kind !== 'runpod' || typeof value.enabled !== 'boolean' ||
      !Number.isSafeInteger(row.version) || row.version < 1) {
    throw problem('INVALID_MODEL', 'Unable to identify the saved RunPod settings.', 409);
  }
  const endpoints = endpointMap(value.endpoints);
  return { ...value, endpoints, model_ids: selection(value.model_ids, endpoints) };
}
function serverToken(env) {
  const key = typeof env.RUNPOD_API_KEY === 'string' ? env.RUNPOD_API_KEY.trim() : '';
  return validToken(key) ? key : '';
}
function runpodToken(value, { actor, env }) {
  if (!Object.hasOwn(value, 'secret')) return serverToken(env);
  const key = vault.open(value.secret, runpodContext(actor.owner_hash), env)?.api_key;
  if (!validToken(key)) throw problem('INVALID_TOKEN', 'Replace the saved RunPod key.', 409);
  return key;
}
// The Kimi variants share a catalog which may advertise only its default.
// Probe each distinct route once, concurrently, using read-only discovery.
async function runpodHealth(key, deps, models = RUNPOD_MODELS) {
  const results = new Map();
  if (!key) return results;
  const urls = new Set(models.map(model => model.base_url));
  await Promise.all([...urls].map(async base_url => {
    const group = models.filter(model => model.base_url === base_url);
    try {
      const data = await provider({ base_url, api_key:key }, deps);
      if (data?.error || !Array.isArray(data?.data) || !data.data.every(row => typeof row?.id === 'string' && row.id.trim())) {
        for (const model of group) results.set(model.id, 'unavailable');
        return;
      }
      const listed = new Set(data.data.map(row => row.id));
      for (const model of group) results.set(model.id, listed.has(model.model) ? 'ok' : 'unlisted');
    } catch (err) {
      if (err.code === 'STOPPED') throw err;
      for (const model of group) results.set(model.id, err.code === 'PROVIDER_AUTH' ? 'unauthorized' : 'unavailable');
    }
  }));
  return results;
}
function runpodOptions(value) {
  return RUNPOD_MODELS.map(model => ({ ...model, enabled:value.model_ids.includes(model.id) }));
}
function customOptions(value) {
  return presets.map(({ id, name, model, gpu, unsupported, asyncJob }) => ({
    id, name, model, gpu, runpod:true, custom:true, ...(unsupported ? { unsupported } : {}),
    ...(asyncJob && { asyncJob:true }),
    prepared:Object.hasOwn(value.endpoints, id), enabled:value.model_ids.includes(id)
  }));
}
function runpodStatus(row, env, checks) {
  const value = runpodRecord(row), saved = Object.hasOwn(value, 'secret');
  const configured = saved || Boolean(serverToken(env));
  const options = runpodOptions(value).map(option => ({
    ...option, health:checks?.get(option.id) || (configured ? 'unavailable' : 'missing')
  }));
  const custom = customOptions(value).map(option => ({ ...option, health:option.prepared ? 'unverified' : 'setup' }));
  const active = options.some(option => option.enabled) ? options.filter(option => option.enabled) : options;
  const healthy = active.some(option => ['ok','unlisted'].includes(option.health));
  const health = !configured ? 'missing' : healthy ? 'ok' :
    active.some(option => option.health === 'unauthorized') ? 'unauthorized' : 'unavailable';
  return { enabled:value.enabled, configured, saved, version:row?.version ?? 0, health, options, custom };
}
// Reserve setup in the same versioned owner row before creating anything.
// The lease outlives a server request. After a crash, provision rediscovers
// the deterministic endpoint before issuing another idempotent create.
async function prepareRunpod(body, row, current, store, deps) {
  const preset = CUSTOM_BY_ID.get(body.id);
  if (!preset || !Number.isSafeInteger(body.version) || body.version < 0) {
    throw problem('INVALID_REQUEST', 'Choose a community model and refresh the settings.');
  }
  if (preset.unsupported) throw problem('MODEL_UNAVAILABLE', 'This model is not supported for setup.', 409);
  if (!current.enabled) throw problem('MODEL_UNAVAILABLE', 'Switch on RunPod before setup.', 409);
  if (body.version !== row.version) throw problem('CONFLICT', 'RunPod settings changed. Refresh and try again.', 409);
  if (Object.hasOwn(current.endpoints, preset.id)) throw problem('CONFLICT', 'This model is already set up.', 409);
  const now = (deps.now || Date.now)();
  if (current.preparing?.expires > now) throw problem('CONFLICT', 'RunPod setup is already in progress.', 409);
  const key = runpodToken(current, deps);
  if (!key) throw problem('RUNPOD_KEY_REQUIRED', 'Configure a RunPod API key before setup.', 409);
  const reference = ref(RUNPOD_ID);
  const preparing = { id:preset.id, claim:randomUUID(), expires:now + 360000 };
  let latest = await store.recordPut({ ...reference, version:row.version, value:{ ...current, preparing } });
  if (runpodRecord(latest).preparing?.claim !== preparing.claim) {
    throw problem('CONFLICT', 'Refresh RunPod settings and try again.', 409);
  }
  let endpoint, failure;
  try {
    if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
    endpoint = await provision(preset, key, deps);
    if (!validEndpoint(endpoint) || endpoint === key || Object.values(current.endpoints).includes(endpoint)) {
      throw problem('INVALID_RESPONSE', 'RunPod returned an invalid or duplicate endpoint.', 502);
    }
  } catch (error) {
    failure = error?.studioSafe && typeof error.message === 'string' && !error.message.includes(key) &&
      typeof error.code === 'string' && !error.code.includes(key)
      ? error : problem('PROVIDER_UNAVAILABLE', 'RunPod setup could not be confirmed. Refresh and try again.', 502);
  }
  // Only retry saving metadata, never provision. Concurrent switch, key, or
  // selection changes must survive completion, even if the owner disabled RunPod.
  for (let attempt = 0; attempt < 4; attempt++) {
    const { preparing:lock, ...value } = runpodRecord(latest);
    if (lock?.claim !== preparing.claim || Object.hasOwn(value.endpoints, preset.id)) break;
    if (!failure) value.endpoints = endpointMap({ ...value.endpoints, [preset.id]:endpoint });
    let saved;
    try {
      saved = await store.recordPut({ ...reference, version:latest.version, value });
    } catch (error) {
      if (error.code !== 'CONFLICT') throw error;
      latest = await store.recordGet(reference);
      continue;
    }
    if (failure) throw failure;
    if (runpodRecord(saved).endpoints[preset.id] !== endpoint) break;
    if (!value.enabled || value.secret !== current.secret) return runpodStatus(saved, deps.env);
    return runpodStatus(saved, deps.env, await runpodHealth(key, deps));
  }
  throw problem('CONFLICT', 'Refresh RunPod settings to check setup before retrying.', 409);
}
// Reserve one explicit switch before changing the account's worker allowance.
// An endpoint must remain unavailable in Studio during and after a failed
// activation. Never touch other endpoints (including non-Studio workloads).
async function switchEndpoint(preset, row, current, value, store, deps) {
  const now = (deps.now || Date.now)();
  if (current.preparing?.expires > now) throw problem('CONFLICT', 'RunPod setup is already in progress.', 409);
  const id = preset.id, ready = value.model_ids.includes(id);
  const endpoint = current.endpoints[id], key = runpodToken(current, deps);
  if (!key) throw problem('RUNPOD_KEY_REQUIRED', 'Configure a RunPod API key before switching this model.', 409);
  const reference = ref(RUNPOD_ID);
  const preparing = { id, claim:randomUUID(), expires:now + 360000 };
  const reserved = await store.recordPut({ ...reference, version:row.version, value:{ ...current, preparing } });
  if (runpodRecord(reserved).preparing?.claim !== preparing.claim) throw problem('CONFLICT', 'Refresh the RunPod switches.', 409);
  let failure;
  try {
    if (await setReady(preset, endpoint, key, deps, ready) !== endpoint)
      throw problem('RUNPOD_CONFLICT', 'Check this endpoint in RunPod.', 409);
  } catch (error) {
    failure = error?.studioSafe && !String(error.message).includes(key) ? error :
      problem('PROVIDER_UNAVAILABLE', 'RunPod could not confirm the worker limit. Check this endpoint and retry.', 502);
  }
  const next = { ...(failure ? current : value) };
  delete next.preparing;
  let saved;
  try {
    saved = await store.recordPut({ ...reference, version:reserved.version, value:next });
  } catch (error) {
    // A concurrent master switch or key rotation takes priority. Only clear
    // our own lease, without changing the new master state or credentials.
    if (error.code !== 'CONFLICT') throw error;
    const latest = await store.recordGet(reference);
    const { preparing:lock, ...live } = runpodRecord(latest);
    if (lock?.claim === preparing.claim) {
      if (!failure && !ready) live.model_ids = live.model_ids.filter(m=>m!==id);
      await store.recordPut({ ...reference, version:latest.version, value:live });
    }
    throw error;
  }
  if (failure) throw failure;
  return saved;
}
async function runpodSettings(action, body, store, deps) {
  const reference = ref(RUNPOD_ID), row = await store.recordGet(reference);
  const current = runpodRecord(row), { env, actor } = deps;
  if (action === 'external_model_runpod_prepare') return prepareRunpod(body, row, current, store, deps);
  if (action === 'external_model_runpod_status') {
    let key;
    try { key = runpodToken(current, deps); }
    catch { return runpodStatus(row, env); }
    return runpodStatus(row, env, await runpodHealth(key, deps));
  }
  const { enabled, version, api_key, forget, model_ids = current.model_ids } = body;
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(version) || version < 0 ||
      (forget !== undefined && (forget !== true || enabled)) ||
      (api_key !== undefined && (!enabled || !validToken(api_key)))) {
    throw problem('INVALID_REQUEST', 'Check the RunPod switch and API key.');
  }
  selection(model_ids, current.endpoints);
  if (version !== (row?.version ?? 0)) throw problem('CONFLICT', 'RunPod settings changed. Refresh and try again.', 409);
  const changed = presets.filter(p=>model_ids.includes(p.id) !== current.model_ids.includes(p.id));
  if (changed.length && (changed.length !== 1 || !enabled || !current.enabled || api_key || forget)) {
    throw problem('INVALID_REQUEST', 'Switch one community model at a time while RunPod is on.');
  }
  if (!row && (await listModels(store)).length >= MAX_MODELS) {
    if (!enabled) return runpodStatus(null, env);
    throw problem('CAPACITY_LIMIT', 'Remove an unused model before enabling RunPod.', 409);
  }
  // Disabling or forgetting always works offline, including after a vault key
  // rotation. Keep a versioned disabled record to prevent stale re-enables.
  const value = { ...current, kind:'runpod', enabled, model_ids };
  if (api_key) value.secret = vault.seal({ api_key }, runpodContext(actor.owner_hash), env);
  else if (forget) delete value.secret;
  let checks;
  if (enabled) {
    const key = api_key || runpodToken(value, deps);
    if (!key) throw problem('RUNPOD_KEY_REQUIRED', 'Enter a RunPod API key to switch on these models.');
    checks = await runpodHealth(key, deps);
    const selected = model_ids.filter(id => RUNPOD_BY_ID.has(id));
    const required = selected.length ? selected.map(id => checks.get(id)) : [...checks.values()];
    if (!changed.length && !required.some(health => health === 'ok' || health === 'unlisted')) {
      if (required.includes('unauthorized')) throw problem('PROVIDER_AUTH', 'RunPod rejected this API key. Check its permissions.', 403);
      throw problem('PROVIDER_UNAVAILABLE', 'RunPod could not verify a selected endpoint. Try again later.', 502);
    }
    if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
  }
  const saved = changed.length ? await switchEndpoint(changed[0], row, current, value, store, deps)
    : await store.recordPut({ ...reference, version:row?.version ?? null, value });
  if (!saved || saved.version <= version || runpodRecord(saved).enabled !== enabled) {
    throw problem('STORAGE_UNAVAILABLE', 'Refresh to check the saved RunPod switch.', 503);
  }
  return runpodStatus(saved, env, checks);
}

function configuration({ name, base_url, model, api_key = '' }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw problem('INVALID_NAME', 'Enter a model name up to 80 characters.');
  }
  if (typeof model !== 'string' || !/^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,199}$/.test(model)) {
    throw problem('INVALID_MODEL', 'Enter the exact model ID from your provider.');
  }
  if (typeof api_key !== 'string' || !/^[!-~]{0,4096}$/.test(api_key)) {
    throw problem('INVALID_TOKEN', 'Enter the API key without spaces or a Bearer prefix.');
  }
  if (typeof base_url !== 'string' || base_url.length > 1024 || !/^https:\/\//i.test(base_url) ||
      /[\s?#@\\%]/.test(base_url) || /\/\.{1,2}(?:\/|$)/.test(base_url)) {
    throw problem('INVALID_URL', 'Enter a public HTTPS API base URL without credentials or query parameters.');
  }
  const url = publicUrl(base_url);
  const path = url.pathname.replace(/\/+$/, '') || '/v1';
  if (!/^\/[A-Za-z0-9._~+/-]+$/.test(path) || /\/(?:models|chat\/completions)$/i.test(path)) {
    throw problem('INVALID_URL', 'Use the API base URL, such as https://api.example.com/v1.');
  }
  if (api_key && [name, model, base_url].some(field => field === api_key || (api_key.length >= 8 && field.includes(api_key)))) {
    throw problem('INVALID_TOKEN', 'Keep the API key in the key field only.');
  }
  return { name: name.trim(), model, base_url: url.origin + path, api_key };
}

function chatBody({ messages, max_tokens = 2048 }, model) {
  if (!Number.isSafeInteger(max_tokens) || max_tokens < 1 || max_tokens > 16384 ||
      !Array.isArray(messages) || !messages.length || messages.length > 128) {
    throw problem('INVALID_REQUEST', 'Send 1–128 messages and request 1–16,384 output tokens.');
  }
  const safe = messages.map(row => {
    if (!['system', 'user', 'assistant'].includes(row?.role) ||
        typeof row.content !== 'string' || !row.content.trim() || row.content.includes('\0') ||
        Object.keys(row).some(k => k !== 'role' && k !== 'content')) {
      throw problem('INVALID_MESSAGE', 'Send text messages with a system, user or assistant role.');
    }
    return { role: row.role, content: row.content };
  });
  const json = JSON.stringify({ model, messages: safe, max_tokens, stream: false });
  if (Buffer.byteLength(json) > 131072) throw problem('REQUEST_TOO_LARGE', 'This chat exceeds the model request limit.', 413);
  return json;
}

async function provider(config, deps, body) {
  if (config.custom && !body) throw problem('INVALID_REQUEST', 'This model only supports confirmed chat requests.');
  const send = config.custom === true && config.runpod === true ? runpodChat : request;
  const response = await send(config.base_url + (body ? '/chat/completions' : '/models'), {
    method: body ? 'POST' : 'GET', body, signal: deps.signal, accept: 'application/json',
    maxBytes: body ? 1024 * 1024 : 4 * 1024 * 1024, timeoutMs: body ? 115000 : 12000,
    headers: {
      ...(config.api_key ? { Authorization: 'Bearer ' + config.api_key } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    }
  }, deps);
  // Never relay provider errors, redirects, request headers or raw payloads.
  const status = response.status;
  if (status === 401 || status === 403) throw problem('PROVIDER_AUTH', 'Check the provider API key and model access.', 403);
  if (status === 429) throw problem('PROVIDER_RATE_LIMIT', 'The provider rate limit was reached. Try again later.', 429);
  if (status >= 300 && status < 400) throw problem('PROVIDER_REDIRECT', 'Enter the final API base URL. Redirects are blocked.', 502);
  if (status === 404) throw problem('PROVIDER_ENDPOINT', 'Check the API base path and model ID.', 502);
  if (status < 200 || status >= 300) throw problem('PROVIDER_RESPONSE', 'The provider rejected the model request.', 502);
  try { return JSON.parse(response.text); }
  catch { throw problem('PROVIDER_RESPONSE', 'The model provider returned invalid JSON.', 502); }
}

async function verify(config, deps) {
  const result = await provider(config, deps);
  if (!Array.isArray(result?.data)) throw problem('PROVIDER_RESPONSE', 'The provider did not return a model list.', 502);
  const verified = result.data.some(entry => entry?.id === config.model);
  return { verified, message: verified ? 'Provider lists this model.' : 'The provider does not list that model ID for this key.' };
}

async function api(action, body, deps) {
  // admin-studio has already verified the session, owner hash, and CSRF.
  const { actor, env, db } = deps;
  if (actor?.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating) {
    throw problem('ACCESS_DENIED', 'Sign in to the ADMIN workspace.', 403);
  }
  const owner = actor.owner_hash, store = createStudioStore({ db, ownerHash: owner });
  if (['external_model_runpod', 'external_model_runpod_status', 'external_model_runpod_prepare'].includes(action)) {
    return runpodSettings(action, body, store, deps);
  }
  const unpack = (row, uuid) => configuration(vault.open(row.value.secret, context(owner, uuid), env));
  if (action === 'external_models') {
    const models = (await listModels(store)).flatMap(row => {
      const uuid = row.key.slice(PREFIX.length);
      if (!row.key.startsWith(PREFIX) || !ID.test('external-' + uuid + ':chat')) {
        throw problem('STORAGE_UNAVAILABLE', 'Unable to read saved models.', 503);
      }
      if (uuid === RUNPOD_ID) {
        const value = runpodRecord(row);
        if (!value.enabled) return [];
        const custom = customOptions(value).filter(o => o.enabled && o.prepared && !o.unsupported)
          .map(o => ({ ...o, base_url:customBase(value, o.id) }));
        return [...runpodOptions(value).filter(model => model.enabled), ...custom];
      }
      if (managedModel(managedId(uuid))) return [];
      return summary(uuid, unpack(row, uuid));
    });
    return { models };
  }
  if (action === 'external_model_add') {
    const config = configuration(body), uuid = randomUUID();
    if (managedModel(managedId(uuid))) throw problem('CONFLICT', 'Try adding this model again.', 409);
    const secret = vault.seal(config, context(owner, uuid), env);
    if ((await listModels(store)).length >= MAX_MODELS) {
      throw problem('CAPACITY_LIMIT', 'Remove an unused model before adding another.', 409);
    }
    const check = await verify(config, deps);
    if (!check.verified) throw problem('MODEL_UNAVAILABLE', check.message, 400);
    if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
    await store.recordPut({ ...ref(uuid), version: null, value: { secret } });
    return { model: summary(uuid, config) };
  }
  const uuid = typeof body.id === 'string' && ID.exec(body.id)?.[1];
  if (!uuid) throw problem('INVALID_MODEL', 'Select a saved external model.');
  const managed = managedModel(body.id);
  const poll = action === 'external_model_job_status', cancel = action === 'external_model_job_cancel';
  if ((poll || cancel || Object.hasOwn(body, 'request_id')) && !managed?.asyncJob)
    throw problem('INVALID_MODEL', 'Choose a queued RunPod model.');
  if (!managed && Object.hasOwn(body, 'confirm_runpod')) throw problem('INVALID_MODEL', 'Select the managed RunPod model.');
  if (managed && action === 'external_model_remove') {
    throw problem('MANAGED_MODEL', 'Use the RunPod switch to disable this model or forget its key.', 409);
  }
  const row = await store.recordGet(ref(managed ? RUNPOD_ID : uuid));
  if (!row) throw problem('MODEL_UNAVAILABLE', 'This model is no longer saved.', 404);
  if (action === 'external_model_remove') {
    await store.recordDelete({ ...ref(uuid), version: row.version });
    return { removed: true };
  }
  let config;
  if (managed) {
    const value = runpodRecord(row);
    // A shutdown must not strand a billable job. Only cancellation remains
    // available when this model is disabled, and it needs an owner-bound job.
    if (!cancel && (!value.enabled || !value.model_ids.includes(body.id))) throw problem('MODEL_UNAVAILABLE', 'This RunPod model is switched off.', 409);
    if (!cancel && managed.custom && value.preparing?.id === body.id && value.preparing.expires > (deps.now || Date.now)())
      throw problem('CONFLICT', 'Wait for the model switch to finish.', 409);
    if (action === 'external_model_chat' && body.confirm_runpod !== true) {
      throw problem('RUNPOD_CONFIRMATION', 'Confirm paid RunPod use for this request.', 403);
    }
    if (managed.custom && action === 'external_model_test') {
      return { verified:false, message:'Setup saved. Only a confirmed paid chat can test this model.' };
    }
    const key = runpodToken(value, deps);
    if (action === 'external_model_test') {
      const health = (await runpodHealth(key, deps, [managed])).get(managed.id);
      return { verified:health === 'ok', message: health === 'ok' ? 'RunPod lists this model.' :
        health === 'unlisted' ? 'The endpoint responded but did not list this variant.' : 'Check the RunPod key and endpoint status.' };
    }
    if (!key) throw problem('RUNPOD_KEY_REQUIRED', 'Configure a RunPod API key before using this model.', 409);
    config = { ...managed, api_key:key, base_url:managed.custom ? customBase(value, body.id) : managed.base_url };
  } else {
    config = unpack(row, uuid);
    if (action === 'external_model_test') return verify(config, deps);
  }
  if (!poll && !cancel && action !== 'external_model_chat') throw problem('UNKNOWN_ACTION', 'Choose a supported model action.', 404);
  const payload = poll || cancel ? null : chatBody(body, config.model);
  const endpoint = managed?.custom ? row.value.endpoints[body.id] : null;
  async function stillEnabled() {
    const latest = await store.recordGet(ref(RUNPOD_ID));
    if (latest?.version !== row.version || !latest.value.enabled ||
        !latest.value.model_ids.includes(body.id) || latest.value.endpoints[body.id] !== endpoint) {
      throw problem('CONFLICT', 'RunPod settings changed. Choose the model again before sending.', 409);
    }
  }
  if (managed?.custom && payload) {
    // No paid job is ever submitted without checking image, workers, model
    // and GPU selection. Status reads and cancellation cannot wake a worker.
    if (await verifyEndpoint(managed, endpoint, config.api_key, deps) !== endpoint)
      throw problem('RUNPOD_CONFLICT', 'RunPod could not verify the selected endpoint.', 409);
    if (!managed.asyncJob) await stillEnabled();
  }
  let result;
  if (managed?.asyncJob) {
    const queue = jobs.queue({ managed, endpoint, token:config.api_key, store, deps, stillEnabled });
    if (cancel) return queue.cancel(body.job);
    const outcome = poll ? await queue.status(body.job) : await queue.submit(body.request_id, payload);
    if (outcome.pending) return outcome;
    result = outcome.output;
  } else result = await provider(config, deps, payload);
  return replyText(result, managed, config.api_key);
}

function replyText(result, managed, key) {
  const choice = result?.choices?.[0], content = choice?.message?.content;
  // A model can emit a reasoning prefix with only a closing tag. Discard that
  // entire prefix and never expose an unfinished reasoning block.
  const text = managed && typeof content === 'string'
    ? content.split(/<\/think\s*>/i).at(-1).split(/<think\b/i, 1)[0].trim() : content;
  if (choice?.finish_reason === 'length') throw problem('OUTPUT_LIMIT', 'The reply reached the output limit. Request a shorter reply.', 502);
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || choice.message.tool_calls?.length ||
      choice.message.function_call || (key && text.includes(key))) {
    throw problem('PROVIDER_RESPONSE', 'The provider did not return a usable text reply.', 502);
  }
  if (Buffer.byteLength(text) > 64000) throw problem('OUTPUT_LIMIT', 'The reply exceeds the Studio history limit.', 502);
  return { text };
}

// The marketing engine asks here without anybody signed in. The owner's switch, choice of models and saved key hold as
// they do in Studio. Only the public endpoints, paid by the word, are used: a private one would rent a GPU.
// An account without credit refuses everything, so a model that was refused rests for a while.
const resting = new Map(), REST = 5 * 60000;
async function hosted(ids, { store, actor, env, now = Date.now }) {
  const value = runpodRecord(await store.recordGet(ref(RUNPOD_ID))), key = value.enabled ? runpodToken(value, { actor, env }) : '';
  const models = key ? ids.map(id => RUNPOD_MODELS.find(model => model.model === id)).filter(model => model && value.model_ids.includes(model.id)) : [];
  const awake = models.filter(model => !(resting.get(actor.owner_hash + model.id) > now()));
  if (!awake.length) throw problem('HOSTED_UNAVAILABLE', 'No RunPod model is available.', 503);
  return { key, models: awake };
}
async function hostedChat(model, key, { messages, max_tokens }, deps) {
  const rest = deps.actor.owner_hash + model.id;
  try { const text = replyText(await provider({ ...model, api_key: key }, deps, chatBody({ messages, max_tokens }, model.model)), model, key).text; resting.delete(rest); return text; }
  catch (error) { if (['PROVIDER_AUTH', 'PROVIDER_RESPONSE', 'PROVIDER_ENDPOINT'].includes(error.code)) resting.set(rest, (deps.now || Date.now)() + REST); throw error; }
}

module.exports = { api, fields, hosted, hostedChat };
