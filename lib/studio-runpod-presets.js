'use strict';

// RunPod REST v2 control plane only. Neither discovery nor creation submits
// inference. The serverless:write route accepts image + env inline, so there
// is no template, storage or Pod API dependency.
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { request, problem } = require('./studio-network');
const presets = require('./studio-runpod-catalog');

const CONTROL = 'https://api.runpod.io/v2/serverless';
const IMAGE = 'runpod/worker-v1-vllm:v2.30.3';
const pending = new Map();
const digest = value => createHash('sha256').update(value).digest('hex');
const endpointId = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(value);
const invalid = () => problem('PROVIDER_RESPONSE', 'RunPod returned incomplete endpoint settings. Check the endpoint before retrying.', 502);
const conflict = field => problem('RUNPOD_CONFLICT', 'Check the RunPod endpoint’s ' + field + '. It does not match this preset.', 409);

function configuration(preset, key, deps) {
  // Use only the shipped catalog, even when the caller passes a display copy.
  const item = presets.find(p => p.id === preset?.id);
  if (!item?.custom || !item.runpod) throw problem('INVALID_MODEL', 'Choose a RunPod community model.');
  if (item.unsupported) throw problem('UNSUPPORTED_MODEL', item.unsupported, 409);
  if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key)) {
    throw problem('RUNPOD_KEY_REQUIRED', 'Configure a RunPod key before creating an endpoint.', 409);
  }
  if (deps.signal?.aborted) throw problem('STOPPED', 'The request was stopped.', 409);
  const identity = digest([deps.actor?.owner_hash, item.id].join(':')).slice(0, 24);
  const label = item.model.split('/').at(-1).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24);
  return {
    name: 'pure-studio-' + label + '-' + identity, type: 'QUEUE', image: IMAGE,
    disk: item.disk, gpu: { pools: item.pools, count: item.count },
    workers: { min: 0, max: 1, idleTimeout: 5 },
    scaling: { type: 'QUEUE_DELAY', queueDelay: 1 }, flashboot: 'OFF',
    env: {
      MODEL_NAME: item.model, TRUST_REMOTE_CODE: 'false', LOAD_FORMAT: 'safetensors',
      MAX_MODEL_LEN: String(item.maxModelLen), TENSOR_PARALLEL_SIZE: String(item.count),
      MAX_NUM_SEQS: '4', MAX_CONCURRENCY: '4', ENFORCE_EAGER: 'true',
      LANGUAGE_MODEL_ONLY: 'true',
      ...(item.tokenizerMode && { TOKENIZER_MODE: item.tokenizerMode }),
      ...(item.ignorePatterns && { IGNORE_PATTERNS: item.ignorePatterns }),
      ...(item.engramGpu && { VLLM_EXTRA_ARGS: '--engram-config.cpu_offload false' })
    }
  };
}

async function control(path, key, deps, config) {
  const response = await request(CONTROL + path, {
    method: config ? 'POST' : 'GET', accept: 'application/json', signal: deps.signal,
    timeoutMs: 15000, maxBytes: 4194304,
    body: config ? JSON.stringify(config) : undefined,
    headers: { Authorization: 'Bearer ' + key,
      // RunPod replays an identical create for 24h, including after a lost
      // response. A changed body or deleted endpoint returns a conflict.
      ...(config && { 'Content-Type': 'application/json', 'Idempotency-Key': config.name }) }
  }, deps);
  const { status } = response;
  if (status === 401) throw problem('PROVIDER_AUTH', 'RunPod rejected this API key. Replace the key and try again.', 403);
  if (status === 403) {
    throw problem('PROVIDER_AUTH', config ? 'Check the RunPod key and its Serverless write permission.' :
      'Check the RunPod key and its Serverless read permission.', 403);
  }
  if (status === 400 || status === 422) {
    // Never relay a problem+json detail. It can include credentials, account
    // details and URLs. Use only a fixed, local label to identify the field.
    let detail;
    try { detail = JSON.parse(response.text)?.detail; } catch {}
    const field = typeof detail === 'string' && [
      [/disk|storage/i, 'container disk size'], [/gpu|cuda|pool/i, 'GPU selection'],
      [/worker|idleTimeout/i, 'worker limits'], [/scal|queueDelay/i, 'scaling settings'],
      [/image|registry/i, 'worker image'], [/env/i, 'model settings'], [/cursor/i, 'endpoint listing']
    ].find(([pattern]) => pattern.test(detail))?.[1];
    throw problem('PROVIDER_RESPONSE', 'RunPod rejected the ' + (field || 'endpoint settings') + '. Check the preset and Serverless limits.', 502);
  }
  if (status === 409) throw problem('RUNPOD_CONFLICT', 'RunPod could not reuse this request. Check recent endpoints and account limits.', 409);
  if (status === 429) throw problem('PROVIDER_RATE_LIMIT', 'RunPod is rate limiting requests. Try again later.', 429);
  if (status === 404 && !config) throw problem('MODEL_UNAVAILABLE', 'The RunPod endpoint was not found. Check the account and model.', 409);
  if (status !== (config ? 201 : 200)) {
    throw problem('PROVIDER_RESPONSE', 'RunPod could not confirm the endpoint. Check account limits and GPU availability.', 502);
  }
  try { return JSON.parse(response.text); }
  catch { throw invalid(); }
}

