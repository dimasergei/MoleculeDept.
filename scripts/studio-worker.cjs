'use strict';

// Runs on the operator's dedicated machine. No database, admin or app keys.
const fs=require('node:fs/promises');
const {profile,digest,ID}=require('../lib/studio-compute/profiles');
const {createWorker}=require('./studio-worker/runner.cjs');
const {inference}=require('./studio-worker/inference.cjs');
const {runpod}=require('./studio-worker/runpod.cjs');
const {extensions,reviewed}=require('./studio-worker/extensions.cjs');
const {comfy}=require('./studio-worker/comfy.cjs');
const {adapter}=require('./studio-worker/adapter.cjs');
const {sandbox}=require('./studio-worker/containers.cjs');
const {library,inventory}=require('./studio-worker/library.cjs');
const {origin,client}=require('./studio-worker/client.cjs');

function configure(config) {
  if (!config || typeof config.worker!=='string'||!ID.test(config.worker)||
      !Array.isArray(config.profiles)||(!config.profiles.length&&!config.model_library)||config.profiles.length>80) throw Error('Check worker profiles.');
  origin(config.server);
  if (config.storage_origin) origin(config.storage_origin);
  if(config.model_library){
    const policy=require('../lib/studio-compute/library-policy').policy(config.model_library);
    if(policy.worker!==config.worker||config.profiles.length+policy.slots*3>80||
      (config.parallel??1)!==1||!require('./studio-worker/voice/mounts.cjs').validPath(config.model_directory))
      throw Error('Review the single-slot worker and private model directory.');
  }
  const seen=new Set();
  const profiles=config.profiles.map(row=>{
    // The public allowlist is deliberately separate from local bindings, secrets and paths.
    const {id,engine,location,task,max_usd,seconds,version,model,title,estimate_usd,account,license,
      sha256,bytes,source,metadata={}}=row;
    const {family,parameters,architecture,quantization,context_length,max_output,hardware={},structured_output}=metadata;
    const {required_vram_mb,recommended_vram_mb,compatible}=hardware;
    const projected={id,worker:config.worker,engine,location,task,max_usd,seconds,version,model,title,estimate_usd,
      account,license,sha256,bytes,source,metadata:{family,parameters,architecture,quantization,context_length,
        max_output,structured_output,hardware:{required_vram_mb,recommended_vram_mb,compatible}}};
    if (engine!=='sandbox') {
      if (!Object.hasOwn(config.bindings||{},id)||!config.bindings[id]||typeof config.bindings[id]!=='object')
        throw Error('Missing binding.');
      const binding=config.bindings[id];
      if(engine==='comfy'&&Object.hasOwn(binding,'registry')||
          engine==='compatible'&&(Object.hasOwn(binding,'library')||config.model_library&&Object.hasOwn(binding,'shared_recipe')))
        throw Error('Configure a model library separately.');
      if((['comfy','audio','container','runpod'].includes(engine)||engine==='compatible'&&require('../lib/studio-compute/gguf').known(binding.workflow))&&ID.test(binding.workflow||'')) {
        projected.workflow=binding.workflow;
        if(engine==='comfy'||engine==='runpod'){
          const settings=engine==='runpod'?binding.image_size:binding.isolated?binding.spec?.recipe:binding;
          Object.assign(projected,require('../lib/studio-compute/image-size').fields(binding.workflow,settings));
        }
        if(['comfy','runpod'].includes(engine)&&binding.workflow==='interpolate-v2')
          projected.frame_multiplier=(binding.isolated?binding.spec?.recipe?.multiplier:binding.multiplier)??2;
        if(engine==='comfy'){
          if(task==='lora-to-image')require('./studio-worker/trained.cjs').binding(config,binding);
          const main=binding.assets?.checkpoint||binding.assets?.unet||binding.assets?.matte||
            binding.assets?.upscale||binding.assets?.interpolation;
          if(main) {
            if((sha256&&sha256!==main.sha256)||(bytes&&bytes!==main.size))throw Error('Model identity mismatch.');
            Object.assign(projected,{sha256:main.sha256,bytes:main.size,source:main.source});
          }
        }
      }
      if(['comfy','compatible','runpod'].includes(engine)&&binding.volume_set!=null)
        projected.model_set=binding.volume_set;
      if(engine==='runpod'&&binding.volume_guard!==undefined){
        if(!require('./studio-worker/storage/guard.cjs').matches(projected,binding))throw Error('Check the volume receipt.');
        projected.inventory_verified_at=binding.volume_guard.verified_at;
      }
      if(engine==='cache') {
        const weights=require('../lib/studio-compute/weights');
        projected.files=weights.reviewed(binding);
        const first=projected.files[0];
        for(const [field,value] of Object.entries({sha256:first.sha256,bytes:first.size,license:first.license,
          source:'https://huggingface.co/'+first.repository+'/tree/'+first.revision})) {
          if(projected[field]!=null&&projected[field]!==value)throw Error('Model identity mismatch.');
          projected[field]=value;
        }
      }
      if(engine==='extension') {
        if(!reviewed(binding))throw Error('Review the approved package names.');
        projected.packages=binding.packages;
      }
      projected.binding_hash=digest(binding);
      if(engine==='voice') {
        require('./studio-worker/voice/index.cjs').check(binding);
        Object.assign(projected,require('../lib/studio-compute/voice').project(projected,binding));
      }
    }
    if (seen.has(id)||row.worker&&row.worker!==config.worker) throw Error('Check profile identifiers.');
    seen.add(id);
    require('../lib/studio-compute/tables').profile(projected);
    const verified=profile(projected);
    if(engine==='compatible'&&!require('../lib/studio-compute/gguf').known(verified.workflow)){
      const binding=config.bindings[id];
      if(binding.verified_task!==verified.task||binding.self_hosted!==true||binding.no_provider_charge!==true||
        binding.license_reviewed!==true||binding.test_sha256!==require('./studio-worker/self-hosted.cjs').proof(
          verified,binding,binding.observed))throw Error('Re-check the approved inference server and compatibility test.');
    }
    if(engine==='comfy'&&config.bindings[id].isolated!==undefined)
      require('./studio-worker/local-comfy.cjs').check(verified,config.bindings[id],config.model_directory);
    if(engine==='compatible'&&require('../lib/studio-compute/gguf').known(verified.workflow))
      require('./studio-worker/local-gguf.cjs').check(verified,config.bindings[id],config.model_directory);
    return projected;
  });
  return {...config,profiles};
}

