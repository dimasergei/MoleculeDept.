'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {hash}=require('../lib/studio-compute/protocol');
const {project}=require('../lib/studio-compute/activity');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');

test('only bounded running stages and server-checked percentages survive the activity projection',()=>{
  const step_id=randomUUID();
  const run=(items,extra)=>project({status:'waiting',worker_activity:{step_id,items,secret:'hidden'},...extra});
  const row={state:'running',stage:'loading',percent:27,prompt:'private'};
  assert.deepEqual(run([row]),{worker_activity:{step_id,items:[{state:'running',stage:'loading',percent:27}]}});
  for(const items of [[],null,Array(7).fill(row),[{state:'bad'}],[null]])assert.deepEqual(run(items),{});
  for(const extra of [{cancel_requested:true},{worker_activity:null},{status:'completed'},{status:'queued'}])
    assert.deepEqual(run([row],extra),{});
  assert.deepEqual(run([{...row,stage:'untrusted'}]).worker_activity.items,[{state:'running'}]);
  assert.deepEqual(run([{...row,state:'queued'}]).worker_activity.items,[{state:'queued'}]);
  for(const percent of [-1,'8',99.9,101,Infinity])assert.equal(run([{...row,percent}]).worker_activity.items[0].percent,undefined);
});

test('owner polling obtains changing work progress without changing the cursor, exposing payloads or crossing runs',async t=>{
  const worker='studio';
  const f=await fixture(t,{worker,profiles:[{id:'python',task:'python',engine:'sandbox',version:'v1',seconds:45,max_usd:0,location:'local'}]},
    {engines:{sandbox:{probe:async()=>true,run:assert.fail}}});
  const task=await f.start('print(6*7)');
  const id=task.run.id;
  const owner=await ownerSession(f);
  const raw=after=>f.rpc('run_events',{p_run_id:id,p_after_seq:after,p_limit:1});
  assert.equal((await raw(0)).run.worker_activity,undefined);
  assert.equal((await task.confirm()).code,200);
  assert.equal((await task.slice()).run.status,'waiting');
  const {run}=await f.store.getRun({runId:id});
  const after=run.last_event_seq;
  const poll=async()=>{
    const res=await owner(null,new URLSearchParams({studio:'run_events',id,after_seq:String(after)}),'GET');
    assert.equal(res.code,200,JSON.stringify(res.data));
    assert.deepEqual(res.data.events,[]);
    assert.equal(res.data.next_seq,after);
    return res.data.run.worker_activity;
  };
  const first=await poll();
  assert.ok(first,JSON.stringify((await raw(after)).run.worker_activity));
  const [job]=(await f.store.computeOverview()).jobs;
  const claimHash=hash(randomUUID());
  assert.deepEqual(first.items,[{state:'queued'}]);
  const health={ready:{python:job.route.fingerprint}};
  const offer=await f.store.computePoll({worker,health,claimHash});
  assert.equal(offer.id,job.id);
  const lease={worker,jobId:job.id,claimHash};
  assert.deepEqual((await poll()).items,[{state:'claimed'}]);
  await f.store.computeUpdate({...lease,action:'start'});
  const beat=progress=>f.store.computeUpdate({...lease,action:'beat',payload:{progress}});
  for(const percent of [0,31,100]){
    await beat({stage:'running',percent,secret:'private-worker-payload'});
    const expected={step_id:first.step_id,items:[{state:'running',stage:'running',percent}]};
    assert.deepEqual((await raw(after)).run.worker_activity,expected);
    assert.deepEqual(await poll(),expected);
  }
  await beat({stage:'secret-worker-payload',percent:101});
  assert.deepEqual((await raw(after)).run.worker_activity.items,[{state:'running'}]);
  await assert.rejects(f.rpc('run_events',{p_run_id:id,p_actor_owner_hash:f.other,p_after_seq:after}));
  await f.pg.query("update pure_admin.studio_compute_jobs set lease_until=now()-interval '1 second' where id=$1",[job.id]);
  assert.deepEqual((await poll()).items,[{state:'unresponsive'}]);
  await f.rpc('run_cancel',{p_run_id:id,p_request_id:randomUUID()});
  assert.equal((await raw(after)).run.worker_activity,undefined);
});

test('activity labels use only reported stages for the current effect and count actual team receipts',()=>{
  const {workerStatus,activityCount}=require('../admin-studio-activity');
  const id=randomUUID(),s={step_id:id};
  const run=(items,override)=>({
    id:randomUUID(),status:'waiting',wait_reason:'awaiting_tool',steps:[{id,status:'running',name:items.length>1?'delegate_work':'compute_run'}],
    device_wait:s,worker_activity:{...s,items},...override
  });
  const item={state:'running',stage:'rendering',percent:32};
  assert.equal(workerStatus(run([item])),'Rendering 32%');
  assert.equal(workerStatus(run([{...item,stage:'bad-payload'}])),'Worker running');
  assert.equal(workerStatus(run([{...item,percent:101}])),'Rendering');
  for(const changed of [{cancel_requested:true},{status:'completed'},{wait_reason:'browser_handoff'},
    {device_wait:{step_id:randomUUID()}},{steps:[{id,name:'untrusted',status:'running'}]},{worker_activity:null}])
    assert.equal(workerStatus(run([item],changed)),'');
  assert.equal(workerStatus(run([{state:'completed'},item,{state:'pending'}])),'1 of 3 done · Rendering 32%');
  assert.equal(workerStatus(run([item,item])),'0 of 2 done · 2 running');
  assert.equal(workerStatus(run([{state:'unresponsive'}])),'Worker heartbeat overdue');
  assert.equal(workerStatus(run([{state:'bad-payload'}])),'');
  const group={name:'delegate_work',status:'completed',content:JSON.stringify({total:2,tasks:[{},{}]})};
  assert.equal(activityCount([group]),'2 tasks');
  assert.equal(activityCount([{...group,truncated:true}]),'1 step');
  assert.equal(activityCount([group,group]),'2 steps');
});
