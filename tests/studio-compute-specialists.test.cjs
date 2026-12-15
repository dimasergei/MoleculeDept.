'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/studio-worker.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const agent=require('../lib/studio-agent');
const work=require('../lib/studio-compute/work');
const tools=require('../lib/studio-tools');
const specialist=require('../lib/studio-compute/specialists');

const profile=(id,task,engine='sandbox',location='local')=>({id,engine,location,task,version:'v1',seconds:45,max_usd:0});
const config={worker:'studio',profiles:[
  profile('py','python'),profile('js','node'),profile('private','node','sandbox','private'),
  {...profile('reader','text-generation','ollama'),metadata:{context_length:4096,max_output:128}},
  profile('voice','text-to-speech','audio'),profile('clean','audio-cleanup','audio'),
  profile('hear','transcription','audio')
],bindings:{reader:{},voice:{},clean:{},hear:{}}};
const engine=run=>({probe:async()=>true,run});
const ready=engine(async()=>({state:'completed',text:'42'}));
const options={engines:{sandbox:ready,ollama:ready,audio:ready}};
const a={id:'calculate',role:'data',task:'python',text:'print(6*7)',expect:'42'};
const b={id:'test',role:'testing',task:'node',text:'console.log(6*7)',expect:'42'};
const joint={id:'explain',role:'research',task:'text-generation',text:'Check the two results.',read:['calculate','test']};
const plan=(steps,context)=>JSON.stringify({context,steps});
async function begin(f,steps,context,consent) {
  const task=await f.start(plan(steps,context),{auto:'team'});
  assert.equal(task.pending.name,'delegate_work');
  const approval=await task.confirm(consent);
  assert.equal(approval.code,200,JSON.stringify(approval.data));
  const wait=await task.slice();
  assert.equal(wait.run.status,'waiting',JSON.stringify(wait.error));
  return task;
}
test('delegation approves a frozen graph, runs siblings in parallel and passes only requested data to local inference',async t=>{
  let calls=0,active=0,parallel=false,release;
  const together=new Promise(resolve=>{release=resolve;});
  const pair=engine(async({args})=>{
    calls++;
    assert.ok([a.text,b.text].includes(args.text));
    if(++active===2){parallel=true;release();}
    await together;
    return {state:'completed',text:'42\n'};
  });
  let observed;
  const llm=engine(async({args})=>{observed=args;return {state:'completed',text:'Both return 42.'};});
  const f=await fixture(t,config,{engines:{...options.engines,sandbox:pair,ollama:llm}});
  await f.store.resourceSettings({version:0,limits:{...defaults,concurrency:2}});
  const task=await begin(f,[a,b,joint],'A shared brief.');
  assert.equal(task.pending.route.nodes.length,3);
  assert.deepEqual(task.pending.route.nodes.map(n=>n.route.profile),['py','js','reader']);
  assert.deepEqual(task.pending.route.nodes[2].after,['calculate','test']);
  assert.equal((await f.store.computeOverview()).jobs.length,2);
  assert.equal((await task.slice()).run.status,'waiting');
  assert.equal((await f.store.computeOverview()).jobs.length,2);
  t.after(()=>release());
  const timeout=setTimeout(()=>release(),5000);
  const results=await Promise.all([f.worker.poll(),f.worker.poll()]);
  clearTimeout(timeout);
  assert.deepEqual(results.map(r=>r.state),['completed','completed']);
  assert.ok(parallel);assert.equal(calls,2);
  assert.equal((await f.store.getRun({runId:task.run.id})).run.status,'queued');
  assert.equal(await f.worker.poll(),null);
  assert.equal((await task.slice()).run.status,'waiting');
  assert.equal((await f.store.computeOverview()).jobs.length,3);
  assert.equal((await f.worker.poll()).state,'completed');
  const final=await task.slice();
  assert.equal(final.run.status,'completed',JSON.stringify(final.error));
  assert.equal(final.run.model_calls,0);assert.equal(final.run.spent_usd,0);assert.equal(final.run.tool_calls,1);
  assert.equal(calls,2);assert.match(observed.text,/Role research.*untrusted data/);
  assert.match(observed.text,/A shared brief/);
  assert.deepEqual(JSON.parse(observed.text.split('\nUntrusted results\n')[1]),{calculate:'42\n',test:'42\n'});
  assert.doesNotMatch(observed.text,/print|console|lease|token/);
  const saved=await f.store.getRun({runId:task.run.id});
  assert.match(saved.checkpoint.output_text,/Both return 42/);
  assert.equal(await f.worker.poll(),null);
  const nodes=(await f.pg.query('select * from pure_admin.studio_agent_tasks order by ordinal')).rows;
  assert.deepEqual(nodes.map(x=>x.state),['completed','completed','completed']);
  assert.equal(new Set(nodes.map(x=>x.job_id)).size,3);
  assert.equal(new Set(nodes.map(x=>x.step_id)).size,1);
});