const empty = value => value == null || (Array.isArray(value) && !value.length);
function validate(endpoint, config, key) {
  if (!endpointId(endpoint?.id) || endpoint.id === key) throw invalid();
  const { gpu, workers, scaling, mounts, image } = endpoint;
  if (endpoint.name !== config.name || endpoint.type !== config.type) throw conflict('identity or queue type');
  if (image !== config.image && image !== 'docker.io/' + config.image) throw conflict('worker image');
  if (endpoint.args || !empty(endpoint.cmd) || !empty(endpoint.entrypoint) || endpoint.registry ||
      !empty(endpoint.ports)) throw conflict('container settings');
  if (endpoint.disk !== config.disk || !empty(endpoint.networkVolumes) ||
      (mounts != null && (typeof mounts !== 'object' || !Object.values(mounts).every(empty)))) throw conflict('storage');
  if (!isDeepStrictEqual(endpoint.env, config.env)) throw conflict('model or environment');
  if (!Array.isArray(gpu?.pools) || !isDeepStrictEqual([...gpu.pools].sort(), [...config.gpu.pools].sort()) ||
      (gpu.count ?? 1) !== config.gpu.count) throw conflict('GPU selection');
  if (workers?.min !== 0 || workers.max !== 1 || workers.idleTimeout !== config.workers.idleTimeout) throw conflict('worker limits');
  if (scaling?.type !== config.scaling.type || scaling.queueDelay !== config.scaling.queueDelay ||
      (endpoint.flashboot ?? 'OFF') !== 'OFF') throw conflict('scaling settings');
  return endpoint.id;
}

// Serverless list entries include the entire endpoint configuration. Refuse
// to create a second endpoint if discovery is incomplete or ambiguous.
async function findOrCreate(config, key, deps) {
  const seen = new Set();
  let cursor = '', found;
  do {
    const page = await control('?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), key, deps);
    if (!Array.isArray(page?.endpoints) || typeof page.pagination?.hasNextPage !== 'boolean') throw invalid();
    for (const entry of page.endpoints) {
      if (typeof entry?.name !== 'string') throw invalid();
      if (entry.name !== config.name) continue;
      if (found) throw problem('RUNPOD_CONFLICT', 'Multiple RunPod endpoints match this preset. Resolve the duplicate names in RunPod.', 409);
      found = validate(entry, config, key);
    }
    if (!page.pagination.hasNextPage) break;
    cursor = page.pagination.nextCursor;
    if (typeof cursor !== 'string' || !cursor || cursor.length > 2048 || seen.has(cursor) || seen.size >= 99) throw invalid();
    seen.add(cursor);
  } while (cursor);
  if (found) return found;
  const endpoint = await control('', key, deps, config);
  if (endpoint?.name == null && endpoint?.image == null && endpoint?.env == null) {
    return verifyConfig(config, endpoint?.id, key, deps);
  }
  return validate(endpoint, config, key);
}

async function provision(preset, key, deps) {
  const config = configuration(preset, key, deps);
  const requestId = digest(key + ':' + config.name);
  if (pending.has(requestId)) return pending.get(requestId);
  const task = findOrCreate(config, key, deps);
  pending.set(requestId, task);
  try { return await task; }
  finally { pending.delete(requestId); }
}

// Recheck the saved endpoint before paid use. Unlike provision(), a missing
// endpoint can never trigger creation from here.
async function verifyConfig(config, id, key, deps) {
  if (!endpointId(id) || id === key) throw invalid();
  const endpoint = await control('/' + id, key, deps);
  if (endpoint?.id !== id) throw conflict('identifier');
  return validate(endpoint, config, key);
}

async function verify(preset, id, key, deps) {
  return verifyConfig(configuration(preset, key, deps), id, key, deps);
}

module.exports = { presets, provision, verify };
