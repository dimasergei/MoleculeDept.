'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {fixture,ownerSession,server}=require('./helpers/studio-worker.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const {receipt}=require('../lib/studio-compute/broker');
const {answer}=require('../lib/studio-compute/direct');
const {classify}=require('../lib/studio-compute/registry');
const {options,compare}=require('../lib/studio-compute/advice');
const {accepts}=require('../lib/studio-compute/media-intent');
const sound=require('../lib/studio-compute/sound');
const labels=require('../scripts/studio-worker/sound/labels.json');
const {STUDIO_SOUND_IMAGE:image,STUDIO_MEDIA_IMAGE:media}=process.env;
const config=()=>assemble({worker:'studio',server,images:{sound:image||'sha256:'+'a'.repeat(64),
  media:media||'sha256:'+'d'.repeat(64)},speech:['en-us']},[],true);
const row=configure(config()).profiles.find(p=>p.id==='sound-events');
const audio=profile(row),mime='audio/wav';
const classifyText='Identify the sounds in this recording.';
const checkText='Check this audio signal for clipping.';
const doc=()=>({schema:1,weights:sound.spec.sha256,labels:sound.labelsHash,classes:521,rate:16000,
  samples:16000,window_samples:15600,windows:2,aggregation:'mean',
  top:labels.slice(0,5).map((label,index)=>({index,label,score:[0.7,0.5,0.4,0.4,0.3][index]}))});

test('YAMNet is a pinned offline image, label order and model, and starts unverified',()=>{
  const [name,url,pin]=require('../scripts/studio-worker/sound/pins.json')[0];
  assert.equal(name,'yamnet.tflite');
  assert.equal(audio.model.source,url);
  assert.equal(audio.model.sha256,pin);
  assert.equal(audio.model.available,false);
  assert.equal(audio.model.license,'Apache-2.0');
  assert.equal(new Set(labels).size,521);
  assert.equal(createHash('sha256').update(labels.join('\n')+'\n').digest('hex'),sound.labelsHash);
  assert.equal(sound.proof({...doc(),classes:520}),false);
  assert.ok(!JSON.stringify(row).includes('sha256:'));
  for(const patch of [{license:'MIT'},{bytes:1},{source:'https://example.com/model'},{sha256:'d'.repeat(64)},
    {workflow:'unknown'},{model:'copy'},{location:'private'},{engine:'container'},{task:'transcription'},{version:'other'}])
    assert.throws(()=>profile({...row,...patch}),JSON.stringify(patch));
});

test('sound estimates and signal measurements cannot silently substitute for each other',()=>{
  const profiles=configure(config()).profiles.filter(p=>p.task==='audio-classification').map(p=>{
    const row=profile(p);
    return {...row,model:{...row.model,available:true,health:'ready'},state:'ready',queue:0,expected_ms:100};
  });
  const names=(text,selected=profiles)=>compare(options({text,mime,privacy:'local'}),{profiles:selected,billing:{policy:{}}}).choices.map(c=>c.id);
  const meter=profiles.find(p=>p.model.id==='signal-analysis');
  for(const s of [classifyText,'Classify this audio','What sounds are in this recording?','What do you hear?',
    'Is this speech or music?','What is this noise?','Identify it','Detect instruments']){
    assert.equal(classify(s,{mime}),'audio-classification',s);
    assert.deepEqual(names(s),['sound-events'],s);
    assert.deepEqual(names(s,[meter]),[],s);
  }
  for(const s of [checkText,'Is it silent?','Measure the RMS level.','Classify this audio signal','Is this clipped?']){
    assert.equal(classify(s,{mime}),'audio-classification',s);
    assert.deepEqual(names(s),['audio-classification'],s);
  }
  assert.equal(accepts(meter,{mime},'Process this speech.',true),true);
  assert.equal(accepts(meter,{mime},classifyText,true),false);
  for(const s of ['Identify this song','Who is the speaker?','Identify the singer in this audio','What song is this?','Measure BPM'])
    for(const p of profiles)assert.equal(accepts(p,{mime},s,true),false,s);
  assert.equal(accepts(audio,{mime:'audio/ogg'},classifyText),false);
  assert.equal(classify('Transcribe this recording.',{mime}),'transcription');
  assert.equal(classify('Explain how to classify this audio.',{mime}),'reasoning');
  assert.equal(classify('Enhance this speech.',{mime}),'audio-enhancement');
});