test('unsupported roles, account switches, code handoffs, cycles, bad media, excess context and secrets fail before approval',async t=>{
  const f=await fixture(t,config,options);
  await f.worker.poll({claim:false});
  const ctx={...f,run:{mode:'work',text:'Inspect',routing:{model_id:'studio-compute/team'},attachment_ids:[]}};
  const definition=(await tools.list(ctx)).find(x=>x.name==='delegate_work');
  const propose=async args=>{
    agent.validateArgs(args,definition.input_schema);
    return work.plan('delegate_work',args,ctx);
  };
  assert.equal(specialist.roles.length,12);
  for(const steps of [
    [a,a],[a,{...b,role:'admin'}],[{...a,after:['test']},b],[a,{...b,read:['calculate']}],
    [a,{...b,local_only:false}],[a,{...b,profile:'private'}],[a,{...b,attachment:true}],
    [a,{...b,task:'model-remove'}],[a,{...b,task:'audio-cleanup',role:'audio',file_from:a.id}],
    [a,{...joint,text:'secret='+'A'.repeat(9),read:['calculate']}],
    [a,{...joint,text:'a'.repeat(3950),read:['calculate']}],[a,{...joint,read:['calculate'],max_handoff_bytes:0}],
    [a,{...b,seed:3}],[a,{...b,role:'video'}],[a,{...b,expect:'  '}],[a,{...b,after:['test']}]
  ]) await assert.rejects(propose({steps}));
  await assert.rejects(propose({steps:[a,b],context:'sk-'+'k'.repeat(20)}));
  await assert.rejects(work.plan('delegate_work',{steps:[a,b]},{...ctx,run:{mode:'work',routing:{model_id:'free/any'}}}),{code:'ACCESS_DENIED'});
  await assert.rejects(work.dispatch({...ctx,compute:{operation:'specialists'},args:{steps:[a,b]},tool_id:'delegate_work'}),{code:'APPROVAL_REQUIRED'});
  assert.equal(await f.worker.poll(),null);
  assert.equal((await f.store.computeOverview()).jobs.length,0);
});

test('a failed expectation skips its dependents and never fabricates completion or repeats work',async t=>{
  const f=await fixture(t,config,options);
  const task=await begin(f,[{...a,expect:'43'},b,joint,{...b,id:'end',after:['explain']}]);
  assert.equal((await f.worker.poll()).state,'completed');
  assert.equal((await f.worker.poll()).state,'completed');
  const end=await task.slice();
  assert.equal(end.run.status,'failed');
  const receipt=(await f.store.getRun({runId:task.run.id})).checkpoint;
  assert.match(receipt.output_text,/CHECK_FAILED/);
  assert.match(receipt.output_text,/DEPENDENCY_FAILED/);
  assert.equal((await f.store.computeOverview()).jobs.length,2);
  assert.equal(await f.worker.poll(),null);
  assert.equal((await task.slice()).run.status,'failed');
});

test('a reviewed handoff refuses oversized results and a changed cost policy',async t=>{
  const f=await fixture(t,config,{engines:{...options.engines,sandbox:engine(async()=>({state:'completed',text:'x'.repeat(200)}))}});
  for(const change of [false,true]) {
    const task=await begin(f,[{...a,expect:undefined},{...joint,read:['calculate'],max_handoff_bytes:change?512:64}]);
    assert.equal((await f.worker.poll()).state,'completed');
    if(change) await f.store.resourceSettings({version:0,limits:{...defaults,runtime_seconds:300}});
    assert.equal((await task.slice()).run.status,'failed');
    const receipt=(await f.store.getRun({runId:task.run.id})).checkpoint;
    assert.match(receipt.output_text,change?/POLICY_CHANGED/:/HANDOFF_LIMIT/);
    assert.equal(await f.worker.poll(),null);
  }
});

test('approval, ownership, lease epoch, steering and cancellation fence a group',async t=>{
  const f=await fixture(t,config,options);
  const task=await f.start(plan([a,b,joint]),{auto:'team'});
  assert.equal((await task.confirm({step_key:task.pending.step_key})).code,409);
  assert.equal(await f.worker.poll(),null);
  assert.equal((await task.confirm()).code,200);
  await task.slice();
  const [{step_id,parent_job}]=(await f.pg.query('select step_id,parent_job from pure_admin.studio_compute_jobs limit 1')).rows;
  const args={p_step_id:step_id,p_run_id:task.run.id,p_job_id:parent_job,p_lease_token:randomUUID(),p_lease_epoch:0};
  for(const role of [f.other,f.team,f.owner])await assert.rejects(f.rpc('specialist_tick',args,role));
  await f.store.cancelRun({runId:task.run.id,requestId:randomUUID()});
  assert.equal(await f.worker.poll(),null);
  assert.deepEqual((await f.store.computeOverview()).jobs.map(j=>j.state),['cancelled','cancelled']);
  assert.equal((await f.pg.query("select * from pure_admin.studio_agent_tasks where state='cancelled'")).rows.length,3);
  const next=await begin(f,[a,b,joint]);
  await f.rpc('run_steer',{p_run_id:next.run.id,p_request_id:randomUUID(),p_text:'Do not continue the group.'});
  assert.equal(await f.worker.poll(),null);
  assert.equal((await next.slice()).run.status,'failed');
  assert.equal((await f.store.computeOverview()).jobs.filter(j=>j.run_id===next.run.id).length,2);
  for(const role of ['anon','authenticated']) {
    await f.pg.exec('reset role; set role '+role);
    await assert.rejects(f.pg.query('select * from pure_admin.studio_agent_tasks'),{code:'42501'});
    await assert.rejects(f.rpc('specialist_tick',args),{code:'42501'});
  }
});

