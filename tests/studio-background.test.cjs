'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { scheduleDeviceResume } = require('../lib/studio-background');

function fixture() {
  const runId = randomUUID(), jobId = randomUUID(), retained = [], executed = [], errors = [], delays = [];
  const receipt = { key: jobId, value: { run_id: runId, status: 'completed', result: { tabs: [] } } };
  const snapshot = { run: { id: runId, status: 'queued', cancel_requested: false }, checkpoint: { pending_tool: { job_id: jobId } } };
  let reads = 0, snapshots = 0;
  const deps = { env: {}, actor: { owner_hash: 'a'.repeat(64) }, db: { fixture: true },
    store: {
      recordGet: async ({ namespace, key }) => { reads++; assert.equal(namespace, 'job'); assert.equal(key, jobId); return receipt; },
      getRunState: async ({ runId: requested }) => { snapshots++; assert.equal(requested, runId); return snapshot; }
    },
    waitUntil: task => retained.push(task),
    executeSlice: async (...args) => { executed.push(args); return { run: { status: 'completed' } }; },
    onResumeError: error => errors.push(error), resumeDelay: async ms => delays.push(ms)
  };
  return { runId, jobId, receipt, snapshot, retained, executed, errors, delays, deps,
    count: () => ({ reads, snapshots }), schedule: () => scheduleDeviceResume({ run_id: runId, job_id: jobId }, deps),
    settle: () => Promise.all(retained) };
}

test('a durable matching receipt retains one immediate owner-scoped worker', async () => {
  const f = fixture(); assert.equal(f.schedule(), true); assert.equal(f.retained.length, 1); await f.settle();
  assert.equal(f.executed.length, 1); const [args, deps] = f.executed[0];
  assert.equal(args.run_id, f.runId); assert.equal(args.actor.owner_hash, f.deps.actor.owner_hash);
  assert.equal(args.actor.method, 'worker'); assert.equal(args.actor.role, 'ADMIN');
  assert.equal(deps.db, f.deps.db); assert.equal(deps.sliceTimeoutMs, 190000); assert.equal(f.errors.length, 0);
});

test('scheduling returns while the retained continuation is still running', async () => {
  let release; const blocked = new Promise(resolve => { release = resolve; }), f = fixture();
  f.deps.executeSlice = async (...args) => { f.executed.push(args); await blocked; };
  assert.equal(f.schedule(), true); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.executed.length, 1); let finished = false; f.retained[0].then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(finished, false);
  release(); await f.settle(); assert.equal(finished, true);
});

test('a receipt racing its waiting checkpoint gets a short bounded retry', async () => {
  const f = fixture(); let reads = 0;
  f.deps.store.getRunState = async () => ++reads === 1 ? { ...f.snapshot, run: { ...f.snapshot.run, status: 'running' } } : f.snapshot;
  f.schedule(); await f.settle(); assert.equal(f.executed.length, 1); assert.deepEqual(f.delays, [100]); assert.equal(reads, 2);
});

test('an existing active worker is not stolen or waited on indefinitely', async () => {
  const f = fixture(); f.snapshot.run.status = 'running'; f.schedule(); await f.settle();
  assert.equal(f.executed.length, 0); assert.deepEqual(f.delays, [100, 300, 900]); assert.equal(f.count().snapshots, 4);
});

test('concurrent acknowledgements coalesce while the same receipt wake is pending', async () => {
  let release; const blocked = new Promise(resolve => { release = resolve; }), f = fixture();
  f.deps.executeSlice = async (...args) => { f.executed.push(args); await blocked; };
  assert.equal(f.schedule(), true); assert.equal(f.schedule(), true); assert.equal(f.retained.length, 1);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(f.executed.length, 1); release(); await f.settle();
});

for (const state of ['completed', 'failed', 'cancelled']) test('a terminal ' + state + ' run never wakes from a receipt', async () => {
  const f = fixture(); f.snapshot.run.status = state; f.schedule(); await f.settle(); assert.equal(f.executed.length, 0);
});

test('cancellation, approval and uncertain effects remain protected boundaries', async () => {
  for (const kind of ['cancel_requested', 'pending_approval', 'reconciliation_required']) {
    const f = fixture();
    if (kind === 'cancel_requested') f.snapshot.run.cancel_requested = true;
    else f.snapshot.checkpoint[kind] = kind === 'pending_approval' ? { step_key: 'approval' } : true;
    f.schedule(); await f.settle(); assert.equal(f.executed.length, 0, kind);
  }
});

test('only the exact durable finished job associated with this run can trigger a wake', async () => {
  for (const kind of ['other_run', 'other_pending_job', 'not_finished', 'missing_receipt']) {
    const f = fixture();
    if (kind === 'other_run') f.receipt.value.run_id = randomUUID();
    if (kind === 'other_pending_job') f.snapshot.checkpoint.pending_tool.job_id = randomUUID();
    if (kind === 'not_finished') f.receipt.value.status = 'claimed';
    if (kind === 'missing_receipt') f.deps.store.recordGet = async () => null;
    f.schedule(); await f.settle(); assert.equal(f.executed.length, 0, kind);
  }
  const f = fixture(); f.receipt.value.status = 'failed'; f.schedule(); await f.settle();
  assert.equal(f.executed.length, 1, 'A failed tool result is collected so the model can handle it');
});

test('a wake failure preserves the receipt and reports the error for scheduler fallback', async () => {
  const f = fixture(), before = structuredClone(f.receipt), failure = Object.assign(new Error('Synthetic worker failure'), { code: 'WORKER_UNAVAILABLE' });
  f.deps.executeSlice = async () => { throw failure; }; f.schedule(); await f.settle();
  assert.deepEqual(f.receipt, before); assert.deepEqual(f.errors, [failure]);
});

test('without request-lifetime retention no detached work is started', async () => {
  const f = fixture(); delete f.deps.waitUntil; assert.equal(f.schedule(), false);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(f.count().reads, 0); assert.equal(f.executed.length, 0);
});

test('rejected request-lifetime retention never starts a detached continuation', async () => {
  const f = fixture(), failure = new Error('Synthetic retention refusal');
  f.deps.waitUntil = () => { throw failure; };
  assert.equal(f.schedule(), false); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.count().reads, 0); assert.equal(f.executed.length, 0); assert.deepEqual(f.errors, [failure]);
});

test('invalid receipt identities do not start background work', () => {
  const f = fixture();
  assert.equal(scheduleDeviceResume({ run_id: 'bad', job_id: f.jobId }, f.deps), false);
  assert.equal(scheduleDeviceResume({ run_id: f.runId, job_id: 'x'.repeat(201) }, f.deps), false);
  assert.equal(f.retained.length, 0); assert.equal(f.count().reads, 0);
});
