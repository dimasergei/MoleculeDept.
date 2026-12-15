'use strict';
const {createHash} = require('node:crypto');
const {TASKS,normalize,compatible} = require('./registry');

const ID=/^[a-z][a-z0-9_-]{0,47}$/;
const SHA=/^[a-f0-9]{64}$/;
const ENGINES = Object.freeze({
  extension:['capability-test','custom'],sandbox:['python','shell','node'], cache:['model-install','model-remove'],
  ollama:['text-generation','reasoning','coding','embeddings','vision'],
  compatible:['text-generation','reasoning','coding','embeddings','vision','reranking'],
  comfy:['lora-to-image','lora-training','text-to-image','image-to-image','text-to-video','image-to-video','video-to-video','video-upscale',
    'frame-interpolation','background-removal','text-to-audio'],
  voice:['voice-cloning'],
  audio:['audio-cleanup','audio-enhancement','speaker-separation','transcription','text-to-speech','audio-classification','text-to-audio','voice-conversion'],
  container:Object.keys(TASKS).filter(task=>!['lora-to-image','voice-cloning','model-remove','model-install','python','shell','node'].includes(task)),
  runpod:Object.keys(TASKS).filter(task=>!['browser-automation','lora-to-image','voice-cloning','model-remove','model-install','capability-test','python','shell','node'].includes(task))
});
const stable = value=>JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const digest = value=>createHash('sha256').update(stable(value)).digest('hex');
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const text=(v,n=128)=>typeof v==='string' && v.length<=n && /^[a-zA-Z0-9][a-zA-Z0-9_+ .():/@-]*$/.test(v) ? v : null;
const amount=n=>Number.isFinite(n)&&n>=0&&n<=100&&Number(n.toFixed(6))===n;

function profile(row) {
  const invalid=()=>{throw Error('Invalid compute profile');};
  if (!row||typeof row.id!=='string'||typeof row.worker!=='string'||!ID.test(row.id)||!ID.test(row.worker)||
      !Object.hasOwn(ENGINES,row.engine)||!ENGINES[row.engine].includes(row.task)||!text(row.version,64)||
      !integer(row.seconds,1,86400)||!['local','private','cloud'].includes(row.location)) invalid();
  require('./visual').verify(row);
  require('./mesh').profile(row);
  require('./browser').profile(row);
  require('./gguf').profile(row);
  const paid=row.engine==='runpod';
  if (paid && (row.location!=='cloud'||!text(row.account,64)||!amount(row.max_usd)||row.max_usd===0||
        !amount(row.estimate_usd)||row.estimate_usd<=0||row.estimate_usd>row.max_usd)) invalid();
  if (!paid && (row.location==='cloud'||row.max_usd!==0||(row.estimate_usd??0)!==0)) invalid();
  if (row.engine!=='sandbox' && !SHA.test(row.binding_hash||'')) invalid();
  if (row.engine==='cache' && (!SHA.test(row.sha256||'')||!integer(row.bytes,1,64*1024**3)||
      !text(row.model)||!text(row.license)||!text(row.source,240))) invalid();
  if (row.engine==='extension' && (row.location!=='local'||row.seconds<60||!Array.isArray(row.packages)||
    !row.packages.length||row.packages.length>64||
    !row.packages.every(k=>typeof k==='string'&&/^(pypi|npm):[a-z0-9][a-z0-9_.-]{0,95}$/.test(k))))invalid();
  if (row.workflow!==undefined&&(!ID.test(row.workflow)||typeof row.workflow!=='string')) invalid();
  if(row.frame_multiplier!==undefined&&(row.workflow!=='interpolate-v2'||row.task!=='frame-interpolation'||
    !['runpod','comfy'].includes(row.engine)||!integer(row.frame_multiplier,2,4)))invalid();
  if(row.task==='lora-to-image'&&(row.location!=='local'||row.workflow!=='render-lora-v1'||!SHA.test(row.sha256||'')))invalid();
  if (row.engine==='sandbox' && row.seconds<15) invalid();
  const voice=row.engine==='voice'?require('./voice').verify(row):null;
  const metadata=row.metadata||{};
  const pair=TASKS[row.task];
  const model=normalize(row.engine,{
    id:text(row.model)||row.id,name:text(row.title)||row.id,version:row.version,
    family:text(metadata.family),parameters:metadata.parameters,architecture:text(metadata.architecture),
    quantization:text(metadata.quantization),bytes:row.bytes,sha256:row.sha256,license:text(row.license),
    source:text(row.source,240),context_length:metadata.context_length,max_output:metadata.max_output,
    task:row.task,inputs:[pair[0],...(['video','audio','image','file'].includes(pair[0])?['text']:[])],
    outputs:[pair[1]],capabilities:{tools:false,structured_output:metadata.structured_output,streaming:false},
    hardware:metadata.hardware,pricing:{maximum_usd:row.max_usd}
  });
  const weights=row.engine==='cache'?require('./weights').identity(model.id,row.version,row.files,model):null;
  const result={id:row.id,worker:row.worker,task:row.task,engine:row.engine,version:row.version,location:row.location,
    ...(row.frame_multiplier?{frame_multiplier:row.frame_multiplier}:{}),
    ...(row.workflow?{workflow:row.workflow}:{}),...(row.engine==='extension'?{packages:row.packages}:{}),
    seconds:row.seconds,max_usd:row.max_usd,estimate_usd:row.estimate_usd||0,account:text(row.account,64),
    model, binding_hash:row.binding_hash||null, ...(voice?{voice}:{}),requires_voice_consent:['voice-cloning','text-to-speech','voice-conversion','speaker-separation'].includes(row.task),
    ...(weights?{weights}:{}),
    download_bytes:row.task==='model-install'?weights.largest:0,storage_bytes:row.task==='model-install'?weights.bytes:0};
  return {...result,fingerprint:digest(result)};
}