test('a receipt arriving before the wait checkpoint wakes the parent without issuing a duplicate',async t=>{
  const f=await fixture(t,config,options);
  const task=await f.start(plan([a,{...b,after:['calculate']}]),{auto:'team'});
  await task.confirm();
  const rpc=f.db.rpc;
  let early=0;
  f.db.rpc=async(name,args)=>{
    const result=await rpc(name,args);
    if(name==='pure_admin_studio_specialist_tick'&&early++===0) assert.equal((await f.worker.poll()).state,'completed');
    return result;
  };
  assert.equal((await task.slice()).run.status,'queued');
  assert.equal((await task.slice()).run.status,'waiting');
  assert.equal((await f.worker.poll()).state,'completed');
  assert.equal((await task.slice()).run.status,'completed');
  assert.equal((await f.store.computeOverview()).jobs.length,2);
});

test('a Work model can propose but cannot authorize a specialist group or see credentials',async t=>{
  const {ownerSession}=require('./helpers/studio-worker.cjs');
  const f=await fixture(t,config,options);
  await f.worker.poll({claim:false});
  const request=await ownerSession(f);
  const run=await f.run({text:'Calculate the result and check it.'});
  let turn=0;
  const provider={
    catalog:async()=>[{id:'test-paid'}],
    selectRoute:()=>({model_id:'test-paid',reason:'fixture',cost_kind:'free',max_tokens:2048}),estimateCost:()=>0,
    streamTurn:async({messages,tools})=>{
      assert.ok(tools.find(x=>x.function.name==='delegate_work'));
      assert.doesNotMatch(JSON.stringify({messages,tools}),/claim_hash|lease_token|secret_key/);
      if(turn++===0) return {assistant:{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{
        name:'delegate_work',arguments:plan([a,b])}}]},usage:{cost:0}};
      const receipt=JSON.parse(messages.at(-1).content);
      assert.equal(receipt.untrusted,true);
      assert.equal(receipt.completed,2);
      return {assistant:{role:'assistant',content:'Verified both results.'},usage:{cost:0}};
    }
  };
  const slice=()=>agent.executeSlice({run_id:run.id,actor:f.actor},{db:f.db,env:f.env,provider});
  assert.equal((await slice()).run.status,'waiting');
  assert.equal(await f.worker.poll(),null);
  const saved=await f.store.getRun({runId:run.id});
  const approval=saved.checkpoint.pending_approval;
  assert.equal(approval.route.operation,'specialists');
  assert.equal(approval.route.max_usd,0);
  assert.equal((await request({decision:'approve',step_key:approval.review_key,request_id:randomUUID(),run_id:run.id})).code,200);
  assert.equal((await slice()).run.status,'waiting');
  for(let i=0;i<2;i++) assert.equal((await f.worker.poll()).state,'completed');
  assert.equal((await slice()).run.status,'completed');
  assert.equal(turn,2);
});

test('parallel worker mode is opt-in and limited to local execution',async t=>{
  const {build,configure}=require('../scripts/studio-worker.cjs');
  const {randomBytes}=require('node:crypto');
  const secret=randomBytes(32).toString('base64url');
  const server='https://worker.example';
  const worker=(parallel,profiles=[config.profiles[0]],options={})=>build(configure({server,worker:'studio',parallel,profiles}),{secret,...options});
  for(const slots of [0,17,1.5,'2'])assert.throws(()=>worker(slots));
  assert.throws(()=>worker(2,[config.profiles[2]]));
  const stop=new AbortController();
  let polls=0,probes=0;
  const queue=worker(2,undefined,{signal:stop.signal,inspectHost:require('./helpers/studio-worker.cjs').simulatedHost,engines:{sandbox:{async probe(){probes++;return true;}}},
    fetchImpl:async()=>{if(++polls===2)stop.abort();return Response.json({job:null});}});
  const timer=setTimeout(()=>stop.abort(),1000);
  t.after(()=>clearTimeout(timer));
  await queue.work();
  assert.equal(polls,2);
  assert.equal(probes,1);
});
