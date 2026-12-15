'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {hash}=require('../lib/studio-compute/protocol');
const {classify}=require('../lib/studio-compute/registry');
const {profile,instances,fits}=require('../lib/studio-compute/profiles');
const {plan,definitions,overview,validateInput}=require('../lib/studio-compute/work');
const {active,authorized}=require('../lib/studio-compute/voice');
const {configure}=require('../scripts/studio-worker.cjs');
const {synthesize}=require('../scripts/studio-worker/voice/disclosure.cjs');
const {mounts}=require('../scripts/studio-worker/voice/mounts.cjs');
const {inspect,read}=require('../scripts/studio-worker/voice/reference.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {fixture,server,storage_origin}=require('./helpers/studio-worker.cjs');
const {STUDIO_VOICE_IMAGE:image,STUDIO_VOICE_MODELS:directory,STUDIO_MEDIA_IMAGE:media}=process.env;
const text='Welcome to our studio. The test is complete.';
const sample='Welcome to our studio. We are testing an artificial voice. Today we will create a short audio recording.';
function config(reference_sha256=hash('test')) {
  return {worker:'voice',server,profiles:[{id:'studio-voice',task:'voice-cloning',engine:'voice',location:'local',max_usd:0,seconds:180}],
    bindings:{'studio-voice':{directory:directory||'/opt/voice',workflow:'voice-en-labelled',image:image||'sha256:'+'e'.repeat(64),
      license_reviewed:true,authorization:{scope:'synthetic',id:randomUUID(),reviewed:true,reference_sha256,
        expires_at:new Date(Date.now()+3600000).toISOString()}}}};
}
function review(reference_sha256){
  const base=config(reference_sha256);
  const {workflow,...binding}=base.bindings['studio-voice'];
  return {worker:'voice',server,storage_origin,voice:{id:'studio-voice',seconds:180,...binding}};
}
function tone(samples=24000){
  const data=Buffer.alloc(44+samples*2);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(samples*2,40);
  for(let n=0;n<samples;n++)data.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*330*n/8000)),44+2*n);
  return data;
}
test('offline reference inspection is bounded and reports a digest without enrolling the speaker',async()=>{
  const data=tone();
  const receipt=await read([data.subarray(0,313),data.subarray(313)]);
  assert.deepEqual(receipt,{reference_sha256:hash(data),sample_rate:8000,samples:24000,bytes:data.length});
  const cli=require('node:child_process').spawnSync(process.execPath,[
    require.resolve('../scripts/studio-worker/voice/reference.cjs'),'--inspect-stdin'],{input:data,encoding:'utf8'});
  assert.equal(cli.status,0);assert.deepEqual(JSON.parse(cli.stdout),receipt);
  await assert.rejects(read([Buffer.alloc(900000),Buffer.alloc(100001)]));
  const duplicate=Buffer.concat([data,data.subarray(36)]);
  duplicate.writeUInt32LE(duplicate.length-8,4);
  const repeated=Buffer.concat([data.subarray(0,36),data.subarray(12)]);
  repeated.writeUInt32LE(repeated.length-8,4);
  for(const invalid of [null,tone(23999),tone(80001),tone().fill(0,44),tone().fill(1,44),duplicate,repeated,
    tone().fill(0xD2,0,1),tone().fill(2,22,23),data.subarray(1)])assert.throws(()=>inspect(invalid));
});
test('a dedicated CPU worker compiles a private voice grant only with active review and separate licenses',()=>{
  const data=tone(),r=review(hash(data)),v=r.voice,a=v.authorization;
  const setup=assemble(r,[],true);
  const projection=configure(setup).profiles[0];
  assert.ok(authorized(profile(projection),{mime:'audio/wav',bytes:data.length,sha256:hash(data)}));
  for(const value of [a.id,a.reference_sha256,v.image,v.directory])assert.ok(!JSON.stringify(projection).includes(value));
  assert.throws(()=>assemble(r,[],false));
  for(const patch of [{parallel:2},{storage_origin:undefined},{model_directory:v.directory}])
    assert.throws(()=>assemble({...r,...patch},[],true));
  for(const patch of [{license_reviewed:false},{image:'latest'},{directory:'/run/secrets'},{seconds:15},{id:'bad id'},
    {reference:'unsafe.wav'},...[{speaker:'private'},{id:'x'},{scope:'unknown'},{reviewed:false},{reference_sha256:'x'},
      {expires_at:new Date(Date.now()+60000).toISOString()}].map(fields=>({authorization:{...a,...fields}}))])
    assert.throws(()=>assemble({...r,voice:{...v,...patch}},[],true));
  a.reviewed=false;
  assert.ok(setup.bindings['studio-voice'].authorization.reviewed);
});
test('voice enrollment is local only, expires before the runtime window and never projects raw identities',async()=>{
  const info=config(),b=info.bindings['studio-voice'];
  const projected=configure(info).profiles[0],p=profile(projected);
  assert.equal(p.model.bytes,1548312444);
  assert.equal(p.model.id,'chatterbox-onnx-q4');
  assert.equal(p.requires_voice_consent,true);
  for(const value of [b.directory,b.image,b.authorization.id,b.authorization.reference_sha256])assert.ok(!JSON.stringify(projected).includes(value));
  const input={mime:'audio/wav',bytes:80000,sha256:hash('test')};
  assert.equal(authorized(p,input),true);
  for(const changes of [{sha256:hash('x')},{bytes:1040000},{mime:'audio/mpeg'}])
    assert.equal(authorized(p,{...input,...changes}),false);
  const ahead=Date.parse(p.voice.expires_at)-p.seconds*1000;
  assert.equal(active(p,ahead),false);
  const status=instances({profiles:[p]},{workers:[{id:p.worker,online:true,health:{ready:{[p.id]:p.fingerprint}}}],jobs:[]},
    {runtime_seconds:600,storage_bytes:0,download_bytes:0},ahead)[0];
  assert.equal(status.state,'not_verified');
  assert.deepEqual(Object.keys(status.voice).sort(),['expires_at','scope']);
  assert.equal(definitions({env:{STUDIO_COMPUTE_PROFILES:JSON.stringify([projected]),
    STUDIO_COMPUTE_WORKERS:JSON.stringify({voice:'a'.repeat(43)})}},()=>assert.fail()).length,0);
  for(const mutation of [{engine:'container'},{engine:'runpod'},{location:'private'},{model:'other'},{seconds:601}])
    assert.throws(()=>profile({...projected,...mutation}));
  for(const mutation of [{license_reviewed:false},{image:'latest'},{directory:'/opt/../root'},{entrypoint:'shell'},
    ...[{scope:'other'},{reviewed:false},{reference_sha256:'other'},{expires_at:'forever'},{id:'not-a-uuid'}]
      .map(changes=>({authorization:{...b.authorization,...changes}}))])
    assert.throws(()=>configure({...info,bindings:{'studio-voice':{...b,...mutation}}}));
  for(const path of ['/proc/self','/dev/fd/0','/tmp,ro','../files','/sys','/run/secrets','/tmp'])
    await assert.rejects(mounts(path));
});
test('cloning is distinct from conversion, and prompts cannot be sent to a score parser',()=>{
  assert.equal(classify('Clone this voice',{mime:'audio/wav'}),'voice-cloning');
  assert.equal(classify('Raise the pitch of this voice',{mime:'audio/wav'}),'voice-conversion');
  const args={task:'voice-cloning',profile:'studio-voice',text,file_id:randomUUID()};
  for(const patch of [{profile:undefined},{text:'0'},{text:'A'.repeat(161)},{seed:1}])assert.throws(()=>validateInput({...args,...patch}));
  const score=JSON.stringify({tempo:104,notes:[[63,1],[0,0.5],[68,1]],instrument:'pluck'});
  const p={engine:'audio',task:'text-to-audio',model:{id:'score-synth'}};
  assert.equal(classify(score),'text-to-audio');
  assert.equal(fits(p,score),true);
  assert.equal(fits({...p,engine:'comfy'},score),false);
  for(const value of ['Generate music.',score.replace('63','22'),score.replace('104','901'),score.replace('pluck','file')])
    assert.equal(fits(p,value),false);
});

