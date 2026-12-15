'use strict';

// Offline configuration compiler. Only installed local image identities and
// the reviewed, fixed job protocols belong here. No network or secret input.
const fs=require('node:fs/promises');
const {configure}=require('../studio-worker.cjs');
const {localImage}=require('./containers.cjs');
const {origin}=require('./client.cjs');
const {ID,digest,profile}=require('../../lib/studio-compute/profiles');
const tables=require('../../lib/studio-compute/tables');
const {validPath}=require('./voice/mounts.cjs');
const speech=new Set(Object.keys(require('../../lib/studio-compute/media-intent').voices));

function check(ok){if(!ok)throw Error('Check the offline worker manifest and reviewed profile IDs.');}
function keys(value,list) {
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>list.includes(k)));
}
function select(values,allowed) {
  check(Array.isArray(values)&&values.every(s=>typeof s==='string'&&allowed.has(s))&&new Set(values).size===values.length);
}
function media(image,languages=['en-us']){
  select(languages,speech);
  const profiles=[],bindings={};
  const [,url,sha256]=require('./media/pins.json').find(row=>row[0]==='ggml-tiny.bin');
  const add=(task,model,title,workflow=task,metadata={})=>{
    const id=workflow;
    profiles.push({id,task,model,title,version:'dsp-v1',engine:'audio',location:'local',max_usd:0,
      seconds:120,license:'Studio local audio',...metadata});
    bindings[id]={workflow,image,license_reviewed:true,cpus:2,memory_mb:1280,audio_pack:1};
  };
  add('transcription','whisper-tiny','Whisper multilingual','whisper-auto',{
    version:'whispercpp-1.8.5',source:url.replace('/resolve/','/blob/'),sha256,bytes:77691713,license:'MIT',
    metadata:{family:'Whisper',architecture:'Transformer',parameters:39000000}
  });
  for(const lang of languages)add('text-to-speech','espeak-ng','Speech '+lang,'speak-'+lang,
    {version:'1.52.0',license:'GPL-3.0-or-later'});
  add('audio-cleanup','spectral-gate','Noise reduction');
  add('audio-enhancement','speech-level','Speech enhancement');
  add('audio-classification','signal-analysis','Signal analysis');
  add('speaker-separation','stereo-ica','Two channel separation');
  add('voice-conversion','pitch-shift','Raise pitch by three semitones','pitch-raise-3');
  add('voice-conversion','pitch-shift','Lower pitch by three semitones','pitch-lower-3');
  add('text-to-audio','score-synth','Render a musical score');
  return {profiles,bindings};
}
function tabular(image){
  const profiles=[],bindings={};
  const titles={'ridge-v1':'Ridge regression','logistic-v1':'Logistic classification',
    'predict-v1':'Predict from a trained model','numeric-summary-v1':'Numeric summary'};
  for(const [workflow,task] of Object.entries(tables.workflows)){
    const id=workflow;
    profiles.push({id,task,version:tables.cpu,model:tables.model,title:titles[id],engine:'container',
      location:'local',license:'PyTorch BSD-3-Clause',seconds:240,max_usd:0});
    bindings[id]={workflow,license_reviewed:true,image,memory_mb:1800,cpus:2};
  }
  return {profiles,bindings};
}
function extensions(packages){
  check(Array.isArray(packages)&&packages.length>0&&packages.length<=64&&new Set(packages).size===packages.length);
  const {pkg}=require('../../lib/studio-capabilities/sources');
  const {privateData}=require('../../lib/studio-knowledge/extract');
  for(const item of packages){
    check(typeof item==='string'&&item.length<=101);
    const [source,name,...rest]=item.split(':');
    check(['pypi','npm'].includes(source)&&name&&pkg.test(name)&&!privateData(name)&&!rest.length);
  }
  const profiles=[],bindings={};
  for(const [id,task,title] of [['adapter-check','capability-test','Test an offline adapter'],['adapter-run','custom','Use an offline adapter']]){
    profiles.push({id,task,title,version:'v1',engine:'extension',location:'local',max_usd:0,seconds:90});
    bindings[id]={isolation:'offline-v1',packages:[...packages].sort()};
  }
  return {profiles,bindings};
}
function sandbox(tasks){
  select(tasks,new Set(['python','node','shell']));
  return {profiles:tasks.map(task=>({id:task,task,engine:'sandbox',location:'local',version:'v1',max_usd:0,seconds:30})),bindings:{}};
}
function assemble(review,fragments=[],approved=false){
  keys(review,['worker','server','storage_origin','parallel','model_directory','images','speech','sandbox','packages','model_library','voice']);
  const {worker,server,storage_origin,model_directory,parallel=1,images={},sandbox:tasks=[]}=review;
  check(approved===true&&typeof worker==='string'&&ID.test(worker)&&Number.isSafeInteger(parallel)&&parallel>=1&&parallel<=16);
  check(model_directory===undefined||validPath(model_directory));
  check(Array.isArray(fragments)&&fragments.length<=80);
  const profiles=[],bindings={},seen=new Map();
  const result={worker,server:origin(server),parallel,profiles,bindings,
    ...(storage_origin!==undefined?{storage_origin:origin(storage_origin)}:{}),
    ...(model_directory!==undefined?{model_directory}:{})};
  if(review.model_library!==undefined){
    const p=review.model_library;
    check(p&&typeof p==='object'&&!Array.isArray(p)&&parallel===1&&model_directory);
    // Apply the same source, license, size and slot policy on the worker
    // and in the server catalogue. A library alone grants no execution.
    result.model_library=structuredClone(require('../../lib/studio-compute/library-policy').policy({worker,...p}));
    check(result.model_library.worker===worker);
  }
  function append(part,external=false){
    keys(part,['profiles','bindings']);
    check(Array.isArray(part.profiles)&&part.profiles.length<=80);
    keys(part.bindings,part.profiles.filter(p=>p.engine!=='sandbox').map(p=>p.id));
    for(const row of part.profiles){
      const {id,engine}=row;
      check(typeof id==='string'&&ID.test(id)&&row.location==='local'&&row.max_usd===0);
      const binding=part.bindings[id];
      check(engine==='sandbox'||Object.hasOwn(part.bindings,id));
      if(external){
        // Limit private imports to local-comfy.cjs and local-gguf.cjs
        // fragments. configure() checks their complete identities below.
        check(engine==='comfy'&&binding.isolated===true||engine==='cache'&&model_directory&&parallel===1||
          engine==='compatible'&&require('../../lib/studio-compute/gguf').known(binding.workflow));
      }
      const key=digest({row,binding});
      if(seen.has(id)){
        check(engine==='cache'&&seen.get(id)===key);
        continue;
      }
      seen.set(id,key);
      profiles.push(row);
      if(binding)bindings[id]=binding;
    }
  }
  const packs={media,sound:require('../../lib/studio-compute/sound').profile,tabular,browser:image=>require('./browser/pack.cjs').profiles(image,true),
    rows:image=>require('./rows/pack.cjs').profiles(image,true),
    mesh:image=>require('./mesh/pack.cjs').profiles(image,true),vision:image=>require('./vision/profiles.cjs').visualProfiles(image,true)};
  keys(images,Object.keys(packs));
  check(review.speech===undefined||Object.hasOwn(images,'media'));
  for(const [name,image] of Object.entries(images)){
    check(localImage(image));
    append(packs[name](image,review.speech));
  }
  append(sandbox(tasks));
  if(review.voice!==undefined) {
    // Identity evidence remains offline. Only a reviewed record, exact file
    // digest and expiry are bound, independently of model license approval.
    const v=review.voice;
    keys(v,['id','seconds','image','directory','license_reviewed','authorization']);
    keys(v.authorization,['scope','id','reviewed','reference_sha256','expires_at']);
    check(storage_origin&&parallel===1&&v.license_reviewed===true&&v.directory!==model_directory&&
      typeof v.id==='string'&&ID.test(v.id)&&Number.isSafeInteger(v.seconds));
    const {identity}=require('../../lib/studio-compute/voice');
    append({profiles:[{id:v.id,seconds:v.seconds,task:'voice-cloning',engine:'voice',location:'local',max_usd:0}],
      bindings:{[v.id]:{image:v.image,directory:v.directory,workflow:identity.workflow,license_reviewed:true,
        authorization:structuredClone(v.authorization)}}});
  }
  if(review.packages!==undefined){
    check(model_directory&&parallel===1);
    append(extensions(review.packages));
  }
  for(const fragment of fragments)append(fragment,true);
  const config=configure(result);
  if(review.voice!==undefined){
    const projected=config.profiles.find(p=>p.engine==='voice');
    check(require('../../lib/studio-compute/voice').active(profile(projected)));
  }
  const sets=new Set(config.profiles.filter(p=>p.engine==='cache').map(p=>profile(p).weights.id));
  const mounted=new Set(config.profiles.map(p=>bindings[p.id]?.volume_set).filter(Boolean));
  // Do not accidentally advertise cache operations for unrelated files.
  check([...sets].every(id=>mounted.has(id))&&[...mounted].every(id=>sets.has(id)));
  return result;
}
async function read(path){
  const stat=await fs.lstat(path);
  check(stat.isFile()&&stat.size>0&&stat.size<=256*1024);
  return JSON.parse(await fs.readFile(path,'utf8'));
}
async function main([manifest,target,flag,...parts]){
  check(manifest&&target&&flag==='--licenses-reviewed'&&parts.length<=80);
  const fragments=[];
  for(const name of parts)fragments.push(await read(name));
  const result=assemble(await read(manifest),fragments,true);
  await fs.writeFile(target,JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({worker:result.worker,profiles:result.profiles.map(p=>p.id)}));
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('Use REVIEW.json NEW_WORKER.json --licenses-reviewed [LOCAL_FRAGMENT.json ...]. Check immutable local images, permissions, model directory and unique IDs.');
  process.exitCode=1;
});
module.exports={assemble};
