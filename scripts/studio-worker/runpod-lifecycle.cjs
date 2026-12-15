'use strict';

const {slug,failure,supportsCuda}=require('../../lib/studio-compute/runpod-api');
const {micros}=require('../../lib/studio-compute/hardware');
const {identity,api,imageDefaults}=require('./runpod-plan.cjs');
const {bytes}=require('../../lib/studio-response-limit');
const {digest}=require('../../lib/studio-compute/profiles');
const {unpack}=require('./job-format.cjs');
const completed=new Set(['COMPLETED','FAILED','CANCELLED','TIMED_OUT']);
function uncertain() {throw failure('CLEANUP_UNCONFIRMED',null,true);}
function owned(pod,record,b) {
  // Never terminate a user-created pod, a cluster member or a pod with a
  // persistent local disk. A network mount is detached by the provider.
  if(!pod||!slug(pod.id)||record.pod&&record.pod!==pod.id||pod.name!==record.name||
     pod.image!==b.image||pod.locked!==false||pod.cluster||pod.mounts?.persistent) uncertain();
  return true;
}
function verifyPod(pod,record,b,q,env) {
  owned(pod,record,b);
  const mounts=pod.mounts?.network||[];
  // REST v2 can omit the scheduler assignment while provisioning. A
  // running pod must match all placement details before seeing any input.
  if(!['PROVISIONING','STARTING','RUNNING'].includes(pod.status)||
    !imageDefaults(pod,env)||pod.globalNetworking?.enabled!==false||
    pod.cloud!=='SECURE'||(pod.dataCenterId!=null||pod.status==='RUNNING')&&pod.dataCenterId!==q.region||
    pod.gpu?.id!==q.gpu||pod.gpu.count!==q.count||pod.cpu!=null||pod.ssh?.direct!=null||
    b.min_cuda&&(pod.cudaVersion!=null||pod.status==='RUNNING')&&!supportsCuda(pod.cudaVersion,b.min_cuda)||
    !Number.isFinite(pod.cost)||pod.cost<=0||micros(pod.cost)>q.hourly_micros||
    pod.restarts?.policy!=='NEVER'||pod.restarts.terminateOnExit!==true||
    Date.parse(pod.stopAt)!==Date.parse(record.stopAt)||pod.disk!==b.disk_gb||
    mounts.length!==(q.volume?1:0)||q.volume&&(mounts[0].volumeId!==q.volume||mounts[0].path!=='/runpod-volume')||
    pod.mounts?.global?.length||pod.mounts?.external?.length||
    !Array.isArray(pod.ports)||pod.ports.length!==1||pod.ports[0]!=='8188/http')throw failure('DEPLOYMENT_CHANGED');
}
async function inspect(client,podId,signal) {
  try {return await client.pod(podId,signal);}
  catch(error){if (error.status===404)return null;throw error;}
}
async function cleanup(record,p,b,deps,signal=AbortSignal.timeout(30000)) {
  const client=api(p,b,deps);
  await identity(client,p,signal);
  if(record.fingerprint!==p.fingerprint||record.profile!==p.id||record.account!==p.account) uncertain();
  if(b.mode==='serverless'){
    if(record.terminal)return;
    if(!record.job||record.endpoint!==b.endpoint)uncertain();
    const current=await client.status(record.endpoint,record.job,signal);
    if(current?.id!==record.job)uncertain();
    if(completed.has(current.status))return;
    const response=await client.cancel(record.endpoint,record.job,signal);
    if(response?.id!==record.job)uncertain();
    if(completed.has(response.status)) return;
    for(let n=0;n<4;n++){
      await deps.pause(500*(n+1),undefined,{signal});
      const next=await client.status(record.endpoint,record.job,signal);
      if(next?.id===record.job&&completed.has(next.status))return;
    }
    uncertain();
  }
  let pod;
  if(record.pod) {
    pod=await inspect(client,record.pod,signal);
    if(!pod)return;
  } else {
    const found=await client.find(record.name,signal);
    if(found.length!==1)uncertain();
    pod=await client.pod(found[0].id,signal);
    if(pod?.id!==found[0].id)uncertain();
  }
  owned(pod,record,b);
  // Preserve the provider ID even if creation returned no acknowledgement.
  // Never persist a candidate until the independent ownership check passed.
  record.pod=pod.id;
  if(pod.status==='TERMINATED')return;
  // Release compute first. A stopped pod still needs resource cleanup.
  if(!['EXITED','ERROR'].includes(pod.status)) {
    try {await client.stopPod(pod.id,signal);}
    catch(error){if(error.status===404)return;}
  }
  for(let n=0;n<4;n++){
    const current=await inspect(client,pod.id,signal);
    if(!current||current.status==='TERMINATED')return;
    owned(current,{...record,pod:pod.id},b);
    // An ambiguous DELETE is followed by an ownership check before retry.
    try {await client.terminatePod(pod.id,signal);}
    catch(error){if(error.status===404)return;}
    await deps.pause(350*(n+1),undefined,{signal});
  }
  const last=await inspect(client,pod.id,signal);
  if(last&&last.status!=='TERMINATED') uncertain();
}

