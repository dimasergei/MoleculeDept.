'use strict';

// Reviewed images use a narrow, credential-free stdin/stdout protocol. A job
// cannot override the binary, argv, mounts, environment, limits or image.
const {ID}=require('../../lib/studio-compute/profiles');
const {hash}=require('../../lib/studio-compute/protocol');
const {validate}=require('../../lib/studio-compute/artifacts');
const {packet,unpack,decode}=require('./job-format.cjs');
const {inspect,execute}=require('./containers.cjs');

function fail(code='INVALID_CONTAINER_RESULT') {
  throw Object.assign(Error('Container did not return verifiable evidence.'),{workerCode:code});
}
async function exchange(image,payload,signal,{seconds=9,memory=512,cpus=1,large=false}={}) {
  await inspect(image);
  const {stdout,exitCode}=await execute({image,signal,input:JSON.stringify(payload),seconds,memory,cpus,
    maxBuffer:large?30*1024*1024:65536});
  if (exitCode!==0) fail('CONTAINER_FAILED');
  try {return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout));}
  catch {fail();}
}

function describe(p,b) {
  if(!ID.test(b.workflow||'')||b.license_reviewed!==true||!p.model.license||!['local','private'].includes(p.location)||
     p.seconds>3600||!Number.isInteger(b.memory_mb)||b.memory_mb<64||b.memory_mb>8192||
     !Number.isFinite(b.cpus)||b.cpus<0.1||b.cpus>4) fail('INVALID_CONTAINER');
  return {schema:1,task:p.task,model:p.model.id,version:p.version,workflow:b.workflow};
}
const probes=new Map(),audioPacks=new Map(),numericPacks=new Map();
const numeric=require('./numeric-proof.cjs');
function capabilities(reply){
  const pin=require('./media/pins.json').find(([name])=>name==='ggml-tiny.bin')[2];
  const fields=['schema','task','model','version','workflow'];
  if(reply?.state!=='ready'||reply.schema!==1||reply.action!=='audio-capabilities'||reply.weights!==pin||
    !Array.isArray(reply.profiles)||reply.profiles.length>48)fail('INVALID_AUDIO_PACK');
  const names=new Set();
  for(const row of reply.profiles){
    if(!row||row.schema!==1||Object.keys(row).length!==fields.length||names.has(row.workflow)||
      !ID.test(row.workflow)||fields.slice(1).some(k=>typeof row[k]!=='string'||row[k].length<1||row[k].length>64))
      fail('INVALID_AUDIO_PACK');
    names.add(row.workflow);
  }
  return expected=>reply.profiles.some(r=>fields.every(k=>r[k]===expected[k]));
}
async function audioProbe(b,identity,signal){
  const key=JSON.stringify([b.image,b.memory_mb,b.cpus]);
  let result=audioPacks.get(key);
  if(result?.expires>Date.now())await inspect(b.image);
  else {
    const reply=await exchange(b.image,{schema:1,action:'audio-capabilities'},signal,{memory:b.memory_mb,cpus:b.cpus,seconds:50});
    result={expires:Date.now()+600000,accepts:capabilities(reply)};
    audioPacks.set(key,result);
  }
  return result.accepts(identity);
}
const adapter={
  async probe(p,b,signal) {
    const identity=describe(p,b);
    if(p.engine==='audio'&&b.audio_pack===1)return audioProbe(b,identity,signal);
    const modelProbe=p.engine==='audio'||p.task==='browser-automation'||p.model.id===require('../../lib/studio-compute/tables').model||require('../../lib/studio-compute/visual').known(p.model.id);
    // Starting a tensor runtime can take seconds even on an idle CPU. Cache
    // the exact offline image / binding self-test and re-inspect the digest.
    const group=numeric.key(p,b);
    if(group&&numericPacks.get(group)>Date.now())return inspect(b.image);
    if(modelProbe&&probes.get(p.fingerprint)>Date.now())return inspect(b.image);
    const reply=await exchange(b.image,{...identity,action:'describe',...(group?{checks:'cpu-v1'}:{})},signal,{memory:b.memory_mb,cpus:b.cpus,seconds:modelProbe?90:9});
    const sound=require('../../lib/studio-compute/sound');
    const ready=reply?.state==='ready'&&Object.keys(identity).every(k=>identity[k]===reply[k])&&(!sound.known(identity)||sound.proof(reply));
    if(ready&&group&&Object.hasOwn(reply,'checks')){
      numeric.verify(reply.checks);
      numericPacks.set(group,Date.now()+600000);
    }else if(modelProbe&&ready)probes.set(p.fingerprint,Date.now()+600000);
    return ready;
  },
  async run(ctx) {
    const {profile:p,binding:b,signal}=ctx;
    describe(p,b);
    require('./table-preflight.cjs').preflight(ctx);
    if(!require('../../lib/studio-compute/browser').accepts(p,ctx.route.input,ctx.args.text))fail('INVALID_BROWSER_INPUT');
    if(!require('../../lib/studio-compute/visual').accepts(p,ctx.route.input,ctx.args.text))fail('INVALID_VISUAL_INPUT');
    const rows=require('../../lib/studio-compute/rows-plan');
    if(!rows.accepts(p,ctx.route.input,ctx.args.text)||p.model.id===rows.model&&ctx.args.seed!=null)fail('INVALID_DATASET');
    await ctx.report({stage:'running'});
    const message=packet(ctx);
    const mesh=require('../../lib/studio-compute/mesh');
    if(p.model.id===mesh.model){
      if(!mesh.accepts(p,ctx.route.input,message.text))fail('INVALID_MESH_INPUT');
      message.text=mesh.canonical(message.text);
    }
    if(require('../../lib/studio-compute/sound').known(b)){
      delete message.text; // The classifier needs only the approved recording.
      if(message.seed!==undefined)fail('INVALID_SOUND_INPUT');
    }
    if(p.engine==='audio'&&p.task==='text-to-speech'){
      const intent=require('../../lib/studio-compute/media-intent');
      if(!intent.accepts(p,null,message.text,true))fail('INVALID_SPEECH_INPUT');
      message.text=intent.spoken(p,message.text);
    }
    const reply=await exchange(b.image,message,signal,
      {seconds:p.seconds,memory:b.memory_mb,cpus:b.cpus,large:true});
    if(p.model.id===rows.model&&reply?.state==='failed'&&reply.code==='INVALID_DATASET')fail('INVALID_DATASET');
    const output=await unpack(ctx,reply);
    if(require('../../lib/studio-compute/sound').known(b))output.metrics={sample_rate:16000};
    if (output.artifact?.mime==='audio/wav') {
      const data=output.artifact.data;
      // WAV does not require fmt to be first. Report a rate only for the canonical layout.
      if(data.toString('ascii',12,16)==='fmt ')output.metrics={sample_rate:data.readUInt32LE(24)};
    }
    return output;
  }
};

