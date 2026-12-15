'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {prepare,discover}=require('../scripts/studio-worker/ollama.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const model='local/test:current',sha256='7'.repeat(64),origin='http://127.0.0.1:11434';
const record={id:'m',task:'text-generation',model,sha256,license:'Apache-2.0',license_reviewed:true,
  context_length:2048,max_output:64,seconds:60};
const review={worker:'lab',server:'https://studio.example',profiles:[record]};
function server({calls=[],wrong=false}={}){
  return async(url,init)=>{
    assert.equal(new URL(url).origin,origin);
    assert.equal(init.redirect,'error');
    assert.equal(new Headers(init.headers).get('authorization'),null);
    const path=new URL(url).pathname;
    calls.push(path);
    if(path==='/api/status')return Response.json({cloud:{disabled:true}});
    const tag={name:model,digest:sha256,size:555,details:{quantization_level:'Q8_0'}};
    if(path==='/api/tags')return Response.json({models:[tag,{...tag,name:'alias:cloud'},
      {...tag,name:'alias:remote'},{...tag,remote:true,name:'other:latest'},{...tag,name:'duplicate:old'},
      {...tag,name:'DUPLICATE:old'},null]});
    const body=JSON.parse(init.body);
    assert.equal(body.model,model);
    if(path==='/api/show')return Response.json({capabilities:['completion','vision','embedding','tools'],
      model_info:{'general.architecture':'qwen2','qwen2.context_length':4096,'general.parameter_count':2345},template:'private'});
    if(path==='/api/embed')return Response.json({model,embeddings:[[1,wrong?0:body.input.length]]});
    assert.equal(path,'/api/chat');
    const msg=body.messages[0];
    let content=msg.content.includes('Python')?'14':'42';
    if(msg.images?.length){
      const data=Buffer.from(msg.images[0],'base64');
      const {channels}=await require('studio-sharp')(data).stats();
      content=channels[0].mean===255?'Red.':'Blue.';
    }
    return Response.json({model,done:true,message:{role:'assistant',content:wrong?'wrong':content}});
  };
}

test('discovery reads only status and tags and exports the safe local digests',async()=>{
  const calls=[];
  assert.deepEqual(await discover(origin,{fetchImpl:server({calls})}),[
    {model,sha256,bytes:555,quantization:'Q8_0',status:'installed'}]);
  assert.deepEqual(calls,['/api/status','/api/tags']);
  for(const value of ['https://other.example','http://127.0.0.1:11434/status','http://user@127.0.0.1','http://localhost:11434'])
    await assert.rejects(discover(value,{fetchImpl:assert.fail}));
});

test('enrollment checks strict identity and verifies each modality before generating a configuration',async()=>{
  const rows=['text-generation','reasoning','coding','vision','embeddings'].map(task=>
    ({...record,id:task,task,...(task==='embeddings'?{max_output:null}:{})}));
  const config=await prepare({...review,profiles:rows,storage_origin:'https://storage.example/'},{fetchImpl:server()});
  assert.equal(config.storage_origin,'https://storage.example');
  assert.ok(!JSON.stringify(configure(config).profiles).includes('storage.example'));
  assert.equal(config.profiles.length,5);
  assert.doesNotMatch(JSON.stringify(config),/private|template|BEGIN|images|message/);
  for(const raw of configure(config).profiles){
    const p=profile(raw);
    assert.equal(p.model.id,model);
    assert.equal(p.model.parameters,2345);
    assert.equal(p.model.quantization,'Q8_0');
    assert.equal(p.model.sha256,sha256);
    assert.equal(p.model.bytes,555);
    assert.equal(p.max_usd,0);
    assert.equal(p.model.tools,false);
    assert.match(config.bindings[p.id].compatibility.sha256,/^[a-f0-9]{64}$/);
    await assert.rejects(prepare({...review,profiles:rows.filter(r=>r.id===p.id)},{fetchImpl:server({wrong:true})}));
  }
  assert.doesNotMatch(JSON.stringify(configure(config).profiles),/127\.0\.0\.1|compatibility/);
});

test('invalid reviews, mismatched model digests and incompatible limits cannot issue a profile',async()=>{
  for(const patch of [{license_reviewed:false},{origin:'https://unreviewed.example'},{model:'abc:cloud'},{model:'abc:remote'},
    {task:'text-to-video'},{max_output:2048},{key_env:'local'},{license:''}]){
    await assert.rejects(prepare({...review,profiles:[{...record,...patch}]},{fetchImpl:assert.fail}));
  }
  for(const patch of [{sha256:'8'.repeat(64)},{context_length:8192},{model:'different:latest'}]){
    const calls=[];
    await assert.rejects(prepare({...review,profiles:[{...record,...patch}]},{fetchImpl:server({calls})}));
    assert.equal(calls.includes('/api/chat'),false);
  }
  await assert.rejects(prepare({...review,profiles:[record,record]},{fetchImpl:assert.fail}));
  for(const storage_origin of ['http://storage.example','https://example.test/path','https://token@storage.example','https://storage.example/?x',null])
    await assert.rejects(prepare({...review,storage_origin},{fetchImpl:assert.fail}));
  await assert.rejects(prepare({...review,token:'hidden'},{fetchImpl:assert.fail}));
});
