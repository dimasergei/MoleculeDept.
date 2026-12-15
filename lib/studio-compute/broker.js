'use strict';
const {ownerHash}=require('../admin-auth');
const {createStudioStore}=require('../studio-store');
const {createStudioFiles}=require('../studio-files');
const {configuration,ID,SHA,digest}=require('./profiles');
const library=require('./model-library');
const {verify,hash,TOKEN,UUID}=require('./protocol');
const {SECRET}=require('./work');
const artifacts=require('./artifacts');
const outputs=require('./outputs');
const {validated}=require('./quote');
const {problem}=require('../studio-network');

function reject() { throw problem('INVALID_WORKER_RECEIPT','Check the compute receipt.'); }
const metricsFields=['runtime_ms','gpu_ms','billed_ms','download_bytes','uploaded_bytes','input_bytes','storage_bytes','gpu_count',
  'utilization_percent','gpu_usd','storage_usd','network_usd','input_tokens','output_tokens','exit_code','frames','sample_rate'];
const {stages}=require('./activity');
function metrics(input={}) {
  const output={};
  for(const key of metricsFields) if (Object.hasOwn(input,key)) {
    if (!Number.isFinite(input[key])||input[key]<0||input[key]>Number.MAX_SAFE_INTEGER) reject();
    if(key==='utilization_percent'&&input[key]>100)reject();
    output[key]=input[key];
  }
  return output;
}

function progress(data) {
  const out={};
  if (data.stage) {
    if (!stages.has(data.stage)) reject();
    out.progress={stage:data.stage};
    if (data.percent!=null) {
      if (!Number.isInteger(data.percent)||data.percent<0||data.percent>100) reject();
      out.progress.percent=data.percent;
    }
  }
  if (data.remote) {
    const remote={};
    for (const name of ['pod','job','endpoint','volume','gpu']) {
      if (data.remote[name]==null) continue;
      if (typeof data.remote[name]!=='string'||!/^[a-zA-Z0-9_ .()-]{1,128}$/.test(data.remote[name])) reject();
      remote[name]=data.remote[name];
    }
    out.remote=remote;
  }
  return out;
}

function health(data,profiles,policy) {
  const active={};
  const synced=!!policy&&data.library===digest(policy);
  if(synced&&Array.isArray(data.sets))for(const p of profiles){
    if(p.acquisition&&p.engine!=='cache'&&data.library_profiles?.[p.id]===p.acquisition.digest)
      active[p.id]=p.acquisition.digest;
  }
  const ready={};
  const quotes={};
  for (const p of profiles) if (data.ready?.[p.id]===p.fingerprint) {
    if(p.acquisition&&active['hf-'+p.acquisition.digest.slice(0,24)]!==p.acquisition.digest)continue;
    if (p.engine==='runpod') {
      const value=validated(p,data.quotes?.[p.id]);
      if(!value)continue;
      quotes[p.id]=value;
    }
    ready[p.id]=p.fingerprint;
  }
  const result={ready,...(Object.keys(quotes).length?{quotes}:{}),...(synced?{library:data.library,library_profiles:active}:{})};
  if(data.endpoints) {
    const endpoints={};
    for(const [id,q] of Object.entries(quotes)){
      if(q.mode!=='serverless')continue;
      const report=require('./endpoint-billing').validated(data.endpoints[id],q.endpoint);
      if(report)endpoints[id]=report;
    }
    if(Object.keys(endpoints).length)result.endpoints=endpoints;
  }
  if(data.volumes) {
    const hour=3600000;
    const volumes={};
    for(const [id,q] of Object.entries(quotes)) {
      const r=data.volumes[id];
      if(!q.volume||r?.volume!==q.volume||r.tier!==q.volume_tier)continue;
      const from=Date.parse(r.from),to=Date.parse(r.to),n=r.hourly_records,amount=r.reported_storage_usd;
      if(to-from!==24*hour||to%hour!==0||to>Date.now()+60000||to<Date.now()-3*hour||
        !Number.isSafeInteger(n)||n<0||n>24||(n===0?amount!==null:!Number.isFinite(amount)||amount<0||amount>100000))continue;
      volumes[id]={from:new Date(from).toISOString(),to:new Date(to).toISOString(),hourly_records:n,
        reported_storage_usd:amount,complete:n===24};
    }
    if(Object.keys(volumes).length)result.volumes=volumes;
  }
  if(profiles.some(p=>p.engine==='extension')&&Array.isArray(data.packages))
    result.packages=[...new Set(data.packages.filter(d=>typeof d==='string'&&SHA.test(d)).slice(0,200))];
  const sets=new Set(profiles.filter(p=>p.weights).map(p=>p.weights.id));
  if(sets.size) {
    const wanted=new Set(profiles.flatMap(p=>(p.weights?.files||[]).map(f=>f.sha256)));
    if(Array.isArray(data.weights))result.weights=[...new Set(data.weights.filter(d=>wanted.has(d)))].slice(0,400);
    result.sets=(Array.isArray(data.sets)?data.sets:[]).filter(s=>sets.has(s?.id)&&typeof s.current==='boolean'&&
      typeof s.verified_at==='string'&&Number.isFinite(Date.parse(s.verified_at))&&Date.parse(s.verified_at)<=Date.now()+60000)
      .slice(0,80).map(s=>({id:s.id,current:s.current,verified_at:new Date(s.verified_at).toISOString()}));
  }
  for (const k of ['storage_bytes','available_bytes','vram_mb']) {
    if (Number.isSafeInteger(data[k])&&data[k]>=0) result[k]=data[k];
  }
  return result;
}

