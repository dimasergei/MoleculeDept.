'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { ownerHash } = require('../lib/admin-auth');
const { createStudioStore } = require('../lib/studio-store');
const scheduler = require('../lib/studio-scheduler');

const env = {
  SITE_URL: 'https://getpurelabs.com',
  ADMIN_AUTH_EMAIL: 'queue-fixture@example.test',
  ADMIN_AUTH_SIGNING_SECRET: 'synthetic-queue-fixture-signing-secret'.repeat(3),
  STUDIO_WORKER_SECRET: 'q'.repeat(43)
};
let f;
test.before(async () => { f = await fixture({ actorOwnerHash: ownerHash(env) }); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });

async function start(store = f.store, actor = f.owner) {
  const thread = await f.thread(actor);
  return (await store.startRun({
    threadId: thread.id,
    expectedThreadVersion: thread.version,
    requestId: randomUUID(),
    mode: 'work',
    text: 'Synthetic queued task.',
    routing: { mode: 'auto_free' }
  })).run;
}
function fence(claim) {
  return { runId: claim.run.id, leaseToken: claim.lease_token, leaseEpoch: claim.lease_epoch };
}
function response() {
  return {
    setHeader() {},
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; }
  };
}

test('an offline device wait yields the same worker tick to a newer queued run', async () => {
  const offline = await start();
  const initialClaim = await f.store.claimRun({ runId: offline.id, workerId: randomUUID() });
  const pendingStep = await f.store.beginStep({
    ...fence(initialClaim), stepKey: 'device-poll', kind: 'tool', name: 'device.run',
    request: { operation: 'browser_snapshot' }, effectMode: 'idempotent'
  });
  const pending = { pending_tool: { step_key: 'device-poll', job_id: randomUUID() } };
  await f.store.checkpointRun({ ...fence(initialClaim), state: 'waiting', checkpoint: pending });
  const queued = await start();
  // Deterministic ages avoid sleeps while preserving a real persisted tool wait.
  await f.pg.query("update pure_admin.studio_runs set created_at=now()-interval '2 hours',updated_at=now()-interval '1 hour' where id=$1", [offline.id]);
  await f.pg.query("update pure_admin.studio_runs set created_at=now()-interval '30 minutes',updated_at=now()-interval '30 minutes' where id=$1", [queued.id]);
  assert.deepEqual((await f.store.listRuns({ runnable: true, limit: 1 })).map(run => run.id), [offline.id]);

  const attempts = [];
  const executeSlice = async ({ run_id }) => {
    attempts.push(run_id);
    const claim = await f.store.claimRun({ runId: run_id, workerId: randomUUID() });
    assert.equal(claim.claimed, true);
    if (run_id === offline.id) {
      assert.deepEqual(claim.checkpoint.pending_tool, pending.pending_tool);
      const replay = await f.store.beginStep({
        ...fence(claim), stepKey: 'device-poll', kind: 'tool', name: 'device.run',
        request: { operation: 'browser_snapshot' }, effectMode: 'idempotent'
      });
      assert.equal(replay.execute, false);
      assert.equal(replay.step.idempotency_key, pendingStep.step.idempotency_key);
      return f.store.checkpointRun({ ...fence(claim), state: 'waiting', checkpoint: pending });
    }
    return f.store.checkpointRun({ ...fence(claim), state: 'completed' });
  };
  async function tick() {
    const res = response();
    await scheduler.worker({ method: 'POST', headers: { authorization: 'Bearer ' + env.STUDIO_WORKER_SECRET } }, res, { db: f.db, env, executeSlice });
    assert.equal(res.statusCode, 200);
    return res.body.processed;
  }

  assert.equal(await tick(), 2, 'A quick device poll leaves time for the next run');
  assert.equal((await f.store.getRun({ runId: offline.id })).run.status, 'waiting');
  assert.deepEqual(attempts, [offline.id, queued.id]);
  assert.equal((await f.store.getRun({ runId: queued.id })).run.status, 'completed');
  assert.deepEqual((await f.store.listRuns({ runnable: true })).map(run => run.id), [offline.id]);
});

