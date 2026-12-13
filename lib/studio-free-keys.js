'use strict';

const { ownerHash } = require('./admin-auth');
const { createStudioStore } = require('./studio-store');
const { problem } = require('./studio-network');
const vault = require('./studio-crypto');

const providers = new Set(['inferway', 'kitani', 'malibu', 'unlid', 'crowllm', 'abusegpt', 'kyrune', 'electronhub', 'groq']);
function dedicatedKey(id, env) {
  if (!providers.has(id)) throw problem('INVALID_PROVIDER', 'Choose a supported Free provider.');
  // Never inherit general-purpose keys that may be attached to paid accounts.
  return env['STUDIO_FREE_' + id.toUpperCase() + '_API_KEY'];
}
function validateKey(key) {
  if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key)) {
    throw problem('INVALID_TOKEN', 'Enter the API key without spaces or a Bearer prefix.');
  }
  return key;
}
function authorize({ actor, env = process.env }, write) {
  if (!actor || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' || actor.impersonating ||
      (actor.method !== 'session' && (write || actor.method !== 'worker')) || actor.owner_hash !== ownerHash(env)) {
    throw problem('ACCESS_DENIED', 'Sign in to the ADMIN workspace.', 403);
  }
}
function record(id, deps) {
  const owner = deps.actor?.owner_hash || ownerHash(deps.env || process.env);
  const store = deps.store?.recordGet ? deps.store : createStudioStore({
    ownerHash: owner, db: deps.db || require('./inventory-db').inventoryDb()
  });
  // Like cloud-browser profiles, use durable server state. OAuth records expire
  // in 15 minutes and connection records appear in the user-facing MCP list.
  const context = owner + ':free-provider:' + id;
  const ref = { namespace: 'job', key: 'free-provider:' + vault.digest(context) };
  return { store, ref, context };
}

// Server-only. A trusted background lookup can run without a browser session.
async function get(id, deps = {}) {
  const env = deps.env || process.env;
  if (deps.actor) authorize(deps, false);
  const key = dedicatedKey(id, env);
  if (key) return validateKey(key);
  if (!vault.configured(env)) return null;
  const { store, ref, context } = record(id, deps);
  const row = await store.recordGet(ref);
  if (!row) return null;
  const value = vault.open(row.value.secret, context, env);
  return value?.unfunded === true ? validateKey(value.api_key) : null;
}

async function change(body, deps, deleting) {
  authorize(deps, true);
  const env = deps.env || process.env, id = body?.provider_id;
  const fields = deleting ? ['provider_id'] : ['provider_id', 'api_key', 'unfunded'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !fields.includes(k))) {
    throw problem('INVALID_REQUEST', 'Check the Free provider settings.');
  }
  if (dedicatedKey(id, env)) {
    throw problem('SERVER_MANAGED_KEY', 'This key is managed in server settings.', 409);
  }
  if (!deleting && body.unfunded !== true) {
    throw problem('UNFUNDED_KEY_REQUIRED', 'Confirm this dedicated account has no balance or payment method.');
  }
  const { store, ref, context } = record(id, deps);
  const secret = deleting ? null : vault.seal({ api_key: validateKey(body.api_key), unfunded: true }, context, env);
  const current = await store.recordGet(ref);
  if (deleting) {
    if (current) await store.recordDelete({ ...ref, version: current.version });
  } else {
    await store.recordPut({ ...ref, version: current?.version ?? null, value: { secret } });
  }
  return { ok: true, provider_id: id, key_saved: !deleting };
}

module.exports = {
  get,
  save: (body, deps = {}) => change(body, deps, false),
  remove: (body, deps = {}) => change(body, deps, true)
};