function proxy(record,token,deps,signal) {
  if(!/^[a-z0-9-]{1,64}$/.test(record.pod))throw failure('INVALID_DEPLOYMENT');
  const url='https://'+record.pod+'-8188.proxy.runpod.net/studio/v1/';
  return async (path,data)=>{
    const response=await deps.fetchImpl(url+path,{method:data?'POST':'GET',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json'},redirect:'error',cache:'no-store',
      signal:AbortSignal.any([signal,AbortSignal.timeout(data?20000:8000)]),
      ...(data?{body:JSON.stringify(data)}:{})});
    if(!response.ok){
      await response.body?.cancel();
      throw failure('GATEWAY_NOT_READY',response.status);
    }
    return JSON.parse((await bytes(response,path==='result'?30*1024*1024:16384)).toString('utf8'));
  };
}
async function podJob(ctx,client,record,input,token,save,deps,signal) {
  const b=ctx.binding,q=ctx.route.quote;
  const body={name:record.name,image:b.image,cloud:'SECURE',gpu:{id:q.gpu,count:q.count,
      ...(b.min_cuda?{minCudaVersion:b.min_cuda}:{})},
    dataCenterIds:[q.region],disk:b.disk_gb,startSsh:false,startJupyter:false,globalNetworking:false,
    ports:['8188/http'],mounts:{network:q.volume?[{volumeId:q.volume,path:'/runpod-volume'}]:[]},
    stopAt:record.stopAt,restarts:{policy:'NEVER',terminateOnExit:true},
    env:{...(b.manifest_sha256?{STUDIO_MANIFEST_SHA256:b.manifest_sha256}:{}),
      STUDIO_EPHEMERAL_TOKEN:token,STUDIO_INPUT_SHA256:digest(input),STUDIO_JOB_ID:ctx.id,STUDIO_JOB_EXPIRES:record.stopAt,
      STUDIO_STARTUP_SECONDS:String(b.startup_seconds),STUDIO_IDLE_SECONDS:String(b.idle_seconds),STUDIO_JOB_WORKFLOW:b.workflow}};
  const created=await client.createPod(body,signal);
  if(!slug(created?.id)||created.name!==record.name)uncertain();
  record.pod=created.id;
  await save();
  const remote={gpu:q.gpu,pod:record.pod,volume:q.volume};
  await ctx.report({stage:'loading',remote});
  const send=proxy(record,token,deps,signal);
  let submitted=false, utilization=0, samples=0;
  while(!signal.aborted) {
    await save(true);
    const pod=await client.pod(record.pod,signal);
    verifyPod(pod,record,b,q,body.env);
    for(const gpu of pod.runtime?.gpus||[]){
      if(Number.isFinite(gpu.util)&&gpu.util>=0&&gpu.util<=100){utilization+=gpu.util;samples++;}
    }
    if(pod.status==='RUNNING') {
      if(!submitted) {
        let ready;
        try{ready=await send('ready');}catch(error){
          if([401,403].includes(error.status))throw error;
          if(deps.now()-record.created>b.startup_seconds*1000)throw failure('START_TIMEOUT');
        }
        if(ready) {
          if(ready.id!==ctx.id||ready.workflow!==b.workflow||ready.manifest_sha256!==b.manifest_sha256||ready.state!=='ready')throw failure('DEPLOYMENT_CHANGED');
          await save(true);
          const accepted=await send('run',input);
          if(accepted?.id!==ctx.id||accepted.state!=='running')throw failure('JOB_REJECTED');
          submitted=true;
          await ctx.report({stage:'running',remote});
        }
      } else {
        const result=await send('result');
        if(result?.id!==ctx.id)throw failure('INVALID_RESPONSE');
        if(result.state==='completed') {
          const receipt=await unpack(ctx,result);
          receipt.metrics={gpu_count:q.count,...(samples?{utilization_percent:Math.round(utilization/samples)}:{})};
          if (Number.isSafeInteger(pod.runtime?.uptime)&&pod.runtime.uptime>=0) receipt.metrics.gpu_ms=pod.runtime.uptime*1000;
          return receipt;
        }
        if(result.state!=='running')throw failure('JOB_FAILED');
        if(Number.isInteger(result.percent)&&result.percent>=0&&result.percent<=100)
          await ctx.report({stage:'running',percent:result.percent,remote});
      }
    }
    if(!submitted&&deps.now()-record.created>b.startup_seconds*1000)throw failure('START_TIMEOUT');
    await deps.pause(1500,undefined,{signal});
  }
  signal.throwIfAborted();
}

async function endpointJob(ctx,client,record,input,save,deps,signal) {
  const b=ctx.binding,q=ctx.route.quote;
  const ttl=Date.parse(record.stopAt)-deps.now();
  if(ttl<10000)throw failure('START_TIMEOUT');
  const job=await client.submit(b.endpoint,input,{ttl,executionTimeout:ttl-5000,lowPriority:false},signal);
  if(!slug(job?.id))uncertain();
  record.job=job.id;
  await save();
  const remote={job:job.id,endpoint:b.endpoint,volume:q.volume,gpu:q.gpu};
  await ctx.report({stage:'loading',remote});
  let last=null;
  while(!signal.aborted) {
    await save(true);
    const value=await client.status(b.endpoint,job.id,signal);
    if(value?.id!==job.id)throw failure('INVALID_RESPONSE');
    if(completed.has(value.status)){
      record.terminal=true;
      await save();
      if(value.status!=='COMPLETED') throw failure('JOB_'+value.status);
      const receipt=await unpack(ctx,value.output);
      receipt.metrics={gpu_count:q.count};
      if(Number.isSafeInteger(value.executionTime)&&value.executionTime>=0)receipt.metrics.gpu_ms=value.executionTime;
      return receipt;
    }
    if(!['IN_QUEUE','IN_PROGRESS'].includes(value.status))throw failure('INVALID_RESPONSE');
    if(last!==value.status) {
      last=value.status;
      await ctx.report({stage:last==='IN_PROGRESS'?'running':'loading',remote});
    }
    await deps.pause(1500,undefined,{signal});
  }
  signal.throwIfAborted();
}
module.exports={cleanup,podJob,endpointJob,verifyPod};
