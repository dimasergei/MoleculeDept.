'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {database}=require('./helpers/studio-compute-db.cjs');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {options,compare,advise}=require('../lib/studio-compute/advice');
const {profile,instances,availableBudget}=require('../lib/studio-compute/profiles');
const {defaults}=require('../lib/studio-compute/policy');
const {classify}=require('../lib/studio-compute/registry');
const {selectRoute}=require('../lib/studio-provider');
function row(id,paid=false) {
  const rates={prompt:paid?0.00001:0,completion:paid?0.00003:0};
  return {id,name:id,provider:'venice',free:!paid,pricing:rates,pricing_bounds:rates,available:true,
    context_length:32768,top_provider:{max_completion_tokens:1024},architecture:{input_modalities:['text'],output_modalities:['text']},
    dynamic:false,optimized_for_code:true,supported_parameters:['tools','reasoning']};
}
const catalog={providers:[{id:'venice',connected:true},{id:'free',connected:true}],models:[
  row('a-zero'),row('b-paid',true),{...row('free/groq/openai/gpt-oss-20b'),provider:'free',provider_id:'groq',
    free_catalog:true,standard:true,key_required:true,key_saved:true}]};
const data={profiles:[],billing:{policy:{...defaults,job_usd:0.5},totals:{}}};
const text='Write code to reverse a list.';
function request(privacy='workers',ceiling_usd=0) {
  return {method:'POST',headers:{'content-type':'application/json'},body:{text,privacy,ceiling_usd}};
}

test('classifies intended outputs and specializes ambiguous requests using verified input MIME',()=>{
  for(const [prompt,mime,task] of [
    ['Make a video',null,'text-to-video'],['Make a video','image/png','image-to-video'],
    ['Make a video','video/mp4','video-to-video'],['Debug my video generator',null,'coding'],
    ['Write a Python script to make a video',null,'coding'],['Explain how to generate an image',null,'reasoning'],
    ['Turn this picture into a video','image/jpeg','image-to-video'],['Read the label','image/png','ocr'],
    ['Can you tell me what this is?','image/webp','vision'],['Draw a sailboat',null,'text-to-image'],
    ['Render a 3D vase','image/png','image-to-3d'],['Render a 3D vase',null,'text-to-3d'],
    ['Upscale it','video/mp4','video-upscale'],['Remove the background','image/png','background-removal'],
    ['Read this aloud',null,'text-to-speech'],['Clean this up','audio/wav','audio-cleanup'],
    ['Separate these speakers','audio/wav','speaker-separation'],['Classify this audio','audio/wav','audio-classification'],
    ['Analyze this','text/csv','data-processing'],['Summarize this','application/pdf','document-analysis'],
    ['Train a classifier','text/csv','training'],['Fine tune a LoRA','application/json','lora-training'],
    ['Batch inference','application/json','batch-inference'],['Rank these documents',null,'reranking']])
    assert.equal(classify(prompt,{mime}),task,prompt);
  assert.equal(options({text:'Transcribe this.'}).issue,'attachment_required');
  assert.equal(options({text:'Transcribe this.',mime:'image/png'}).issue,'attachment_mismatch');
  for(const patch of [{privacy:'insecure'},{endpoint:'https://example.org'},{mime:'../'},{ceiling_usd:101},
    {text:'secret='+'a'.repeat(32)}])assert.throws(()=>options({text,...patch}));
});

