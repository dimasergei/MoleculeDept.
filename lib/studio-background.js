'use strict';

const { ownerHash } = require('./admin-auth');
const { createStudioStore } = require('./studio-store');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const pending = new Map();

// The durable receipt and minute scheduler remain the recovery path. This
// request-lifetime wake removes the normal minute-long gap after a device
// finishes, without holding its HTTP acknowledgement or dispatching it twice.
function scheduleDeviceResume({ run_id, job_id }, deps = {}) {
  const env = deps.env || process.env;
  const retain = deps.waitUntil || (env.VERCEL === '1' ? require('@vercel/functions').waitUntil : null);
  if (typeof retain !== 'function' || !UUID.test(run_id || '') || typeof job_id !== 'string' || job_id.length > 200) return false;
  const owner = deps.actor?.owner_hash || ownerHash(env);
  const key = owner + ':' + run_id + ':' + job_id;
  if (pending.has(key)) return true;
  const db = deps.db || require('./inventory-db').inventoryDb();
  const store = deps.store || createStudioStore({ db, ownerHash: owner });
  const actor = { owner_hash: owner, role: 'ADMIN', actor_role: 'ADMIN', method: 'worker', impersonating: null };
  const execute = deps.executeSlice || require('./studio-agent').executeSlice;
  const delay = deps.resumeDelay || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  let start;
  const ready = new Promise(resolve => { start = resolve; });
  const task = (async () => {
    // Register request-lifetime retention before starting any work. A rejected
    // waitUntil must leave recovery to the scheduler, not launch a detached call.
    if (!await ready) return;
    const receipt = await store.recordGet({ namespace: 'job', key: job_id });
    if (!receipt || receipt.value.run_id !== run_id || !['completed', 'failed'].includes(receipt.value.status)) return;
    // A very quick device can return just before its original worker stores the
    // waiting checkpoint. Give that transaction a short chance to settle; an
    // existing/competing worker is always fenced by the normal atomic lease.
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = await store.getRunState({ runId: run_id });
      const run = snapshot?.run, checkpoint = snapshot?.checkpoint || {};
      if (!run || run.cancel_requested || ['completed', 'failed', 'cancelled'].includes(run.status)) return;
      if (checkpoint.pending_approval || checkpoint.reconciliation_required) return;
      if (run.status === 'running') {
        if (attempt < 3) { await delay([100, 300, 900][attempt]); continue; }
        return;
      }
      if (!['queued', 'waiting'].includes(run.status) || checkpoint.pending_tool?.job_id !== job_id) return;
      await execute({ run_id, actor }, { db, env, sliceTimeoutMs: 190000 });
      return;
    }
  })().catch(error => {
    // Do not turn a committed receipt into a failed acknowledgement. The
    // scheduler will collect it if this best-effort immediate wake fails.
    if (deps.onResumeError) deps.onResumeError(error);
    else console.warn('Studio device resume deferred', { run_id, code: typeof error?.code === 'string' ? error.code : 'WORKER_UNAVAILABLE' });
  }).finally(() => { pending.delete(key); });
  pending.set(key, task);
  try { retain(task); start(true); }
  catch (error) { start(false); if (deps.onResumeError) deps.onResumeError(error); return false; }
  return true;
}

module.exports = { scheduleDeviceResume };
