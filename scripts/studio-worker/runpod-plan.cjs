'use strict';

const {provider,failure,slug,supportsCuda}=require('../../lib/studio-compute/runpod-api');
const {quote,micros}=require('../../lib/studio-compute/hardware');
const {validated}=require('../../lib/studio-compute/quote');
const {hash}=require('../../lib/studio-compute/protocol');
const {pinned}=require('./containers.cjs');
const {ID,SHA,digest}=require('../../lib/studio-compute/profiles');
const validInt=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
const fail=code=>{throw failure(code);};
const reserveSeconds=b=>b.mode==='pod'?120:b.idle_seconds+30;
function contract(p,b) {
  try {
    require('./video.cjs').approved(b.workflow,b);
    require('../../lib/studio-compute/image-size').remote(b);
    if(p.image_size&&(p.image_size.width!==b.image_size?.width||p.image_size.height!==b.image_size?.height))fail('INVALID_DEPLOYMENT');
  } catch {fail('INVALID_DEPLOYMENT');}
  if (p.engine!=='runpod'||!p.max_usd||p.location!=='cloud'||!p.model.license||b.license_reviewed!==true||
      (['inpaint-v1','matte-v1'].includes(b.workflow)&&!['width','height'].every(k=>validInt(b.workload?.[k],1,32768)))||
      (b.workflow==='interpolate-v2'&&(p.task!=='frame-interpolation'||!validInt(b.multiplier,2,4)||(p.frame_multiplier!=null&&b.multiplier!==p.frame_multiplier)||
        !['width','height','frames'].every(k=>validInt(b.workload?.[k],1,1048576))))||
      (p.task==='lora-training'&&(b.mode!=='pod'||b.workflow!=='train-sd-v1'||!p.model.sha256))||
      !slug(p.account)||!slug(b.region)||!pinned.test(b.image)||!ID.test(b.workflow||'')||
      !validInt(b.disk_gb,1,1024)||!validInt(b.idle_seconds,5,120)||!validInt(p.seconds,reserveSeconds(b)+30,86400)||
      !Array.isArray(b.authorized)||!b.authorized.length||b.authorized.length>32||
      !b.authorized.every(r=>validInt(r.count,1,16)&&typeof r.architecture==='string'&&r.architecture.length&&
        validInt(r.seconds,1,p.seconds-reserveSeconds(b)))||
      (p.model.hardware?.required_vram_mb>0&&!(b.workload?.minimumMiB>=p.model.hardware.required_vram_mb))||
      !b.workload?.architectures?.length||!['pod','serverless'].includes(b.mode)||
      !['PREPAID','POSTPAID'].includes(b.billing_mode)||!Number.isFinite(b.storage_usd)||b.storage_usd<=0||
      !Number.isFinite(b.other_usd)||b.other_usd<0||
      (b.volume!=null&&(!slug(b.volume)||!validInt(b.volume_gb,10,4096)||!['STANDARD','HIGH_PERFORMANCE'].includes(b.volume_tier)))||
      (b.min_cuda!==undefined&&!['12.8','12.9'].includes(b.min_cuda))||
      (b.manifest_sha256!=null&&(typeof b.manifest_sha256!=='string'||!SHA.test(b.manifest_sha256)))||
      (b.volume_set!=null&&(!b.volume||typeof b.volume_set!=='string'||!SHA.test(b.volume_set)))||
      (b.volume_guard!==undefined&&!require('./storage/guard.cjs').matches(p,b))||
      (b.monitor_endpoint!=null&&(typeof b.monitor_endpoint!=='boolean'||b.mode!=='serverless'))||
      (b.queue_sha256!==undefined&&(b.mode!=='serverless'||typeof b.queue_sha256!=='string'||!SHA.test(b.queue_sha256)))||
      (b.mode==='serverless'&&(!slug(b.endpoint)||!validInt(b.endpoint_version,0,1e9)||b.authorized.length!==1))||
      (b.mode==='pod'&&(b.endpoint!=null||!validInt(b.startup_seconds,10,p.seconds-reserveSeconds(b)))))fail('INVALID_DEPLOYMENT');
  if(p.model.id===require('../../lib/studio-compute/tables').model){
    const count=require('../../lib/studio-compute/tables').deviceCount(p.version);
    if(count<1||b.authorized.some(rule=>rule.count!==count)||count>1&&
      (p.task!=='training'||b.workload.parallel?.[count]?.mode!=='data'))fail('INVALID_DEPLOYMENT');
  }
  try{require('../../lib/studio-compute/gguf').remote(p,b);}catch{fail('INVALID_DEPLOYMENT');}
  const field=b.key_env||'RUNPOD_API_KEY';
  if(!/^(RUNPOD_API_KEY|STUDIO_RUNPOD_[A-Z0-9_]{1,40})$/.test(field))fail('RUNPOD_CREDENTIALS');
  if(!SHA.test(b.key_sha256||''))fail('RUNPOD_CREDENTIALS');
  return field;
}
function api(p,b,deps) {
  const field=contract(p,b);
  const key=deps.env[field];
  // Bind the exact scoped key, not just the owner ID shared by some team accounts.
  if(!key||hash(key)!==b.key_sha256)fail('RUNPOD_CREDENTIALS');
  return provider({...deps,key});
}
async function identity(client,p,signal) {
  const actor=await client.account(signal);
  if(actor?.id!==p.account)fail('ACCOUNT_CHANGED');
}
// Both command representations can override a verified image entry point.
// Only the image defaults are reviewed. Provider-managed runtime variables
// are separate from the user-configured env map in REST v2.
function imageDefaults(spec,env){
  const empty=value=>value===undefined||Array.isArray(value)&&value.length===0;
  if(!empty(spec?.entrypoint)||!empty(spec?.cmd)||typeof spec.args!=='string'||
      !spec.env||typeof spec.env!=='object'||Array.isArray(spec.env)||
      Object.keys(spec.env).length!==Object.keys(env).length||
      !Object.entries(env).every(([k,v])=>Object.hasOwn(spec.env,k)&&spec.env[k]===v))return false;
  if(!spec.args.trim())return true;
  try {
    const args=JSON.parse(spec.args);
    return args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).every(k=>
      ['cmd','entrypoint'].includes(k)&&empty(args[k]));
  } catch {return false;}
}
function idlePool(response,b,allowed){
  const rows=response?.workers,s=response?.summary;
  if(response?.endpointVersion!==b.endpoint_version||!Array.isArray(rows)||rows.length>1||
      s?.total!==rows.length||s.idle!==rows.length||
      ['running','initializing','throttled','unhealthy'].some(k=>s[k]!==0))return false;
  // Runpod documents isStale as authoritative, including legacy endpoints
  // where comparing version numbers directly can give the wrong answer.
  return rows.every(row=>slug(row?.id)&&row.status==='IDLE'&&row.isStale===false&&
    row.image===b.image&&row.gpuTypeId===allowed.id&&row.gpuCount===allowed.count&&row.dataCenterId===b.region);
}
// Materialize exactly the operator-approved creation fields. RunPod
// updates to timeouts and worker scaling do not increment the version.
function queueDigest(ep){
  const {name,type,image,disk,flashboot,timeout,dataCenterIds}=ep;
  const {min,max,idleTimeout,initTimeout}=ep.workers;
  const {pools,count,minCudaVersion,excludedTypes=[]}=ep.gpu;
  return digest({name,type,image,disk,flashboot,timeout,dataCenterIds,env:{},ports:[],
    workers:{min,max,idleTimeout,initTimeout},
    scaling:{type:ep.scaling.type,queueDelay:ep.scaling.queueDelay},
    gpu:{pools,count,minCudaVersion,excludedTypes:excludedTypes.slice().sort()},
    mounts:{network:ep.mounts.network.map(m=>({volumeId:m.volumeId}))}});
}
async function endpoint(client,p,b,all,signal) {
  const ep=await client.endpoint(b.endpoint,signal);
  const allowed=b.authorized[0];
  if (ep?.id!==b.endpoint||ep.type!=='QUEUE'||ep.version!==b.endpoint_version||ep.userId!==p.account||
      ep.image!==b.image||ep.disk!==b.disk_gb||!imageDefaults(ep,{})||!Array.isArray(ep.ports)||ep.ports.length!==0||
      ep.cpu!=null||ep.flashboot!=='OFF'||!validInt(ep.timeout,5000,604800000)||
      ep.scaling?.type!=='QUEUE_DELAY'||!Number.isFinite(ep.scaling.queueDelay)||ep.scaling.queueDelay<0.5||
      !validInt(ep.workers?.initTimeout,60,Math.min(14400,p.seconds-reserveSeconds(b)))||
      b.min_cuda&&(ep.gpu?.minCudaVersion!==b.min_cuda||
        !Array.isArray(ep.gpu.allowedCudaVersions)||ep.gpu.allowedCudaVersions.length!==0)||
      ep.workers.min!==0||ep.workers.max!==1||
      !validInt(ep.workers.idleTimeout,1,b.idle_seconds)||ep.gpu?.count!==allowed.count||
      !Array.isArray(ep.gpu.pools)||ep.gpu.pools.length!==1||!slug(ep.gpu.pools[0])||
      ep.gpu.excludedTypes!==undefined&&(!Array.isArray(ep.gpu.excludedTypes)||ep.gpu.excludedTypes.some(v=>typeof v!=='string'))||
      !Array.isArray(ep.dataCenterIds)||ep.dataCenterIds.length!==1||ep.dataCenterIds[0]!==b.region||
      !['network','global','external'].every(k=>Array.isArray(ep.mounts?.[k]))||
      ep.mounts.global.length||ep.mounts.external.length) fail('ENDPOINT_CHANGED');
  const mounted=ep.mounts.network.map(v=>v?.volumeId);
  if (mounted.length!==(b.volume?1:0)||b.volume&&mounted[0]!==b.volume||
      ep.networkVolumes!==undefined&&(!Array.isArray(ep.networkVolumes)||ep.networkVolumes.length!==mounted.length||
      ep.networkVolumes.some((v,i)=>v!==mounted[i])))fail('VOLUME_CHANGED');
  // A serverless pool may include cards with different memory or prices.
  // Reject a pool expansion unless all other types are explicitly excluded.
  const compatible=all.filter(r=>r.pool===ep.gpu.pools[0]&&!ep.gpu.excludedTypes?.includes(r.id));
  if (compatible.length!==1||compatible[0].id!==allowed.id)fail('ENDPOINT_CHANGED');
  if(b.queue_sha256&&(ep.registry!=null||queueDigest(ep)!==b.queue_sha256))fail('ENDPOINT_CHANGED');
  const pool=await client.endpointWorkers(b.endpoint,signal);
  if(!idlePool(pool,b,allowed))fail('ENDPOINT_WORKERS_UNVERIFIED');
  return {workers:pool.workers.length,createdAt:ep.createdAt};

}