function build(config,options={}) {
  const local=inference({fetchImpl:options.inferenceFetch,env:options.env});
  const engines={sandbox,voice:require('./studio-worker/voice/index.cjs').voice,extension:extensions(config.model_directory,options.extensionFetch),comfy:require('./studio-worker/local-comfy.cjs').localComfy(config.model_directory,comfy(options.comfyOptions)),container:adapter,audio:adapter,ollama:local,compatible:require('./studio-worker/local-gguf.cjs').localGGUF(config.model_directory,local),cache:library(config.model_directory,options.modelFetch),...options.engines};
  const health=config.model_directory?async(extra=[])=>{
    const state=await inventory(config.model_directory);
    const profiles=[...config.profiles.filter(p=>p.engine==='cache').map(profile),...extra.filter(p=>p.engine==='cache')];
    const ids=new Set(profiles.map(p=>p.weights.id));
    const wanted=new Set(profiles.flatMap(p=>p.weights.files.map(f=>f.sha256)));
    return {storage_bytes:state.storage_bytes,available_bytes:state.available_bytes,packages:state.packages,
      ...(ids.size?{weights:state.installed.filter(f=>wanted.has(f.sha256)).map(f=>f.sha256),
        sets:state.sets.filter(row=>ids.has(row.id)).map(({id,verified_at,current})=>({id,verified_at,current}))}:{})};
  }:undefined;
  if (config.profiles.some(p=>p.engine==='runpod')&&!engines.runpod) engines.runpod=runpod(config,{
    secret:options.secret,env:options.env,fetchImpl:options.runpodFetch,telemetry:options.telemetry,...options.runpodOptions});
  const reconcile=engines.runpod?.reconcile?()=>engines.runpod.reconcile(
    client(config,options.secret,options.fetchImpl).request,options.signal):null;
  return {...createWorker(config,{health,...options,engines}),recover:engines.runpod?.recover,reconcile};
}

