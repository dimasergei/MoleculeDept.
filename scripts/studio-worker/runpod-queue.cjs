'use strict';

// Private operator command. Only this CLI can create a queue. Its authorization
// never starts a job, edits an endpoint or enables paid execution in Studio.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {digest,stable,profile}=require('../../lib/studio-compute/profiles');
const {failure,slug}=require('../../lib/studio-compute/runpod-api');
const {storage}=require('../../lib/studio-compute/outputs');
const {configure}=require('../studio-worker.cjs');
const {api,identity,survey,endpoint,reserveSeconds,queueDigest}=require('./runpod-plan.cjs');
const {read,readDeployment,attest,privateDirectory}=require('./runpod-config.cjs');
const {link}=require('./gateway/deployment.cjs');
const {journal}=require('./journal.cjs');
const {approvalTicket}=require('./storage/cli.cjs');
const kind='studio-serverless-v1';
function check(ok,code='INVALID_QUEUE_CONFIG'){
  if(!ok)throw failure(code);
}
function creation(p,b,name,rows){
  const rule=b.authorized[0],matches=rows.filter(row=>row.id===rule.id);
  check(matches.length===1&&slug(matches[0].pool),'INVALID_GPU_POOL');
  const pool=matches[0].pool;
  const excludedTypes=rows.filter(row=>row.pool===pool&&row.id!==rule.id).map(row=>row.id).sort();
  check(excludedTypes.length<=256&&new Set(excludedTypes).size===excludedTypes.length&&
    excludedTypes.every(id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,119}$/.test(id)),'INVALID_GPU_POOL');
  return {name,type:'QUEUE',image:b.image,disk:b.disk_gb,flashboot:'OFF',env:{},ports:[],
    workers:{min:0,max:1,idleTimeout:b.idle_seconds,initTimeout:b.startup_seconds},
    scaling:{type:'QUEUE_DELAY',queueDelay:2},timeout:(p.seconds-reserveSeconds(b))*1000-5000,
    dataCenterIds:[b.region],mounts:{network:b.volume?[{volumeId:b.volume}]:[]},
    gpu:{count:rule.count,pools:[pool],excludedTypes,minCudaVersion:b.min_cuda}};
}
async function source(file,{inspect,secret},recovering){
  const config=await read(file);
  check(Object.keys(config).every(k=>['worker','server','storage_origin','queue_directory','deployment'].includes(k)));
  const {worker,server,storage_origin,queue_directory:directory}=config;
  await privateDirectory(directory);
  const {spec,limits,files}=await readDeployment(file,config.deployment);
  check(spec.mode==='serverless'&&['endpoint','endpoint_version','queue_sha256'].every(k=>!Object.hasOwn(limits,k)));
  const key=digest([kind,limits.account,limits.id]);
  const id=[key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20,32)].join('-');
  const name='studio-'+key.slice(0,28);
  // Use a local draft for the ordinary offline policy compiler. No request
  // targets the draft as a provider ID. Rebinding requires a fresh GET by ID.
  const draft=link(spec,{...limits,endpoint:name,endpoint_version:0},files);
  const b=draft.bindings[limits.id];
  const p=profile(configure({worker,server,storage_origin,...draft}).profiles[0]);
  check(b.min_cuda&&Number.isSafeInteger(b.startup_seconds)&&b.startup_seconds>=60&&
    b.startup_seconds<=Math.min(14400,p.seconds-reserveSeconds(b))&&(!storage(p)||storage_origin));
  // A recovery is read-only and must work if the original image host is down.
  if(!recovering)await attest(spec,limits,inspect);
  const log=journal(directory,secret);
  let existing;
  for await(const record of log.entries()){
    check(record.kind===kind,'QUEUE_LOG_MISMATCH');
    if(record.id===id)existing=record;
  }
  const fingerprint=digest([kind,server,storage_origin,directory,p.fingerprint]);
  return {p,b,id,name,fingerprint,existing,log};
}
function ticket(secret,summary,issued){
  return issued+'-'+createHmac('sha256',secret).update(kind+'\n'+stable({summary,issued})).digest('hex');
}
function confirmed(secret,summary,approval,now){
  const issued=Number(approval.slice(0,13));
  const expected=ticket(secret,summary,issued);
  check(approval.length===expected.length&&timingSafeEqual(Buffer.from(approval),Buffer.from(expected))&&
    issued<=now&&now-issued<600000,'QUEUE_APPROVAL_CHANGED');
}

