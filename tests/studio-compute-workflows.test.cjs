'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const workflows=require('../lib/studio-compute/workflows');
const direct=require('../lib/studio-compute/direct');
const profile=(id,task,engine='sandbox')=>({id,engine,task,location:'local',version:'v1',seconds:60,max_usd:0});
const config={worker:'station',profiles:[profile('python','python'),profile('doc','document-analysis','container'),
  {...profile('llm','text-generation','ollama'),metadata:{context_length:4096,max_output:128}}],bindings:{doc:{},llm:{}}};
async function setup(t) {
  const seen=[];
  const adapter={probe:async()=>true,run:async({args})=>{
    seen.push(args);
    const text=args.task==='text-generation'?'The handoff succeeded.':args.text?.includes('43')?'43':'42';
    return {state:'completed',text};
  }};
  const f=await fixture(t,config,{engines:{sandbox:adapter,container:adapter,ollama:adapter}});
  const post=await ownerSession(f);
  const api=async(name,body,code=200,bad=false)=>{
    const response=await post(body,'workflow_'+name,body?'POST':'GET',bad);
    assert.equal(response.code,code,JSON.stringify(response.data));
    return response.data;
  };
  const save=(preview,extra={})=>({id:randomUUID(),previous:0,request_id:randomUUID(),title:'Number review',
    job_id:preview.job_id,confirm:true,digest:preview.digest,keep_instructions:true,...extra});
  return {...f,api,save,seen};
}
const identity=row=>({id:row.id,version:row.version});
const route=row=>'workflow/'+row.id+'/'+row.version;
test('completed jobs support private, versioned, idempotent replay with a fresh approval and changed inputs',async t=>{
  const f=await setup(t),{api}=f;
  const first=await f.start('print(42)');
  await api('preview',{job_id:randomUUID(),keep_instructions:false},404);
  const result=await first.execute();
  assert.equal(result.run.status,'completed');
  const job_id=result.job.id,body={job_id,keep_instructions:false};
  await api('preview',body,403,true);
  await api('preview',{...body,profile:'other'},400);
  const empty=await api('preview',body);
  assert.doesNotMatch(JSON.stringify(empty),/print\(42\)|args_hash|actor_owner_hash|output_text/);
  const item=await api('preview',{...body,keep_instructions:true});
  assert.equal(item.recipe.steps[0].fields.text,'print(42)');
  assert.notEqual(item.digest,empty.digest);
  const save=f.save(item);
  await api('save',{...save,title:'api_key='+'x'.repeat(35)},400);
  await api('save',{...save,keep_instructions:false},409);
  await api('save',{...save,confirm:false},400);
  await api('save',save,403,true);
  const one=await api('save',save);
  assert.deepEqual(await api('save',save),one);
  await api('save',{...save,title:'Changed'},409);
  const next=f.save(empty,{id:one.id,previous:1,keep_instructions:false});
  const two=await api('save',next);
  assert.equal(two.version,2);
  await api('save',{...next,request_id:randomUUID()},409);
  const list=await api('catalog');
  assert.deepEqual(list.versions.map(r=>r.version),[2,1]);
  assert.doesNotMatch(JSON.stringify(list),/print|job_id|fingerprint|digest|42\)/);
  assert.deepEqual(await f.rpc('workflow_catalog',{},f.other),[]);
  await assert.rejects(f.rpc('workflow_catalog',{},f.team),{code:'42501'});
  await assert.rejects(f.rpc('workflow_source',{p_job:job_id,p_id:null,p_version:null},f.other),{code:'P0002'});
  const spec=await api('open',identity(one));
  assert.equal(spec.ready,true);
  assert.equal((await api('open',identity(two))).recipe.steps[0].fields.text,'');
  const repeat=await f.start('print(43)',{auto:route(two)});
  assert.equal(repeat.pending.route.profile,'python');
  assert.equal(repeat.pending.args.text,'print(43)');
  assert.equal(await f.worker.poll(),null);
  assert.equal(f.seen.length,1);
  const final=await repeat.execute();
  assert.equal(final.run.status,'completed');assert.equal(final.output,'43');
  assert.notEqual(final.job.id,job_id);assert.equal(f.seen.length,2);
  const original=f.env.STUDIO_COMPUTE_PROFILES;
  f.env.STUDIO_COMPUTE_PROFILES=JSON.stringify(JSON.parse(original).map(p=>({...p,version:'changed'})));
  assert.equal((await api('open',identity(one))).checks[0].state,'profile_changed');
  const request={id:randomUUID(),text:'print(45)',mode:'work',routing:{model_id:'studio-compute/'+route(one),allow_paid:false,mode:'fixed_free',budget_usd:0}};
  await assert.rejects(direct.resolved(request,f),{code:'WORKFLOW_CHANGED'});
  f.env.STUDIO_COMPUTE_PROFILES=original;
  await assert.rejects(direct.resolved({...request,connection_ids:[randomUUID()]},f),{code:'INVALID_WORKFLOW'});
  await api('delete',{...identity(one),confirm:true},409);
  await api('delete',{...identity(two),confirm:false},400);
  const deleted=await api('delete',{...identity(two),confirm:true});
  assert.equal(deleted.deleted,true);
  await api('open',identity(one),404);
  await api('save',next,409);
  await api('save',f.save(item,{id:one.id,previous:2}),409);
  assert.deepEqual(await api('catalog'),{versions:[]});
  assert.equal((await f.store.computeOverview()).jobs.length,2);
});
test('a saved file workflow cannot carry an old file name, attachment grant, private contents or result into a replay',async t=>{
  const f=await setup(t);
  const file=await f.attachment('sensitive-917.txt','text/plain',Buffer.from('confidential evidence'));
  const original=await(await f.start('Read the attachment.',{id:'doc',file})).execute();
  const item=await f.api('preview',{job_id:original.job.id,keep_instructions:true});
  assert.equal(item.recipe.attachment,true);
  assert.doesNotMatch(JSON.stringify(item),new RegExp(file.id+'|sensitive-917|confidential evidence'));
  const saved=await f.api('save',f.save(item));
  const request={id:randomUUID(),text:'Review again.',mode:'work',routing:{model_id:'studio-compute/'+route(saved),allow_paid:false,mode:'fixed_free',budget_usd:0}};
  await assert.rejects(direct.resolved(request,f),{code:'INVALID_WORKFLOW'});
  const fresh=await f.attachment('new.txt','text/plain',Buffer.from('new evidence'));
  const repeat=await f.start('Read a different file.',{auto:route(saved),file:fresh});
  assert.equal(repeat.pending.route.input.id,fresh.id);
  assert.equal((await repeat.execute()).run.status,'completed');
  await assert.rejects(f.pg.query('delete from pure_admin.studio_compute_jobs where id=$1',[original.job.id]),{code:'42501'});
  const owner=await ownerSession(f);
  const {data:{thread}}=await owner(undefined,new URLSearchParams({studio:'thread',id:original.run.thread_id}),'GET');
  const deleted=await owner({thread_id:thread.id,version:thread.version},'thread_delete');
  assert.equal(deleted.code,200,JSON.stringify(deleted.data));
  assert.equal((await f.api('catalog')).versions[0].available,false);
  await f.api('open',identity(saved),404);
});

