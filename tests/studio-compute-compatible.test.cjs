'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {fixture,server,storage_origin}=require('./helpers/studio-worker.cjs');
const {discover,prepare}=require('../scripts/studio-worker/compatible.cjs');
const {inference}=require('../scripts/studio-worker/inference.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {profile}=require('../lib/studio-compute/profiles');
const loopback={origin:'http://127.0.0.1:8088',owner_authorized:true,self_hosted:true,no_provider_charge:true,upstream_disabled:true};
const remote='https://inference.example';
function provider(){
  const key=randomBytes(32).toString('base64url');
  const actual={origin:remote,key_env:'STUDIO_INFERENCE_EXAMPLE',key_sha256:hash(key)};
  const model='qwen-local:1';
  const state={id:model,object:'model',created:300,owned_by:'private',max_model_len:2048};
  const capture=[];
  const connection={...loopback,...actual};
  const env={[actual.key_env]:key};
  const deps={env,fetchImpl:async(url,init)=>{
    const path=new URL(url).pathname;
    assert.equal(new URL(url).origin,remote);
    assert.equal(init.headers.Authorization,'Bearer '+key);
    assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');
    const body=init.body&&JSON.parse(init.body);
    capture.push({path,body});
    if(path==='/v1/models')return Response.json({data:[state]});
    assert.equal(body.model,model);
    if(path==='/v1/embeddings'){
      const embedding=body.input.includes('Coffee')?[1,0]:[0,1];
      return Response.json({model,data:[{index:0,embedding}]});
    }
    if(path==='/v1/rerank')return Response.json({model,results:body.documents.map((s,index)=>
      ({index,relevance_score:s.includes('Rome')?1:0}))});
    assert.equal(path,'/v1/chat/completions');
    const content=body.messages[0].content;
    let answer;
    if(typeof content==='string')answer=content.includes('Python')?'14':'42';
    else{
      const picture=Buffer.from(content[1].image_url.url.split(',')[1],'base64');
      const [red]=await require('studio-sharp')(picture).raw().toBuffer();
      answer=red>125?'Red.':'Blue.';
    }
    return Response.json({model,choices:[{finish_reason:'stop',message:{role:'assistant',content:answer}}]});
  }};
  const review=async(...tasks)=>{
    const [listing]=await discover(connection,deps);
    return {worker:'reviewed',server,storage_origin,connection,profiles:tasks.map(task=>({
      ...listing,id:task,task,version:'q4-k-m-1',license:'Apache-2.0',license_reviewed:true,seconds:120,
      ...(['reranking','embeddings'].includes(task)?{}:{max_output:32})}))};
  };
  return {review,deps,connection,capture,state,key};
}
test('only an authorized self-hosted server receives a pinned credential and its stable model IDs are reviewed separately',async()=>{
  const {connection,deps,state,capture,key}=provider();
  for(const patch of [{origin:'https://user:password@inference.example'},{origin:'https://inference.example/jobs'},
    {origin:'http://inference.example'},{origin:'https://api.openai.com'},{origin:'https://api.runpod.ai'},{key_env:'OPENAI_API_KEY'},{key_env:undefined,key_sha256:undefined},
    {key_sha256:'0'.repeat(64)},{owner_authorized:false},{self_hosted:false},{no_provider_charge:false},
    {upstream_disabled:false},{key},{arbitrary:'other'}])
    await assert.rejects(discover({...connection,...patch},deps));
  assert.deepEqual(capture,[]);
  const [item]=await discover(connection,deps);
  assert.deepEqual(Object.keys(item).sort(),['context_length','listing_sha256','model']);
  assert.equal(item.context_length,2048);
  const list=data=>discover(connection,{...deps,fetchImpl:async()=>Response.json({data})});
  assert.deepEqual(await list([state,{...state,id:state.id.toUpperCase()}]),[]);
  assert.deepEqual(await list([{id:key},{id:'sk-'+'a'.repeat(34)},{id:'../a'},{id:'account:cloud'},
    {id:'renamed',remote_host:'private'},{id:'unsafe',cloud:true}]),[]);
  state.owned_by='other';
  assert.notEqual((await discover(connection,deps))[0].listing_sha256,item.listing_sha256);
});
test('fixed text, code, color, embedding and reversed ranking checks produce task-specific evidence',async()=>{
  const {review,deps,connection,capture,key}=provider();
  const config=await prepare(await review('text-generation','reasoning','coding','vision','embeddings','reranking'),deps);
  const view=configure(config);
  assert.equal(view.profiles.length,6);
  assert.equal(view.profiles.every(p=>p.location==='private'&&p.max_usd===0),true);
  assert.deepEqual(config.bindings.vision.observed,{colors:2});
  assert.deepEqual(config.bindings.embeddings.observed,{dimensions:2});
  assert.deepEqual(config.bindings.reranking.observed,{orders:2});
  assert.equal(new Set(Object.values(config.bindings).map(b=>b.test_sha256)).size,6);
  for(const secret of [connection.origin,connection.key_env,connection.key_sha256,key,'owned_by','test_sha256'])
    assert.equal(JSON.stringify(view.profiles).includes(secret),false);
  assert.equal(JSON.stringify([config,capture]).includes(key),false);
  const p=profile(view.profiles[0]),b=config.bindings[p.id],signal=AbortSignal.timeout(5000);
  const engine=inference(deps);
  assert.equal(await engine.probe(p,b,signal),true);
  for(const patch of [{origin:'https://elsewhere.example'},{test_sha256:hash('fake')},{observed:{answer_checked:false}},
    {listing_sha256:undefined},{upstream_disabled:false},{owner_authorized:false}]){
    const other=structuredClone(config);Object.assign(other.bindings[p.id],patch);
    assert.throws(()=>configure(other));
  }
  const changed=structuredClone(config);
  changed.profiles[0].metadata.context_length+=128;
  assert.throws(()=>configure(changed));
});
test('wrong tests, oversized context, unconfirmed output, invalid storage and model drift produce no usable worker',async()=>{
  const {review,deps,state,capture}=provider();
  const spec=await review('text-generation');
  const attempt=changes=>prepare({...spec,profiles:[{...spec.profiles[0],...changes}]},deps);
  for(const change of [{license_reviewed:false},{seconds:86401},{context_length:4096},{model:'other'},
    {task:'unsupported'},{listing_sha256:hash('changed')},{key_env:'OTHER'},{id:'bad id'}])
    await assert.rejects(attempt(change));
  await assert.rejects(prepare({...await review('vision'),storage_origin:undefined},deps));
  assert.ok(capture.every(r=>!r.body));
  for(const patch of [{message:{content:'41',role:'assistant'}},{finish_reason:'length'},{finish_reason:null},
    {message:{content:'42',role:'user'}},{message:{content:'42',role:'assistant',tool_calls:[{}]}}]){
    await assert.rejects(prepare(spec,{...deps,fetchImpl:(url,init)=>url.endsWith('/models')?
      deps.fetchImpl(url,init):Response.json({model:state.id,choices:[{finish_reason:'stop',message:{content:'42',role:'assistant'},...patch}]})}));
  }
  const engine=inference(deps),config=configure(await prepare(spec,deps)),p=profile(config.profiles[0]),b=config.bindings[p.id];
  const run=()=>engine.run({profile:p,binding:b,signal:AbortSignal.timeout(5000),args:{text:'Private work'},report:async()=>{}});
  const echo=inference({...deps,fetchImpl:(url,init)=>url.endsWith('/models')?deps.fetchImpl(url,init):
    Response.json({model:state.id,choices:[{finish_reason:'stop',message:{role:'assistant',content:deps.env[b.key_env]}}]})});
  await assert.rejects(echo.run({profile:p,binding:b,signal:AbortSignal.timeout(5000),args:{text:'Check'},report:async()=>{}}),
    {workerCode:'SENSITIVE_OUTPUT'});
  capture.length=0;
  state.created++;
  await assert.rejects(run(),{workerCode:'MODEL_CHANGED'});
  assert.equal(capture.length,1);assert.equal(capture[0].body,undefined);
  deps.env[b.key_env]='different-key';
  await assert.rejects(run(),{workerCode:'INFERENCE_CREDENTIALS'});
  assert.equal(capture.length,1);
});
test('private compatible inference goes through signed Work with consent and no provider alias or endpoint in the public route',async t=>{
  const {review,deps,key,capture,connection}=provider();
  const config=await prepare(await review('text-generation'),deps);
  const f=await fixture(t,config,{env:deps.env,inferenceFetch:deps.fetchImpl});
  capture.length=0;
  const {pending,execute}=await f.start('What is six times seven?',{auto:'auto'});
  assert.equal(pending.route.profile,'text-generation');
  assert.equal(pending.route.location,'private');
  for(const secret of [connection.origin,connection.key_env,connection.key_sha256,key])assert.ok(!JSON.stringify(pending).includes(secret));
  assert.ok(capture.every(row=>!row.body));
  const {job,output,run}=await execute();
  assert.equal(job.state,'completed');assert.equal(run.status,'completed');assert.equal(output,'42');
  assert.equal(run.spent_usd,0);assert.equal(capture.filter(r=>!!r.body).length,1);
});
if(process.env.STUDIO_COMPATIBLE_TEST_REVIEW)test('a reviewed loopback server completes direct Work over its real compatible endpoint',async t=>{
  const review=JSON.parse(await require('node:fs/promises').readFile(process.env.STUDIO_COMPATIBLE_TEST_REVIEW,'utf8'));
  assert.equal(new URL(review.connection.origin).hostname,'127.0.0.1');
  const config=await prepare(review,{env:{}});
  const f=await fixture(t,config,{env:{}});
  const {execute,pending}=await f.start('What is six multiplied by seven? Respond with only the number.',{auto:'local'});
  assert.equal(pending.route.location,'local');
  const {job,run,output}=await execute();
  assert.equal(job.state,'completed');assert.equal(run.status,'completed');
  assert.equal(run.spent_usd,0);assert.match(output.trim(),/^42[.!]?$/);
  t.diagnostic(JSON.stringify({id:pending.route.profile,answer:output,metrics:job.metrics}));
});
