'use strict';

const { createHash } = require('node:crypto');
const { problem } = require('./studio-network');
const { storeError } = require('./studio-store');

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const transactional = new Set(['inventory_command', 'update_request', 'schedule_task', 'cancel_scheduled_task']);
const needsThread = new Set(['create_artifact', 'remember', 'schedule_task', 'generate_image']);

async function localThread(ctx, id) {
  const { data, error } = await ctx.db.rpc('pure_admin_studio_get_thread', {
    p_actor_owner_hash: ctx.actor.owner_hash, p_thread_id: id
  });
  if (error) throw storeError(error);
  if (data?.id !== id || !data.model?.startsWith('local/') || (data.history_version && data.history_version !== 1)) {
    throw problem('LOCAL_HISTORY_THREAD', 'Choose a saved local conversation.', 409);
  }
  return data;
}

// A local model runs in the foreground and has no hosted run or worker lease.
// Reserve each write atomically before dispatch. A duplicate, even while the
// original response is still in flight, cannot repeat a third-party action.
// Keep only a receipt, never the prompt, arguments, tool response or tokens.
async function withEffect(body, ctx, execute) {
  const { task_id, thread_id, step, tool } = body;
  if (!uuid.test(task_id || '') || !Number.isInteger(step) || step < 1 || step > 512 ||
      (thread_id != null && !uuid.test(thread_id))) {
    throw problem('INVALID_LOCAL_STEP', 'Start a new local Work task.');
  }
  const task = task_id.toLowerCase(), thread = thread_id?.toLowerCase() || null;
  if (tool === 'remember' && !thread) throw problem('TEMPORARY_CHAT', 'Use a saved chat to add memory.', 409);
  const source = thread && needsThread.has(tool) ? await localThread(ctx, thread) : null;
  const ref = { namespace:'job', key:'local-effect:' + task + ':' + step };
  const idempotency_key = createHash('sha256').update(ctx.actor.owner_hash + ':' + ref.key).digest('hex');
  const value = { kind:'local_effect', tool, status:'running', created_at:new Date().toISOString() };
  const stopped = () => { if (ctx.signal?.aborted) throw problem('STOPPED', 'The task was stopped.', 409); };
  stopped();
  let claim;
  try {
    claim = await ctx.store.recordPut({ ...ref, version:null, value });
  } catch (error) {
    if (!['CONFLICT', 'REQUEST_CONFLICT'].includes(error.code)) throw error;
    throw problem('LOCAL_STEP_CLAIMED', 'This step has already started. Check the result before trying again.', 409);
  }
  const run = { ...ctx.run, thread_id:thread, project_id:source?.project_id || null };
  // Business RPCs accept the task UUID for audit attribution. Files instead
  // reference their owner thread and must never point at a nonexistent run.
  const run_id = transactional.has(tool) ? task : undefined;
  let status = 'failed';
  try {
    stopped();
    const result = await execute({ ...ctx, run, run_id, idempotency_key });
    if (!result?.content?.error) status = 'completed';
    return result;
  } finally {
    // Losing a terminal receipt cannot invalidate the original reservation.
    await ctx.store.recordPut({ ...ref, version:claim.version,
      value:{ ...value, status, finished_at:new Date().toISOString() } }).catch(() => {});
  }
}

module.exports = { withEffect, localThread };
