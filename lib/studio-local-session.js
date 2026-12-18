'use strict';

// A foreground local task owns its own receipts. Creating a hosted run would
// change the thread's history format and make it eligible for hosted inference.
const { ownerHash } = require('./admin-auth');
const { createStudioStore, storeError } = require('./studio-store');
const { problem } = require('./studio-network');
const { digest, sameDigest } = require('./studio-crypto');
const { createCloudBrowser } = require('./studio-cloud-browser');
const { localThread } = require('./studio-local-effects');
const devices = require('./studio-devices');

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const taskRef = id => ({ namespace: 'job', key: 'local-task:' + id });
const now = ctx => (ctx.now || Date.now)();
const stopped = () => problem('STOPPED', 'This local Work task stopped.', 409);
const conflict = () => problem('LOCAL_STEP_CONFLICT', 'This local Work step is already assigned to another action.', 409);
function session(body, ctx) {
  const { actor, db, env } = ctx;
  if (actor?.method !== 'session' || actor.role !== 'ADMIN' || actor.actor_role !== 'ADMIN' ||
      actor.impersonating || actor.owner_hash !== ownerHash(env)) throw problem('ACCESS_DENIED', 'Sign in to your ADMIN workspace.', 403);
  if (![body.thread_id,body.task_id].every(id => typeof id === 'string' && UUID.test(id))) {
    throw problem('LOCAL_HISTORY_THREAD', 'Use a saved local conversation for browser and computer actions.', 409);
  }
  return { ...ctx, store: ctx.store || createStudioStore({ db, ownerHash: actor.owner_hash }),
    thread: body.thread_id.toLowerCase(), task: body.task_id.toLowerCase() };
}
async function checkThread(ctx) {
  const thread = await localThread(ctx, ctx.thread);
  if (thread.active_run_id || thread.active_request) throw problem('CONFLICT', 'This conversation is busy.', 409);
}
async function checkActive(ctx) {
  const row = await ctx.store.recordGet(taskRef(ctx.task));
  if (ctx.signal?.aborted || row?.value.status !== 'active' || row.value.thread_id !== ctx.thread) throw stopped();
  await checkThread(ctx);
}

// A single versioned task row binds each step to its arguments, device and
// original owner session, even across remounts and concurrent HTTP retries.
async function reserve(ctx, slot, closing = false) {
  const ref = taskRef(ctx.task);
  for (let n = 0; n < 6; n++) {
    const row = await ctx.store.recordGet(ref);
    const value = row?.value || { kind: 'local_work', thread_id: ctx.thread, status: 'active', steps: {} };
    if (value.kind !== 'local_work' || value.thread_id !== ctx.thread) throw conflict();
    if (closing) {
      if (value.status === 'completed') return value;
      value.status = 'completed'; value.finished_at = new Date(now(ctx)).toISOString();
      delete value.session_hash;
    } else {
      if (ctx.signal?.aborted || value.status !== 'active') throw stopped();
      if (value.session_hash && !sameDigest(value.session_hash, ctx.actor.session_hash)) throw stopped();
      // Keep a rolling replay window. Retired steps can never be reissued.
      if (slot.step <= (value.retiredThrough || 0)) throw conflict();
      const previous = value.steps[slot.step];
      if (previous && previous.hash !== slot.hash) throw conflict();
      if (previous) return value;
      if (slot.job) {
        if (!/^[a-f0-9]{64}$/.test(ctx.actor.session_hash || '')) throw problem('ACCESS_DENIED', 'Sign in again before using a paired computer.', 403);
        value.session_hash = ctx.actor.session_hash;
      } else value.browser = true;
      value.steps[slot.step] = slot;
      const ordered = Object.keys(value.steps);
      if (ordered.length > 128) {
        const oldest = Math.min(...ordered.map(Number));
        if (oldest === slot.step) throw conflict();
        delete value.steps[oldest];
        value.retiredThrough = oldest;
      }
    }
    try { return (await ctx.store.recordPut({ ...ref, value, version: row?.version ?? null })).value; }
    catch (error) { if (error.code !== 'CONFLICT') throw error; }
  }
  throw conflict();
}

async function cancelJob(store, key, task, thread) {
  for (let n = 0; n < 4; n++) {
    const row = await store.recordGet({ namespace: 'job', key });
    if (row?.value.local_task_id !== task || row.value.thread_id !== thread || row.value.run_id ||
        !['queued','running','finishing'].includes(row.value.status)) return;
    const { args, ...receipt } = row.value;
    try {
      await store.recordPut({ namespace: 'job', key, version: row.version,
        value: { ...receipt, status: 'cancelled', finished_at: new Date().toISOString() } });
      return;
    } catch (error) { if (error.code !== 'CONFLICT') throw error; }
  }
  throw conflict();
}