test('dry recommendations stay within consent, remaining account budget, provider health and capabilities',async()=>{
  const raw=['local','private'].map(location=>profile({id:location,worker:'cluster',task:'coding',location,engine:'compatible',
    model:location+'-code',version:'v1',binding_hash:'f'.repeat(64),metadata:{context_length:1024,max_output:128},seconds:60,max_usd:0}));
  const profiles=instances({profiles:raw},{workers:[{id:'cluster',online:true,
    health:{ready:Object.fromEntries(raw.map(p=>[p.id,p.fingerprint]))}}],jobs:[]},defaults);
  const plan=options(request('connected',0.4).body);
  const select=(change={},source=catalog,observed={})=>compare({...plan,...change},{...data,profiles},source,observed).choices.map(c=>c.id);
  assert.deepEqual(select({privacy:'local'}),['local']);
  assert.deepEqual(select({privacy:'workers'}),['local','private']);
  assert.deepEqual(select(),['local','a-zero','free/groq/openai/gpt-oss-20b','private','b-paid']);
  assert.deepEqual(select({ceiling_usd:0}),['local','a-zero','free/groq/openai/gpt-oss-20b','private']);
  assert.deepEqual(select({ceiling_usd:0.001}),select({ceiling_usd:0}));
  assert.deepEqual(select({text:'a'.repeat(2000),privacy:'workers'}),[]);
  assert.deepEqual(select({},{...catalog,providers:[]}),['local','private']);
  assert.deepEqual(select({},{...catalog,models:[row('same'),row('same'),{...row('no-tools'),supported_parameters:[]},
    {...row('a-zero'),dynamic:true},{...catalog.models[2],key_saved:false}]}),['local','private']);
  assert.ok(!select({},catalog,{'a-zero':{cooldown_until:new Date(Date.now()+10000)}}).includes('a-zero'));
  const billing={policy:{job_usd:0.8,lifetime_usd:6,daily_usd:1,monthly_usd:3},
    totals:{booked_usd:3,reserved_usd:2.5,day_committed_usd:0.9,month_committed_usd:2.7}};
  assert.equal(availableBudget(billing),0.1);
  assert.equal(availableBudget(billing,0.05),0.05);
  assert.deepEqual(compare(options({text:'Generate a video',privacy:'connected'}),data,catalog).choices,[]);
});

test('only opt-in text review reads connected catalogues and a dry review discloses no draft or provider payloads',async()=>{
  let reads=0;
  const store={resourceSettings:async()=>data.billing,computeOverview:async()=>({workers:[],jobs:[],events:[]}),routeHealth:async()=>({})};
  const discover=async(...args)=>{
    assert.equal(args.length,0);
    reads++;return {...catalog,models:[{...catalog.models[0],secret:'untrusted-private'}]};
  };
  for(const privacy of ['local','workers'])await advise(request(privacy),{env:{},store},discover);
  const video=request('connected');video.body.text='Make a video';
  await advise(video,{env:{},store},discover);
  assert.equal(reads,0);
  const result=await advise(request('connected'),{env:{},store},discover);
  assert.equal(reads,1);assert.equal(result.choices[0].id,'a-zero');
  assert.ok(!JSON.stringify(result).includes(text)&&!JSON.stringify(result).includes('untrusted-private'));
});

test('provider outcomes use private SQL summaries, cool down after three service errors and never override an explicit model',async t=>{
  const {claim,store,rpc,other,team,pg}=await database(t);
  assert.deepEqual(await store.routeHealth(),{});
  const c=await claim();
  await c.begin('start',0,{name:'a-zero'});
  await c.finish('start',0,{assistant:{content:'private text'}});
  for(let i=0;i<3;i++){
    await c.begin('fail'+i,0,{name:'a-zero'});
    await store.finishStep({...c.lease,stepKey:'fail'+i,state:'failed',actualUsd:0,
      result:{error:{code:'PROVIDER_TIMEOUT',message:'private error'}}});
  }
  const observations=await store.routeHealth();
  assert.equal(observations['a-zero'].successes,1);assert.equal(observations['a-zero'].failures,3);
  assert.ok(Date.parse(observations['a-zero'].cooldown_until)>Date.now());
  assert.doesNotMatch(JSON.stringify(observations),/private/);
  const models=[row('a-zero'),row('z-zero')];
  assert.equal(selectRoute({models,routing:{mode:'auto_free'},observations}).model_id,'z-zero');
  assert.equal(selectRoute({models,routing:{mode:'fixed_free',model_id:'a-zero'},observations}).model_id,'a-zero');
  assert.deepEqual(await rpc('route_health',{},other),{});
  await assert.rejects(rpc('route_health',{},team),{code:'42501'});
  await c.begin('back',0,{name:'a-zero'});await c.finish('back',0);
  assert.equal((await store.routeHealth())['a-zero'].cooldown_until,null);
  await pg.exec('reset role;set role authenticated');
  await assert.rejects(rpc('route_health'),{code:'42501'});
});

