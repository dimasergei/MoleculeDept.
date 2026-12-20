'use strict';

// Dedicated credentials for text-only OpenAI-compatible endpoints. Only the
// fixed managed RunPod adapter can use the server's RunPod credential.
const { randomUUID } = require('node:crypto');
const { publicUrl, request, problem } = require('./studio-network');
const { createStudioStore } = require('./studio-store');
const vault = require('./studio-crypto');

const fields = Object.freeze({
  external_models: [],
  external_model_add: ['name', 'base_url', 'model', 'api_key'],
  external_model_test: ['id'],
  external_model_remove: ['id'],
  external_model_chat: ['id', 'messages', 'max_tokens', 'confirm_runpod'],
  external_model_runpod_status: [],
  external_model_runpod: ['enabled', 'version', 'api_key', 'forget']
});
const ID = /^external-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}):chat$/;
const PREFIX = 'external-model:';
const MAX_MODELS = 100;
const ref = uuid => ({ namespace: 'job', key: PREFIX + uuid });
const listModels = store => store.recordList({ namespace:'job', prefix:PREFIX, limit:MAX_MODELS });
const context = (owner, uuid) => owner + ':' + PREFIX + uuid;
const summary = (uuid, { name, base_url, model }) => ({ id: 'external-' + uuid + ':chat', name, base_url, model });

