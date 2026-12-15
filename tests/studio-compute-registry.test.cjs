'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,hosted,installedOllama,compatible,classify,candidate}=require('../lib/studio-compute/registry');
const {configuration,instances,digest,choose,profile}=require('../lib/studio-compute/profiles');
const {defaults}=require('../lib/studio-compute/policy');
const {validateInput}=require('../lib/studio-compute/work');
const {randomBytes}=require('node:crypto');
const row={id:'image',worker:'studio',task:'text-to-image',engine:'comfy',model:'pinned',version:'v1',location:'local',
  binding_hash:digest({name:'one'}),seconds:120,max_usd:0,metadata:{hardware:{required_vram_mb:16384}}};
const paid={...row,id:'gpu',engine:'runpod',location:'cloud',account:'operator',max_usd:0.5,estimate_usd:0.1};
const key=()=>randomBytes(32).toString('base64url');

test('registry preserves unknown capabilities and isolates untrusted listings from executable routes',()=>{
  const item=candidate({id:'org/m',task:'automatic-speech-recognition',available:true,installed:true,license:'Apache-2.0',revision:'d'.repeat(40)});
  assert.deepEqual(item.tasks,['transcription']);assert.deepEqual(item.inputs,['audio']);
  assert.equal(item.status,'catalogue');assert.equal(compatible(item),false);
  assert.equal(normalize('x',{id:'bad\nname'}),null);
  assert.equal(installedOllama({id:'x',digest:'no',bytes:2}),null);
  const unknown=normalize('compatible',{id:'y',available:true,inputs:['image'],outputs:['text']});
  assert.equal(unknown.tools,null);assert.equal(unknown.pricing.prompt,null);
  for (const request of [{tools:true},{structured_output:true},{tokens:5},{output_tokens:2},{vram_mb:100},{task:'vision'}])
    assert.equal(compatible(unknown,request),false);
  const model=hosted({id:'hosted',provider:'venice',supported_parameters:['tools','response_format','reasoning'],
    architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:4096,pricing:{prompt:0,completion:0},
    top_provider:{max_completion_tokens:512},optimized_for_code:true,api_key:'untrusted'});
  assert.equal(compatible(model,{task:'vision',tokens:4096,output_tokens:512,inputs:['image'],tools:true,structured_output:true}),true);
  assert.equal(compatible(model,{task:'text-to-image'}),false);
  assert.equal(compatible(model,{output_tokens:513}),false);
  assert.ok(model.tasks.includes('coding')&&model.tasks.includes('reasoning'));
  assert.doesNotMatch(JSON.stringify(model),/untrusted/);
  assert.notEqual(model.key,hosted({id:'hosted',provider:'openai'}).key);
});

test('routing follows classified intent, worker leases, privacy, measured performance, exact spend and cooldown',()=>{
  for(const [prompt,task] of [['Make a short video','text-to-video'],['Animate this photo','image-to-video'],
    ['Debug a video encoder','coding'],['Transcribe this recording','transcription'],['Execute python','python'],
    ['Remove the background','background-removal'],['Enhance speech','audio-enhancement'],['Generate an image','text-to-image']])
    assert.equal(classify(prompt),task);
  const profiles=[row,{...row,id:'near',location:'private'},paid].map(profile);
  const ready=Object.fromEntries(profiles.map(p=>[p.id,p.fingerprint]));
  const now=Date.now(),when=delta=>new Date(now-delta).toISOString();
  const quote={mode:'pod',gpu:'A40',count:1,region:'US-1',volume_gb:0,memory_mib:48000,minimum_mib:16000,
    expected_seconds:60,hourly_micros:600000,storage_micros:10000,other_micros:0,estimate_micros:20000,maximum_micros:30000,idle_seconds:10};
  const current={workers:[{id:'studio',online:true,health:{ready,quotes:{gpu:quote}},seen_at:when(0)}],jobs:[]};
  const list=(policy=defaults)=>instances({profiles},current,policy,now);
  const choice=(criteria={},policy)=>choose(list(policy),{task:'text-to-image',remaining:1,...criteria})?.id;
  assert.equal(choice(),'image');assert.equal(choice({paid:true,profile:'gpu'}),undefined);
  const policy={...defaults,gpu_enabled:true,job_usd:0.5};
  assert.equal(choice({paid:true},policy),undefined);
  assert.equal(choice({paid:true,profile:'gpu',remaining:0.49},policy),undefined);
  assert.equal(choice({paid:true,profile:'gpu',localOnly:true},policy),undefined);
  assert.equal(choice({paid:true,profile:'gpu'},policy),'gpu');
  assert.equal(choice({profile:'gpu'},policy),undefined);
  assert.equal(choice({inputs:['video']}),undefined);
  current.jobs=[1,2,3].map(n=>({state:'failed',route:{fingerprint:ready.image},started_at:when(2000*n),finished_at:when(1000*n)}));
  assert.equal(list()[0].state,'cooldown');assert.equal(choice(),'near');assert.equal(choice({localOnly:true}),undefined);
  current.jobs.unshift({...current.jobs[0],state:'completed'});
  assert.equal(list()[0].expected_ms,1000);
  ready.image='wrong';assert.equal(list()[0].state,'not_verified');assert.equal(choice({profile:'image'}),undefined);
  current.workers[0].online=false;assert.equal(choice(),undefined);
});

test('configuration rejects unreviewed bindings, duplicate IDs, unmetered cloud routes and secrets in worker inputs',()=>{
  const parse=rows=>configuration({STUDIO_COMPUTE_PROFILES:JSON.stringify(rows),STUDIO_COMPUTE_WORKERS:JSON.stringify({studio:key()})});
  for (const rows of [[row,row],[{...paid,max_usd:0}],[{...paid,account:null}],[{...row,binding_hash:null}],
    [{...row,engine:'__proto__'}],[{...row,location:'cloud'}],[{...row,worker:'absent'}]])assert.equal(parse(rows).invalid,true);
  assert.equal(parse([paid,row]).configured,true);
  assert.equal(digest({a:2,b:3}),digest({b:3,a:2}));
  for (const args of [{task:'__proto__'},{task:'python',text:'api_key="this-should-not-pass"'},{task:'transcription'},
    {task:'text-generation',text:'ok',file_id:'other'},{task:'model-remove'}])assert.throws(()=>validateInput(args));
});
