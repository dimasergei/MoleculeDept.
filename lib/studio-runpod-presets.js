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
const BLACKWELL_IMAGE = 'runpod/worker-v1-vllm:v2.33.0';
const LARGE_INIT_SECONDS = 5400;
const pending = new Map();
const digest = value => createHash('sha256').update(value).digest('hex');
const endpointId = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(value);
const invalid = () => problem('PROVIDER_RESPONSE', 'RunPod returned incomplete endpoint settings. Check the endpoint before retrying.', 502);
const conflict = field => problem('RUNPOD_CONFLICT', 'Check the RunPod endpoint’s ' + field + '. It does not match this preset.', 409);

// This worker may clear *_REVISION after a failed download. Pass all pins as
// CLI arguments so even an internal retry cannot resolve to a moving branch.
function largeModelEnv(item) {
  if (!item.asyncJob) return {};
  const rev = item.revision;
  if (!/^[a-f0-9]{40}$/.test(rev)) throw problem('INVALID_MODEL', 'Check the model revision.');
  const base = {
    VLLM_ENGINE_READY_TIMEOUT_S:'5200', VLLM_STARTUP_TIMEOUT:'5300',
    REASONING_PARSER:item.runtime
  };
  const args = '--revision ' + rev + ' --tokenizer-revision ' + rev + ' --language-model-only';
  if (item.runtime === 'kimi_k3') {
    // Only this checkpoint requires repository code. Pin it separately and
    // never pass the owner's RunPod, Studio or plugin credentials to the worker.
    return { ...base, LOAD_FORMAT:'fastsafetensors', TRUST_REMOTE_CODE:'true',
      VLLM_EXTRA_ARGS:args + ' --code-revision ' + rev + ' --disable-flashinfer-autotune' };
  }
  if (item.runtime === 'deepseek_v41') {
    // Use the native DeepSeek config for the flat text-only checkpoint.
    // It supplies the vision defaults the vLLM wrapper still reads.
    return { ...base, DTYPE:'bfloat16', KV_CACHE_DTYPE:'fp8',
      VLLM_EXTRA_ARGS:args + ' --hf-overrides \'{"model_type":"deepseek_v41"}\'' +
        ' --engram-config \'{"cpu_offload":false}\'' +
        ' --attention-config \'{"backend":"FLASHINFER_MLA_SPARSE_DSV41","indexer_kv_dtype":"mxfp4","indexer_sparse_logits":true}\'' };
  }
  throw problem('INVALID_MODEL', 'Check the selected runtime.');
}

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
    name: 'pure-studio-' + label + '-' + identity, type: 'QUEUE', image: item.asyncJob ? BLACKWELL_IMAGE : IMAGE,
    disk: item.disk, gpu: { pools: item.pools, count: item.count },
    // Parked endpoints take no slots from the account-wide max-worker quota.
    workers: { min: 0, max: 0, idleTimeout: 5, ...(item.asyncJob && {initTimeout:LARGE_INIT_SECONDS}) },
    scaling: { type: 'QUEUE_DELAY', queueDelay: 1 }, flashboot: 'OFF',
    env: {
      MODEL_NAME: item.model, TRUST_REMOTE_CODE: 'false', LOAD_FORMAT: 'safetensors',
      MAX_MODEL_LEN: String(item.maxModelLen), TENSOR_PARALLEL_SIZE: String(item.count),
      MAX_NUM_SEQS: '4', MAX_CONCURRENCY: '4', ENFORCE_EAGER: 'true',
      LANGUAGE_MODEL_ONLY: 'true',
      ...(item.tokenizerMode && { TOKENIZER_MODE: item.tokenizerMode }),
      ...(item.ignorePatterns && { IGNORE_PATTERNS: item.ignorePatterns }),
      ...(item.engramGpu && { VLLM_EXTRA_ARGS: '--engram-config.cpu_offload false' }),
      ...largeModelEnv(item)
    }
  };
}