// This is the on-demand Model API. Its switch never creates or starts a Pod.
const RUNPOD_ID = '764a9453-d3e3-4fd1-8ca0-b98bfbb98816';
const RUNPOD = Object.freeze({
  name: 'Qwen3 32B · RunPod',
  base_url: 'https://api.runpod.ai/v2/qwen3-32b-awq/openai/v1',
  model: 'Qwen/Qwen3-32B-AWQ'
});
const runpodContext = owner => owner + ':runpod-model-key:' + RUNPOD_ID;
const validToken = key => typeof key === 'string' && /^[!-~]{1,4096}$/.test(key);
function runpodRecord(row) {
  if (!row) return { enabled: false };
  const value = row.value;
  if (row.key !== ref(RUNPOD_ID).key || value?.kind !== 'runpod' || typeof value.enabled !== 'boolean' ||
      !Number.isSafeInteger(row.version) || row.version < 1) {
    throw problem('INVALID_MODEL', 'Unable to identify the saved RunPod settings.', 409);
  }
  return value;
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
async function runpodHealth(key, deps) {
  if (!key) return 'missing';
  try {
    const result = await request('https://api.runpod.ai/v2/qwen3-32b-awq/health', {
      method: 'GET', headers: { Authorization: 'Bearer ' + key }, accept: 'application/json',
      maxBytes: 65536, timeoutMs: 9000, signal: deps.signal
    }, deps);
    if (result.status === 401 || result.status === 403) return 'unauthorized';
    if (result.status !== 200) return 'unavailable';
    const data = JSON.parse(result.text);
    const counters = group => group && typeof group === 'object' && !Array.isArray(group) &&
      Object.values(group).some(n => Number.isSafeInteger(n) && n >= 0);
    return !data.error && counters(data.jobs) && counters(data.workers) ? 'ok' : 'unavailable';
  } catch (err) {
    if (err.code === 'STOPPED') throw err;
    return 'unavailable';
  }
}
function runpodStatus(row, env, health) {
  const value = runpodRecord(row), saved = Object.hasOwn(value, 'secret');
  const configured = saved || Boolean(serverToken(env));
  return { enabled:value.enabled, configured, saved, version:row?.version ?? 0,
    health: health || (configured ? 'unavailable' : 'missing') };
}
async function runpodSettings(action, body, store, deps) {
  const reference = ref(RUNPOD_ID), row = await store.recordGet(reference);
  const current = runpodRecord(row), { env, actor } = deps;
  if (action === 'external_model_runpod_status') {
    let key;
    try { key = runpodToken(current, deps); }
    catch { return runpodStatus(row, env, 'unavailable'); }
    return runpodStatus(row, env, await runpodHealth(key, deps));
  }
  const { enabled, version, api_key, forget } = body;
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(version) || version < 0 ||
      (forget !== undefined && (forget !== true || enabled)) ||
      (api_key !== undefined && (!enabled || !validToken(api_key)))) {
    throw problem('INVALID_REQUEST', 'Check the RunPod switch and API key.');
  }
  if (version !== (row?.version ?? 0)) throw problem('CONFLICT', 'RunPod settings changed. Refresh and try again.', 409);
  if (!row && (await listModels(store)).length >= MAX_MODELS) {
    if (!enabled) return runpodStatus(null, env);
    throw problem('CAPACITY_LIMIT', 'Remove an unused model before enabling RunPod.', 409);
  }
  // Disabling or forgetting always works offline, including after a vault key
  // rotation. Keep a versioned disabled record to prevent stale re-enables.
  const value = { kind:'runpod', enabled };
  if (api_key) value.secret = vault.seal({ api_key }, runpodContext(actor.owner_hash), env);
  else if (!forget && Object.hasOwn(current, 'secret')) value.secret = current.secret;
  let health;
  if (enabled) {
    health = await runpodHealth(api_key || runpodToken(value, deps), deps);
    if (health === 'missing') throw problem('RUNPOD_KEY_REQUIRED', 'Enter a RunPod API key to switch on this model.');
    if (health === 'unauthorized') throw problem('PROVIDER_AUTH', 'RunPod rejected this API key. Check its permissions.', 403);
    if (health !== 'ok') throw problem('PROVIDER_UNAVAILABLE', 'RunPod could not verify this endpoint. Try again later.', 502);
    if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
  }
  const saved = await store.recordPut({ ...reference, version:row?.version ?? null, value });
  if (!saved || saved.version <= version || runpodRecord(saved).enabled !== enabled) {
    throw problem('STORAGE_UNAVAILABLE', 'Refresh to check the saved RunPod switch.', 503);
  }
  return runpodStatus(saved, env, health);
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
  const response = await request(config.base_url + (body ? '/chat/completions' : '/models'), {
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
  if (action === 'external_model_runpod' || action === 'external_model_runpod_status') {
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
        return runpodRecord(row).enabled ? [{ ...summary(uuid, RUNPOD), runpod:true }] : [];
      }
      return summary(uuid, unpack(row, uuid));
    });
    return { models };
  }
  if (action === 'external_model_add') {
    const config = configuration(body), uuid = randomUUID();
    if (uuid === RUNPOD_ID) throw problem('CONFLICT', 'Try adding this model again.', 409);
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
  const managed = uuid === RUNPOD_ID;
  if (!managed && Object.hasOwn(body, 'confirm_runpod')) throw problem('INVALID_MODEL', 'Select the managed RunPod model.');
  if (managed && action === 'external_model_remove') {
    throw problem('MANAGED_MODEL', 'Use the RunPod switch to disable this model or forget its key.', 409);
  }
  const row = await store.recordGet(ref(uuid));
  if (!row) throw problem('MODEL_UNAVAILABLE', 'This model is no longer saved.', 404);
  if (action === 'external_model_remove') {
    await store.recordDelete({ ...ref(uuid), version: row.version });
    return { removed: true };
  }
  let config;
  if (managed) {
    const value = runpodRecord(row);
    if (!value.enabled) throw problem('MODEL_UNAVAILABLE', 'RunPod is switched off.', 409);
    if (action === 'external_model_chat' && body.confirm_runpod !== true) {
      throw problem('RUNPOD_CONFIRMATION', 'Confirm paid RunPod use for this request.', 403);
    }
    const key = runpodToken(value, deps);
    if (action === 'external_model_test') {
      const verified = (await runpodHealth(key, deps)) === 'ok';
      return { verified, message: verified ? 'RunPod endpoint health verified.' : 'Check the RunPod key and endpoint status.' };
    }
    if (!key) throw problem('RUNPOD_KEY_REQUIRED', 'Configure a RunPod API key before using this model.', 409);
    config = { ...RUNPOD, api_key:key };
  } else {
    config = unpack(row, uuid);
    if (action === 'external_model_test') return verify(config, deps);
  }
  if (action !== 'external_model_chat') throw problem('UNKNOWN_ACTION', 'Choose a supported model action.', 404);
  const result = await provider(config, deps, chatBody(body, config.model));
  const choice = result?.choices?.[0], content = choice?.message?.content;
  // Qwen can emit a reasoning prefix with only a closing tag. Discard that
  // entire prefix and never expose an unfinished reasoning block.
  const text = managed && typeof content === 'string'
    ? content.split(/<\/think\s*>/i).at(-1).split(/<think\b/i, 1)[0].trim() : content;
  if (choice?.finish_reason === 'length') throw problem('OUTPUT_LIMIT', 'The reply reached the output limit. Request a shorter reply.', 502);
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || choice.message.tool_calls?.length ||
      choice.message.function_call || (config.api_key && text.includes(config.api_key))) {
    throw problem('PROVIDER_RESPONSE', 'The provider did not return a usable text reply.', 502);
  }
  if (Buffer.byteLength(text) > 64000) throw problem('OUTPUT_LIMIT', 'The reply exceeds the Studio history limit.', 502);
  return { text };
}

module.exports = { api, fields };