function receipt(payload,route,artifact) {
  const {state,code,text}=payload;
  if (!['completed','failed','cancelled','uncertain'].includes(state)) reject();
  const result={state,metrics:metrics(payload.metrics)};
  if (state!=='completed') {
    if (typeof code!=='string'||!/^[A-Z_]{2,48}$/.test(code)) reject();
    result.code=code;
  }
  if (text!=null) {
    if (typeof text!=='string'||Buffer.byteLength(text)>24000||SECRET.test(text)||text.includes('\0')) reject();
    result.text=text;
  }
  const needsArtifact=outputs.required(route);
  if (state==='completed') {
    if(route.engine==='cache'&&(artifact||!require('./weights').validResult(route,result)))reject();
    require('./sound').validate(route,text,artifact);
    if(route.engine==='extension'){
      if(artifact||!text?.trim())reject();
      if(route.operation==='capability-test'){
        const {id,digest,plan}=route.extension;
        require('../studio-capabilities/catalogue').evidence(text,{id,digest,version:plan.version});
      }
    }
    if (needsArtifact&&!artifact || !artifact&&!text?.trim()) reject();
    if (artifact) result.artifact_ids=[artifact.id];
  }
  if (route.max_usd===0) {
    if (payload.cost_usd!=null&&payload.cost_usd!==0) reject();
    result.cost_usd=0;
    result.basis='free';
  } else if (state==='failed' && payload.basis==='not_started' && payload.cost_usd===0 &&
      (['OFFER_CHANGED','PROVIDER_PREFLIGHT','PROVIDER_REJECTED','INPUT_TOO_LARGE','INPUT_PREFLIGHT'].includes(code)||
        code==='VOLUME_UNVERIFIED'&&route.quote?.inventory_verified_at&&route.quote?.volume_set||
        code==='INVALID_DATASET'&&route.model===require('./tables').model)) {
    result.cost_usd=0;
    result.basis='not_started';
  } else if (payload.basis==='provider') {
    if (!Number.isFinite(payload.cost_usd)||payload.cost_usd<0||payload.cost_usd>100) reject();
    result.cost_usd=payload.cost_usd;
    result.basis='provider';
    if (result.cost_usd>route.max_usd) {
      result.state='failed';
      result.code='COST_OVERRUN';
    }
  } else {
    // Preserve the whole reservation if provider billing has not settled.
    result.cost_usd=route.max_usd;
    result.basis='estimate';
  }
  return result;
}

function authenticate(req,config) {
  if (req.method!=='POST'||req.headers?.cookie||req.headers?.origin||
      !/^application\/json(?:;|$)/i.test(req.headers?.['content-type']||'')) return null;
  try {
    const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
    if (Buffer.byteLength(raw)>262144) return null;
    return verify(JSON.parse(raw),config.keys);
  } catch { return null; }
}

