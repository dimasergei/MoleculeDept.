'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {profile,choose,instances}=require('../lib/studio-compute/profiles');
const {options,compare}=require('../lib/studio-compute/advice');
const {accepts,narration,spoken}=require('../lib/studio-compute/media-intent');
const {defaults}=require('../lib/studio-compute/policy');
const {classify}=require('../lib/studio-compute/registry');
const {plan}=require('../lib/studio-compute/work');
const rows=[
  ['pan-v1','image-to-video'],['wan-v1','image-to-video'],['inpaint-v1','image-to-image'],
  ['product-v1','image-to-image'],['sd-v1','image-to-image'],['matte-v1','background-removal'],
  ['reframe-v1','video-to-video'],['interpolate-v1','frame-interpolation'],
  ['interpolate-v2','frame-interpolation','rife',2],['interpolate-v2','frame-interpolation','rife',3],
  ...['en-us','de','es','fr-fr'].map(code=>['speak-'+code,'text-to-speech','espeak-ng']),
  ...['raise','lower'].map(direction=>['pitch-'+direction+'-3','voice-conversion','pitch-shift'])
].map(([workflow,task,model='renderer',frame_multiplier])=>profile({
  id:workflow+(frame_multiplier||''),worker:'test',task,model,frame_multiplier,
  version:'v1',engine:workflow.startsWith('speak-')||workflow.startsWith('pitch-')?'audio':'comfy',location:'local',
  binding_hash:'f'.repeat(64),max_usd:0,seconds:workflow==='pan-v1'?60:120,workflow,license:'MIT'
}));
const online=[{id:'test',online:true,health:{ready:Object.fromEntries(rows.map(p=>[p.id,p.fingerprint]))}}];
const data={billing:{policy:defaults,totals:{}},profiles:instances({profiles:rows},{workers:online,jobs:[]},defaults)};
const compareDraft=(text,mime)=>compare(options({text,mime}),data).choices.map(c=>c.id);
test('the task classifier distinguishes media instructions from coding and explanations',()=>{
  for(const [prompt,mime,task] of [
    ['Make the background transparent','image/png','background-removal'],
    ['Cut out the subject','image/jpeg','background-removal'],
    ['Smooth this video','video/mp4','frame-interpolation'],
    ['Make the clip smoother','video/mp4','frame-interpolation'],
    ['Triple the frame rate','video/mp4','frame-interpolation'],
    ['Write a Python script to smooth this video','video/mp4','coding'],
    ['Explain how to double the frame rate','video/mp4','reasoning'],
    ['Pan across the photo','image/jpeg','image-to-video'],
    ['Crop the video','video/mp4','video-to-video'],
    ['Make the voice deeper','audio/flac','voice-conversion'],
    ['Speak in French: Bonjour',null,'text-to-speech'],
    ['Narrate in Spanish: Explain how to write code',null,'text-to-speech']
  ])assert.equal(classify(prompt,{mime}),task,prompt);
});
test('suggestions and direct worker selection agree on fixed workflow constraints and capabilities',()=>{
  for(const [prompt,mime,expected] of [
    ['Pan across the photo','image/jpeg','pan-v1'],
    ['Animate this image into a video.','image/png','wan-v1'],
    ['Animate the person in the picture and make her wave','image/png','wan-v1'],
    ['Retouch this product photo','image/png','product-v1'],
    ['Edit this image','image/jpeg','sd-v1'],
    ['Inpaint the masked area','image/png','inpaint-v1'],
    ['Remove the background','image/png','matte-v1'],
    ['Double the frame rate','video/mp4','interpolate-v22'],
    ['Triple the frame rate','video/mp4','interpolate-v23'],
    ['Reframe this video','video/mp4','reframe-v1'],
    ['Lower the pitch by three semitones','audio/wav','pitch-lower-3'],
    ['Raise the pitch','audio/mpeg','pitch-raise-3'],
    ['Read this aloud: Good morning.',null,'speak-en-us'],
    ['Narrate in German: Guten Morgen.',null,'speak-de'],
    ['Read aloud in Spanish: Hola.',null,'speak-es']
  ]){
    const task=classify(prompt,{mime});
    assert.equal(compareDraft(prompt,mime)[0],expected,prompt);
    const eligible=data.profiles.filter(p=>p.task===task&&accepts(p,{mime},prompt));
    assert.equal(choose(eligible,{task,text:prompt})?.id,expected,prompt);
  }
  const generic='Animate this image into a video.';
  assert.ok(compareDraft(generic,'image/png').includes('pan-v1'));
  assert.deepEqual(compareDraft('Animate this image and make the person walk','image/png'),['wan-v1']);
  assert.deepEqual(compareDraft('Remove the background','image/webp'),[]);
  for(const [prompt,mime] of [
    ['Inpaint this photo','image/jpeg'],['Animate this photo','image/webp'],['Restyle this video in charcoal','video/mp4'],
    ['Interpolate frames','video/webm'],['Quadruple the frame rate','video/mp4'],['Interpolate frames to 60fps','video/mp4'],
    ['Raise the pitch by 5 semitones','audio/wav'],['Change the pitch','audio/wav'],['Raise the pitch','audio/ogg'],
    ['Narrate in Italian: Ciao.',null],['Narrate in French: ',null],['Narrate: '+'a'.repeat(4001),null]
  ])assert.deepEqual(compareDraft(prompt,mime),[],prompt.slice(0,66));
  const triple=data.profiles.find(p=>p.frame_multiplier===3);
  assert.equal(accepts(triple,{mime:'video/mp4'},'Interpolate frames 2x',true),false);
  assert.equal(accepts(triple,{mime:'video/mp4'},'Interpolate frames 3×'),true);
  assert.throws(()=>profile({...triple,frame_multiplier:42}));
});
test('approved speech scripts preserve UTF-8 text and never treat unrelated punctuation as a command',()=>{
  const spanish=rows.find(p=>p.id==='speak-es');
  assert.equal(spoken(spanish,'Narrate in Spanish: ¡Buenos días!\nSí.'),'¡Buenos días!\nSí.');
  assert.equal(spoken(spanish,'La hora: 3:15.'),'La hora: 3:15.');
  assert.equal(spoken(spanish,'The script says narrate in Spanish: Hello.'),'The script says narrate in Spanish: Hello.');
  assert.equal(narration('Describe the speech: please narrate it.'),null);
  assert.equal(accepts(spanish,null,'Read this aloud in German: Guten Tag!',true),false);
});
test('mismatched media cannot reach owner approval even when a profile is pinned',async()=>{
  const p=rows.find(r=>r.id==='inpaint-v1');
  const file={id:randomUUID(),sha256:'a'.repeat(64),mime:'image/jpeg',status:'ready',size:1024,name:'source.jpg'};
  const ctx={run:{mode:'work',id:randomUUID(),routing:{model_id:'studio-compute/profile/'+p.id},attachment_ids:[file.id]},
    env:{STUDIO_COMPUTE_PROFILES:JSON.stringify([{...p,model:p.model.id,license:'MIT'}]),
      STUDIO_COMPUTE_WORKERS:JSON.stringify({test:'Z'.repeat(43)})},
    store:{computeOverview:async()=>({jobs:[],workers:online}),resourceSettings:async()=>({}),computeFile:async()=>file}};
  await assert.rejects(plan('compute_run',{profile:p.id,task:p.task,file_id:file.id,text:'Inpaint this image.'},ctx),
    {code:'UNSUPPORTED_WORKFLOW'});
});