function configuration(env) {
  try {
    const keys=JSON.parse(env.STUDIO_COMPUTE_WORKERS||'{}');
    const profiles=JSON.parse(env.STUDIO_COMPUTE_PROFILES||'[]').map(row=>{
      require('./tables').profile(row);
      return profile(row);
    });
    if (profiles.length>80||new Set(profiles.map(p=>p.id)).size!==profiles.length||
        profiles.some(p=>!Object.hasOwn(keys,p.worker)||typeof keys[p.worker]!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(keys[p.worker]))) throw Error();
    const libraries=env.STUDIO_COMPUTE_LIBRARIES?require('./library-policy').policies(env,keys,profiles):[];
    return {profiles,keys,configured:!!(profiles.length||libraries.length),...(libraries.length?{libraries}:{})};
  } catch { return {profiles:[],keys:{},configured:false,invalid:true}; }
}

function instances(config,overview,policy,now=Date.now()) {
  return config.profiles.map(p=>{
    const worker=overview.workers.find(w=>w.id===p.worker);
    const quote=p.engine==='runpod'?require('./quote').validated(p,worker?.health?.quotes?.[p.id]):null;
    const ready=worker?.online===true && (!p.voice||require('./voice').active(p,now)) && worker.health?.ready?.[p.id]===p.fingerprint && (p.engine!=='runpod'||!!quote);
    const jobs=overview.jobs.filter(j=>j.route.fingerprint===p.fingerprint);
    const finished=jobs.filter(j=>j.finished_at&&j.started_at);
    const done=finished.filter(j=>j.state==='completed');
    const mean=done.length?Math.round(done.reduce((sum,j)=>sum+Math.max(0,Date.parse(j.finished_at)-Date.parse(j.started_at)),0)/done.length):null;
    const circuit=finished.slice(0,3).length===3 && finished.slice(0,3).every(j=>['failed','uncertain'].includes(j.state)) &&
      now-Date.parse(finished[0].finished_at)<300000;
    const active=overview.jobs.filter(j=>j.worker_id===p.worker&&['claimed','running','queued'].includes(j.state)).length;
    const storage=worker?.health?.storage_bytes;
    const set=p.weights&&worker?.health?.sets?.find(s=>s.id===p.weights.id);
    const pending=p.task==='model-install'?p.weights.files.filter(f=>!worker?.health?.weights?.includes(f.sha256)):null;
    const download_bytes=pending?Math.max(0,...pending.map(f=>f.size)):p.download_bytes;
    const storage_bytes=pending?pending.reduce((n,f)=>n+f.size,0):p.storage_bytes;
    const blocked=p.seconds>policy.runtime_seconds||download_bytes>policy.download_bytes||
      (p.task==='model-install'&&(!Number.isSafeInteger(storage)||storage+storage_bytes>policy.storage_bytes))||
      (p.max_usd>0 && (!policy.gpu_enabled||p.max_usd>policy.job_usd));
    const state=!worker?.online?'offline':!ready?'not_verified':blocked?'policy_blocked':circuit?'cooldown':'ready';
    const model={...p.model,available:state==='ready',status:state==='ready'?'available':'unavailable',
      installed:p.engine==='cache'?(worker?.online?set?.current===true:null):ready&&p.location!=='cloud'?true:null,
      health:!worker?.online?'offline':circuit?'degraded':ready?'ready':'unknown',
      verified_at:p.engine==='cache'?(set?.current?set.verified_at:null):ready?worker.seen_at:null,benchmark:{successes:done.length,mean_ms:mean}};
    const {binding_hash,voice,...safe}=p;
    if(voice)safe.voice={scope:voice.scope,expires_at:voice.expires_at};
    return {...safe,download_bytes,storage_bytes,state,model,queue:active,...(quote?{quote,estimate_usd:quote.estimate_micros/1e6}:{}),
      expected_ms:mean?mean*(1+active):quote?quote.expected_seconds*1000:null};
  });
}