// Device polls have only the paired device's bearer credential. Revalidate the
// owner's original login, local thread and live task after a successful claim,
// before any command bytes leave the server, and again during busy polls.
async function deviceActive(row, ctx) {
  const { local_task_id: task, thread_id: thread, status, created_at, started_at, run_id } = row.value;
  const expired = status === 'queued' ? !(Date.parse(created_at) > now(ctx) - 180000) :
    !(Date.parse(started_at) > now(ctx) - 180000);
  if (run_id || !UUID.test(task) || !UUID.test(thread)) return false;
  const lease = await ctx.store.recordGet(taskRef(task));
  if (!expired && lease?.value.status === 'active' && lease.value.thread_id === thread &&
      Object.values(lease.value.steps).some(step => step.job === row.key)) {
    const { data, error } = await ctx.db.rpc('pure_admin_resolve_workspace_session', { p_session_hash: lease.value.session_hash });
    if (error) throw storeError(error);
    const login = Array.isArray(data) ? data[0] : data;
    if (login?.role === 'ADMIN' && !login.acting_as_id && login.owner_hash === ownerHash(ctx.env) && Date.parse(login.expires_at) > now(ctx)) {
      try {
        await checkThread({ ...ctx, thread, actor: login });
        return (await ctx.store.recordGet(taskRef(task)))?.value.status === 'active';
      } catch (error) {
        if (!['LOCAL_HISTORY_THREAD','NOT_FOUND','CONFLICT'].includes(error.code)) throw error;
      }
    }
  }
  await cancelJob(ctx.store, row.key, task, thread);
  return false;
}

async function release(ctx) {
  const browser = createCloudBrowser({ ...ctx, signal: undefined });
  return browser.close({ thread_id: ctx.thread, local_task_id: ctx.task });
}
async function execute(body, deps) {
  const ctx = session(body, deps), { tool, args, step } = body;
  if (!['browser_action','computer_action'].includes(tool) || !Number.isSafeInteger(step) || step < 1) throw conflict();
  await checkThread(ctx);
  const computer = tool === 'computer_action';
  const idempotency_key = 'local:' + ctx.thread + ':' + ctx.task + ':' + step;
  const job = computer ? args.device_id.toLowerCase() + ':' + digest(idempotency_key) : null;
  // The owner client derives intent from this request alone, independently
  // of model arguments and website content. Private fields always hand off.
  const approved = body.intent === true && ['browser_upload','browser_click','browser_key'].includes(args.operation);
  const flags = { ...(body.visible ? { visible:true } : {}), ...(body.linkOnly ? { linkOnly:true } : {}) };
  await reserve(ctx, { step, job, hash: devices.fingerprint({ tool, args, approved, ...flags }) });
  const localTask = { ...flags, id: ctx.task, thread: ctx.thread, check: () => checkActive(ctx) };
  const input = { operation: args.operation, args: args.args, thread_id: ctx.thread, run_id: null, idempotency_key };
  if (computer) {
    const result = await devices.queue({ ...input, device_id: args.device_id }, { ...ctx, localTask });
    if (result.pending) {
      const row = await ctx.store.recordGet({ namespace: 'job', key: job });
      if (!row || !await deviceActive(row, ctx)) throw stopped();
      return { pending: true, content: result.content };
    }
    const r = result.receipt;
    const verified = r?.job_id === job && r.device_id === args.device_id.toLowerCase() &&
      r.operation === args.operation && Number.isFinite(Date.parse(r.completed_at)) && !result.content?.error;
    return { content: result.content, artifact_ids: result.artifact_ids || [],
      ...(verified ? {receipt:{job_id:r.job_id, task_id:ctx.task, thread_id:ctx.thread, step, tool, operation:r.operation,
        device_id:r.device_id, completed_at:r.completed_at}} : {}) };
  }
  try {
    const result = await createCloudBrowser({ ...ctx, localTask }).execute({ ...input, approved });
    return { content: result.content, artifact_ids: result.artifact_ids || [] };
  } catch (error) {
    if (['BROWSER_HANDOFF_REQUIRED','BROWSER_CONFIRMATION_REQUIRED'].includes(error.code)) {
      return { pending: true, content: { status: 'handoff', message: 'Complete this step in the browser, then return control to Studio.' } };
    }
    throw error;
  } finally {
    // Stop may have raced a locked browser request. Release once it unlocks.
    if (ctx.signal?.aborted || (await ctx.store.recordGet(taskRef(ctx.task)))?.value.status !== 'active') {
      await release(ctx).catch(() => {});
    }
  }
}
async function close(body, deps) {
  const ctx = session(body, deps);
  await checkThread(ctx);
  const task = await reserve(ctx, null, true);
  await Promise.all(Object.values(task.steps).filter(s => s.job).map(s => cancelJob(ctx.store, s.job, ctx.task, ctx.thread)));
  if (task.browser) {
    try { await release(ctx); }
    catch (error) { if (error.code !== 'BROWSER_BUSY') throw error; }
  }
  return { closed: true };
}

module.exports = { execute, close, deviceActive };
