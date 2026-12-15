'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const policy=require('../lib/studio-compute/library-policy');
const {digest}=require('../lib/studio-compute/profiles');
const {configure}=require('../scripts/studio-worker.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const gateway=require('../scripts/studio-worker/gateway/library.cjs');
const {check}=require('../scripts/studio-worker/local-gguf.cjs');
const {policy:sample,plans}=require('./helpers/studio-models.cjs');
const p=sample();
const plan=plans(p).chat;
const key='A'.repeat(43),challenge='b'.repeat(43);
const sign=plans=>({plans,signature:policy.signature(key,p.worker,challenge,plans)});
const config={worker:p.worker,server:'https://studio.example',profiles:[],model_directory:'/srv/models',model_library:p};

test('a model policy cannot grant arbitrary images, publishers, commands, credits, hardware or disk',()=>{
  assert.deepEqual(configure(config).model_library,p);
  assert.equal(policy.choices(p).image,undefined);
  assert.equal(policy.choices(p).policy,digest(p));
  const large={...p,memory_mb:65536,max_bytes:16*1024**3};
  assert.equal(policy.policy(large).memory_mb,65536);
  assert.throws(()=>policy.policy({...p,memory_mb:1025,max_bytes:448*1024**2+1}));
  assert.throws(()=>policy.policy({...large,max_bytes:32*1024**3}));
  for(const patch of [{image:'latest'},{worker:'../bad'},{repositories:['*']},{repositories:['../source']},
    {licenses:['unknown']},{licenses:[]},{tasks:['voice-cloning']},{tasks:['shell']},{tasks:['text-generation','text-generation']},
    {seconds:0},{memory_mb:65537},{max_bytes:8*1024**3},{max_output:p.max_context},
    {price:1},{command:'run'},{origin:'https://evil.invalid'},{slots:9}])assert.throws(()=>policy.policy({...p,...patch}));
  for(const patch of [{parallel:2},{worker:'another'},{model_directory:'/proc'},{model_library:undefined}])
    assert.throws(()=>configure({...config,...patch}));
  const env={STUDIO_COMPUTE_LIBRARIES:JSON.stringify([p])};
  assert.deepEqual(policy.policies(env,{[p.worker]:key},[]),[p]);
  assert.throws(()=>policy.policies(env,{},[]));
  assert.throws(()=>policy.policies(env,{[p.worker]:key},Array(80)));
  assert.throws(()=>policy.policies({STUDIO_COMPUTE_LIBRARIES:JSON.stringify([p,p])},{[p.worker]:key},[]));
});

test('a signed library response is bound to a worker challenge and a narrow local policy',()=>{
  const valid=sign([plan]);
  const accept=reply=>policy.accept(p,key,challenge,reply);
  const rows=accept(valid);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.map(r=>r.profile.task),['text-generation','model-install','model-remove']);
  assert(rows.every(r=>r.profile.location==='local'&&r.profile.max_usd===0));
  const [{profile:run,binding},{profile:install}]=rows;
  assert.equal(check(run,binding,config.model_directory).id,install.weights.id);
  assert.equal(run.model.id,plan.files[0].repository);
  assert(!JSON.stringify(run).includes(p.image));
  assert.throws(()=>policy.accept(p,key,'a'.repeat(43),valid));
  assert.throws(()=>policy.accept(p,'Q'.repeat(43),challenge,valid));
  assert.throws(()=>policy.accept({...p,worker:'other'},key,challenge,valid));
  assert.throws(()=>accept({...valid,plans:[]}));
  assert.throws(()=>accept(sign([plan,plan])));
  for(const patch of [{recipe:'{{template}}'},{task:'shell'},{policy:'c'.repeat(64)},{worker:'other'},{files:[]},
    {server:'https://untrusted.invalid'},{context_length:999999},{max_output:0},{model:'evil'},{document_sha256:''}])
    assert.throws(()=>accept(sign([{...plan,...patch}])));
  for(const patch of [{license:'other'},{file:'../../test.gguf'},{file:'setup.py'},{slot:'projector'},{size:p.max_bytes+1},
    {file:'weights-00001-of-00002.gguf'},{repository:'unapproved/repo'},{revision:'main'},{sha256:'bad'},
    {url:'https://evil.invalid/model.gguf'},{license_reviewed:true},{path:'/tmp/x'}])
    assert.throws(()=>accept(sign([{...plan,files:[{...plan.files[0],...patch}]}])));
});

test('one CPU image rebuilds the exact approved chat, embedding, ranking and vision contract from stdin',()=>{
  const spec=require('../scripts/studio-worker/gateway/library.json');
  assert.deepEqual(manifest(spec),{library:true,cpu:true});
  for(const patch of [{stack:'cu128'},{base:'evil'},{recipe:{url:'https://evil.invalid/'}}])
    assert.throws(()=>manifest({...spec,...patch}));
  for(const variant of Object.values(plans(p))) {
    const [{profile,binding}]=policy.entries(p,variant);
    const input=JSON.parse(gateway.input(profile,binding,{id:1}));
    for(const k of ['image','worker','policy','server','origin','secret'])assert(!Object.hasOwn(input,k));
    const result=gateway.manifest(input);
    assert.equal(result.binding.volume_set,policy.review(p,variant).set.id);
    assert.equal(result.binding.gguf.device,'cpu');
    assert.equal(result.binding.origin,'http://127.0.0.1:8189');
    assert.equal(result.profile.model,profile.model.id);
    assert.deepEqual(result.binding,manifest(policy.spec(p,variant)).binding);
    assert.throws(()=>gateway.manifest({...input,recipe:'{{template}}'}));
    assert.throws(()=>gateway.manifest({...input,seconds:2000}));
  }
});
if(process.env.STUDIO_LIBRARY_IMAGE)test('the dedicated offline CPU image verifies its immutable execution mode',async()=>{
  await require('../scripts/studio-worker/model-sync.cjs').verify(process.env.STUDIO_LIBRARY_IMAGE,AbortSignal.timeout(30000));
});
