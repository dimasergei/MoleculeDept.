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
      !Array.isArray(config.profiles)||!config.profiles.length||config.profiles.length>80) throw Error('Check worker profiles.');
  origin(config.server);
  if (config.storage_origin) origin(config.storage_origin);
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
      if(['comfy','audio','container','runpod'].includes(engine)&&ID.test(binding.workflow||'')) {
        projected.workflow=binding.workflow;
        if(engine==='comfy'){
          const main=binding.assets?.checkpoint||binding.assets?.unet||binding.assets?.matte||
            binding.assets?.upscale||binding.assets?.interpolation;
          if(main) {
            if((sha256&&sha256!==main.sha256)||(bytes&&bytes!==main.size))throw Error('Model identity mismatch.');
            Object.assign(projected,{sha256:main.sha256,bytes:main.size,source:main.source});
          }
        }
      }
      if(engine==='extension') {
        if(!reviewed(binding))throw Error('Review the approved package names.');
        projected.packages=binding.packages;
      }
      projected.binding_hash=digest(binding);
    }
    if (seen.has(id)||row.worker&&row.worker!==config.worker) throw Error('Check profile identifiers.');
    seen.add(id);
    profile(projected);
    return projected;
  });
  return {...config,profiles};
}

function build(config,options={}) {
  const local=inference({fetchImpl:options.inferenceFetch,env:options.env});
  const engines={sandbox,extension:extensions(config.model_directory,options.extensionFetch),comfy:comfy(options.comfyOptions),container:adapter,audio:adapter,ollama:local,compatible:local,cache:library(config.model_directory),...options.engines};
  const health=config.model_directory?()=>inventory(config.model_directory):undefined;
  if (config.profiles.some(p=>p.engine==='runpod')&&!engines.runpod) engines.runpod=runpod(config,{
    secret:options.secret,env:options.env,fetchImpl:options.runpodFetch,telemetry:options.telemetry,...options.runpodOptions});
  const reconcile=engines.runpod?.reconcile?()=>engines.runpod.reconcile(
    client(config,options.secret,options.fetchImpl).request,options.signal):null;
  return {...createWorker(config,{health,...options,engines}),recover:engines.runpod?.recover,reconcile};
}

async function main([mode,file],env=process.env) {
  if (!file||!['profiles','check','once','serve','recover','reconcile','watch','workflows'].includes(mode)) throw Error('Expected profiles, check, once, serve, recover, reconcile, watch or workflows and a config path.');
  const config=configure(JSON.parse(await fs.readFile(file,'utf8')));
  if (mode==='profiles') return console.log(JSON.stringify(config.profiles));
  if(mode==='workflows') {
    const engine=comfy();
    const list=[];
    for (const raw of config.profiles.filter(row=>row.engine==='comfy')) {
      const p=profile(raw),b=config.bindings[p.id],signal=AbortSignal.timeout(300000);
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
    console.log(JSON.stringify({ready,configured:config.profiles.length}));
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
if (require.main===module) main(process.argv.slice(2)).catch(()=>{
  console.error('Worker unavailable. Verify configuration, credentials, runtimes and connectivity.');
  process.exitCode=1;
});
module.exports={configure,build};