function fits(row,text='',extraBytes=0) {
  if(!require('./tables').fits(row,text))return false;
  if(row.engine==='voice')return require('./voice').script(text);
  if(row.task==='text-to-audio')return (row.engine==='audio'&&row.model.id==='score-synth')===require('./score').score(text);
  if(!['ollama','compatible'].includes(row.engine)&&!require('./gguf').known(row.workflow))return true;
  return !!row.model.context_length&&row.model.context_length>=require('./semantic').context(row.task,text)+extraBytes+(row.model.max_output||0)+64;
}

function availableBudget({policy,totals={}},ceiling=Infinity) {
  const amount=n=>Number.isFinite(n)&&n>=0?Math.round(n*1e6):0;
  const left=(limit,...spent)=>limit==null?Infinity:Math.max(0,amount(limit)-spent.reduce((n,v)=>n+amount(v),0))/1e6;
  return Math.min(ceiling,left(policy.job_usd),left(policy.lifetime_usd,totals.booked_usd,totals.reserved_usd),
    left(policy.daily_usd,totals.day_committed_usd),left(policy.monthly_usd,totals.month_committed_usd));
}
function choose(rows,{task,profile:pin,paid=false,localOnly=false,remaining=0,tokens,inputs,output,text=''}={}) {
  if (!Object.hasOwn(TASKS,task) || (paid&&!pin)) return null;
  const eligible=rows.filter(r=>r.task===task && r.state==='ready' && (!pin||pin===r.id) &&
    (!localOnly||r.location==='local') && (r.max_usd>0)===paid && r.max_usd<=remaining &&
    compatible(task==='model-install'?{...r.model,installed:null}:r.model,{task,tokens,inputs,output:output||TASKS[task][1]}));
  const rank=r=>['local','private','cloud'].indexOf(r.location);
  const {preference}=require('./media-intent');
  return eligible.sort((a,b)=>rank(a)-rank(b)||a.max_usd-b.max_usd||preference(a,text)-preference(b,text)||a.queue-b.queue||
    (a.expected_ms??a.seconds*1000)-(b.expected_ms??b.seconds*1000)||a.id.localeCompare(b.id))[0]||null;
}
module.exports={ID,SHA,fits,availableBudget,digest,stable,profile,configuration,instances,choose,ENGINES};