async function main([mode,file],env=process.env) {
  if (!file||!['profiles','libraries','check','once','serve','recover','reconcile','watch','workflows'].includes(mode)) throw Error('Expected profiles, libraries, check, once, serve, recover, reconcile, watch or workflows and a config path.');
  const config=configure(JSON.parse(await fs.readFile(file,'utf8')));
  if (mode==='profiles') return console.log(JSON.stringify(config.profiles));
  if(mode==='libraries')return console.log(JSON.stringify(config.model_library?[config.model_library]:[]));
  if(mode==='workflows') {
    await require('./studio-worker/isolation.cjs').guard(config)();
    const engine=comfy(),offline=require('./studio-worker/local-comfy.cjs').localComfy(config.model_directory,engine);
    const list=[];
    for (const raw of config.profiles.filter(row=>row.engine==='comfy')) {
      const p=profile(raw),b=config.bindings[p.id],signal=AbortSignal.timeout(300000);
      if(b.isolated){
        const evidence=await offline.probe(p,b,signal).catch(()=>null);
        list.push({id:p.id,isolated:true,installed:evidence?.dependencies??null,evidence});
        continue;
      }
      const installed=await engine.discover(b,signal);
      const evidence=await engine.probe(p,b,signal).catch(()=>null);
      list.push({id:p.id,installed,evidence});
    }
    return console.log(JSON.stringify({templates:require('./studio-worker/creative.cjs').templates,profiles:list}));
  }
  const control=new AbortController();
  for (const name of ['SIGINT','SIGTERM']) process.once(name,()=>control.abort());
  const telemetry=({id,profile,state,code,status})=>console.error(JSON.stringify({time:new Date().toISOString(),id,profile,state,code,status}));
  const worker=build(config,{signal:control.signal,secret:env.STUDIO_COMPUTE_SECRET,telemetry,env});
  if (mode==='check') {
    const ready=Object.keys(await worker.probe(true));
    const library=await worker.libraryCheck?.(control.signal);
    console.log(JSON.stringify({ready,configured:config.profiles.length,...(library?{library}:{} )}));
    if (ready.length!==config.profiles.length) process.exitCode=1;
    return;
  }
  if (mode==='reconcile') {
    const result=await worker.reconcile();
    console.log(JSON.stringify(result));
    if(result.review)process.exitCode=1;
    return;
  }
  if (mode==='recover'||mode==='watch') {
    let nextBill=0;
    if(!worker.recover) throw Error('No RunPod journal.');
    do {
      try {
        const result=await worker.recover();
        if(mode==='watch'&&Date.now()>=nextBill) {
          nextBill=Date.now()+300000;
          await worker.reconcile();
        }
        if(mode==='recover') {
          console.log(JSON.stringify(result));
          if(result.review)process.exitCode=1;
          return;
        }
      } catch {
        if(mode==='recover')throw Error('Recovery stopped.');
        telemetry({state:'review_required',code:'JOURNAL_ERROR'});
      }
      await require('node:timers/promises').setTimeout(10000,null,{signal:control.signal}).catch(()=>{});
    }while(!control.signal.aborted);
    return;
  }
  if(worker.recover)await worker.recover();
  if (mode==='once') {
    const job=await worker.poll();
    console.log(JSON.stringify({state:job?.state||'idle'}));
    if (job&&job.state!=='completed') process.exitCode=1;
    return;
  }
  return worker.work();
}
if (require.main===module) main(process.argv.slice(2)).catch(error=>{
  console.error(error.workerCode==='HOST_CAPACITY'?
    'Check Docker memory capacity for every model slot and allow at least 1024 MiB for the host.':
    error.workerCode==='ISOLATION_UNAVAILABLE'?
    'Docker must enforce memory, swap, CPU and process limits with seccomp. Run node scripts/studio-worker/isolation.cjs.':
    'Worker unavailable. Verify configuration, credentials, runtimes and connectivity.');
  process.exitCode=1;
});
module.exports={configure,build};
