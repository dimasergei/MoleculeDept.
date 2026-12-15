'use strict';
const {maxModelMiB}=require('../../lib/studio-compute/weights');

const { randomUUID }=require('node:crypto');
const { execFile }=require('node:child_process');
const { promisify }=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const run=promisify(execFile);
const {runtimes}=require('../studio-sandbox.cjs');
const {pinned,localImage}=require('./image-id.cjs');
const env={PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'};

async function inspect(image) {
  if (!localImage(image)) throw Error('An immutable worker image is required.');
  const {stdout}=await run('docker',['image','inspect','--format','{{json .Config.Volumes}}',image],{env,timeout:6000});
  if (Object.keys(JSON.parse(stdout)||{}).length) throw Error('Declared volumes are not permitted.');
  return true;
}

const unknown=()=>Object.assign(Error('Sandbox cleanup needs review.'),{workerCode:'CLEANUP_UNCONFIRMED',uncertain:true});
async function cleanup(name,created,normal=false) {
  // When the create reply was lost, an empty list alone cannot rule
  // out a still-pending create. Never turn that into a clean cancellation.
  let acknowledged=created;
  const deadline=Date.now()+30000;
  for(let n=0;n<24&&Date.now()<deadline;n++){
    if((!normal||n>=8)&&n%4===0){
      try{
        const removed=await run('docker',['rm','-f',name],{env,timeout:15000});
        if(removed.stdout.trim()===name)acknowledged=true;
      }catch { /* --rm can race removal of this exact job. */ }
    }
    const status=await run('docker',['ps','-aq','--filter','name=^/'+name+'$'],{env,timeout:3000}).catch(()=>null);
    if(status&&!status.stdout.trim()){
      if(acknowledged)return;
      if(n>=5)break;
    }
    await delay(Math.min(150*(n+1),800));
  }
  throw unknown();
}

// An operator-reviewed image reads one payload on stdin. Only the Docker CLI
// contacts the daemon. No inherited env or published ports. Generic jobs
// cannot supply mounts. Model runtimes may read only their locked files.
const execute=options=>launch(options,[]);
async function executeVoice({image,input,signal,seconds,directory}) {
  await inspect(image);
  const mounts=await require('./voice/mounts.cjs').mounts(directory,signal);
  return launch({image,input,signal,seconds,cpus:2,memory:6144,maxBuffer:2*1024*1024},mounts);
}
async function executeGGUF({image,input,signal,seconds,directory,set,memory,check=false,library=false}) {
  await inspect(image);
  const size=Math.ceil(set.bytes/1024**2)+64;
  if(size>memory/2)throw Error('Insufficient memory for isolated GGUF inference.');
  return require('./gguf-mounts.cjs').withFiles(directory,set,signal,mounts=>
    launch({image,input,signal,seconds,cpus:2,memory,maxBuffer:2*1024*1024,entrypoint:'/usr/local/bin/node',
      command:['/opt/studio/gateway.cjs',(library?'library-':'')+(check?'verify':'queue')]},mounts,{uid:process.geteuid(),tmp:size,lockedModel:true}));
}
async function executeCreative({image,input,signal,seconds,directory,set,memory,check=false}){
  await inspect(image);
  if(!Number.isSafeInteger(memory)||memory<2048||memory>(set?maxModelMiB:8192)||
      !Number.isSafeInteger(seconds)||seconds<60||seconds>3600||typeof check!=='boolean')
    throw Error('Invalid creative container limits.');
  const tmp=Math.ceil((set?.bytes||0)/1024**2)+512;
  if(tmp>memory/2)throw Error('Insufficient memory for the private model snapshot.');
  const invoke=mounts=>launch({image,input,signal,seconds,cpus:2,memory,maxBuffer:30*1024*1024,
    entrypoint:'/usr/local/bin/node',command:['/opt/studio/gateway.cjs',check?'comfy-verify':'comfy-queue']},
    mounts,{uid:set?process.geteuid():65534,tmp,lockedModel:!!set});
  if(!set)return invoke([]);
  return require('./gguf-mounts.cjs').withCreativeFiles(directory,set,signal,invoke);
}
async function launch({image,command=[],input,signal,seconds=10,maxBuffer=65536,memory=256,cpus=0.5,entrypoint},mounts,{uid=65534,tmp=32,lockedModel=false}={}) {
  signal?.throwIfAborted();
  if (!localImage(image)||!Number.isInteger(seconds)||seconds<1||seconds>3600||
      !Number.isInteger(memory)||memory<64||memory>(lockedModel?maxModelMiB:8192)||!Number.isFinite(cpus)||cpus<0.1||cpus>4||
      !Number.isSafeInteger(maxBuffer)||maxBuffer<1||maxBuffer>32*1024*1024||
      Buffer.byteLength(input)>30*1024*1024) throw Error('Invalid worker limits');
  const name='studio-'+randomUUID();
  const args=['create','--rm','--pull=never','--name',name,'--network=none','--cgroupns=private','--read-only',
    '--user='+uid+':65534','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=48',
    '--memory='+memory+'m','--memory-swap='+memory+'m','--cpus='+cpus,'--ulimit=nofile=128:128',
    '--log-driver=none','--tmpfs=/tmp:rw,noexec,nosuid,nodev,size='+tmp+'m,mode=1777','--workdir=/tmp','-i',
    ...mounts,...(entrypoint?['--entrypoint='+entrypoint]:[]),image,...command];
  const deadline=Date.now()+seconds*1000;
  let created=false;
  try {
    // Killing a "docker run" client while the daemon copies a large image
    // can leave an invisible pending container. Wait for the bounded create
    // acknowledgement, then recheck the signal before sending any job data.
    const receipt=await run('docker',args,{env,timeout:120000,killSignal:'SIGKILL',maxBuffer:65536});
    const id=receipt.stdout.trim();
    if(!/^[a-f0-9]{64}$/.test(id))throw Error('Missing create receipt.');
    created=true;
    signal?.throwIfAborted();
    const remaining=deadline-Date.now();
    if(remaining<=0)throw Error('Container creation exceeded job limit.');
    const result=await new Promise((resolve,reject)=>{
      const child=execFile('docker',['start','--attach','--interactive',id],
        {env,signal,timeout:remaining,killSignal:'SIGKILL',maxBuffer,encoding:'buffer'},
        (error,stdout,stderr)=>{
          if (error && (error.killed||!Number.isInteger(error.code)||error.code===125)) reject(error);
          else resolve({stdout,stderr,exitCode:error?.code||0});
        });
      child.stdin.on('error',()=>{}); child.stdin.end(input);
    });
    signal?.throwIfAborted();
    // The client can exit before Docker removes a large writable layer.
    // Confirm removal before releasing private mounts or reporting success.
    await cleanup(name,true,result.exitCode===0);
    return result;
  } catch(error) {
    if(error.uncertain)throw error;
    await cleanup(name,created||!!(Number.isInteger(error.code)&&!error.killed));
    throw Object.assign(Error('Container stopped or exceeded limits.'),{workerCode:'CONTAINER_STOPPED'});
  }
}
function sandboxProfile(profile) {
  const [image,...command]=runtimes.get(profile.task);
  return {image,entrypoint:'/bin/busybox',command:['timeout','-s','KILL','10',...command]};
}
const sandbox={
  probe:p=>inspect(sandboxProfile(p).image),
  async run({profile,args,signal}) {
    const {stdout,stderr,exitCode}=await execute({...sandboxProfile(profile),input:args.text,signal,seconds:14});
    const text=Buffer.concat([stdout,stderr]).subarray(0,16000).toString('utf8').replaceAll('\0','');
    return {state:exitCode===0?'completed':'failed',...(exitCode===0?{}:{code:'NONZERO_EXIT'}),
      text:text||'Process exited with status '+exitCode+'.',metrics:{exit_code:exitCode}};
  }
};
module.exports={inspect,execute,executeVoice,executeGGUF,executeCreative,sandbox,pinned,localImage};
