'use strict';

// The largest checkpoints can take longer to start than one HTTP function.
// Submit once to /run and only ever read /status or stop that same job.
// https://docs.runpod.io/serverless/endpoints/send-requests
const vault = require('./studio-crypto');
const { request, problem } = require('./studio-network');
const TTL = 100 * 60 * 1000;
const ref = { namespace:'job', key:'runpod-queue' };
const unavailable = () => problem('MODEL_UNAVAILABLE', 'This RunPod job is unavailable or expired.', 409);
const invalid = () => problem('PROVIDER_RESPONSE', 'RunPod returned an invalid job response.', 502);
const uncertain = () => problem('RUNPOD_UNCONFIRMED', 'Check the job in RunPod before sending again. It may still be running and billing.', 502);
const stopped = () => problem('STOPPED', 'The RunPod job was cancelled.', 409);

function queue({ managed, endpoint, token, store, deps, stillEnabled }) {
  if (!managed?.asyncJob || !managed.custom || !managed.runpod || typeof endpoint !== 'string' ||
      !/^[a-zA-Z0-9]{1,64}$/.test(endpoint) || !token || endpoint === token) throw unavailable();
  const now = deps.now || Date.now;
  const base = 'https://api.runpod.ai/v2/' + endpoint + '/';
  const context = deps.actor.owner_hash + ':' + ref.key;
  const scope = vault.digest(managed.id + ':' + endpoint);
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && !id.includes(token);
  function checkHandle(handle) {
    if (typeof handle !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(handle))
      throw problem('INVALID_REQUEST', 'Choose a valid Studio request identifier.');
  }
  // One bounded, encrypted owner record. Store no chat, output or provider
  // credential. Reserve the ID atomically *before* any billable transmission.
  async function read() {
    const row = await store.recordGet(ref);
    if (!row) return { entries:[], version:null };
    const entries = vault.open(row.value.secret, context, deps.env);
    if (!Array.isArray(entries)) throw unavailable();
    return { entries, version:row.version };
  }
  function entry(entries, handle) {
    const job = entries.find(item => item.handle === handle && item.scope === scope);
    if (!job || job.until <= now() || job.closed) throw unavailable();
    return job;
  }
  async function update(change) {
    for (let n=0; n<4; n++) {
      const { entries, version } = await read();
      const result = change(entries);
      const value = { secret:vault.seal(entries, context, deps.env) };
      try {
        await store.recordPut({ ...ref, version, value });
        return result;
      } catch (err) {
        // Retry the metadata write only. /run never runs in this loop.
        if (err.code !== 'CONFLICT' || n === 3) throw err;
      }
    }
  }
  async function reserve(handle) {
    await update(entries => {
      if (entries.some(j => j.handle === handle)) throw problem('REQUEST_CONFLICT', 'This RunPod request was already submitted.', 409);
      // Keep recent IDs for duplicate suppression, never evict a running job.
      if (entries.length >= 96) {
        const i = entries.findIndex(j => j.closed || j.until <= now());
        if (i < 0) throw problem('CAPACITY_LIMIT', 'Wait for an existing RunPod job to finish.', 409);
        entries.splice(i,1);
      }
      entries.push({ handle, scope, until:now()+TTL });
    });
  }
  async function close(handle) {
    await update(entries => {
      const j = entry(entries, handle);
      j.closed = true;
      delete j.remote;
    });
  }

  async function send(op, remote, body) {
    if (op !== 'run' && !validId(remote)) throw unavailable();
    const response = await request(base + op + (remote ? '/' + remote : ''), {
      method:op === 'status' ? 'GET' : 'POST',
      accept:'application/json', timeoutMs:15000, maxBytes:1024*1024,
      // Once dispatched, collect the submission receipt even if the
      // browser disconnects. A stopped request must still be cancellable.
      signal:op === 'status' ? deps.signal : undefined,
      body, headers:{ Authorization:'Bearer ' + token, ...(body && { 'Content-Type':'application/json' }) }
    }, deps);
    if ([401,403].includes(response.status)) throw problem('PROVIDER_AUTH', 'Check the RunPod key and endpoint access.', 403);
    if (response.status === 429) throw problem('PROVIDER_RATE_LIMIT', 'RunPod is rate limiting this endpoint.', 429);
    if (response.status === 404 && op === 'status') throw unavailable();
    if (response.status < 200 || response.status >= 300) throw invalid();
    let data;
    try { data=JSON.parse(response.text); } catch { throw invalid(); }
    if (!validId(data?.id) || (remote && data.id !== remote)) throw invalid();
    return data;
  }
  async function stopRemote(remote) {
    const data = await send('cancel', remote).catch(() => { throw uncertain(); });
    if (data.status !== 'CANCELLED') throw uncertain();
  }
  async function cancel(handle) {
    checkHandle(handle);
    const job = entry((await read()).entries, handle);
    if (!job.remote) {
      // The original request may still be awaiting RunPod's job ID.
      // Record the stop so that request cancels as soon as it has the ID.
      const remote = await update(entries => {
        const current = entry(entries, handle);
        current.stop = true;
        return current.remote;
      });
      if (!remote) throw uncertain();
      await stopRemote(remote);
    } else await stopRemote(job.remote);
    await close(handle);
    return { cancelled:true };
  }
  async function result(handle, data) {
    if (data.status === 'IN_QUEUE' || data.status === 'IN_PROGRESS')
      return { pending:true, job:handle, status:data.status };
    if (!['COMPLETED','CANCELLED','TIMED_OUT','FAILED'].includes(data.status)) throw invalid();
    await close(handle);
    if (data.status === 'CANCELLED') throw stopped();
    if (data.status === 'TIMED_OUT') throw problem('PROVIDER_TIMEOUT', 'RunPod stopped the job at its execution limit.', 504);
    if (data.status === 'FAILED') throw problem('PROVIDER_RESPONSE', 'RunPod could not complete the job. Check the endpoint logs.', 502);
    // The vLLM queue handler yields one non-streaming response. The SDK
    // can aggregate that yield into a one-element list.
    const output = Array.isArray(data.output) && data.output.length === 1 ? data.output[0] : data.output;
    if (output?.error?.type === 'startup_error')
      throw problem('RUNPOD_STARTUP', 'The model failed to load. Check its RunPod worker logs before retrying.', 502);
    if (data.error || output?.error || !Array.isArray(output?.choices) || output.choices.length !== 1 ||
        (output.model && output.model !== managed.model)) throw invalid();
    return { output };
  }
  async function status(handle) {
    checkHandle(handle);
    const job = entry((await read()).entries, handle);
    if (!job.remote || job.stop) throw uncertain();
    const data = await send('status', job.remote);
    await stillEnabled();
    return result(handle, data);
  }
  async function submit(handle, payload) {
    checkHandle(handle);
    await reserve(handle);
    await stillEnabled();
    if (deps.signal?.aborted) throw stopped();
    const body = JSON.stringify({
      input:{ openai_route:'/v1/chat/completions', openai_input:JSON.parse(payload) },
      policy:{ ttl:TTL, executionTimeout:600000 }
    });
    let data;
    try { data = await send('run', null, body); }
    catch (err) {
      if (['PROVIDER_AUTH','PROVIDER_RATE_LIMIT'].includes(err.code)) throw err;
      throw uncertain();
    }
    try {
      const stop = await update(entries => {
        const job = entry(entries, handle);
        job.remote = data.id;
        return job.stop;
      });
      await stillEnabled();
      if (stop || deps.signal?.aborted) throw stopped();
    } catch (err) {
      // A lost local receipt, consent change, or early Stop must not leave
      // an accepted GPU request running without a usable cancellation ID.
      if (!['COMPLETED','FAILED','CANCELLED','TIMED_OUT'].includes(data.status)) await stopRemote(data.id);
      await close(handle).catch(()=>{});
      throw err;
    }
    return result(handle, data);
  }
  return { submit, status, cancel };
}

module.exports = { queue };