test('Work routes only the attached image to the verified worker after a private, CSRF-protected comparison and approval',async t=>{
  const file=await require('sharp')({create:{width:8,height:8,channels:3,background:'blue'}}).png().toBuffer();
  const config={worker:'studio',profiles:[{id:'vision',engine:'container',location:'local',model:'image-model',task:'vision',
    version:'v1',max_usd:0,seconds:90,license:'MIT'}],bindings:{vision:{workflow:'caption'}}};
  let calls=0;
  const f=await fixture(t,config,{engines:{container:{probe:async()=>true,run:async ctx=>{
    assert.ok(ctx.input.equals(file));
    assert.equal(ctx.args.task,'vision');
    calls++;return {state:'completed',text:'Blue square.'};
  }}}});
  const item=await f.attachment('square.png','image/png',file);
  const owner=await ownerSession(f);
  await f.worker.poll({claim:false});
  const draft={text:'What is this?',privacy:'local',mime:'image/png'};
  assert.notEqual((await owner(draft,'compute_advice','POST',true)).code,200);
  const advice=await owner(draft,'compute_advice');
  assert.equal(advice.code,200,JSON.stringify(advice.data));
  assert.equal(advice.data.choices[0].id,'vision');
  assert.equal((await f.store.computeOverview()).jobs.length,0);
  const begin=await f.start(draft.text,{auto:'local',file:item});
  assert.equal(begin.pending.route.operation,'vision');
  assert.equal(begin.pending.route.input.id,item.id);
  assert.equal(calls,0);
  const {run,output}=await begin.execute();
  assert.equal(output,'Blue square.');assert.equal(calls,1);
  assert.equal(run.model_calls,0);
});

test('missing capabilities propose a fixed public topic without forwarding draft content, metadata or authorization',()=>{
  const empty={profiles:[],billing:{policy:{job_usd:0},totals:{}}};
  const plan=options({text:'Generate a video for a private campaign',privacy:'local'});
  const fallback=compare(plan,empty);
  assert.equal(fallback.issue,'no_match');
  assert.deepEqual(fallback.discovery,{source:'huggingface',query:'Wan'});
  assert.doesNotMatch(JSON.stringify(fallback),/campaign|private/);
  assert.equal(compare({...plan,task:'voice-cloning'},empty).discovery,undefined);
  assert.equal(compare({...plan,task:'browser-automation'},empty).discovery.source,'github');
  assert.equal(compare({...plan,issue:'attachment_required'},empty).discovery,undefined);
});

test('installation advice requires the whole version including the matching projector and never forwards a file',()=>{
  const {bundle}=require('../lib/studio-compute/weights');
  const {request}=require('../lib/studio-compute/direct');
  const entry=(slot,sha256)=>({repository:'org/example',revision:'e'.repeat(40),slot,
    file:slot+'.gguf',size:100,license:'MIT',sha256:sha256.repeat(64)});
  const base=entry('gguf','a');
  const set=second=>bundle('Vision','v1',[base,entry('projector',second)]);
  const right=set('b'),other=set('c');
  const model={id:'Vision',sha256:base.sha256,installed:false,context_length:4096,max_output:512};
  const p={id:'inspect',worker:'home',engine:'compatible',location:'local',task:'vision',model_set:right.id,
    state:'not_verified',model,max_usd:0,version:'v1'};
  const cache={id:'get-right',worker:'home',engine:'cache',location:'local',task:'model-install',
    state:'ready',model,weights:right,max_usd:0,version:'v1'};
  const wrong={...cache,id:'get-wrong',weights:other};
  const draft=options({text:'Describe this photo',mime:'image/png',privacy:'local'});
  const hints=(rows,target=p)=>compare(draft,{...data,profiles:[target,...rows]}).install;
  assert.deepEqual(hints([wrong,cache]),[cache.id]);
  assert.deepEqual(hints([wrong]),[]);
  assert.deepEqual(hints([cache],{...p,model_set:null}),[]);
  assert.deepEqual(hints([cache],{...p,model:{...model,hardware:{compatible:false}}}),[]);
  for(const patch of [{worker:'elsewhere'},{location:'private'},{version:'v2'},{acquisition:{id:'different'}},
    {state:'policy_blocked'},{max_usd:1},{model:{...model,installed:true}}])assert.deepEqual(hints([{...cache,...patch}]),[]);
  assert.throws(()=>request({id:'11111111-1111-4111-8111-111111111111',attachment_ids:['11111111-1111-4111-8111-111111111113'],
    mode:'work',routing:{mode:'fixed_free',allow_paid:false,budget_usd:0,model_id:'studio-compute/profile/get-right'}},
    {},'image/png',{profiles:[cache]}),e=>e.code==='INVALID_COMPUTE_FILE');
});

