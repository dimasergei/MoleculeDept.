'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const scheduler=require('../lib/studio-scheduler');
const {executeSlice}=require('../lib/studio-agent');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const routing={mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0};
function task(extra={}){
  return {request_id:randomUUID(),name:'Synthetic scheduled worker',prompt:'What is six times seven?',
    next_run_at:new Date(Date.now()-1000).toISOString(),interval_minutes:null,enabled:true,project_id:null,
    enabled_connection_ids:[],routing,...extra};
}

test('a scheduled local task stops for an exact Work approval, retains local-only scope and never asks a provider',async t=>{
  let calls=0;
  const f=await fixture(t,{worker:'local',profiles:[{id:'reader',engine:'ollama',task:'text-generation',
    location:'local',max_usd:0,version:'v1',seconds:60,metadata:{context_length:2048,max_output:64}}],bindings:{reader:{}}},
    {engines:{ollama:{probe:async()=>true,run:async({args})=>{
      calls++;assert.equal(args.local_only,true);assert.equal(args.text,'What is six times seven?');
      return {state:'completed',text:'42'};
    }}}});
  const review=await ownerSession(f);
  await f.worker.poll({claim:false});
  const payload=task();
  const saved=await scheduler.save(payload,f);
  assert.deepEqual(saved.routing,routing);
  assert.equal((await scheduler.save(payload,f)).id,saved.id);
  const row=await f.store.recordGet({namespace:'schedule',key:saved.id});
  const started=(await Promise.all([scheduler.enqueue(row,f),scheduler.enqueue(row,f)])).filter(Boolean);
  assert.equal(started.length,1);
  const run=started[0];
  assert.deepEqual(run.routing,routing);
  assert.deepEqual(run.connection_ids,[]);
  const slice=()=>executeSlice({run_id:run.id,actor:f.actor},{env:f.env,db:f.db,provider:{catalog:assert.fail}});
  const result=await slice();
  assert.equal(result.run.status,'waiting',JSON.stringify(result.error));
  assert.equal(result.run.model_calls,0);
  const pending=(await f.store.getRun({runId:run.id})).checkpoint.pending_approval;
  assert.equal(pending.route.profile,'reader');assert.equal(pending.route.max_usd,0);
  assert.equal(await f.worker.poll(),null);
  assert.equal(calls,0);
  const response=await review({decision:'approve',request_id:randomUUID(),run_id:run.id,step_key:pending.review_key});
  assert.equal(response.code,200);
  assert.equal((await slice()).run.status,'waiting');
  assert.equal((await f.worker.poll()).state,'completed');
  const final=await slice();
  assert.equal(final.run.status,'completed');
  assert.equal(final.run.model_calls,0);assert.equal(final.run.spent_usd,0);assert.equal(calls,1);
  assert.equal((await f.store.getRun({runId:run.id})).checkpoint.output_text,'42');
  assert.equal(await scheduler.enqueue(row,f),null);
});
test('worker schedules reject cost changes, plugins, arbitrary profiles, sensitive prompts and missing attachments at both gates',async()=>{
  const store={recordGet:async()=>null,recordPut:assert.fail};
  for(const extra of [
    {routing:{mode:'fixed_paid',model_id:routing.model_id,allow_paid:true,budget_usd:1}},
    {routing:{...routing,model_id:'studio-compute/profile/paid'}},
    {routing:{...routing,model_id:'studio-compute/team'}},
    {routing:{...routing,reasoning_effort:'high'}},
    {enabled_connection_ids:[randomUUID()]},
    {prompt:'Remove the background from this photo.'},
    {prompt:'Create an image, then use a connected account to post it.'},
    {prompt:'Clean up the audio, then transcribe it.'},
    {prompt:'api_key='+'x'.repeat(39)}
  ])await assert.rejects(scheduler.save(task(extra),{store}),err=>['INVALID_COMPUTE_INPUT','INVALID_SCHEDULE'].includes(err.code));
  let writes=0,reason='';
  const value=task({enabled_connection_ids:[randomUUID()]});
  const result=await scheduler.enqueue({key:randomUUID(),version:1,value},{store:{
    recordPut:async args=>{writes++;reason=args.value.last_error;return args;},runByRequest:assert.fail,scheduleThread:assert.fail
  }});
  assert.equal(result,null);
  assert.equal(writes,2);
  assert.match(reason,/without plugins/);
});