async function verifyRecord(draft,record,client,signal,now){
  const {p,b,id,name,log,fingerprint}=draft;
  check(record?.id===id&&record.fingerprint===fingerprint&&record.name===name,'QUEUE_LOG_MISMATCH');
  const rows=await client.findEndpoints(name,signal);
  check(rows.length===1,'QUEUE_UNCONFIRMED');
  const match=rows[0];
  check(match.userId===p.account&&slug(match.id)&&Number.isSafeInteger(match.version)&&match.version>=0&&
    match.version<=1e9&&(!record.endpoint||record.endpoint===match.id&&record.version===match.version),'QUEUE_UNCONFIRMED');
  const pin={endpoint:match.id,endpoint_version:match.version,queue_sha256:record.queue_sha256};
  const cards=await client.cards(b.authorized[0].count,'SERVERLESS',signal,b.min_cuda);
  const status=await endpoint(client,p,{...b,...pin},cards,signal);
  const time=Date.parse(status.createdAt);
  check(status.workers===0&&time>=record.created-60000&&time<=record.created+300000&&
    time<=now()+60000,'QUEUE_UNCONFIRMED');
  if(!record.closed)await log.write({...record,endpoint:match.id,version:match.version,closed:now()});
  return {state:'verified',account:p.account,profile:p.id,name,workers:status.workers,policy_fields:pin};
}
async function operate(command,file,approval,{env=process.env,fetchImpl=fetch,pause,volumeSession,
    secret=env.STUDIO_COMPUTE_SECRET,now=Date.now,signal,inspect}={}){
  const creating=command==='create-approved',recovering=command==='recover';
  check((creating||recovering||command==='review-create')&&typeof file==='string'&&file&&
    (creating?typeof approval==='string'&&/^[0-9]{13}-[a-f0-9]{64}$/.test(approval):approval===undefined));
  const deadline=AbortSignal.timeout(120000);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  const deps={env,fetchImpl,pause,volumeSession,now};
  const draft=await source(file,{inspect,secret},recovering);
  const {p,b,id,name,log,fingerprint,existing}=draft;
  stop.throwIfAborted();
  if(recovering){
    check(existing&&existing.fingerprint===fingerprint,'QUEUE_LOG_MISMATCH');
    const client=api(p,b,deps);
    await identity(client,p,stop);
    return verifyRecord(draft,existing,client,stop,now);
  }
  check(!existing,'QUEUE_ALREADY_ATTEMPTED');
  const {client,choice,inventory_verified_at,queueCards}=await survey(p,b,deps,stop);
  const request=creation(p,b,name,queueCards);
  check(!(await client.findEndpoints(name,stop)).length,'QUEUE_NAME_CONFLICT');
  const summary={account:p.account,profile:p.id,worker:p.worker,model:p.model.id,version:p.version,
    billing:b.billing_mode,max_usd:p.max_usd,seconds:p.seconds,volume_set:b.volume_set,inventory_verified_at,
    manifest:b.manifest_sha256,fingerprint,choice,request};
  const created=now();
  if(!creating)return {...summary,approval:ticket(secret,summary,created),expires_in_seconds:600};
  confirmed(secret,summary,approval,created);
  // Exclusive, fsynced intent before the only POST. Even loss of a successful
  // response requires a read-only recovery against the same signed record.
  const record={kind,id,name,created,queue_sha256:queueDigest(request),account:p.account,profile:p.id,fingerprint};
  try{await log.write(record,true);}catch{throw failure('QUEUE_LOG_CONFLICT');}
  try{
    confirmed(secret,summary,approval,now());
    const row=await client.createEndpoint(request,stop);
    check(row?.name===name&&row.userId===p.account&&slug(row.id)&&Number.isSafeInteger(row.version)&&
      row.version>=0&&row.version<=1e9);
    record.endpoint=row.id;
    record.version=row.version;
    await log.write(record);
    return await verifyRecord(draft,record,client,stop,now);
  }catch{
    // Never issue an automatic delete. This resource can belong to a
    // different account or operator if the response cannot be verified.
    throw failure('QUEUE_UNCONFIRMED',null,true);
  }
}
async function main([command,file,flag,...extra],input=process.stdin,options){
  check(!extra.length&&(command==='create-approved'?flag==='--approval-stdin':flag===undefined));
  const approval=flag?await approvalTicket(input):undefined;
  return operate(command,file,approval,options);
}
if(require.main===module)main(process.argv.slice(2)).then(value=>console.log(JSON.stringify(value,null,2))).catch(error=>{
  const code=/^[A-Z_]{2,50}$/.test(error.workerCode||'')?error.workerCode:'INVALID_QUEUE_CONFIG';
  console.error(JSON.stringify({code,message:'Check the private review and provider inventory. After any creation attempt use recover with the original files and signing key. Do not resubmit.'}));
  process.exitCode=1;
});
module.exports={main,operate,creation};