test('worker receipts require finite ordered scores, correct coverage and labels, then render estimates',()=>{
  const job_id=randomUUID(),state='completed',route={...sound.spec,operation:audio.task};
  const render=output=>answer({content:JSON.stringify({job_id,output}),receipt:{job_id,state,workflow:audio.workflow}});
  const text=JSON.stringify(doc());
  assert.equal(receipt({state,text},route).cost_usd,0);
  assert.throws(()=>receipt({state,text},route,{id:randomUUID()}));
  assert.equal(render(text).ok,true);
  assert.match(render(text).text,/Speech · 0.7000/);
  assert.match(render(text).text,/2 windows/);
  assert.doesNotMatch(render(text).text,/weights|sha256|window_samples/);
  for(const mutate of [o=>o.windows=1,o=>o.samples=0,o=>o.samples=7680001,o=>o.classes=522,o=>o.weights='x',
    o=>o.labels='changed',o=>o.aggregation='peak',o=>o.rate=22050,o=>o.top.pop(),o=>o.top[0].index=321,
    o=>o.top[0].label='Other',o=>o.top[1].extra='extra',o=>o.top[1].score=0.99999999,
    o=>o.top[3].score=1,o=>o.top[0].score=1.1,o=>o.top[4].score=-1,o=>o.top[2].score=null,
    o=>o.top[2]=o.top[1],o=>[o.top[3],o.top[2]]=[o.top[2],o.top[3]]]){
    const sample=doc();
    mutate(sample);
    const malformed=JSON.stringify(sample);
    assert.throws(()=>receipt({state,text:malformed},route),{code:'INVALID_SOUND_RESULT'});
    assert.equal(render(malformed).ok,false);
  }
});

function silent(){
  const b=Buffer.alloc(16000*2+44);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);
  b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
  return b;
}
if(image)test('signed offline Work renders speech and ranks actual YAMNet predictions separately from the meter',async t=>{
  assert.ok(media);
  const f=await fixture(t,config(),{telemetry:event=>t.diagnostic(JSON.stringify(event))});
  const task=await f.start('Narrate: Welcome to the studio. This is a test of the sound system. Today we are reading a message.',{auto:'local'});
  const spoken=await task.execute({voice_consent:true});
  assert.equal(spoken.run.status,'completed',JSON.stringify(spoken.job));
  const speech=[...f.storage.objects.values()][0];
  assert.ok(speech.length>44100);
  const owner=await ownerSession(f);
  for(const [name,data] of [['speech',speech],['silence',silent()]]){
    const file=await f.attachment(name+'.wav',mime,data);
    const advice=await owner({text:classifyText,mime,privacy:'local'},'compute_advice');
    assert.equal(advice.code,200);
    assert.deepEqual(advice.data.choices.map(c=>c.id),['sound-events']);
    const listen=await f.start(classifyText,{auto:'local',file});
    assert.equal(listen.pending.route.profile,'sound-events');
    assert.equal(listen.pending.route.input.id,file.id);
    assert.equal(await f.worker.poll(),null);
    const {run,job,output}=await listen.execute();
    assert.equal(run.status,'completed',JSON.stringify(job));
    assert.equal(run.spent_usd,0);
    assert.equal(run.model_calls,0);
    assert.equal(job.metrics.sample_rate,16000);
    const saved=(await f.pg.query("select result->>'text' as value from pure_admin.studio_compute_jobs where id=$1",[job.id])).rows[0].value;
    const {top,samples,windows}=sound.result(saved);
    assert.equal(output,sound.describe(saved));
    t.diagnostic(JSON.stringify({name,samples,windows,top}));
    if(name==='silence')assert.equal(top[0].label,'Silence');
    else assert.ok(top.some(r=>['Speech','Speech synthesizer','Narration, monologue'].includes(r.label)));
    if(name==='speech'){
      const meter=await f.start(checkText,{auto:'local',file});
      assert.equal(meter.pending.route.profile,'audio-classification');
      const result=await meter.execute();
      assert.equal(result.run.status,'completed');
      assert.equal(JSON.parse(result.output).signal,'audible');
    }
  }
});

test('meter receipts respect the measurement thresholds and cannot impersonate model scores',()=>{
  const route={model:'signal-analysis',operation:'audio-classification',version:'dsp-v1',max_usd:0};
  const read=patch=>receipt({state:'completed',text:JSON.stringify({signal:'audible',seconds:8.3,rms:0.15,clipping_fraction:0,...patch})},route);
  for(const patch of [{},{signal:'near silence',rms:0.001},{signal:'clipped',clipping_fraction:0.01}])
    assert.equal(read(patch).cost_usd,0);
  for(const patch of [{seconds:0},{seconds:481},{rms:-0.1},{clipping_fraction:1.1},{rms:0.0001},
    {signal:'silence'},{signal:'clipped'},{signal:'near silence'},{clipping_fraction:0.02},doc()])
    assert.throws(()=>read(patch),{code:'INVALID_SOUND_RESULT'});
});
