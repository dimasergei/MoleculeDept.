'use strict';

const {spawn,execFile}=require('node:child_process');
const {readFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {comfy}=require('../comfy.cjs');
const {inference}=require('../inference.cjs');
const {packet,unpack,decode}=require('../job-format.cjs');
const {hash}=require('../../../lib/studio-compute/protocol');
const {profile,digest}=require('../../../lib/studio-compute/profiles');
const {gateway,context,execute,receive,contract}=require('./server.cjs');

// Only fixed executables from the pinned image. No account credentials,
// callback token, proxy settings or model-generated arguments in child env.
function environment() {
  const result={
    PATH:'/usr/local/bin:/opt/conda/bin:/usr/bin:/bin',
    HOME:tmpdir(),LANG:'C.UTF-8',TMPDIR:tmpdir(),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',
    HF_DATASETS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',DO_NOT_TRACK:'1',OPENBLAS_NUM_THREADS:'1',
    OMP_NUM_THREADS:'2',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'
  };
  for(const key of ['CUDA_VISIBLE_DEVICES','NVIDIA_VISIBLE_DEVICES','NVIDIA_DRIVER_CAPABILITIES','LD_LIBRARY_PATH']) {
    if(process.env[key])result[key]=process.env[key];
  }
  return result;
}
function local(command,argv,input,signal) {
  return new Promise((resolve,reject)=>{
    const child=execFile(command,argv,{signal,env:environment(),cwd:tmpdir(),maxBuffer:30*1024*1024,killSignal:'SIGKILL'},
      (error,out)=>{
        if(!error)try{return resolve(JSON.parse(out));}catch{ /* Invalid job protocol. */ }
        reject(Error('Model adapter failed.'));
      });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(input));
  });
}
const audio=(input,signal)=>local('python',['-IB','/opt/studio/audio.py'],input,signal);
const decoder={
  video(_image,data,signal) {
    return audio({schema:1,action:'verify-video',attachment:{mime:'video/mp4',sha256:hash(data),
      base64:data.toString('base64')}},signal);
  },
  async wav(_image,data,signal) {
    const {artifact}=await audio({schema:1,action:'decode-flac',attachment:{mime:'audio/flac',sha256:hash(data),
      base64:data.toString('base64')}},signal);
    const result=decode(artifact?.base64);
    if(artifact.mime!=='audio/wav'||artifact.sha256!==hash(result))throw Error('Invalid audio.');
    return result;
  }
};

function singleProcess(invoke) {
  return {
    async probe(p,b,signal) {
      const fields=contract(p,b);
      const reply=await invoke({...fields,action:'describe'},signal);
      return reply?.state==='ready'&&Object.keys(fields).every(key=>reply[key]===fields[key]);
    },
    async run(ctx) {
      return unpack(ctx,await invoke(packet(ctx),ctx.signal));
    }
  };
}

function runtime(manifest) {
  const b={...manifest.binding};
  // The queue handler owns a separate process group for the whole job.
  const detached=process.env.STUDIO_QUEUE_CHILD!=='1';
  const p=profile({...manifest.profile,binding_hash:digest(b)});
  if(!p.model.license||!b.license_reviewed||p.location!=='local'||p.max_usd!==0)throw Error('Unreviewed engine.');
  let engine,program,args=[],child,exited=false,plan;
  const llama=require('./llama.cjs');
  if(p.engine==='comfy') {
    engine=comfy({decoder});
    program='python';
    args=['-Bs','/opt/comfy/main.py','--listen','127.0.0.1','--port','8189',
      '--base-directory',join(tmpdir(),'studio'),'--models-directory',b.model_directory,'--database-url','sqlite:///:memory:',
      '--disable-assets','--disable-metadata','--disable-auto-launch','--disable-all-custom-nodes','--offline','--cache-none',
      ...(manifest.cpu?['--cpu']:[])];
  } else if(['compatible','ollama'].includes(p.engine)) {
    engine=inference({env:{}});
    program=b.gguf?'/opt/llama/llama-server':'/opt/studio/serve-model';
  } else if(p.engine==='audio')engine=singleProcess(audio);
  else if(p.engine==='container'&&p.model.id===require('../../../lib/studio-compute/tables').model)
    engine=singleProcess((job,signal)=>local('python',['-IB','/opt/studio/tabular.py',String(b.devices)],job,signal));
  else if(p.engine==='container')engine=singleProcess((job,signal)=>local('/opt/studio/job',[],job,signal));
  else throw Error('Unsupported runtime.');
  return {
    profile:p,binding:b,manifestHash:digest(manifest),
    engine:{
      async probe(profile,binding,signal) {
        const set=await require('./volume.cjs').mounted(profile,binding);
        if(!program)return engine.probe(profile,binding,signal);
        if(child||binding.origin!=='http://127.0.0.1:8189')throw Error('Invalid runtime.');
        const env=environment();
        if(p.engine==='ollama')env.OLLAMA_NO_CLOUD='1';
        const placement=llama.placement();
        if(p.engine==='comfy'&&binding.model_directory==='/runpod-volume/models'){
          plan=await require('./volume.cjs').comfyModels(profile,binding,signal);
          binding.model_directory=plan.directory;
          args[args.indexOf('--models-directory')+1]=plan.directory;
        }else if(binding.gguf){
          plan=await llama.launch(profile,binding,set,signal);
          args=plan.argv;
          env.LD_LIBRARY_PATH=['/opt/llama',env.LD_LIBRARY_PATH].filter(Boolean).join(':');
          signal.throwIfAborted();
        }
        child=spawn(program,args,{cwd:tmpdir(),env,stdio:plan?.gpu?['ignore','ignore','pipe']:'ignore',detached});
        if(plan?.gpu)child.stderr.on('data',placement.observe);
        child.on('error',()=>{exited=true;});
        child.on('exit',()=>{exited=true;});
        for(;;) {
          signal.throwIfAborted();
          if(exited)throw Error('Runtime stopped.');
          try {
            const path=p.engine==='comfy'?'/system_stats':p.engine==='ollama'?'/api/status':'/v1/models';
            const response=await fetch(binding.origin+path,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(2500)])});
            await response.body?.cancel();
            if(response.ok)break;
          }catch { /* The isolated server is starting. */ }
          await delay(500,undefined,{signal});
        }
        if(binding.gguf){
          if(plan.gpu&&!placement.ready())throw Error('GPU model placement was not verified.');
          await llama.exercise(profile,binding,signal);
        }
        return engine.probe(profile,binding,signal);
      },
      run:ctx=>engine.run(ctx)
    },
    stop() {
      if(child?.pid&&!exited)try{process.kill(detached?-child.pid:child.pid,'SIGKILL');}catch { /* PID has exited. */ }
      if(plan)plan.clear().catch(()=>{process.exitCode=1;});
    }
  };
}