test('a hosted vision comparison needs an explicit scope, an image, tools, enough context and a bounded image price',async()=>{
  const vision={input_modalities:['text','image'],output_modalities:['text']};
  const paid=row('image-paid',true);
  const rates={...paid.pricing,image:0.01};
  const models=[
    {...row('image-zero'),architecture:vision},{...paid,architecture:vision,pricing:rates,pricing_bounds:rates},
    {...row('openai/vision',true),architecture:vision,provider:'openai'},
    row('text-only'),{...row('image-only'),architecture:{...vision,input_modalities:['image']}},
    {...row('small'),architecture:vision,context_length:8192},
    {...row('missing-tools'),architecture:vision,supported_parameters:[]},
    {...row('unbounded',true),architecture:vision,pricing_bounds:{...rates,image:null}},
    {...catalog.models[2],architecture:vision}
  ];
  const providers=[...catalog.providers,{id:'openai',connected:true}];
  const draft='What is the color of the private swatch?';
  const review=(patch={},evidence={})=>compare(options({text:draft,privacy:'connected',mime:'image/png',ceiling_usd:0.5,...patch}),
    data,{models,providers},evidence);
  const names=patch=>review(patch).choices.map(m=>m.id);
  for(const mime of ['image/png','image/webp','image/jpeg']){
    const result=review({mime});
    assert.deepEqual(result.choices.map(m=>m.id),['image-zero','openai/vision','image-paid']);
    // The provider rounds each reservation up to whole microdollars.
    const quote=result.choices.at(-1).estimate_usd;
    assert.ok(quote>=0.3684&&quote<=0.368401);
    assert(result.choices.every(m=>m.input_mime===mime));
    assert(!JSON.stringify(result).includes(draft));
  }
  assert.deepEqual(names({ceiling_usd:0}),['image-zero']);
  assert.deepEqual(names({ceiling_usd:0.36}),['image-zero','openai/vision']);
  assert.deepEqual(names({privacy:'local'}),[]);
  assert.deepEqual(names({privacy:'workers'}),[]);
  assert.deepEqual(names({mime:'image/svg+xml'}),[]);
  assert.deepEqual(names({text:'Remove the background.'}),[]);
  assert.deepEqual(names({text:'Read the label.'}),[]);
  assert.deepEqual(review({ceiling_usd:0},{'image-zero':{cooldown_until:new Date(Date.now()+10000)}}).choices,[]);
  const store={resourceSettings:async()=>data.billing,computeOverview:async()=>({workers:[],jobs:[],events:[]}),routeHealth:async()=>({})};
  let reads=0;
  const discover=async(...args)=>{assert.equal(args.length,0);reads++;return {models,providers};};
  const ask=patch=>advise({...request(),body:{text:draft,mime:'image/png',privacy:'connected',...patch}},{env:{},store},discover);
  for(const patch of [{privacy:'local'},{privacy:'workers'},{mime:'image/svg+xml'},{text:'Edit this image.'}])await ask(patch);
  assert.equal(reads,0);
  await assert.rejects(ask({file:'https://example.org/private.png'}),{code:'INVALID_ROUTING'});
  assert.deepEqual((await ask({})).choices.map(c=>c.id),['image-zero']);
  assert.equal(reads,1);
});