// Preparation may inspect account, volume and capacity before an endpoint
// exists. Only review() can issue a validated live quote for Studio Work.
async function survey(p,b,deps,signal) {
  const client=api(p,b,deps);
  await identity(client,p,signal);
  const balance=await client.balance(signal);
  if(balance?.billingMode!==b.billing_mode||!Number.isFinite(balance.balanceAmount)||
      (b.billing_mode==='PREPAID'&&balance.balanceAmount<p.max_usd))fail('BILLING_CHANGED');
  if(b.volume) {
    const volume=await client.volume(b.volume,signal);
    if(volume?.id!==b.volume||volume.dataCenter!==b.region||volume.size!==b.volume_gb||volume.type!==b.volume_tier)fail('VOLUME_CHANGED');
  }
  // A missing or changed proof must fail before any paid call. This runs on
  // discovery and again just before creating a Pod or queuing a request.
  let inventory_verified_at;
  if(b.volume_guard){
    try{inventory_verified_at=await require('./storage/guard.cjs').inspect(p,b,deps,signal);}
    catch{fail('VOLUME_UNVERIFIED');}
  }
  const offers=[];
  let queueCards;
  for (const count of new Set(b.authorized.map(r=>r.count))) {
    const serverless=b.mode==='serverless';
    const rows=await client.cards(count,serverless?'SERVERLESS':'POD',signal,b.min_cuda);
    if(rows.some(row=>typeof row?.id!=='string')||new Set(rows.map(row=>row.id)).size!==rows.length)
      fail('INVALID_CATALOGUE');
    if(serverless)queueCards=rows;
    for (const row of rows) {
      const rule=b.authorized.find(r=>r.id===row.id&&r.count===count);
      if(!rule||row.secure!==true||!(row.maxCount?.secure>=count)||!Number.isInteger(row.memory))continue;
      if(b.min_cuda&&(row.manufacturer!=='NVIDIA'||!Array.isArray(row.cudaVersions)||
        !row.cudaVersions.some(v=>v?.available===true&&supportsCuda(v.version,b.min_cuda))))continue;
      const region=row.dataCenters?.find(dc=>dc.id===b.region);
      if(!region)continue;
      offers.push({id:row.id,memoryMiB:row.memory*1024,architecture:rule.architecture,count,region:b.region,
        stock:({LOW:'Low',MEDIUM:'Medium',HIGH:'High'})[region.availability],rateUnit:'per_card',
        hourly:serverless?row.price?.serverless:row.price?.secure});
    }
  }
  const choice=quote(offers,b.workload,{authorized:b.authorized,region:b.region,budgetMicros:micros(p.max_usd),
    maxSeconds:p.seconds,diskMicros:micros(b.storage_usd),extraMicros:micros(b.other_usd)});
  if(!choice)fail('NO_CAPACITY');
  return {client,choice,inventory_verified_at,queueCards};
}
async function review(p,b,deps,signal) {
  const {client,choice,inventory_verified_at,queueCards}=await survey(p,b,deps,signal);
  if(b.mode==='serverless')await endpoint(client,p,b,queueCards,signal);
  const result=validated(p,{mode:b.mode,gpu:choice.id,count:choice.count,region:b.region,volume:b.volume,
    volume_gb:b.volume_gb||0,volume_tier:b.volume_tier,volume_set:b.volume_set,inventory_verified_at,endpoint:b.endpoint,memory_mib:choice.memoryMiB,minimum_mib:choice.requiredMiB,
    hourly_micros:choice.hourlyMicros,expected_seconds:choice.expectedSeconds,estimate_micros:choice.estimatedMicros,
    maximum_micros:choice.maximumMicros,storage_micros:choice.storageMicros,other_micros:choice.otherMicros,idle_seconds:b.idle_seconds});
  if(!result)fail('INVALID_QUOTE');
  return result;
}
module.exports={contract,api,review,identity,reserveSeconds,imageDefaults,queueDigest,survey,endpoint};