async function control(path, key, deps, config, method = config ? 'POST' : 'GET') {
  const response = await request(CONTROL + path, {
    method, accept: 'application/json', signal: deps.signal,
    timeoutMs: 15000, maxBytes: 4194304,
    body: config ? JSON.stringify(config) : undefined,
    headers: { Authorization: 'Bearer ' + key,
      // RunPod replays an identical create for 24h, including after a lost
      // response. A changed body or deleted endpoint returns a conflict.
      ...(config && { 'Content-Type': 'application/json' }),
      ...(method === 'POST' && { 'Idempotency-Key': config.name }) }
  }, deps);
  const { status } = response;
  let data;
  try { data = JSON.parse(response.text); } catch {}
  if (config && [400, 403, 409, 422, 429].includes(status)) {
    const reason = [data?.code, data?.title, data?.detail, data?.error, data?.message]
      .filter(s => typeof s === 'string').join(' ');
    if (/worker/i.test(reason) && /quota|exceed|limit|too many/i.test(reason)) {
      throw problem('RUNPOD_WORKER_LIMIT', 'RunPod’s total worker limit was reached. Pause another model or increase the Serverless worker limit.', 409);
    }
  }
  if (status === 401) throw problem('PROVIDER_AUTH', 'RunPod rejected this API key. Replace the key and try again.', 403);
  if (status === 403) {
    throw problem('PROVIDER_AUTH', config ? 'The RunPod key needs Developer API → Serverless write permission to create or update endpoints.' :
      'The RunPod key needs Developer API → Serverless read permission to check endpoints. Inference access alone is insufficient.', 403);
  }
  if (status === 400 || status === 422) {
    // Never relay a problem+json detail. It can include credentials, account
    // details and URLs. Use only a fixed, local label to identify the field.
    const detail = data?.detail;
    const field = typeof detail === 'string' && [
      [/disk|storage/i, 'container disk size'], [/gpu|cuda|pool/i, 'GPU selection'],
      [/worker|idleTimeout/i, 'worker limits'], [/scal|queueDelay/i, 'scaling settings'],
      [/image|registry/i, 'worker image'], [/env/i, 'model settings'], [/cursor/i, 'endpoint listing']
    ].find(([pattern]) => pattern.test(detail))?.[1];
    throw problem('PROVIDER_RESPONSE', 'RunPod rejected the ' + (field || 'endpoint settings') + '. Check the preset and Serverless limits.', 502);
  }
  if (status === 409) throw problem('RUNPOD_CONFLICT', 'RunPod could not reuse this request. Check recent endpoints and account limits.', 409);
  if (status === 429) throw problem('PROVIDER_RATE_LIMIT', 'RunPod is rate limiting requests. Try again later.', 429);
  if (status === 404 && method !== 'POST') throw problem('MODEL_UNAVAILABLE', 'The RunPod endpoint was not found. Check the account and model.', 409);
  if (status !== (method === 'POST' ? 201 : 200)) {
    throw problem('PROVIDER_RESPONSE', 'RunPod could not confirm the endpoint. Check account limits and GPU availability.', 502);
  }
  if (!data) throw invalid();
  return data;
}

const empty = value => value == null || (Array.isArray(value) && !value.length);
function validate(endpoint, config, key, expectedMax = config.workers.max) {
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
  if (workers?.min !== 0 || ![0, 1].includes(workers.max) || workers.idleTimeout !== config.workers.idleTimeout ||
      (config.workers.initTimeout && workers.initTimeout !== config.workers.initTimeout) ||
      (expectedMax !== null && workers.max !== expectedMax)) throw conflict('worker limits');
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
  if (endpoint?.id && Object.keys(endpoint).length === 1) {
    return (await readConfig(config, endpoint.id, key, deps)).id;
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
async function readConfig(config, id, key, deps, expectedMax) {
  if (!endpointId(id) || id === key) throw invalid();
  const endpoint = await control('/' + id, key, deps);
  if (endpoint?.id !== id) throw conflict('identifier');
  validate(endpoint, config, key, expectedMax);
  return endpoint;
}

async function verify(preset, id, key, deps) {
  return (await readConfig(configuration(preset, key, deps), id, key, deps, 1)).id;
}

async function setReady(preset, id, key, deps, ready) {
  if (typeof ready !== 'boolean') throw problem('INVALID_REQUEST', 'Choose whether to activate this RunPod endpoint.');
  const config = configuration(preset, key, deps);
  config.workers.max = ready ? 1 : 0;
  // Accept either managed state before a transition, never a different
  // worker count, model, image or endpoint. Do not change inference settings.
  const current = await readConfig(config, id, key, deps, null);
  if (current.workers.max === config.workers.max) return id;
  const updated = await control('/' + id, key, deps, { workers:config.workers }, 'PATCH');
  if (updated?.id !== id) throw conflict('identifier');
  if (Object.keys(updated).length === 1) return (await readConfig(config, id, key, deps)).id;
  return validate(updated, config, key);
}

module.exports = { presets, provision, verify, setReady };