const attachment=(data,mime)=>({mime,sha256:hash(data),base64:data.toString('base64')});
const decoders=new Map();
const media={
  async ready(image,signal,timing=false) {
    let result=decoders.get(image);
    if(result?.expires>Date.now())await inspect(image);
    else {
      const check=await exchange(image,{schema:1,action:'decoder'},signal,{seconds:45});
      if(check?.schema!==1||check.decoder!=='pyav'||!check.version)return false;
      result={expires:Date.now()+600000,timing:check.video_timing===1};
      decoders.set(image,result);
    }
    return !timing||result.timing;
  },
  async video(image,data,signal) {
    await validate(data,'video/mp4');
    const result=await exchange(image,{schema:1,action:'verify-video',attachment:attachment(data,'video/mp4')},signal,
      {seconds:90,memory:1024,cpus:2});
    for(const [key,max] of [['width',8192],['height',8192],['frames',3600]]) {
      if(!Number.isSafeInteger(result?.[key])||result[key]<1||result[key]>max)fail('VIDEO_DECODE_FAILED');
    }
    return result;
  },
  async wav(image,source,signal) {
    const {artifact}=await exchange(image,{schema:1,action:'decode-flac',attachment:attachment(source,'audio/flac')},signal,
      {seconds:60,memory:1024,cpus:2,large:true});
    const data=decode(artifact?.base64);
    if(hash(data)!==artifact.sha256||artifact.mime!=='audio/wav')fail();
    await validate(data,artifact.mime);
    return data;
  }
};
module.exports={adapter,media,exchange,describe,capabilities};