async function team(f,graph,auto){
  const start=await f.start(JSON.stringify(graph),{auto});
  assert.equal(start.pending.name,'delegate_work');
  assert.equal(await f.worker.poll(),null);
  assert.equal((await start.confirm()).code,200);
  for(let i=0;i<2;i++){
    const wait=await start.slice();assert.equal(wait.run.status,'waiting',JSON.stringify(wait.error));
    assert.equal((await f.worker.poll()).state,'completed');
  }
  const {run,error}=await start.slice();
  assert.equal(run.status,'completed',JSON.stringify(error));assert.equal(run.model_calls,0);
  return (await f.store.computeOverview()).jobs.filter(j=>j.run_id===run.id);
}
test('specialist replay pins the real graph and original instructions without old handoffs, evidence or authorization',async t=>{
  const f=await setup(t);
  const graph={context:'Internal brief',steps:[
    {id:'count',role:'testing',task:'python',text:'print(42)',expect:'42'},
    {id:'review',role:'data',task:'text-generation',text:'Verify the number.',read:['count']}
  ]};
  const jobs=await team(f,graph,'team');
  const job_id=jobs[0].id;
  const item=await f.api('preview',{job_id,keep_instructions:true});
  assert.equal(item.recipe.team,true);
  assert.equal(item.recipe.context,graph.context);
  assert.doesNotMatch(JSON.stringify(item),/Untrusted results|Role data|The handoff succeeded/);
  const empty=await f.api('preview',{job_id,keep_instructions:false});
  assert.doesNotMatch(JSON.stringify(empty),/Internal brief|print\(42\)|Verify the number/);
  const saved=await f.api('save',f.save(item));
  const opened=await f.api('open',identity(saved));assert.equal(opened.ready,true);
  const input={context:'Next brief',steps:opened.recipe.steps.map(row=>({...row.step,...row.fields}))};
  for(const patch of [{read:[]},{profile:'outside'},{role:'seo'},{task:'node'},{file_id:randomUUID()},{expect:'surprise'}]){
    const modified=structuredClone(input);
    Object.assign(modified.steps[1],patch);
    assert.throws(()=>workflows.edited(opened.recipe,JSON.stringify(modified)),{code:'INVALID_WORKFLOW'});
  }
  input.steps[0].text='print(43)';input.steps[0].expect='43';
  const untagged={id:randomUUID(),text:JSON.stringify(input),mode:'work',routing:{
    model_id:'studio-compute/'+route(saved),allow_paid:false,mode:'fixed_free',budget_usd:0}};
  await assert.rejects(direct.resolved(untagged,f),{code:'INVALID_WORKFLOW'});
  const repeated=await team(f,input,route(saved)+'/team');
  assert.equal(repeated.length,2);
  assert.match(f.seen.at(-1).text,/Next brief/);
  assert.doesNotMatch(f.seen.at(-1).text,/Internal brief|42/);
  assert.deepEqual(JSON.parse(f.seen.at(-1).text.split('\nUntrusted results\n')[1]),{count:'43'});
});
test('a reviewed provider route never inherits old estimates, GPU reservations or consent from the previous job',async()=>{
  const r={profile:'gpu',operation:'text-to-image',engine:'runpod',worker:'gpu',model:'model',fingerprint:'a'.repeat(64),
    version:'1',max_usd:0.4,location:'cloud',account:'team',quote:{volume:'previous',gpu:'GPU type',token:'omitted'}};
  const s={direct:false,job_id:randomUUID(),step_id:randomUUID(),name:'compute_run_paid',route:r,args:{task:r.operation,text:'input'}};
  const item=workflows.compile(s,false);
  assert.doesNotMatch(JSON.stringify(item),/previous|GPU type|omitted/);
  assert.throws(()=>workflows.compile(s,true),{code:'INVALID_WORKFLOW'});
  const id=randomUUID(),saved={id,version:1,digest:item.digest,keep_instructions:false};
  const store={workflowSource:async()=>({...s,saved})},config={profiles:[{...r,id:r.profile,task:r.operation}]};
  const request={id:randomUUID(),text:'New input.',mode:'work',routing:{
    model_id:'studio-compute/'+route(saved),allow_paid:true,mode:'fixed_paid',budget_usd:0.4}};
  const call=await workflows.call(request,{store},config);
  assert.equal(call.function.name,'compute_run_paid');
  assert.deepEqual(JSON.parse(call.function.arguments),{task:r.operation,profile:'gpu',text:'New input.'});
  for(const patch of [{budget_usd:0.41},{budget_usd:0},{allow_paid:false},{mode:'fixed_free'}])
    await assert.rejects(workflows.call({...request,routing:{...request.routing,...patch}},{store},config),{code:'INVALID_WORKFLOW'});
});
