'use strict';

// docker create can silently ignore resource flags on an undelegated
// rootless daemon. Query the daemon that will launch the jobs. Never read
// registry settings, host paths, proxy URLs or the Docker client config.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const fields=['OSType','MemTotal','CgroupDriver','CgroupVersion','MemoryLimit','SwapLimit','CPUCfsPeriod','CPUCfsQuota','PidsLimit','SecurityOptions'];
const format='{'+fields.map(k=>'"'+k+'":{{json .'+k+'}}').join(',')+'}';
const invalid=()=>Object.assign(Error('Docker cannot verify Studio resource isolation.'),{workerCode:'ISOLATION_UNAVAILABLE'});
function evaluate(info){
  const supported={
    linux:info?.OSType==='linux',
    cgroups:['cgroupfs','systemd'].includes(info?.CgroupDriver)&&['1','2'].includes(info?.CgroupVersion),
    memory:info?.MemoryLimit===true,swap:info?.SwapLimit===true,
    cpu:info?.CPUCfsPeriod===true&&info?.CPUCfsQuota===true,
    pids:info?.PidsLimit===true,
    seccomp:Array.isArray(info?.SecurityOptions)&&info.SecurityOptions.some(value=>
      typeof value==='string'&&/^name=seccomp(?:,|$)/.test(value)&&!value.includes('unconfined'))
  };
  const memory_mib=Number.isSafeInteger(info?.MemTotal)&&info.MemTotal>0?Math.floor(info.MemTotal/1024**2):0;
  return {ready:Object.values(supported).every(Boolean),supported,memory_mib};
}
async function inspect(signal){
  const {stdout}=await run('docker',['info','--format',format],{signal,timeout:8000,maxBuffer:16384,
    env:{PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'}});
  return evaluate(JSON.parse(stdout));
}
function required(config){
  return !!config.model_library||config.profiles.some(p=>{
    const b=config.bindings?.[p.id];
    return ['sandbox','extension','container','voice','audio'].includes(p.engine)||b?.media_image!=null||
      (p.engine==='comfy'&&b?.isolated===true)||(p.engine==='compatible'&&require('../../lib/studio-compute/gguf').known(b?.workflow));
  });
}
function guard(config,probe=inspect) {
  if(!required(config))return async()=>{};
  // Large local models need a dedicated host with room for every approved
  // slot plus the daemon and launcher. MemTotal is a capacity check. The
  // private job cgroup still sets the actual hard limit with no extra swap.
  const slots=config.parallel??1;
  const allocation=Math.max(config.model_library?.memory_mb||0,...config.profiles.map(p=>{
    const b=config.bindings?.[p.id];
    return p.engine==='compatible'&&require('../../lib/studio-compute/gguf').known(b?.workflow)||
      p.engine==='comfy'&&b?.isolated?b.memory_mb||0:0;
  }));
  let expires=0;
  return async(signal,force=false)=>{
    signal?.throwIfAborted();
    if(force||Date.now()>=expires){
      expires=0;
      let result;
      try{result=await probe(signal);}catch{throw invalid();}
      if(!result?.ready)throw invalid();
      if(allocation>8192&&(!Number.isSafeInteger(result.memory_mib)||result.memory_mib<allocation*slots+1024))
        throw Object.assign(Error('Insufficient host capacity for the reviewed model limits.'),{workerCode:'HOST_CAPACITY'});
      expires=Date.now()+15000;
    }
  };
}
// A fixed BusyBox guest reads its own kernel view. No host paths, image
// environment, daemon metadata, service names or raw stderr are returned.
const guest=[
  'test "$(id -u)" = 65534',
  'test ! -e /var/run/docker.sock',
  'test "$(ls /sys/class/net)" = lo',
  'grep -Eq "^NoNewPrivs:[[:space:]]+1$" /proc/self/status',
  'grep -Eq "^Seccomp:[[:space:]]+2$" /proc/self/status',
  'grep -Eq "^CapEff:[[:space:]]+0+$" /proc/self/status',
  'grep -Eq "^[^ ]+ / [^ ]+ ro(,| )" /proc/mounts',
  'test "$(ulimit -n)" = 128',
  'cd /sys/fs/cgroup',
  'if test -f cgroup.controllers; then',
  '  cat memory.max memory.swap.max pids.max cpu.max',
  'else',
  '  cat memory/memory.limit_in_bytes',
  '  echo $(( $(cat memory/memory.memsw.limit_in_bytes) - $(cat memory/memory.limit_in_bytes) ))',
  '  cat pids/pids.max',
  '  cat cpu/cpu.cfs_quota_us cpu/cpu.cfs_period_us',
  'fi'
].join('\n');
function evidence(result){
  const fields=result.stdout.toString().trim().split(/\s+/);
  if(result.exitCode!==0||fields.length!==5||fields.some(v=>!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v))))throw invalid();
  const [memory_bytes,swap_bytes,pids,quota,period]=fields.map(Number);
  if(memory_bytes!==128*1024**2||swap_bytes!==0||pids!==48||period<1||quota*2!==period)throw invalid();
  return {memory_bytes,swap_bytes,pids,cpu:quota/period,uid:65534,network:'loopback',root:'read_only',
    no_new_privileges:true,seccomp:true,capabilities:'none',max_open_files:128};
}
async function exercise(image=require('../studio-sandbox.cjs').runtimes.get('python')[0]){
  const {inspect,execute}=require('./containers.cjs');
  await inspect(image);
  const result=await execute({image,input:'',entrypoint:'/bin/busybox',command:['sh','-ec',guest],
    memory:128,cpus:0.5,seconds:90});
  return evidence(result);
}
async function doctor([mode,image,...extra]=process.argv.slice(2)) {
  if(extra.length||mode!==undefined&&mode!=='--exercise')throw invalid();
  const report=await inspect();
  if(report.ready&&mode){
    try{report.job=await exercise(image);}
    catch{report.ready=false;report.job=null;}
  }
  console.log(JSON.stringify(report));
  if(!report.ready)process.exitCode=1;
}
if(require.main===module)doctor().catch(()=>{
  console.error('Could not inspect the Docker isolation settings.');
  process.exitCode=1;
});
module.exports={evaluate,inspect,guard,required,evidence,exercise};