function creativeManifest(packet){
  const {spec,job,manifest_sha256}=packet;
  if(spec?.mode!=='offline'||spec.stack!=='cpu'||spec.profile?.engine!=='comfy'||
    Object.keys(packet).some(key=>!['spec','job','manifest_sha256'].includes(key)))throw Error('Invalid creative task.');
  const value=require('./manifest.cjs').manifest(spec);
  if(!value.binding||value.binding.origin!=='http://127.0.0.1:8189'||value.binding.model_directory!=='/runpod-volume/models'||
    value.profile.engine!=='comfy'||digest(value)!==manifest_sha256||job&&job.manifest_sha256!==manifest_sha256)
    throw Error('Creative task changed.');
  return value;
}

async function main() {
  const marker=JSON.parse(await readFile('/opt/studio/manifest.json','utf8'));
  const mode=process.argv[2];
  const library=marker.library===true,creative=marker.creative===true;
  if(creative!==['comfy-queue','comfy-verify'].includes(mode))throw Error('Wrong creative runtime.');
  if(library&&mode==='library-check'){
    process.stdout.write(JSON.stringify({schema:1,engine:'gguf-library-v1',device:'cpu'}));
    return;
  }
  if(library!==['library-queue','library-verify'].includes(mode))throw Error('Wrong execution mode.');
  const packet=library||creative?await receive(process.stdin):null;
  const manifest=creative?creativeManifest(packet):library?require('./library.cjs').manifest(packet):marker;
  const service=runtime(manifest);
  if(((mode==='verify'||mode==='library-verify')&&service.binding.gguf||mode==='comfy-verify')&&manifest.cpu){
    try{
      const {profile:p,binding:b,engine}=service;
      const evidence=await engine.probe(p,b,AbortSignal.timeout(Math.min(creative?300:120,p.seconds)*1000));
      if(!evidence)throw Error('Unavailable.');
      process.stdout.write(JSON.stringify({...contract(p,b),state:'ready',...(creative?{manifest_sha256:service.manifestHash,evidence}:{})}));
    }finally{service.stop();}
    return;
  }
  if(mode==='queue'||mode==='library-queue'||mode==='comfy-queue') {
    const abort=new AbortController();
    for (const name of ['SIGTERM','SIGINT'])process.once(name,()=>abort.abort());
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(service.profile.seconds*1000)]);
    try {
      const ctx=context(service.profile,service.binding,library||creative?packet.job:await receive(process.stdin),service.manifestHash);
      if(!await service.engine.probe(service.profile,service.binding,signal))throw Error('Model unavailable.');
      const result=await execute(service.engine,ctx,signal,async()=>{});
      process.stdout.write(JSON.stringify(result));
    } finally {service.stop();}
    return;
  }
  const api=gateway({...service,env:process.env,onClose:()=>{
    service.stop();
    setTimeout(()=>process.exit(0),1000).unref();
  }});
  for(const name of ['SIGINT','SIGTERM'])process.once(name,api.stop);
  api.server.listen(8188,'0.0.0.0');
  try{await api.prepare();}
  catch {api.stop();throw Error('Startup failed.');}
}
if(require.main===module)main().catch(()=>{
  console.error('Studio gateway stopped. Check the pinned image, input and runtime.');
  process.exitCode=1;
});
module.exports={runtime,environment,singleProcess,creativeManifest};
