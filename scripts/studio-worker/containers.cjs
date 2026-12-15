'use strict';

const { randomUUID }=require('node:crypto');
const { execFile }=require('node:child_process');
const { promisify }=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const run=promisify(execFile);
const {runtimes}=require('../studio-sandbox.cjs');
const pinned=/^[a-z0-9][a-z0-9_.\/-]{0,190}@sha256:[0-9a-f]{64}$/;
// Private offline builds have an immutable config digest before they have a registry digest.
const localImage=value=>typeof value==='string'&&(pinned.test(value)||/^sha256:[a-f0-9]{64}$/.test(value));
const env={PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'};

async function inspect(image) {
  if (!localImage(image)) throw Error('An immutable worker image is required.');
  const {stdout}=await run('docker',['image','inspect','--format','{{json .Config.Volumes}}',image],{env,timeout:6000});
  if (Object.keys(JSON.parse(stdout)||{}).length) throw Error('Declared volumes are not permitted.');
  return true;
}

async function cleanup(name) {
  await run('docker',['rm','-f',name],{env,timeout:4000}).catch(()=>{});
  for(let n=0;n<8;n++){
    const {stdout}=await run('docker',['ps','-aq','--filter','name=^/'+name+'$'],{env,timeout:3000});
    if (!stdout.trim()) return;
    await delay(100);
  }
  throw Object.assign(Error('Sandbox cleanup needs review.'),{workerCode:'CLEANUP_UNCONFIRMED',uncertain:true});
}

// An operator-reviewed image reads one payload on stdin. Only the Docker CLI
// contacts the daemon. No inherited env or published ports. Generic jobs
// cannot supply mounts. Voice and GGUF jobs can read only their locked files.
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
      command:['/opt/studio/gateway.cjs',(library?'library-':'')+(check?'verify':'queue')]},mounts,{uid:process.geteuid(),tmp:size}));
}
async function launch({image,command=[],input,signal,seconds=10,maxBuffer=65536,memory=256,cpus=0.5,entrypoint},mounts,{uid=65534,tmp=32}={}) {
  signal?.throwIfAborted();
  if (!localImage(image)||!Number.isInteger(seconds)||seconds<1||seconds>3600||
      !Number.isInteger(memory)||memory<64||memory>8192||!Number.isFinite(cpus)||cpus<0.1||cpus>4||
      !Number.isSafeInteger(maxBuffer)||maxBuffer<1||maxBuffer>32*1024*1024||
      Buffer.byteLength(input)>30*1024*1024) throw Error('Invalid worker limits');
  const name='studio-'+randomUUID();
  const args=['run','--rm','--pull=never','--name',name,'--network=none','--read-only',
    '--user='+uid+':65534','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=48',
    '--memory='+memory+'m','--memory-swap='+memory+'m','--cpus='+cpus,'--ulimit=nofile=128:128',
    '--log-driver=none','--tmpfs=/tmp:rw,noexec,nosuid,nodev,size='+tmp+'m,mode=1777','--workdir=/tmp','-i',
    ...mounts,...(entrypoint?['--entrypoint='+entrypoint]:[]),image,...command];
  let child;
  try {
    const result=await new Promise((resolve,reject)=>{
      child=execFile('docker',args,{env,signal,timeout:seconds*1000,killSignal:'SIGKILL',maxBuffer,encoding:'buffer'},
        (error,stdout,stderr)=>{
          if (error && (error.killed||!Number.isInteger(error.code)||error.code===125)) reject(error);
          else resolve({stdout,stderr,exitCode:error?.code||0});
        });
      child.stdin.on('error',()=>{}); child.stdin.end(input);
    });
    return result;
  } catch(error) {
    await cleanup(name);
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
module.exports={inspect,execute,executeVoice,executeGGUF,sandbox,pinned,localImage};