test('fair runnable ordering preserves newest-first history, thread filters, and owner isolation', async () => {
  const older = await start(), newer = await start();
  await f.pg.query("update pure_admin.studio_runs set created_at=now()-interval '2 hours',updated_at=now()-interval '1 minute' where id=$1", [older.id]);
  await f.pg.query("update pure_admin.studio_runs set created_at=now()-interval '1 hour',updated_at=now()-interval '1 hour' where id=$1", [newer.id]);
  assert.deepEqual((await f.store.listRuns()).map(run => run.id), [newer.id, older.id]);
  assert.deepEqual((await f.store.listRuns({ limit: 1 })).map(run => run.id), [newer.id]);
  assert.deepEqual((await f.store.listRuns({ runnable: true })).map(run => run.id), [newer.id, older.id]);
  assert.deepEqual((await f.store.listRuns({ threadId: older.thread_id, runnable: true })).map(run => run.id), [older.id]);

  const outsider = createStudioStore({ db: f.db, ownerHash: f.other });
  const foreign = await start(outsider, f.other);
  assert.deepEqual(await outsider.listRuns({ threadId: older.thread_id }), []);
  assert.deepEqual(await f.store.listRuns({ threadId: foreign.thread_id, runnable: true }), []);
  assert.ok((await f.store.listRuns({ runnable: true })).every(run => run.id !== foreign.id));
});

test('replacement listing remains service-only and rechecks the current active ADMIN role', async () => {
  await start();
  const info = (await f.pg.query("select prosecdef,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('authenticated',oid,'execute') authenticated,has_function_privilege('service_role',oid,'execute') service_role from pg_proc where oid='public.pure_admin_studio_run_list(text,uuid,integer,boolean)'::regprocedure")).rows[0];
  assert.deepEqual(info, { prosecdef: false, anon: false, authenticated: false, service_role: true });
  const teammate = createStudioStore({ db: f.db, ownerHash: f.team });
  await assert.rejects(teammate.listRuns({ runnable: true }), { sqlCode: '42501' });
  await f.pg.query('update pure_admin.accounts set active=false where owner_hash=$1', [f.owner]);
  await assert.rejects(f.store.listRuns({ runnable: true }), { sqlCode: '42501' });
  await f.pg.query("update pure_admin.accounts set active=true,role='TEAM',email='demoted@example.test' where owner_hash=$1", [f.owner]);
  await assert.rejects(f.store.listRuns(), { sqlCode: '42501' });
});
test('a terminal device receipt wakes exactly its waiting run; Stop fences an active lease immediately',async()=>{const run=await start(),claim=await f.store.claimRun({runId:run.id,workerId:randomUUID()}),key=randomUUID()+':receipt';const record=await f.store.recordPut({namespace:'job',key,value:{run_id:run.id,device_id:key.split(':')[0],status:'running'}});await f.store.checkpointRun({...fence(claim),state:'waiting',checkpoint:{phase:'tools',pending_tool:{job_id:key,step_key:'tool:1:0'}}});await f.store.recordPut({namespace:'job',key,version:record.version,value:{...record.value,status:'completed',result:{opened:true}}});assert.equal((await f.store.getRun({runId:run.id})).run.status,'queued');const next=await f.store.claimRun({runId:run.id,workerId:randomUUID()});assert.equal(next.claimed,true);assert.equal(next.checkpoint.pending_tool.job_id,key);assert.equal((await f.store.cancelRun({runId:run.id,requestId:randomUUID()})).status,'cancelled');await assert.rejects(f.store.checkpointRun({...fence(next),state:'running'}));assert.equal((await f.store.claimRun({runId:run.id,workerId:randomUUID()})).claimed,false);});
