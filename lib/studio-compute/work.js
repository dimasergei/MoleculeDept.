'use strict';
const {problem}=require('../studio-network');
const {createStudioStore}=require('../studio-store');
const {configuration,instances,choose,fits,availableBudget}=require('./profiles');
const {TASKS,classify}=require('./registry');
const capabilities=require('../studio-capabilities/catalogue');
const {defaults}=require('./policy');

const {UUID,SECRET,validateInput}=require('./payload');
const store=ctx=>ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
const specialists=require('./specialists');
const {guidance}=require('./guidance');
const library=require('./model-library');
const isCompute=name=>name==='delegate_work'||name==='compute_run'||name==='compute_run_paid';

function definitions(ctx,schema,config=configuration(ctx.env||process.env)) {
  const {configured}=config,profiles=config.profiles.filter(library.allowed);
  if (!configured) return [];
  // An enrolled reference is usable only through its exact direct Work route.
  const callable=profiles.filter(p=>p.engine!=='voice'||ctx.run?.routing?.model_id==='studio-compute/profile/'+p.id);
  const tasks=[...new Set(callable.map(p=>p.task))].sort();
  if(!tasks.length)return [];
  const result=[schema('compute_catalog','Check verified worker capabilities, healthy models, load and cost limits for this Work task. Ask before sharing sensitive input. Catalogue listings cannot execute.',{
    task:{type:'string',enum:tasks}
  })];
  for (const paid of [false,true]) {
    const options=callable.filter(p=>(p.max_usd>0)===paid);
    if (!options.length) continue;
    result.push(schema(paid?'compute_run_paid':'compute_run',
      (paid?'Request a specifically selected paid GPU profile. ':'Request an authorized zero-charge worker. ')+
      'Only use for the requested task. The owner reviews the exact input, profile and budget. For Python, Node or shell supply source in text. Use input_guide from compute_catalog for structured requests. For other tasks supply a prompt. Only attach a file from this run. Check compute_catalog first. Never include credentials. Do not retry an uncertain job.',
      {task:{type:'string',enum:[...new Set(options.map(p=>p.task))].sort()},
        profile:{type:'string',enum:options.map(p=>p.id).sort()},
        capability_id:{type:'string',maxLength:36},text:{type:'string',maxLength:16000},file_id:{type:'string',maxLength:36},seed:{type:'integer',minimum:0,maximum:2147483647},
        local_only:{type:'boolean'}},
      paid?['task','profile']:['task'],{requires_approval:true,read_only:false,idempotent:true,timeout_ms:15000,
        cost_kind:paid?'paid':'free',max_cost_usd:Math.max(...options.map(p=>p.max_usd))}));
  }
  return [...result,...specialists.definition(profiles,schema)];
}
// The connection banner must distinguish an authenticated model account
// from a usable Work route. Do not publish worker IDs or provider settings.
async function readiness(ctx){
  const config=configuration(ctx.env);
  const empty={state:'needs_connection',local_free:0,free:0,tasks:[]};
  if(config.invalid)return {...empty,state:'error'};
  if(!config.configured)return empty;
  const s=store(ctx);
  const [resolved,current,billing,registry]=await Promise.all([library.resolve({...ctx,store:s},config),s.computeOverview(),s.resourceSettings(),
    config.profiles.some(p=>p.engine==='extension')?s.capabilities():null]);
  const policy=billing.policy||defaults;
  const remaining=availableBudget({...billing,policy});
  const profiles=instances(resolved,current,policy).map(row=>library.status(row,current.workers,resolved.registry?.versions));
  const adapters=registry?capabilities.list(registry,profiles,current.workers,Date.now(),policy).filter(v=>v.operational):[];
  const ready=profiles.filter(p=>p.state==='ready'&&!['cache','voice'].includes(p.engine)&&p.max_usd<=remaining&&
    p.model.hardware?.compatible!==false&&(p.engine!=='extension'||adapters.some(v=>v.run_profile===p.id)));
  const free=ready.filter(p=>!p.max_usd);
  return {state:ready.length?'ready':'needs_connection',local_free:free.filter(p=>p.location==='local').length,
    free:free.length,tasks:[...new Set(ready.map(p=>p.task))].sort()};
}
async function overview(ctx) {
  const s=store(ctx);
  const config=await library.resolve({...ctx,store:s});
  const [current,billing,bills,registry]=await Promise.all([s.computeOverview(),s.resourceSettings(),s.computeBills?.(),
    config.profiles.some(p=>p.engine==='extension')?s.capabilities():null]);
  if (bills) current.jobs=current.jobs.map(job=>bills[job.id]?{...job,bill:bills[job.id],
    cost_usd:bills[job.id].total_usd,basis:'reconciled'}:job);
  const policy=billing.policy||{...defaults,version:0};
  const profiles=instances(config,current,policy)
    .map(row=>library.status(row,current.workers,config.registry?.versions))
    .map(row=>({...row,input_guide:guidance(row),specialists:specialists.availableRoles(row)}));
  const models=library.summary(config,current.workers,profiles,current.jobs);
  return {...current,...(models?{library:models}:{}),billing:{...billing,policy},profiles,
    ...(registry?{capabilities:{versions:capabilities.list(registry,profiles,current.workers,Date.now(),policy),events:registry.events}}:{}),
    configured:config.configured,invalid:!!config.invalid};
}
function summary(row) {
  return {profile:row.id,task:row.task,engine:row.engine,location:row.location,model:row.model.id,version:row.version,...(row.workflow?{workflow:row.workflow}:{}),
    state:row.state,queue:row.queue,max_usd:row.max_usd,estimate_usd:row.estimate_usd,expected_ms:row.expected_ms,
    seconds:row.seconds,requires_voice_consent:row.requires_voice_consent,input_guide:row.input_guide,
    context_length:row.model.context_length,max_output:row.model.max_output};
}
async function catalog(ctx) {
  const {profiles,capabilities:catalogue}=await overview(ctx);
  const attached=ctx.run.attachment_ids;
  const file=!ctx.args.task&&attached?.length===1?await store(ctx).computeFile(ctx.run.id,attached[0]):null;
  const task=ctx.args.task||(!attached?.length&&require('../studio-capabilities/intent').parse(ctx.run.text)?'custom':
    classify(ctx.run.text,{mime:file?.status==='ready'?file.mime:null}));
  const allowed=profiles.filter(r=>library.allowed(r)&&r.engine!=='voice'&&(!r.max_usd||ctx.run.routing.allow_paid===true));
  const policy=ctx.run.routing;
  const specialistsByRole=Object.fromEntries(specialists.roles.map(role=>[role,allowed.filter(p=>p.specialists.includes(role)).map(p=>p.id)]));
  return {content:{suggested_task:task,specialists:specialistsByRole,billing:policy.allow_paid?'explicit_approval_required':'free_only',
    profiles:allowed.filter(r=>r.engine!=='extension'&&(!ctx.args.task||r.task===task)).map(summary),
    extensions:(catalogue?.versions||[]).filter(v=>v.operational).map(v=>({task:'custom',capability_id:v.id,
      profile:v.run_profile,version:v.plan.version,adapter:v.plan.key,permission:'offline-only'}))},side_effect:false};
}
async function plan(name,args,ctx) {
  const paid=name==='compute_run_paid';
  if (ctx.run?.mode!=='work'||!isCompute(name)||ctx.run.routing?.model_id?.startsWith('free/')||
      (paid&&ctx.run.routing?.allow_paid!==true)) throw problem('ACCESS_DENIED','Choose an authorized Work route.',403);
  const data=await overview(ctx);
  const result=await (name==='delegate_work'?specialists.plan(args,ctx,data,resolve):resolve(args,ctx,data,{paid}));
  return require('./workflows').verifyPlan(ctx,name,args,result,data);
}
async function resolve(args,ctx,data,{paid=false,fromArtifact=false,transfer,extraBytes=0}) {
  const input=validateInput(args,{fromArtifact});
  const {profiles,billing}=data;
  const remaining=ctx.run.budget_usd==null?Infinity:Number(ctx.run.budget_usd)-Number(ctx.run.spent_usd)-Number(ctx.run.reserved_usd);
  let file=null,base=null;
  if (args.file_id) {
    const value=await store(ctx).computeFile(ctx.run.id,args.file_id);
    if (value.status!=='ready'||(!ctx.run.attachment_ids?.includes(value.id)&&!(value.run_id===ctx.run.id&&value.kind==='artifact'))||
        (input!=='file'&&!value.mime.startsWith(input+'/'))||!value.sha256)
      throw problem('INVALID_COMPUTE_FILE','Attach a compatible ready file to this run.',403);
    if(args.task==='lora-to-image') {
      base=value.trained_on;
      if(value.kind!=='artifact'||value.mime!==require('./lora').mime||!base||value.size>billing.policy.storage_bytes)
        throw problem('ADAPTER_MISMATCH','Attach a completed Studio LoRA and allow enough temporary storage.',409);
    }
    file={id:value.id,name:value.name,mime:value.mime,bytes:value.size,sha256:value.sha256};
  }
  // Only the DB transaction can supply a prior job's private file. Plan
  // against the reviewed format here without inventing file IDs or sizes.
  const inputFile=transfer?{mime:transfer.mime}:file;
  const visual=require('./visual');
  const mesh=require('./mesh');
  const rows=require('./rows-plan');
  const browser=require('./browser');
  if(args.task===browser.task&&(!browser.accepts({model:{id:browser.model},task:args.task},file,args.text)||args.seed!=null))
    throw problem('INVALID_BROWSER_INPUT','Attach a saved HTML file up to 1 MiB. Ask to read the page, extract a table or supply a supported list of offline steps.');
  const media=require('./media-intent');
  const sized=profiles.filter(p=>p.task===args.task&&media.accepts(p,file,args.text,!!args.profile)&&(fromArtifact||visual.accepts(p,file,args.text))&&
    rows.accepts(p,inputFile,args.text)&&mesh.accepts(p,fromArtifact?{mime:'image/png'}:file,args.text)&&(p.engine==='extension')===!!args.capability_id&&fits(p,args.text,extraBytes)&&(!base||p.model.sha256===base));
  const row=choose(sized,{task:args.task,text:args.text,profile:args.profile,paid,remaining:availableBudget(billing,remaining),localOnly:args.local_only===true,inputs:[input]});
  if(row?.model.id===rows.model&&args.seed!=null)
    throw problem('INVALID_COMPUTE_INPUT','Table operations do not use a seed.');
  const tables=require('./tables');
  if(!row&&args.task==='training'&&profiles.some(p=>p.task===args.task&&p.model.id===tables.model&&
    (!args.profile||p.id===args.profile))&&!tables.training(args.text))
    throw problem('INVALID_DATASET','Choose “Train a linear regression model” or “Train a binary classifier”. The last column must be the target.');
  if(!row&&args.task===rows.task&&profiles.some(p=>p.task===rows.task&&(!args.profile||p.id===args.profile)&&
    (p.model.id===rows.model&&!rows.accepts(p,inputFile,args.text)||p.model.id===tables.model&&!tables.fits(p,args.text))))
    throw problem('INVALID_DATASET','Choose table tools for CSV or JSON up to 2 MiB. Try “Group by Region and sum Revenue” or “Sort by Price descending”. Numeric summaries only measure columns.');
  if(!row&&args.task==='reranking'&&profiles.some(p=>p.task===args.task&&require('./semantic').typed(p)&&(!args.profile||args.profile===p.id))&&
      !require('./semantic').ranking(args.text))
    throw problem('INVALID_RANKING','Enter a JSON query and a list of 1 to 50 documents to rank.');
  if(!row&&profiles.some(p=>p.task===args.task&&p.model.id===mesh.model&&(!args.profile||args.profile===p.id)&&!mesh.accepts(p,file,args.text)))
    throw problem('INVALID_SHAPE','Choose box, cylinder, sphere, torus, bottle or vase. Specify dimensions, such as 80 mm wide and 180 mm tall. For a relief attach one image up to 12 MiB.');
  if(!row){
    const intended=profiles.filter(p=>p.task===args.task&&(!args.profile||p.id===args.profile));
    if(intended.length&&intended.every(p=>!media.accepts(p,file,args.text,!!args.profile)))
      throw problem('UNSUPPORTED_WORKFLOW','The selected workflow does not support this file or request. Review its input instructions in Infrastructure.',409);
  }
  if(!row||row.task==='lora-to-image'&&!file)throw problem('COMPUTE_UNAVAILABLE','No healthy worker matches the selected capability and resource limits. Check Infrastructure.',409);
  if(row.task==='audio-classification'&&args.seed!=null&&
    (require('./sound').known(row)||row.model.id==='signal-analysis'))
    throw problem('INVALID_COMPUTE_INPUT','This audio classifier does not accept a random seed.');
  if(row.task==='lora-to-image'){
    const current=data.workers.find(w=>w.id===row.worker)?.health?.storage_bytes;
    if(!Number.isSafeInteger(current)||current+file.bytes>billing.policy.storage_bytes)
      throw problem('STORAGE_LIMIT','Allow enough temporary model storage before rendering.',409);
  }
  if(row.model.id===tables.model&&!tables.input(row,inputFile,args.text))
    throw problem('INVALID_DATASET',row.workflow==='predict-v1'?
      'Attach the fitted JSON model. Enter a JSON rows array with one numeric vector per prediction.':
      'Use a numeric CSV or JSON table up to 8 MiB. The final column is the training target.');
  const training=['training','lora-training'].includes(row.task);
  if(row.workflow==='train-sd-v1'&&(!['image/jpeg','image/png'].includes(file?.mime)||!args.text?.trim()||args.text.length>1024))
    throw problem('INVALID_TRAINING_INPUT','Attach a licensed JPEG or PNG and supply a caption of up to 1,024 characters.');
  if(row.engine==='voice'){
    const original=configuration(ctx.env||process.env).profiles.find(p=>p.fingerprint===row.fingerprint);
    if(!original||ctx.run.routing.model_id!=='studio-compute/profile/'+row.id||ctx.run.routing.allow_paid!==false||
      !ctx.run.attachment_ids?.includes(file?.id)||!require('./voice').authorized(original,file))
      throw problem('VOICE_AUTHORIZATION_REQUIRED','Select the original approved voice recording and its active local profile.',403);
  }
  const policy=billing.policy;
  return {profile:row.id,fingerprint:row.fingerprint,worker:row.worker,operation:row.task,engine:row.engine,location:row.location,
    version:row.version,...(row.workflow?{workflow:row.workflow}:{}),model:row.model.id,account:row.account,seconds:row.seconds,estimate_usd:row.estimate_usd,max_usd:row.max_usd,
    download_bytes:row.download_bytes,storage_bytes:row.task==='lora-to-image'?file.bytes:row.storage_bytes,storage_limit:policy.storage_bytes,policy_version:policy.version,
    ...(row.image_size?{image_size:row.image_size}:{}),
    ...(row.acquisition?{acquisition:row.acquisition}:{}),
    ...(row.weights?{weights:row.weights,download_limit:policy.download_bytes}:{}),
    ...(row.model.sha256?{sha256:row.model.sha256,source:row.model.source,license:row.model.license}:{}),
    ...(training?{requires_training_rights:true}:{}),...(row.voice?{voice:row.voice}:{}),...capabilities.route(row,args,data),requires_voice_consent:row.requires_voice_consent,input:file,...(row.quote?{quote:row.quote}:{}),
    reason:media.summary(row,args.text)||(args.profile?'Selected profile matches the task and policy.':'Selected a healthy '+row.location+' worker for '+args.task+' with no provider charge.')};
}
async function dispatch(ctx) {
  const route=ctx.compute;
  const team=ctx.tool_id==='delegate_work';
  if (ctx.approved!==true||!route||ctx.run?.mode!=='work'||!UUID.test(ctx.step_id)||!UUID.test(ctx.idempotency_key)||
      (ctx.job_id&&ctx.job_id!==ctx.idempotency_key)||route.operation!==(team?'specialists':ctx.args.task)||
      (route.max_usd>0 && (ctx.tool_id!=='compute_run_paid'||ctx.run.routing?.allow_paid!==true)))
    throw Object.assign(problem('APPROVAL_REQUIRED','Approve this exact compute job in Work first.',403),{effect_not_started:true});
  if(team) {
    const tasks=await store(ctx).specialists({jobId:ctx.idempotency_key,runId:ctx.run.id,
      stepId:ctx.step_id,leaseToken:ctx.lease?.p_lease_token,leaseEpoch:ctx.lease?.p_lease_epoch});
    const natural=['studio-compute/local','studio-compute/auto'].includes(ctx.run.routing?.model_id);
    return specialists.result(ctx.idempotency_key,tasks,route.nodes,natural);
  }
  let job;
  try {
    job=await store(ctx).computeEnqueue({jobId:ctx.idempotency_key,runId:ctx.run.id,stepId:ctx.step_id});
  } catch (error) {
    if (['WORKER_OFFLINE','BUDGET_EXCEEDED','CAPACITY_LIMIT'].includes(error.code)) {
      return {content:{status:'not_started',error:{code:error.code,message:error.message}},error:{code:error.code},cost_usd:0};
    }
    throw error;
  }
  if (['queued','claimed','running'].includes(job.state)) {
    return {pending:true,job_id:job.id,content:{status:job.state,operation:route.operation,progress:job.progress}};
  }
  const value=job.result||{};
  const cost=value.cost_usd??(value.code==='QUEUE_EXPIRED'?0:route.max_usd);
  if (job.state==='uncertain') throw problem('RECONCILIATION_REQUIRED','Worker outcome is uncertain. Check the original job before taking another action.',409);
  const receipt={job_id:job.id,state:job.state,worker:route.worker,profile:route.profile,
    ...(route.engine==='extension'&&route.operation==='capability-test'&&job.state==='completed'?{adapter_test:{
      id:route.extension.id,digest:route.extension.digest,version:route.extension.plan.version}}:{}),
    ...(require('./sound').known(route)?{workflow:route.workflow}:{}),
    ...(!['cache','extension','voice'].includes(route.engine)&&job.state==='completed'?{reusable:true}:{}),
    ...(route.engine==='cache'&&job.state==='completed'?{model_set:route.weights.id,operation:route.operation,
      ...(route.acquisition?{library_version:route.acquisition.id}:{})}:{}),
    ...(value.code?{code:value.code}:{}),metrics:value.metrics||{},billing_source:value.basis||'estimate',cost_usd:cost};
  if (job.state!=='completed') return {content:receipt,error:{code:value.code||'COMPUTE_FAILED'},cost_usd:cost,receipt};
  return {content:{...receipt,output:value.text||'',artifact_ids:value.artifact_ids||[],untrusted:true},
    receipt,artifact_ids:value.artifact_ids||[],cost_usd:cost,billing_source:receipt.billing_source,side_effect:true};
}
module.exports={definitions,overview,readiness,summary,catalog,validateInput,plan,dispatch,isCompute,SECRET};
