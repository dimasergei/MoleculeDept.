'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/studio-worker.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {inference}=require('../scripts/studio-worker/inference.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const sha256='2'.repeat(64);
const settings={worker:'private',server:'https://studio.example',profiles:[
  {id:'test',engine:'ollama',location:'local',task:'text-generation',version:'v1',max_usd:0,model:'test:latest',
    license:'Apache-2.0',sha256,seconds:60,metadata:{context_length:2048,max_output:64}}
],bindings:{test:{origin:'http://127.0.0.1:11434',self_hosted:true,no_provider_charge:true,license_reviewed:true}}};
const signal=AbortSignal.timeout(60000);
function local(options={},capture=[]) {
  return async (url,init)=>{
    capture.push(url);
    assert.equal(init.redirect,'error');
    assert.equal(new URL(url).origin,settings.bindings.test.origin);
    switch(new URL(url).pathname) {
      case '/api/status':return Response.json(options.status||{cloud:{disabled:true}});
      case '/api/tags':return Response.json({models:[{name:'test:latest',size:1024,digest:sha256,...options.tag},...(options.more||[])]});
      case '/api/show':return Response.json({capabilities:options.caps||['completion'],
        model_info:{'general.architecture':'qwen2','qwen2.context_length':2048},...options.info});
      case '/api/chat':
        assert.deepEqual(JSON.parse(init.body).messages,[{role:'user',content:'Answer briefly.'}]);
        return Response.json({model:'test:latest',message:{role:'assistant',content:'42'},done:true,eval_count:3,prompt_eval_count:10,...options.chat});
      case '/api/embed':return Response.json({embeddings:[[0.05,0.022,-0.1]]});
      default:assert.fail('unexpected endpoint');
    }
  };
}

test('Ollama rechecks the digest and modality at execution and refuses cloud aliases and oversized context',async()=>{
  const p=profile(configure(settings).profiles[0]);
  const binding=settings.bindings.test;
  for (const opts of [{tag:{remote_model:'remote'}},{tag:{digest:'a'.repeat(64)}},{caps:['embedding']}]) {
    await assert.rejects(inference({fetchImpl:local(opts)}).probe(p,binding,signal));
  }
  for (const patch of [{origin:'https://self-hosted.example'},{origin:'http://127.0.0.1:11434/path'},{no_provider_charge:false},{key_env:'ADMIN_AUTH_SIGNING_SECRET'}])
    await assert.rejects(inference({fetchImpl:assert.fail}).probe(p,{...binding,...patch},signal));
  await assert.rejects(inference({fetchImpl:assert.fail}).run({profile:p,binding,signal,args:{text:'a'.repeat(19000)}}),{workerCode:'CONTEXT_LIMIT'});
  const live=await inference({fetchImpl:local()}).discover(p,binding,signal);
  assert.deepEqual(live.inputs,['text']);
  assert.equal(live.tools,false);
  assert.equal(live.version,sha256);
});

