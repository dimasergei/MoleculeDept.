'use strict';

// Dedicated owner credentials for text-only OpenAI-compatible endpoints. No
// ambient provider keys, plugin headers, tool calls, or fallback providers.
const { randomUUID } = require('node:crypto');
const { publicUrl, request, problem } = require('./studio-network');
const { createStudioStore } = require('./studio-store');
const vault = require('./studio-crypto');

const fields = Object.freeze({
  external_models: [],
  external_model_add: ['name', 'base_url', 'model', 'api_key'],
  external_model_test: ['id'],
  external_model_remove: ['id'],
  external_model_chat: ['id', 'messages', 'max_tokens']
});
const ID = /^external-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}):chat$/;
const PREFIX = 'external-model:';
const MAX_MODELS = 100;
const ref = uuid => ({ namespace: 'job', key: PREFIX + uuid });
const context = (owner, uuid) => owner + ':' + PREFIX + uuid;
const summary = (uuid, { name, base_url, model }) => ({ id: 'external-' + uuid + ':chat', name, base_url, model });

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
  const list = () => store.recordList({ namespace: 'job', prefix: PREFIX, limit: MAX_MODELS });
  const unpack = (row, uuid) => configuration(vault.open(row.value.secret, context(owner, uuid), env));
  if (action === 'external_models') {
    const models = (await list()).map(row => {
      const uuid = row.key.slice(PREFIX.length);
      if (!row.key.startsWith(PREFIX) || !ID.test('external-' + uuid + ':chat')) {
        throw problem('STORAGE_UNAVAILABLE', 'Unable to read saved models.', 503);
      }
      return summary(uuid, unpack(row, uuid));
    });
    return { models };
  }
  if (action === 'external_model_add') {
    const config = configuration(body), uuid = randomUUID();
    const secret = vault.seal(config, context(owner, uuid), env);
    if ((await list()).length >= MAX_MODELS) throw problem('CAPACITY_LIMIT', 'Remove an unused model before adding another.', 409);
    const check = await verify(config, deps);
    if (!check.verified) throw problem('MODEL_UNAVAILABLE', check.message, 400);
    if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
    await store.recordPut({ ...ref(uuid), version: null, value: { secret } });
    return { model: summary(uuid, config) };
  }
  const uuid = typeof body.id === 'string' && ID.exec(body.id)?.[1];
  if (!uuid) throw problem('INVALID_MODEL', 'Select a saved external model.');
  const row = await store.recordGet(ref(uuid));
  if (!row) throw problem('MODEL_UNAVAILABLE', 'This model is no longer saved.', 404);
  if (action === 'external_model_remove') {
    await store.recordDelete({ ...ref(uuid), version: row.version });
    return { removed: true };
  }
  const config = unpack(row, uuid);
  if (action === 'external_model_test') return verify(config, deps);
  if (action !== 'external_model_chat') throw problem('UNKNOWN_ACTION', 'Choose a supported model action.', 404);
  const result = await provider(config, deps, chatBody(body, config.model));
  const choice = result?.choices?.[0], text = choice?.message?.content;
  if (choice?.finish_reason === 'length') throw problem('OUTPUT_LIMIT', 'The reply reached the output limit. Request a shorter reply.', 502);
  if (typeof text !== 'string' || !text.trim() || text.includes('\0') || choice.message.tool_calls?.length ||
      choice.message.function_call || (config.api_key && text.includes(config.api_key))) {
    throw problem('PROVIDER_RESPONSE', 'The provider did not return a usable text reply.', 502);
  }
  if (Buffer.byteLength(text) > 64000) throw problem('OUTPUT_LIMIT', 'The reply exceeds the Studio history limit.', 502);
  return { text };
}

module.exports = { api, fields };
