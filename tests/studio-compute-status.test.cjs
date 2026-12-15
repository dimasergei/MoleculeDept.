'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {simulation}=require('./helpers/studio-runpod.cjs');
const {defaults}=require('../lib/studio-compute/policy');

async function status(f){
  const owner=await ownerSession(f);
  const response=await owner(undefined,'status','GET');
  assert.equal(response.code,200);
  assert.equal(response.data.connected,false);
  assert.equal(response.data.configured,false);
  assert.equal(response.data.capabilities.free_routing.state,'needs_connection');
  assert.doesNotMatch(JSON.stringify(response.data),/labnode|sensitiveprofile|secretmodel|binding_hash/);
  return response.data.capabilities;
}
test('Studio can direct a disconnected owner to a working image worker without claiming a hosted connection',async t=>{
  const f=await fixture(t,{worker:'labnode',profiles:[
    {id:'sensitiveprofile',engine:'comfy',model:'secretmodel',location:'local',task:'text-to-image',
      seconds:45,version:'v2',max_usd:0}],bindings:{sensitiveprofile:{}}},{engines:{comfy:{probe:async()=>true}}});
  assert.equal((await status(f)).workers.state,'needs_connection');
  await f.worker.poll({claim:false});
  const current=await status(f);
  assert.equal(current.agent.state,'ready');
  assert.equal(current.image_generation.state,'ready');
  assert.deepEqual(current.workers,{state:'ready',local_free:1,free:1,tasks:['text-to-image']});
  await f.pg.exec("update pure_admin.studio_compute_workers set seen_at=now()-interval '2 minutes'");
  const late=await status(f);
  assert.equal(late.agent.state,'needs_connection');
  assert.equal(late.workers.free,0);
  f.env.STUDIO_COMPUTE_PROFILES='[invalid';
  assert.equal((await status(f)).workers.state,'error');
});

test('a paid GPU offer requires an actual budget and never enables the free Work shortcut',async t=>{
  const s=await simulation(t);
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:s.clock.now}});
  await f.worker.poll({claim:false});
  assert.equal((await status(f)).workers.state,'needs_connection');
  const limits={...defaults,gpu_enabled:true,job_usd:0.25,lifetime_usd:1,daily_usd:0.25,monthly_usd:0.25};
  await f.store.resourceSettings({version:0,limits});
  const live=await status(f);
  assert.deepEqual(live.workers,{state:'ready',local_free:0,free:0,tasks:['text-generation']});
  await f.store.resourceSettings({version:1,limits:{...limits,daily_usd:0.24}});
  assert.equal((await status(f)).workers.state,'needs_connection');
  assert.equal(s.calls.filter(x=>x.method!=='GET').length,0);
});