test('Work requires a current authorized file, direct selection and explicit approval for each script',async t=>{
  // PGlite and the real private upload and owner review path, no synthesis here.
  const data=Buffer.alloc(80200);
  data.write('RIFF');data.write('WAVE',8);
  const f=await fixture(t,config(hash(data)),{engines:{voice:{probe:async()=>true,run:assert.fail}}});
  const file=await f.attachment('approved.wav','audio/wav',data);
  const {pending,confirm,run}=await f.start(text,{file});
  assert.equal(pending.route.voice.scope,'synthetic');
  assert.equal((await confirm()).code,400);
  assert.equal(await f.worker.poll(),null);
  const ctx={env:f.env,run,store:f.store};
  const publicState=JSON.stringify(await overview(ctx));
  assert.ok(!publicState.includes(f.config.profiles[0].voice.reference_tag));
  const args={task:'voice-cloning',profile:'studio-voice',text,file_id:file.id};
  await assert.rejects(plan('compute_run',args,{...ctx,run:{...run,routing:{...run.routing,model_id:'provider/llm'}}}),{code:'VOICE_AUTHORIZATION_REQUIRED'});
  const changed=Buffer.from(data);changed[6088]=1;
  const other=await f.attachment('other.wav','audio/wav',changed);
  const replacement=await f.run({text,routing:run.routing,attachmentIds:[other.id]});
  await assert.rejects(plan('compute_run',{...args,file_id:other.id},{...ctx,run:replacement}),{code:'VOICE_AUTHORIZATION_REQUIRED'});
});
if(image||directory)test('Work verifies the pinned offline Chatterbox model, a synthetic authorized voice and the spoken disclosure',async t=>{
  assert.ok(image&&directory&&media);
  const data=await synthesize(media,sample);
  const f=await fixture(t,assemble(review(inspect(data).reference_sha256),[],true));
  const file=await f.attachment('synthetic.wav','audio/wav',data);
  const task=await f.start(text,{file});
  assert.equal((await task.confirm()).code,400);
  const {run,job,output}=await task.execute({voice_consent:true});
  assert.equal(run.status,'completed',JSON.stringify(job));
  assert.equal(run.spent_usd,0);
  assert.equal(job.metrics.sample_rate,24000);
  assert.match(output,/AI-generated voice/);
  const wav=[...f.storage.objects.values()].at(-1);
  assert.equal(hash(wav.subarray(44,48044)),'716a98f0b33e83a0f4a3e78a85cf766cb0f9685fa94fde160b301dfd6c895a17');
  assert.ok(wav.length>145000&&wav.length<400000);
  assert.notEqual(hash(wav),hash(data));
  t.diagnostic(JSON.stringify({bytes:wav.length,sha256:hash(wav),metrics:job.metrics}));
});
