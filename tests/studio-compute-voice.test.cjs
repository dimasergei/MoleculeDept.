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
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {STUDIO_VOICE_IMAGE:image,STUDIO_VOICE_MODELS:directory,STUDIO_MEDIA_IMAGE:media}=process.env;
const text='Welcome to our studio. The test is complete.';
const sample='Welcome to our studio. We are testing an artificial voice. Today we will create a short audio recording.';
function config(reference_sha256=hash('test')) {
  return {worker:'voice',server,profiles:[{id:'studio-voice',task:'voice-cloning',engine:'voice',location:'local',max_usd:0,seconds:180}],
    bindings:{'studio-voice':{directory:directory||'/opt/voice',workflow:'voice-en-labelled',image:image||'sha256:'+'e'.repeat(64),
      license_reviewed:true,authorization:{scope:'synthetic',id:randomUUID(),reviewed:true,reference_sha256,
        expires_at:new Date(Date.now()+3600000).toISOString()}}}};
}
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
  const f=await fixture(t,config(hash(data)));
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