test('compatible server uses only the reviewed endpoint, secret alias and exact model',async()=>{
  const {discover,prepare}=require('../scripts/studio-worker/compatible.cjs');
  const connection={...settings.bindings.test,origin:'https://inference.example',key_env:'STUDIO_INFERENCE_TEST',
    key_sha256:require('../lib/studio-compute/protocol').hash('test-only-key'),owner_authorized:true,upstream_disabled:true};
  delete connection.license_reviewed;
  let model='test:latest',message='42';
  const deps={env:{STUDIO_INFERENCE_TEST:'test-only-key'},fetchImpl:async (url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer test-only-key');
    assert.equal(init.redirect,'error');
    if (url==='https://inference.example/v1/models') return Response.json({data:[{id:'test:latest'}]});
    assert.equal(url,'https://inference.example/v1/chat/completions');
    assert.doesNotMatch(init.body,/test-only-key/);
    return Response.json({model,choices:[{message:{content:message,role:'assistant'},finish_reason:'stop'}]});
  }};
  const [entry]=await discover(connection,deps);
  const config=configure(await prepare({connection,worker:'private',server:settings.server,profiles:[{...entry,
    id:'test',task:'text-generation',version:'v1',license:'Apache-2.0',license_reviewed:true,seconds:60,
    context_length:2048,max_output:64}]},deps));
  const p=profile(config.profiles[0]),b=config.bindings.test;
  assert.doesNotMatch(JSON.stringify(config.profiles),/inference.example|key_env|STUDIO_INFERENCE/);
  assert.doesNotMatch(JSON.stringify(config),/test-only-key/);
  const engine=inference(deps);
  model='other';message='yes';
  const run=()=>engine.run({profile:p,binding:b,signal,report:async()=>{},args:{text:'test'}});
  await assert.rejects(run(),{workerCode:'MODEL_CHANGED'});
  model='test:latest';
  assert.equal((await run()).text,'yes');
});

test('local Work auto selection reaches a verified model without exporting its binding or history',async t=>{
  const calls=[];
  const {start}=await fixture(t,settings,{inferenceFetch:local({},calls)});
  const {pending,execute}=await start('Answer briefly.',{auto:'local'});
  assert.equal(pending.route.profile,'test');
  assert.doesNotMatch(JSON.stringify(pending),/127.0.0.1|key_env/);
  const {run,job,output}=await execute();
  assert.equal(run.status,'completed');
  assert.equal(run.model_calls,0);
  assert.equal(output,'42');
  assert.equal(job.metrics.input_tokens,10);
  assert.equal(job.metrics.output_tokens,3);
  assert.equal(calls.filter(url=>url.endsWith('/api/chat')).length,1);
});

test('embedding receipt persists only a verified private file under the active run',async t=>{
  const input=structuredClone(settings);
  input.profiles[0].task='embeddings';
  const {start,storage,store,run:newRun}=await fixture(t,input,{inferenceFetch:local({caps:['embedding']})});
  const {execute}=await start('Embed this.');
  const {job,run}=await execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(job.artifact_ids.length,1);
  const [id]=job.artifact_ids;
  const file=await store.computeFile(run.id,id);
  assert.match(file.sha256,/^[0-9a-f]{64}$/);
  assert.equal(file.mime,'application/json');
  assert.equal(storage.objects.size,1);
  assert.deepEqual(JSON.parse([...storage.objects.values()][0].toString()).vector,[0.05,0.022,-0.1]);
  await assert.rejects(store.computeFile((await newRun()).id,id));
});

test('Ollama cloud settings, duplicate aliases and private model flags fail closed before submitting content',async()=>{
  const p=profile(configure(settings).profiles[0]),binding=settings.bindings.test;
  for(const opts of [{status:{}},{status:{cloud:{disabled:false}}},{tag:{model:'different:latest'}},
    {tag:{size:0}},{more:[{name:'TEST:latest'}]},{more:[{name:'test:latest',size:1,digest:sha256}]},
    ...['cloud','remote','remote_host','remote_model','signin_url'].flatMap(key=>[{tag:{[key]:true}},{info:{[key]:'remote'}}])]){
    const calls=[];
    await assert.rejects(inference({fetchImpl:local(opts,calls)}).run({profile:p,binding,signal,
      args:{text:'Answer briefly.'},report:async()=>{}}));
    assert.ok(!calls.some(url=>url.endsWith('/api/chat')));
    if(opts.status)assert.deepEqual(calls,[binding.origin+'/api/status']);
  }
  for(const chat of [{cloud:true},{remote_host:'other'},{done_reason:'length'},{message:{role:'tool',content:'42'}}]){
    await assert.rejects(inference({fetchImpl:local({chat})}).run({profile:p,binding,signal,
      args:{text:'Answer briefly.'},report:async()=>{}}));
  }
});
