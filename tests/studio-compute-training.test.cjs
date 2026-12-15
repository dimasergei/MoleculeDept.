'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {hash}=require('../lib/studio-compute/protocol');
const {info,validate}=require('../lib/studio-compute/artifacts');
const {inspect,mime}=require('../lib/studio-compute/lora');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {recipe}=require('../scripts/studio-worker/creative.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {receipt}=require('../lib/studio-compute/broker');
const checkpoint={sha256:hash('sd15 fixture'),size:2132696762,source:'org/repo@'+'8'.repeat(40),license:'Test only',license_reviewed:true};
const binding={workflow:'train-sd-v1',assets:{checkpoint},license_reviewed:true,rank:1,steps:2,width:256,height:256};
const row={engine:'comfy',task:'lora-training',model:'sd15',version:'r1',license:checkpoint.license,seconds:450};
const config={worker:'train',server,profiles:[{...row,id:'train',location:'local',max_usd:0}],bindings:{train:binding}};
const text='A studio photograph of a product.';

test('LoRA training uses a bounded typed graph, one verified base and a single-use Pod image spec',()=>{
  const opts={text,id:randomUUID(),input:'file.png',seed:31};
  const plan=recipe(row.task,binding,opts);
  const nodes=Object.values(plan.graph);
  assert.equal(plan.graph[plan.output].class_type,'SaveLoRA');
  assert.equal(nodes.find(n=>n.class_type==='CLIPTextEncode').inputs.text,text);
  const train=nodes.find(n=>n.class_type==='TrainLoraNode').inputs;
  assert.equal(train.training_dtype,'bf16');
  assert.equal(train.lora_dtype,'fp32');
  assert.equal(train.steps,2);assert.equal(train.seed,31);
  for(const patch of [{steps:257},{width:1024},{rank:3},{rank:0},{learning_rate:0.1}])
    assert.throws(()=>recipe(row.task,{...binding,...patch},opts));
  const spec={profile:{...row,sha256:checkpoint.sha256},stack:'cu128',mode:'pod',workflow:binding.workflow,license_reviewed:true,
    recipe:{storage:'volume',assets:binding.assets,steps:2,rank:1}};
  assert.equal(manifest(spec).binding.rank,1);
  assert.throws(()=>manifest({...spec,mode:'serverless'}));
});
test('training refuses a text-only receipt and arbitrary or malformed model files',async()=>{
  const id=randomUUID(),route={operation:'lora-training',max_usd:0};
  const meta={size:100,sha256:hash('x'),mime};
  assert.equal(info(id,route.operation,meta).name,'studio-'+id+'.safetensors');
  assert.throws(()=>info(id,'data-processing',meta));
  assert.throws(()=>info(id,'lora-training',{...meta,mime:'application/json'}));
  assert.throws(()=>receipt({state:'completed',text:'done'},route));
  for(const bytes of [Buffer.alloc(1),Buffer.alloc(120),Buffer.alloc(256,0xff),Buffer.from('pickle'.repeat(50))])
    await assert.rejects(validate(bytes,mime),{code:'INVALID_ARTIFACT'});
});
test('authorized Work approval binds training rights to the file, caption and exact job',async t=>{
  const f=await fixture(t,config,{engines:{comfy:{probe:async()=>true,run:assert.fail}}});
  const bytes=await require('sharp')({create:{width:16,height:16,channels:3,background:'red'}}).png().toBuffer();
  const file=await f.attachment('sample.png','image/png',bytes);
  const task=await f.start(text,{file});
  assert.equal(task.pending.route.sha256,checkpoint.sha256);
  assert.equal(task.pending.route.requires_training_rights,true);
  assert.equal(task.pending.route.input.sha256,hash(bytes));
  for(const changes of [{},{voice_consent:true},{training_rights:false},{training_rights:'true'}])
    assert.equal((await task.confirm(changes)).code,400);
  assert.equal(await f.worker.poll(),null);
  assert.equal((await task.confirm({training_rights:true})).code,200);
  assert.equal((await task.slice()).run.status,'waiting');
  const [job]=(await f.store.computeOverview()).jobs;
  assert.equal(job.state,'queued');
  assert.equal(job.route.requires_training_rights,true);
});
const trained=process.env.STUDIO_TRAINED_LORA;
if(trained)test('the actual SD 1.x adapter is fully checked, including nonfinite weights and base identity',async()=>{
  const data=readFileSync(trained);
  const {info,active,offset}=inspect(data);
  assert.equal(active,282);
  await validate(data,mime);
  assert.throws(()=>inspect(data,{base:hash('wrong')}));
  assert.throws(()=>inspect(data.subarray(0,data.length-1)));
  assert.equal(inspect(data,{base:info.studio_base}).rank,Number(info.studio_rank));
  const corrupt=Buffer.from(data);corrupt.writeFloatLE(NaN,offset+4);
  assert.throws(()=>inspect(corrupt));
  const empty=Buffer.from(data);empty.fill(0,offset);
  assert.throws(()=>inspect(empty));
});
