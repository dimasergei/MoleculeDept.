'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {configure}=require('../scripts/studio-worker.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const {hash}=require('../lib/studio-compute/protocol');
const {validate}=require('../lib/studio-compute/artifacts');
const {describe,media}=require('../scripts/studio-worker/adapter.cjs');
const {localImage,pinned}=require('../scripts/studio-worker/containers.cjs');
const {packet,unpack}=require('../scripts/studio-worker/job-format.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');

const image=process.env.STUDIO_MEDIA_IMAGE;
const config={worker:'media',server,profiles:[],bindings:{}};
for(const [id,task,model,version,workflow] of [
  ['speak','text-to-speech','espeak-ng','1.52.0','speak-en-us'],
  ['transcribe','transcription','whisper-tiny','whispercpp-1.8.5','whisper-en'],
  ['clean','audio-cleanup','spectral-gate','dsp-v1'],
  ['enhance','audio-enhancement','speech-level','dsp-v1'],
  ['classify','audio-classification','signal-analysis','dsp-v1']
]) {
  config.profiles.push({id,engine:'audio',location:'local',task,model,version,max_usd:0,seconds:90,license:'Reviewed CPU image'});
  config.bindings[id]={image:image||'sha256:'+'a'.repeat(64),workflow:workflow||task,license_reviewed:true,memory_mb:1280,cpus:2};
}
function wav() {
  const data=Buffer.alloc(2044);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
  return data;
}

test('job packets exclude paths, worker configuration, claims and secrets and enforce typed results',async()=>{
  const p=profile(configure(config).profiles[0]),id=randomUUID();
  assert.equal(p.requires_voice_consent,true);
  const ctx={profile:p,binding:{...config.bindings.speak,key_env:'EXAMPLE_SECRET'},id,args:{task:p.task,text:'Welcome.'},
    route:{operation:p.task,model:p.model.id},claim:'worker-secret'};
  const input=packet(ctx);
  assert.deepEqual(Object.keys(input).sort(),['id','model','schema','task','text','version','workflow']);
  const data=wav();
  const artifact={mime:'audio/wav',base64:data.toString('base64'),sha256:hash(data)};
  const reply={...input,state:'completed',artifact};
  assert.deepEqual((await unpack(ctx,reply)).artifact.data,data);
  for(const patch of [{model:'other'},{id:randomUUID()},{state:'failed'},{workflow:'other'},
    {artifact:null},{artifact:{...artifact,mime:'image/png'}},{artifact:{...artifact,sha256:hash('other')}}])
    await assert.rejects(unpack(ctx,{...reply,...patch}));
  for(const b of [{license_reviewed:false},{cpus:10},{workflow:'../hello'},{memory_mb:1}])
    assert.throws(()=>describe(p,{...config.bindings.speak,...b}));
  assert.equal(localImage('sha256:'+'a'.repeat(64)),true);
  assert.equal(pinned.test('sha256:'+'a'.repeat(64)),false);
  assert.equal(localImage('local:latest'),false);
  await assert.rejects(validate(data.subarray(0,48),'audio/wav'));
  await assert.rejects(validate(data,'video/mp4'));
});

test('voice synthesis cannot start without explicit per-job consent, even on a local worker',async t=>{
  let count=0;
  const f=await fixture(t,config,{engines:{audio:{
    probe:async()=>true,
    async run(){count++;return {state:'completed',artifact:{mime:'audio/wav',data:wav()}};}
  }}});
  const request=await f.start('Read aloud a sentence',{auto:'local'});
  assert.equal(request.pending.route.profile,'speak');
  assert.equal((await request.confirm()).code,400);
  assert.equal((await request.confirm({voice_consent:'true'})).code,400);
  assert.equal(await f.worker.poll(),null);
  assert.equal(count,0);
  const {run,job}=await request.execute({voice_consent:true});
  assert.equal(count,1);
  assert.equal(run.status,'completed');
  assert.equal(job.artifact_ids.length,1);
  assert.equal((await f.store.computeFile(run.id,job.artifact_ids[0])).mime,'audio/wav');
});

if(image) test('offline CPU audio through signed Work, private storage, cleanup, enhancement, analysis and Whisper',async t=>{
  const f=await fixture(t,config);
  const {execute}=await f.start('Hello, and welcome to the studio. This is a test of the sound system. The quick brown fox jumps over the lazy dog.');
  const {job,run}=await execute({voice_consent:true});
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.model_calls,0);
  assert.equal(job.metrics.sample_rate,22050);
  const original=[...f.storage.objects.values()][0];
  assert.ok(original.length>44100);
  await validate(original,'audio/wav');
  const file=await f.attachment('speech.wav','audio/wav',original);
  for(const id of ['clean','enhance','classify','transcribe']) {
    const task=await f.start('Process this speech.',{id,file});
    const item=await task.execute();
    assert.equal(item.run.status,'completed',JSON.stringify(item.job));
    assert.equal(item.run.spent_usd,0);
    if(id==='transcribe')assert.match(item.output,/welcome to the studio/i);
    else if(id==='classify')assert.equal(JSON.parse(item.output).signal,'audible');
    else {
      const result=[...f.storage.objects.values()].at(-1);
      await validate(result,'audio/wav');
      assert.notEqual(hash(result),hash(original));
      assert.equal(item.job.metrics.sample_rate,16000);
    }
  }
  assert.equal(await media.ready(image,AbortSignal.timeout(15000)),true);
});

test('specialists require voice confirmation, transfer the verified WAV privately and report the transcription',async t=>{
  let received=null;
  const f=await fixture(t,config,image?{}:{engines:{audio:{probe:async()=>true,async run({input,args}) {
    if(args.task==='text-to-speech') return {state:'completed',artifact:{mime:'audio/wav',data:wav()}};
    received=input;
    return {state:'completed',text:'Welcome to the studio.'};
  }}}});
  const request=await f.start(JSON.stringify({steps:[
    {id:'read',role:'audio',task:'text-to-speech',text:'Hello, and welcome to the studio. This is a test of the sound system. The quick brown fox jumps over the lazy dog.'},
    {id:'listen',role:'audio',task:'transcription',text:'Transcribe.',file_from:'read'}
  ]}),{auto:'team'});
  assert.equal(request.pending.route.requires_voice_consent,true);
  assert.equal((await request.confirm()).code,400);
  assert.equal(await f.worker.poll(),null);
  assert.equal((await request.confirm({voice_consent:true})).code,200);
  for(const task of ['text-to-speech','transcription']) {
    const wait=await request.slice();
    assert.equal(wait.run.status,'waiting',JSON.stringify(wait.error));
    const job=(await f.store.computeOverview()).jobs[0];
    assert.equal(job.route.operation,task);
    assert.equal((await f.worker.poll()).state,'completed');
  }
  assert.equal((await request.slice()).run.status,'completed');
  const {checkpoint}=await f.store.getRun({runId:request.run.id});
  assert.match(checkpoint.output_text,/welcome to the studio/i);
  const [listener,speaker]=(await f.store.computeOverview()).jobs;
  assert.equal(listener.route.input.id,speaker.artifact_ids[0]);
  assert.equal(listener.route.input.sha256,hash([...f.storage.objects.values()][0]));
  assert.equal(listener.metrics.input_bytes,speaker.metrics.uploaded_bytes);
  if(!image) assert.deepEqual(received,wav());
});
