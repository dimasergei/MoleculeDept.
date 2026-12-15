'use strict';
const {maxModelMiB}=require('../../lib/studio-compute/weights');

const {profile}=require('../../lib/studio-compute/profiles');
const gguf=require('../../lib/studio-compute/gguf');
const {executeGGUF,localImage,inspect}=require('./containers.cjs');
const {current}=require('./gguf-mounts.cjs');
const {packet,unpack}=require('./job-format.cjs');
const {validPath}=require('./voice/mounts.cjs');

function ensure(ok){if(!ok)throw Error('Review the local GGUF binding and its exact files.');}
// A static operator profile may share the offline interpreter. Its recipe
// and exact model set remain part of this profile's approval fingerprint.
// Library registrations use their own signed owner/worker handshake.
function shared(p,b,job){
  if(!b.library&&!Object.hasOwn(b,'shared_recipe'))return;
  const gateway=require('./gateway/library.cjs');
  const locked=b.library?b:{...b,library:{recipe:b.shared_recipe}};
  const payload=gateway.input(p,locked,job);
  if(!job){
    const parsed=gateway.manifest(JSON.parse(payload));
    ensure(parsed.binding.volume_set===b.volume_set);
  }
  return payload;
}
function check(p,b,root){
  ensure(p.engine==='compatible'&&p.location==='local'&&p.max_usd===0&&p.seconds>=30&&p.seconds<=900&&
    gguf.known(p.workflow)&&p.workflow===b.workflow&&b.license_reviewed===true&&localImage(b.image)&&validPath(root)&&
    Object.keys(b).every(k=>['workflow','image','files','license_reviewed','memory_mb','volume_set','library','shared_recipe'].includes(k))&&
    !(b.library&&Object.hasOwn(b,'shared_recipe'))&&
    Number.isSafeInteger(b.memory_mb)&&b.memory_mb>=1024&&b.memory_mb<=maxModelMiB);
  const set=gguf.deployment({model:p.model.id,task:p.task,version:p.version,license:p.model.license,
    sha256:p.model.sha256},b.files);
  ensure(set.id===b.volume_set&&set.files[0].size===p.model.bytes&&
    Math.ceil(set.bytes/1024**2)+64<=b.memory_mb/2);
  shared(p,b);
  return set;
}
function configs(spec,image,memory=4096,id='llama',sharedRuntime=false){
  const {manifest}=require('./gateway/pack.cjs');
  const {profile:row,binding}=manifest(spec);
  ensure(binding.gguf?.device==='cpu'&&spec.mode==='pod'&&localImage(image)&&/^[a-z][a-z0-9_-]{0,34}$/.test(id));
  ensure(typeof sharedRuntime==='boolean'&&(!sharedRuntime||row.metadata.context_length<=32768));
  const {model,version}=row;
  const [file,...dependencies]=spec.recipe.files;
  const {worker,id:internal,...rest}=row;
  const control={engine:'cache',location:'local',model,version,max_usd:0,seconds:900};
  const assets={...file,dependencies};
  const source='https://huggingface.co/'+file.repository+'/tree/'+file.revision;
  return {profiles:[{id,...rest,bytes:file.size,source},
    {...control,id:id+'-install',task:'model-install'},{...control,id:id+'-remove',task:'model-remove'}],
    bindings:{[id]:{image,workflow:spec.workflow,license_reviewed:true,memory_mb:memory,
      files:spec.recipe.files,volume_set:binding.volume_set,
      ...(sharedRuntime?{shared_recipe:spec.recipe.template??spec.recipe.pooling}:{})},[id+'-install']:assets,[id+'-remove']:assets}};
}
function localGGUF(directory,fallback) {
  const verified=new Map();
  async function invoke(p,b,signal,job) {
    const set=check(p,b,directory);
    const payload=shared(p,b,job);
    const {exitCode,stdout}=await executeGGUF({image:b.image,directory,set,signal,seconds:p.seconds,
      input:payload??(job?JSON.stringify(job):''),
      memory:b.memory_mb,check:!job,library:payload!==undefined});
    if(exitCode!==0)throw Object.assign(Error('Model runtime failed.'),{workerCode:'GGUF_FAILED'});
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout));
  }
  return {
    async probe(p,b,signal){
      if(!gguf.known(p.workflow))return fallback.probe(p,b,signal);
      const set=check(p,b,directory);
      const state=await current(directory,set);
      const cached=verified.get(p.fingerprint);
      if(cached?.until>Date.now()&&cached?.time===state.verified_at)return inspect(b.image);
      const result=await invoke(p,b,signal);
      ensure(result.state==='ready'&&result.schema===1&&result.model===p.model.id&&result.volume_set===set.id&&
        result.task===p.task&&result.version===p.version&&result.workflow===p.workflow);
      verified.set(p.fingerprint,{until:Date.now()+600000,time:state.verified_at});
      return true;
    },
    async run(ctx) {
      if(!gguf.known(ctx.profile.workflow))return fallback.run(ctx);
      await ctx.report({stage:'loading'});
      const reply=await invoke(ctx.profile,ctx.binding,ctx.signal,packet(ctx));
      await ctx.report({stage:'checking'});
      return unpack(ctx,reply);
    }
  };
}
if(require.main===module){
  const [spec,image,memory,id,mode,...extra]=process.argv.slice(2);
  require('node:fs/promises').readFile(spec,'utf8').then(raw=>{
    ensure(!extra.length&&(mode===undefined||mode==='--shared-runtime'));
    const out=configs(JSON.parse(raw),image,memory?Number(memory):undefined,id,mode==='--shared-runtime');
    const p=out.profiles[0];
    check(profile({...p,worker:'local',binding_hash:'1'.repeat(64)}),out.bindings[p.id],'/models');
    console.log(JSON.stringify(out,null,2));
  }).catch(()=>{console.error('Choose an approved CPU GGUF spec, pinned image and sufficient memory.');process.exitCode=1;});
}
module.exports={configs,localGGUF,check};
