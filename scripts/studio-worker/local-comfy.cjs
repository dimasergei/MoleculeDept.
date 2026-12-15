'use strict';

// A dedicated ComfyUI server is still supported. A local operator may
// instead pin one networkless interpreter and lock each profile to one
// reviewed graph, exact installed weights and a private per-job snapshot.
const fs=require('node:fs/promises');
const {digest,ID,profile}=require('../../lib/studio-compute/profiles');
const {TASKS}=require('../../lib/studio-compute/registry');
const {localImage,executeCreative}=require('./containers.cjs');
const {validPath}=require('./voice/mounts.cjs');
const {current}=require('./gguf-mounts.cjs');
const {prepare,verify}=require('./gateway/deployment.cjs');
const marker=require('./gateway/creative.json');
const {packet,unpack}=require('./job-format.cjs');

function ensure(ok){if(!ok)throw Error('Review the offline creative profile, models and memory.');}
function configuration(spec,files,image,media,memory,id) {
  ensure(spec.mode==='offline'&&spec.profile?.engine==='comfy'&&spec.stack==='cpu'&&ID.test(id)&&
    typeof id==='string'&&localImage(image)&&Number.isSafeInteger(memory)&&memory>=2048&&memory<=8192);
  const {gateway,manifest,set,cache}=prepare(spec,files);
  const row=gateway.profile;
  const needsMedia=TASKS[row.task].includes('video')||row.task==='text-to-audio';
  ensure(needsMedia?localImage(media):media===undefined);
  ensure(Math.ceil((set?.bytes||0)/1024**2)+512<=memory/2);
  const first=set?.files[0];
  const primary={id,model:row.model,version:row.version,license:row.license,engine:'comfy',task:row.task,
    location:'local',workflow:gateway.workflow,seconds:row.seconds,max_usd:0,
    ...(gateway.workflow==='interpolate-v2'?{frame_multiplier:gateway.recipe.multiplier??2}:{}),
    ...(first?{sha256:first.sha256,bytes:first.size,source:'https://huggingface.co/'+first.repository+'/tree/'+first.revision}:{})};
  const binding={isolated:true,workflow:gateway.workflow,image,memory_mb:memory,manifest_sha256:manifest,
    spec:gateway,...(media?{media_image:media}:{}),...(set?{volume_set:set.id,files}:{})};
  ensure(!Object.hasOwn(cache?.bindings||{},id));
  return {primary,binding,set,cache};
}
function configs(spec,files,image,media,memory=8192,id='creative'){
  const {primary,binding,cache}=configuration(spec,files,image,media,memory,id);
  profile({...primary,worker:'offline',binding_hash:digest(binding)});
  return {profiles:[primary,...(cache?.profiles||[])],bindings:{[id]:binding,...cache?.bindings}};
}
function check(p,b,directory){
  const {primary,binding,set}=configuration(b.spec,b.files,b.image,b.media_image,b.memory_mb,p.id);
  const approved=profile({...primary,worker:p.worker,binding_hash:digest(binding)});
  ensure(p.fingerprint===approved.fingerprint&&digest(b)===approved.binding_hash&&(!set||validPath(directory)));
  return set;
}
function localComfy(directory,dedicated){
  const verified=new Map();
  async function invoke(p,b,signal,set,job){
    const input=JSON.stringify({spec:b.spec,manifest_sha256:b.manifest_sha256,...(job?{job}:{})});
    const {exitCode,stdout}=await executeCreative({image:b.image,directory,set,signal,input,check:!job,
      memory:b.memory_mb,seconds:job?p.seconds:Math.min(300,p.seconds)});
    if(exitCode!==0)throw Object.assign(Error('Creative interpreter failed.'),{workerCode:'COMFY_FAILED'});
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout));
  }
  async function probe(p,b,signal){
    if(!b.isolated)return dedicated.probe(p,b,signal);
    const set=check(p,b,directory);
    await verify(marker,b.image);
    const state=set&&await current(directory,set);
    const prior=verified.get(p.fingerprint);
    if(prior?.expires>Date.now()&&prior.at===state?.verified_at)return prior.evidence;
    const reply=await invoke(p,b,signal,set);
    ensure(reply?.state==='ready'&&reply.schema===1&&reply.manifest_sha256===b.manifest_sha256&&reply.volume_set===b.volume_set&&
      reply.model===p.model.id&&reply.task===p.task&&reply.workflow===b.workflow&&reply.version===p.version&&
      reply.evidence?.workflow===b.workflow&&reply.evidence?.version===p.version&&reply.evidence.nodes?.length>0);
    verified.set(p.fingerprint,{expires:Date.now()+600000,at:state?.verified_at,evidence:reply.evidence});
    return reply.evidence;
  }
  return {
    probe,
    async run(ctx){
      const {profile:p,binding:b,signal}=ctx;
      if(!b.isolated)return dedicated.run(ctx);
      const set=check(p,b,directory);
      await verify(marker,b.image);
      await ctx.report({stage:'loading'});
      const reply=await invoke(p,b,signal,set,packet(ctx));
      await ctx.report({stage:'checking'});
      return unpack(ctx,reply);
    }
  };
}
async function main([id,recipe,files,image,media,mb,...extra]){
  ensure(extra.length===0&&id&&recipe&&files&&image&&media&&mb);
  const read=async name=>{
    const stat=await fs.lstat(name);
    ensure(stat.isFile()&&stat.size<=131072);
    return JSON.parse(await fs.readFile(name,'utf8'));
  };
  const payload=configs(await read(recipe),files==='-'?undefined:await read(files),image,media==='-'?undefined:media,Number(mb),id);
  await verify(marker,image);
  if(media!=='-')ensure(await require('./adapter.cjs').media.ready(media,AbortSignal.timeout(60000),require('./video.cjs').known.has(payload.profiles[0].workflow)));
  console.log(JSON.stringify(payload,null,2));
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('Use ID OFFLINE_SPEC FILES_OR_DASH IMAGE MEDIA_IMAGE_OR_DASH MEMORY_MB with verified offline images and reviewed models.');
  process.exitCode=1;
});
module.exports={configs,check,localComfy};
