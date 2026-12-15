'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {fixture,server,storage_origin}=require('./helpers/studio-worker.cjs');
const {simulation}=require('./helpers/studio-runpod.cjs');
const {build,configure}=require('../scripts/studio-worker.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {defaults}=require('../lib/studio-compute/policy');
const {receipt}=require('../lib/studio-compute/broker');

test('a worker without an approved transfer origin advertises only self-contained profiles',async()=>{
  const profiles=['text-generation','embeddings','vision','text-to-image','text-to-video','image-to-image'].map((task,i)=>({
    id:'job'+i,task,model:'example',version:'v1',engine:i<3?'ollama':'comfy',location:'local',seconds:120,max_usd:0}));
  const config={worker:'cpu',server,profiles,bindings:Object.fromEntries(profiles.map(p=>[p.id,{}]))};
  const alerts=[];
  const engine={probe:async()=>true};
  const options={secret:randomBytes(32).toString('base64url'),telemetry:e=>alerts.push(e),
    inspectHost:async()=>({ready:true}),engines:{comfy:engine,ollama:engine},fetchImpl:assert.fail};
  const ready=await build(configure(config),options).probe(true);
  assert.deepEqual(Object.keys(ready),['job0']);
  assert.equal(alerts.length,profiles.length-1);
  assert.ok(alerts.every(e=>e.code==='STORAGE_ORIGIN_REQUIRED'));
  const usable=await build(configure({...config,storage_origin}),options).probe(true);
  // The video also needs a verified local decoder.
  assert.deepEqual(Object.keys(usable),['job0','job1','job2','job3','job5']);
});

test('paid Work checks the exact private output bucket before submission without creating or publishing anything',async t=>{
  const size={width:128,height:128};
  const data=await require('studio-sharp')({create:{...size,channels:3,background:'blue'}}).png().toBuffer();
  const s=await simulation(t,'pod',{deployment:{profile:{model:'diffusion',task:'text-to-image'},
    binding:{workflow:'sd-v1',image_size:size,workload:{...size,architectures:['Ampere'],minimumMiB:8192,weightBytes:1048576}}},
    payload:()=>({artifact:{mime:'image/png',base64:data.toString('base64'),sha256:hash(data)}})});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:Date.now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const original=f.db.storageUrl,get=f.db.storage.getBucket;
  const requests=()=>s.calls.filter(c=>c.method!=='GET');
  let created=0;
  f.db.storage.createBucket=()=>{created++;throw Error('Never create during a check');};
  const start=()=>f.start('Draw a blue square.',{spend:0.25});
  for(const unsafe of [
    ()=>{f.db.storageUrl=new URL('https://other.example/storage/v1');},
    ()=>{f.db.storage.getBucket=async()=>({data:{public:true,file_size_limit:20971520}});}
  ]){
    const review=await start();
    assert.ok(!JSON.stringify(review.pending).includes(storage_origin));
    unsafe();
    const {job,run,output}=await review.execute();
    assert.equal(job.state,'failed');
    assert.equal(job.code,'DESTINATION_UNAVAILABLE');
    assert.equal(job.basis,'not_started');assert.equal(job.cost_usd,0);assert.equal(run.spent_usd,0);
    assert.match(output,/private output storage.+No GPU job started/);
    assert.doesNotMatch(output,/Provider value|bucket\.example|other\.example/);
    assert.equal((await f.store.resourceSettings()).totals.reserved_usd,0);
    assert.equal(requests().length,0);assert.equal(f.storage.objects.size,0);assert.equal(f.storage.tickets.size,0);
    // A worker alone cannot send a made-up preflight result to drop a charge.
    const spoof=receipt({state:'failed',code:job.code,cost_usd:0,basis:'not_started'},review.pending.route);
    assert.equal(spoof.basis,'estimate');assert.equal(spoof.cost_usd,0.25);
    f.db.storageUrl=original;f.db.storage.getBucket=get;
  }
  assert.equal(created,0);
  const good=await start();
  const {job,run}=await good.execute();
  assert.equal(job.state,'completed',job.code);
  assert.equal(job.artifact_ids.length,1);
  assert.equal(job.basis,'estimate');assert.equal(run.spent_usd,0.25);
  assert.deepEqual([...f.storage.objects.values()],[data]);
  assert.equal(requests().filter(c=>c.path==='pods').length,1);
  assert.equal(s.pod,null);
});

test('a missing or invalid private bucket never gets created during a paid preflight',async()=>{
  const {createStudioFiles}=require('../lib/studio-files');
  let reads=0,reply;
  const db={storage:{getBucket:async name=>{
    assert.equal(name,'pure-studio-private');
    reads++;
    return reply;
  },createBucket:assert.fail,from:assert.fail}};
  const files=createStudioFiles({db,store:{}});
  const proof=hash(storage_origin);
  assert.equal(await files.workerDestination(proof),false);
  db.storageUrl=storage_origin+'/storage/v1';
  assert.equal(await files.workerDestination(hash('https://other.example')),false);
  assert.equal(await files.workerDestination(undefined),false);
  assert.equal(reads,0);
  for(const row of [undefined,{error:{status:404}},{data:{public:true,file_size_limit:20971520}},
    {data:{public:false,file_size_limit:0}},{data:{public:false,file_size_limit:Infinity}}]){
    reply=row;
    assert.equal(await files.workerDestination(proof),false);
  }
  reply={data:{public:false,file_size_limit:20971520}};
  assert.equal(await files.workerDestination(proof),true);
  assert.equal(reads,6);
  const formats=require('../lib/studio-compute/outputs').formats;
  const crop=formats({operation:'text-to-image',image_size:{width:512,height:512}});
  reply.data.allowed_mime_types=['application/json','image/jpeg'];
  assert.equal(await files.workerDestination(proof,crop),false);
  assert.equal(await files.workerDestination(proof,formats({operation:'embeddings'})),true);
  reply.data.allowed_mime_types=['image/*'];
  assert.equal(await files.workerDestination(proof,crop),true);
  assert.equal(await files.workerDestination(proof,formats({operation:'text-to-video'})),false);
  reply.data.id='wrong';
  assert.equal(await files.workerDestination(proof,crop),false);
});