async function processRequest({worker,nonce,body},config,store,files) {
  const {op,claim,id,data={}}=body;
  const policy=config.libraries?.find(p=>p.worker===worker);
  if ((!policy&&!config.profiles.some(p=>p.worker===worker))||!data||typeof data!=='object'||Array.isArray(data))reject();
  await store.computeNonce(nonce);
  if(policy&&(op==='models'||op==='poll'&&data.library))config=await library.resolve({store},config,worker);
  let profiles=config.profiles.filter(p=>p.worker===worker);
  if(op==='models'){
    if(!policy||data.policy!==digest(policy)||typeof data.challenge!=='string'||!TOKEN.test(data.challenge)||claim||id)reject();
    const plans=config.plans.get(worker);
    return {plans,signature:require('./library-policy').signature(config.keys[worker],worker,data.challenge,plans)};
  }
  if (op==='poll') {
    if (claim!=null && (typeof claim!=='string'||!TOKEN.test(claim))) reject();
    return {job:await store.computePoll({worker,health:health(data,profiles,policy),claimHash:claim?hash(claim):null})};
  }
  if (op==='billing') {
    if(!UUID.test(id)||!profiles.some(p=>p.engine==='runpod'&&p.fingerprint===data.fingerprint)||
      !require('./runpod-api').slug(data.pod)||!SHA.test(data.report?.source_hash||''))reject();
    if(data.proof!==undefined&&(typeof data.proof!=='string'||!SHA.test(data.proof)))reject();
    const {total_usd,gpu_usd,disk_usd,billed_ms,source_hash}=data.report;
    if (![total_usd,gpu_usd,disk_usd].every(n=>Number.isFinite(n)&&n>=0&&n<=1e6)||
        !Number.isSafeInteger(billed_ms)||billed_ms<=0||total_usd<=0||Math.abs(total_usd-gpu_usd-disk_usd)>0.000002)reject();
    return store.computeBill({jobId:id,worker,fingerprint:data.fingerprint,pod:data.pod,proof:data.proof,report:{total_usd,gpu_usd,disk_usd,billed_ms,source_hash}});
  }
  if (!UUID.test(id)||typeof claim!=='string'||!TOKEN.test(claim)) reject();
  const update=(action,payload)=>store.computeUpdate({worker,jobId:id,claimHash:hash(claim),action,payload});
  const action=op==='start'?'start':op==='beat'?'beat':'inspect';
  const job=await update(action,op==='beat'?progress(data):{});
  if (job.stop) {
    if (op==='finish' && job.state==='running' && ['cancelled','uncertain','failed'].includes(data.state)) {
      // A cancelled job may report cleanup, never publish a subsequent output.
      return update('finish',receipt({state:data.state,code:'STOP_REQUESTED',metrics:data.metrics,
        basis:data.basis,cost_usd:data.cost_usd},job.route));
    }
    return {stop:true,state:job.state};
  }
  const route=job.route;
  if(route.acquisition&&policy)profiles=(await library.resolve({store},config,worker)).profiles.filter(p=>p.worker===worker);
  if (!profiles.some(p=>library.current(p,route))) {
    if(route.acquisition&&op==='finish'&&job.state==='running')
      return update('finish',receipt({state:'cancelled',code:'MODEL_DISABLED',metrics:data.metrics},route));
    return {stop:true,state:'revoked'};
  }
  if(route.engine==='voice'){
    const p=profiles.find(p=>p.fingerprint===route.fingerprint);
    if(!require('./voice').authorized(p,route.input,Date.now(),op==='start'?p.seconds:0)||!route.requires_voice_consent)
      return update('finish',receipt({state:'cancelled',code:'VOICE_AUTHORIZATION_EXPIRED'},route)).then(()=>({stop:true,state:'cancelled'}));
  }
  if (route.engine==='extension'&&route.operation==='custom') {
    if(op==='output')reject();
    const record=(await store.capabilities()).versions.find(v=>v.id===route.extension.id);
    if(record?.state!=='enabled'||record.version!==route.extension.version||record.digest!==route.extension.digest||
      Date.now()-Date.parse(record.tested_at)>30*86400000) {
      return op==='finish'?update('finish',receipt({state:'cancelled',code:'CAPABILITY_DISABLED'},route)):
        {stop:true,state:'revoked'};
    }
  }
  if (op==='start') {
    if(route.max_usd>0&&outputs.required(route)){
      // The claim has transitioned exactly once. Only the broker can
      // originate this zero-cost failure, before giving the worker a lease
      // to execute. Check storage without provisioning a bucket or upload.
      let ready=false;
      try {ready=await files.workerDestination(data.storage_hash,outputs.formats(route));} catch { /* fail closed */ }
      if(ready!==true){
        await update('finish',{state:'failed',code:'DESTINATION_UNAVAILABLE',cost_usd:0,basis:'not_started',metrics:{}});
        return {stop:true,state:'failed'};
      }
    }
    return {deadline:job.deadline,route,args:job.args};
  }
  if (op==='beat') return {deadline:job.deadline,stop:false};
  if (op==='input') {
    if (!route.input?.id||job.args.file_id!==route.input.id) reject();
    const f=await store.computeFile(job.run_id,route.input.id);
    if (f.sha256!==route.input.sha256||f.size!==route.input.bytes) reject();
    return {url:(await files.download({id:f.id})).url};
  }
  if (op==='output') {
    const {sha256,...spec}=artifacts.info(id,route.operation,data);
    const {file,url}=await files.beginWorkerArtifact({requestId:id,...spec,runId:job.run_id,threadId:job.thread_id,projectId:job.project_id});
    return {file_id:file.id,url};
  }
  if (op==='finish') {
    let file;
    if (data.artifact) {
      const spec=artifacts.info(id,route.operation,data.artifact);
      file=await store.fileByRequest({requestId:id});
      if (!file||file.id!==data.artifact.id||file.run_id!==job.run_id||file.name!==spec.name||
          file.mime!==spec.mime||file.size!==spec.size||file.kind!=='artifact'||data.state!=='completed') reject();
    }
    const result=receipt(data,route,file);
    if(result.state==='completed')require('./semantic').ranked(route,job.args?.text,result.text,file);
    if (!file) return update('finish',result);
    let record;
    try {
      record=await files.verifyWorkerArtifact({id:file.id,sha256:data.artifact.sha256,validate:async(buffer,mime)=>{
        await artifacts.validate(buffer,mime,route.operation,{model:route.model,text:job.args?.text});
        require('./image-size').verify(route.image_size,buffer,mime);
        if(route.engine==='voice'&&!require('./voice').disclosed(buffer))reject();
        const numeric=route.model===require('./tables').model;
        if(numeric||route.model===require('./rows-plan').model){
          if(!route.input?.id||job.args?.file_id!==route.input.id)reject();
          await files.verifyWorkerTable({runId:job.run_id,input:route.input,numeric,validate(input){
            try{
              if(numeric)require('./numeric-results').verify(route,input,job.args.text,buffer,mime);
              else require('./rows').verify(route,input,job.args.text,buffer,mime,result.text);
            }
            catch{reject();}
          }});
        }
        require('./semantic').embedding(route,buffer,mime);
        require('./visual').result(route,buffer,mime,job.args?.text);
        require('./browser').result(route,buffer,mime,job.args?.text);
        if(route.operation==='lora-training')require('./lora').inspect(buffer,{base:route.sha256});
      }});
    } catch(error) {
      // This claim has finished local execution. A definitive validation
      // failure must close the lease and invalidate the pending file. Do not
      // settle paid jobs or turn a temporary storage error into a failure.
      const refused=error?.studioSafe&&['INVALID_ARTIFACT','ARTIFACT_CHANGED','INVALID_WORKER_RECEIPT','FILE_CHANGED'].includes(error.code)||
        ['INVALID_TABLE','IMAGE_SIZE_MISMATCH','INVALID_ADAPTER'].includes(error?.workerCode);
      if(refused&&job.state==='running'&&route.location==='local'&&route.max_usd===0){
        await update('finish',receipt({state:'failed',code:'OUTPUT_REJECTED',metrics:data.metrics},route));
      }
      if(refused&&!error.studioSafe)reject();
      throw error;
    }
    return store.computePublish({worker,jobId:id,claimHash:hash(claim),payload:result,file:record});
  }
  reject();
}

async function handle(req,res,deps={}) {
  const env=deps.env||process.env, config=configuration(env);
  const auth=authenticate(req,config);
  if (!auth) return res.status(401).json({code:'WORKER_AUTH_REQUIRED'});
  try {
    const db=deps.db||require('../inventory-db').inventoryDb();
    const owner=ownerHash(env);
    const store=deps.store||createStudioStore({db,ownerHash:owner});
    const files=deps.files||createStudioFiles({db,store,ownerHash:owner});
    return res.status(200).json(await processRequest(auth,config,store,files));
  } catch(error) {
    const status=error.studioSafe?error.status:503;
    return res.status(status).json({code:error.studioSafe?error.code:'WORKER_UNAVAILABLE'});
  }
}
module.exports={handle,authenticate,processRequest,health,receipt,progress};
