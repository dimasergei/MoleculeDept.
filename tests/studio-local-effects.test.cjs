'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { withEffect } = require('../lib/studio-local-effects');
const { storeError } = require('../lib/studio-store');

function task() {
  const rows = new Map();
  const body = { tool:'inventory_command', args:{ reason:'A private reason' }, step:1, task_id:randomUUID(), thread_id:randomUUID() };
  const ctx = {
    store: { async recordPut({ namespace, key, version, value }) {
      assert.equal(namespace, 'job');
      const prior = rows.get(key);
      if ((prior?.version || null) !== version) throw storeError({code:'40001'});
      const row = {version:(version || 0) + 1, value};
      rows.set(key,row); return row;
    } },
    actor: { owner_hash:'b'.repeat(64) },
    run: {routing:{mode:'auto_free',allow_paid:false,budget_usd:0}},
    db: { async rpc(name, args) {
      assert.equal(name, 'pure_admin_studio_get_thread'); assert.equal(args.p_actor_owner_hash, ctx.actor.owner_hash);
      assert.equal(args.p_thread_id, body.thread_id);
      return {data:{id:body.thread_id,model:'local/qwen3:0.6b',project_id:'project'}};
    } }
  };
  return { rows, body, ctx };
}
test('simultaneous local write attempts execute once and the audit receipt contains no transaction data',async () => {
  const {rows,body,ctx} = task();
  let count = 0;
  const write = async ({ run_id, run, idempotency_key }) => {
    assert.equal(run_id,body.task_id); assert.equal(run.thread_id,body.thread_id);
    assert.match(idempotency_key,/^[0-9a-f]{64}$/); count++;
    return {content:{text:'Private result'}};
  };
  const results = await Promise.allSettled([withEffect(body,ctx,write),withEffect(body,ctx,write)]);
  assert.deepEqual(results.map(r => r.status),['fulfilled','rejected']);
  assert.equal(results[1].reason.code,'LOCAL_STEP_CLAIMED');
  await assert.rejects(withEffect({...body,tool:'update_request'},ctx,write),{code:'LOCAL_STEP_CLAIMED'});
  assert.equal(count,1);
  assert.equal([...rows.values()][0].value.status,'completed');
  assert.doesNotMatch(JSON.stringify([...rows.values()]),/private|reason|arguments|result/i);
});
test('failed and uncertain steps stay reserved, and stopping before execution has no effects',async () => {
  const {body,ctx,rows} = task();
  await assert.rejects(withEffect(body,{...ctx,signal:AbortSignal.abort()},assert.fail),{code:'STOPPED'});
  assert.equal(rows.size,0);
  await assert.rejects(withEffect(body,ctx,async()=>{throw Error('Connection lost');}),/Connection lost/);
  assert.equal([...rows.values()][0].value.status,'failed');
  await assert.rejects(withEffect(body,ctx,assert.fail),{code:'LOCAL_STEP_CLAIMED'});
  for (const bad of [{task_id:'id'}, {step:0}, {step:Number.MAX_SAFE_INTEGER + 1}, {thread_id:'x'}, {step:'1'}]) {
    await assert.rejects(withEffect({...body,...bad},ctx,assert.fail),{code:'INVALID_LOCAL_STEP'});
  }
});
test('local Work files reference only the owned thread, and temporary chats cannot save memory',async () => {
  const {body,ctx} = task();
  for (const [i,tool] of ['create_artifact','generate_image','schedule_task','remember'].entries()) {
    await withEffect({...body,step:i+1,tool},ctx,async effect => {
      assert.equal(effect.run.thread_id,body.thread_id); assert.equal(effect.run.project_id,'project');
      assert.equal(effect.run.routing.allow_paid,false); assert.equal(effect.run.id,undefined);
      assert.equal(effect.run_id,tool === 'schedule_task' ? body.task_id : undefined);
      return {content:{created:true}};
    });
  }
  await assert.rejects(withEffect({...body,tool:'remember',thread_id:null},ctx,assert.fail),{code:'TEMPORARY_CHAT'});
  ctx.db.rpc = async()=>({data:{id:body.thread_id,model:'hosted/test'}});
  await assert.rejects(withEffect({...body,tool:'create_artifact'},ctx,assert.fail),{code:'LOCAL_HISTORY_THREAD'});
  ctx.db.rpc = async()=>({error:{code:'P0002'}});
  await assert.rejects(withEffect({...body,tool:'create_artifact'},ctx,assert.fail),{code:'NOT_FOUND'});
});

test('long tasks retain exactly one claim per step past 32', async () => {
  const {body,ctx} = task();
  for (const step of [32,33,512,513,1000000]) {
    await withEffect({...body,step},ctx,async()=>({ok:true}));
    await assert.rejects(withEffect({...body,step},ctx,assert.fail),{code:'LOCAL_STEP_CLAIMED'});
  }
});
