'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {policy,plans}=require('./helpers/studio-models.cjs');
const {overview}=require('../lib/studio-compute/work');
const {publishedFile}=require('../lib/studio-compute/weights');
const {defaults}=require('../lib/studio-compute/policy');
const {hash}=require('../lib/studio-compute/protocol');
const tools=require('../lib/studio-tools');
const question='What is six multiplied by seven? Respond with only the number.';
async function setup(t,cpu=false) {
  const p=policy(),model=plans(p).chat;
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-acquisition-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const blob=Buffer.from('synthetic fixture data');
  const file=model.files[0];
  if(cpu)await fs.copyFile(process.env.STUDIO_GGUF_SAMPLE,path.join(directory,publishedFile(file).filename),fs.constants.COPYFILE_EXCL);
  else {file.size=blob.length;file.sha256=hash(blob);}
  const {worker}=p,{repository,revision}=file;
  const args={worker,repository,revision,file:file.file,task:model.task,recipe:model.recipe,
    context_length:model.context_length,max_output:model.max_output};
  const seen={runs:0,files:0,inspection:0,license:'apache-2.0',card:'Public card contents',probe:true};
  const fetchImpl=async(url,init)=>{
    seen.inspection++;
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    assert(!new Headers(init.headers).has('authorization'));
    if(url==='https://huggingface.co/'+repository+'/raw/'+revision+'/README.md')return new Response(seen.card);
    assert.equal(url,'https://huggingface.co/api/models/'+repository+'/revision/'+revision+'?blobs=true');
    return Response.json({private:false,gated:false,sha:revision,id:repository,tags:['license:'+seen.license],
      siblings:[{rfilename:file.file,size:file.size,lfs:{size:file.size,sha256:file.sha256}}]});
  };
  const modelFetch=async(url,init)=>{
    seen.files++;
    assert(!cpu);
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'manual');
    assert.equal(String(url),'https://huggingface.co/'+repository+'/resolve/'+revision+'/'+file.file);
    return new Response(blob);
  };
  const compatible={
    async probe(){return seen.probe;},
    async run(ctx){assert.equal(ctx.args.text,question);seen.runs++;return {state:'completed',text:'42'};}
  };
  const f=await fixture(t,{worker,model_directory:directory,profiles:[],model_library:p},{
    telemetry:event=>{if(cpu)t.diagnostic(JSON.stringify(event));},
    inferenceFetch:assert.fail,modelFetch,...(!cpu?{engines:{compatible},libraryImageCheck:async image=>assert.equal(image,p.image)}:{})
  });
  const post=await ownerSession(f);
  const api=async(name,body,code=200,badCsrf=false)=>{
    const response=await post(body,name,'POST',badCsrf,{fetchImpl});
    assert.equal(response.code,code,JSON.stringify(response.data));
    return response.data;
  };
  const refresh=async()=>{await f.worker.poll({claim:false});return overview(f);};
  const change=(row,state,code)=>api('model_change',{id:row.id,version:row.version,state,confirm:true},code);
  const limits=()=>f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,download_bytes:cpu?0:1000}});
  const stage=review=>({...args,previous:review.previous,digest:review.digest,confirm:true,license_reviewed:true});
  return {...f,api,refresh,limits,seen,change,args,file,stage,p,directory};
}
test('public model staging pins source, license, hardware, owner, version, document and runtime with no implicit download',async t=>{
  const f=await setup(t);
  const {api,args,seen}=f;
  const initial=await f.refresh();
  assert.equal(initial.profiles.length,0);
  assert.equal(initial.library.policies[0].online,true);
  assert.equal(initial.library.policies[0].image,undefined);
  assert(!JSON.stringify(initial).includes(f.p.image));
  await api('model_plan',args,403,true);
  for(const patch of [{repository:'other/private'},{revision:'latest'},{worker:'unknown'},{url:'https://evil.invalid/'},
    {recipe:'{{ arbitrary template }}'},{task:'voice-cloning'},{sha256:f.file.sha256},{max_usd:1}])
    await api('model_plan',{...args,...patch},400);
  assert.equal(seen.inspection,0);
  seen.license='unknown';
  await api('model_plan',args,400);
  seen.license='apache-2.0';
  const plan=await api('model_plan',args);
  assert.equal(plan.evidence.storage_bytes,f.file.size);
  assert.equal(plan.evidence.provider_cost_usd,0);
  assert.equal(plan.plan.files[0].sha256,f.file.sha256);
  assert(!JSON.stringify(plan).includes(f.p.image));
  const approval=f.stage(plan);
  for(const patch of [{license_reviewed:false},{confirm:false},{previous:-1},{image:'latest'},{max_output:999999}])
    await api('model_stage',{...approval,...patch},400);
  seen.card='Different public documentation';
  await api('model_stage',approval,409);
  seen.card='Public card contents';
  await api('model_stage',{...approval,digest:'a'.repeat(64)},409);
  assert.equal((await f.store.modelRegistry()).versions.length,0);
  const version=await api('model_stage',approval);
  assert.equal((await api('model_stage',approval)).id,version.id);
  assert.equal((await f.store.modelRegistry()).events.length,1);
  assert.equal(version.state,'staged');
  assert.equal(version.owner_hash,undefined);
  await assert.rejects(f.rpc('model_registry',{},f.team),e=>e.code==='42501');
  assert.deepEqual(await f.rpc('model_registry',{},f.other),{events:[],versions:[]});
  await assert.rejects(f.rpc('model_change',{p_id:version.id,p_version:1,p_state:'enabled'},f.other),e=>e.code==='PT409');
  await assert.rejects(f.store.modelChange({id:version.id,version:1,state:'enabled'}));
  await f.change(version,'enabled',409);
  const staged=await f.refresh();
  assert.equal(staged.library.versions[0].synced,true);
  assert.equal(staged.library.versions[0].can_enable,false);
  assert.equal(staged.profiles.find(p=>p.task==='model-install').state,'policy_blocked');
  assert(!staged.profiles.some(p=>p.state==='ready'));
  await f.change(version,'enabled',409);
  const archived=await f.change(version,'archived');
  assert.equal(archived.version,2);
  assert.equal((await f.refresh()).profiles.length,0);
  await api('model_stage',approval,409);
  const restored=await api('model_stage',f.stage(await api('model_plan',args)));
  assert.equal(restored.id,version.id);
  assert.equal(restored.version,3);
  assert.equal(restored.state,'staged');
  assert.equal(seen.files,0);
  assert.equal(seen.runs,0);
  assert.equal((await f.store.computeOverview()).jobs.length,0);
});
async function lifecycle(t,cpu) {
  const f=await setup(t,cpu);
  const {api,args,seen,refresh}=f;
  const plan=await api('model_plan',args);
  const staged=await api('model_stage',f.stage(plan));
  await f.limits();
  const before=(await refresh()).library.versions[0];
  assert.equal(before.run,null);
  assert(before.install);
  assert.equal(before.remove,null);
  const advise=()=>api('compute_advice',{text:question,privacy:'local'});
  const expected={id:before.id,state:'staged',version:staged.version,worker:args.worker,model:before.plan.files[0].repository};
  const hint=await advise();
  assert.equal(hint.issue,'no_match');
  assert.equal(hint.discovery,undefined);
  assert.deepEqual(hint.install,[]);
  assert.deepEqual(hint.reviews,[expected]);
  assert.equal((await f.store.computeOverview()).jobs.length,0);
  assert.equal(seen.files,0);
  const install=await f.start('Install the reviewed model.',{id:before.install});
  assert.equal(install.pending.route.acquisition.digest,plan.digest);
  assert.equal(install.pending.route.weights.files[0].sha256,f.file.sha256);
  assert.equal(seen.files,0);
  assert.equal(await f.worker.poll(),null);
  const ready=await install.execute();
  assert.equal(ready.job.state,'completed',JSON.stringify(ready.job));
  assert.equal(ready.job.metrics.download_bytes,cpu?0:f.file.size);
  assert.equal(seen.files,cpu?0:1);
  await f.change(staged,'archived',409);
  const installed=(await refresh()).library.versions[0];
  assert.equal(installed.installed,true);
  assert.equal(installed.verified,true);
  assert.equal(installed.run,null);
  assert.deepEqual((await advise()).reviews,[expected]);
  await f.change(staged,'archived',409);
  const context={...f,run:{mode:'work',routing:{allow_paid:false,model_id:'authorized'}}};
  const tasks=async()=> (await tools.list(context)).find(n=>n.name==='compute_run').input_schema.properties.task.enum;
  assert(!(await tasks()).includes(args.task));
  const enabled=await f.change(installed,'enabled');
  assert(enabled.tested_at);
  await f.change(installed,'enabled',409);
  const active=(await refresh()).library.versions[0];
  assert.equal(active.run,staged.contract.profile);
  assert.equal(active.remove,null);
  assert((await tasks()).includes(args.task));
  assert(!(await tasks()).includes('model-remove'));
  const request=await f.start(question,{auto:'local'});
  const enabledAdvice=await advise();
  assert.equal(enabledAdvice.reviews,undefined);
  assert.equal(enabledAdvice.choices[0].id,active.run);
  assert.equal(request.pending.route.profile,active.run);
  assert.equal(request.pending.route.acquisition.version,enabled.version);
  const {job,run,output}=await request.execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.model_calls,0);
  assert.equal(run.spent_usd,0);
  assert.match(output.trim(),/^42[.!]?$/);
  if(cpu)t.diagnostic(JSON.stringify({profile:job.route.profile,output,metrics:job.metrics}));
  const waiting=await f.start(question,{id:active.run});
  assert.equal((await waiting.confirm()).code,200);
  await waiting.slice();
  assert((await f.store.computeOverview()).jobs.some(j=>j.run_id===waiting.run.id&&j.state==='queued'));
  const disabled=await f.change(enabled,'disabled');
  assert.equal(disabled.version,3);
  await f.worker.poll();
  const revoked=(await f.store.computeOverview()).jobs.find(j=>j.run_id===waiting.run.id);
  assert.equal(revoked.state,'cancelled');
  assert.equal(revoked.code,'MODEL_DISABLED');
  assert.equal(seen.runs,cpu?0:1);
  const off=(await refresh()).library.versions[0];
  assert.equal(off.run,null);
  assert.deepEqual((await advise()).reviews,[{...expected,state:'disabled',version:disabled.version}]);
  assert(off.remove);
  const rm=await f.start('Remove this version.',{id:off.remove});
  assert.equal((await rm.execute()).job.state,'completed');
  const removed=(await refresh()).library.versions[0];
  assert.equal(removed.installed,false);
  assert.equal(removed.can_enable,false);
  await f.change(removed,'archived');
  const ended=await refresh();
  assert.deepEqual(ended.profiles,[]);
  assert.equal(ended.library.events.length,4);
  assert.equal(ended.library.policies[0].available,4);
  await assert.rejects(fs.stat(path.join(f.directory,publishedFile(f.file).filename)),{code:'ENOENT'});
}
test('approved acquisition installs only the pinned bytes, gates inference on activation, revokes queued work and retires',t=>lifecycle(t,false));
if(process.env.STUDIO_LIBRARY_IMAGE)test('real offline catalogue image loads and exercises an approved Qwen version through signed Work',t=>lifecycle(t,true));
