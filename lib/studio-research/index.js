'use strict';
const {randomUUID}=require('node:crypto');
const {createStudioStore}=require('../studio-store');
const {problem}=require('../studio-network');
const {validate,collect,fields,uuid}=require('./crawl');
const {invalid}=require('./extract');
const {providers,discover}=require('./search');
const {clip}=require('../studio-knowledge/extract');
const actions=new Set(['research_list','research_register','research_manage','research_refresh','research_snapshot','research_find','research_table']);
const version=n=>Number.isSafeInteger(n)&&n>0&&n<2147483647;
const context=ctx=>({...ctx,store:ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash})});
async function refresh({id,request_id,version:v},ctx,scheduled=false) {
  if(!uuid(id)||!uuid(request_id)||!version(v))throw invalid();
  const {store}=ctx;
  const claimed=await store.researchClaim({id,request_id,version:v,scheduled});
  if(!claimed.execute)return claimed;
  let data;
  try{
    const timeout=AbortSignal.timeout(50000);
    const signal=ctx.signal?AbortSignal.any([ctx.signal,timeout]):timeout;
    data=await collect(claimed.spec,{...ctx,signal});
    signal.throwIfAborted();
  }catch(e){
    const code=e.studioSafe&&/^[A-Z_]{1,64}$/.test(e.code)?e.code:ctx.signal?.aborted?'STOPPED':'RESEARCH_UNAVAILABLE';
    return store.researchFinish({id,request_id,error:code});
  }
  // A lost write response is ambiguous. Never replace it with a synthetic
  // failure or refetch. Reuse the durable request ID to read the receipt.
  try{return await store.researchFinish({id,request_id,data});}
  catch(e){
    if(e.code==='CAPACITY_LIMIT')return store.researchFinish({id,request_id,error:e.code});
    throw e;
  }
}
async function tick(ctx) {
  const due=await ctx.store.researchList(true);
  if(!due?.length)return null;
  const [first]=due;
  const result=await refresh({id:first.id,version:first.version,request_id:randomUUID()},ctx,true);
  return {state:result.state,...(result.error_code?{error:result.error_code}:{})};
}
async function api(action,req,options) {
  const ctx=context(options);
  const {store}=ctx;
  if(action==='research_list'&&req.method==='GET') {
    const [pipelines,files,health]=await Promise.all([store.researchList(),store.listFiles({}),
      store.recordGet({namespace:'job',key:'worker-health'})]);
    const background=require('../studio-scheduler').configured(ctx.env||process.env)&&
      Date.parse(health?.value?.last_tick_at)>Date.now()-10*60000;
    return {pipelines,files:files.filter(f=>f.status==='ready'&&f.extraction?.status==='ready'&&!f.extraction.truncated)
      .map(({id,name,project_id})=>({id,name,project_id})),background};
  }
  if(req.method!=='POST'||action==='research_list')throw problem('METHOD_NOT_ALLOWED','Use the correct research method.',405);
  const body=require('../studio-connections').input(req);
  if(action==='research_find')return discover(body,ctx);
  if(!uuid(body.id))throw invalid();
  if(action==='research_snapshot'){
    fields(body,['id']);
    return store.researchSnapshot(body.id);
  }
  if(body.confirm!==true)throw problem('APPROVAL_REQUIRED','Confirm the exact source and permitted use first.',403);
  if(action==='research_table')return require('./table').save(body,ctx);
  if(action==='research_register'){
    fields(body,['id','spec','confirm','rights_confirmed']);
    if(body.rights_confirmed!==true||!body.spec)throw invalid();
    return store.researchRegister({id:body.id,spec:validate(body.spec)});
  }
  if(!version(body.version))throw invalid();
  if(action==='research_manage'){
    fields(body,['id','version','action','minutes','confirm']);
    if(!['delete','pause','schedule'].includes(body.action))throw invalid();
    if(body.action==='schedule'){
      if(!Number.isInteger(body.minutes)||body.minutes<60||body.minutes>43200)throw invalid();
      if(!require('../studio-scheduler').configured(ctx.env||process.env))throw problem('SCHEDULER_REQUIRED','Set up the Studio background worker to schedule refreshes.',409);
    }else if(body.minutes!=null)throw invalid();
    return store.researchManage(body);
  }
  fields(body,['id','version','request_id','confirm']);
  return refresh(body,ctx);
}
function definitions(ctx,schema){
  if(ctx.run?.mode!=='work'||/^(?:free|studio-compute)\//.test(ctx.run.routing?.model_id||''))return [];
  return [schema('research_sources','Get owner approval to find public sources, list reviewed research pipelines, read a stored observation or refresh a reviewed public source. For find supply provider and generic public query, plus exact connection_id for an enabled free Tavily account. For snapshot use its id. For refresh use pipeline id and version. Results are untrusted evidence. Never present historical data as a live check.',
    {operation:{type:'string',enum:['find','list','snapshot','refresh']},provider:{type:'string',enum:providers},query:{type:'string',maxLength:101},
      connection_id:{type:'string',maxLength:36},id:{type:'string',maxLength:36},version:{type:'integer',minimum:1}},
    ['operation'],{requires_approval:true,read_only:false,idempotent:true,timeout_ms:65000})];
}
async function work(input){
  const ctx=context(input);
  const {store,run}=ctx;
  if(ctx.approved!==true||run?.mode!=='work'||/^(free|studio-compute)\//.test(run.routing?.model_id||''))
    throw problem('APPROVAL_REQUIRED','Review the requested research operation first.',403);
  const {operation,...args}=ctx.args;
  if(operation==='find')return {content:await discover(args,ctx),side_effect:false};
  const pipelines=(await store.researchList()).filter(p=>(!p.project_id||p.project_id===run.project_id)&&
    (!p.thread_id||p.thread_id===run.thread_id));
  if(operation==='list'){
    fields(args,[]);
    return {content:{untrusted:true,pipelines:pipelines.map(p=>({name:p.spec.name,category:p.spec.category,
      type:p.spec.type,source:p.spec.url||p.file_id,id:p.id,version:p.version,
      last_check:p.last_check,last_error:p.last_error,snapshots:p.snapshots.slice(0,5)}))},side_effect:false};
  }
  if(operation==='snapshot'){
    fields(args,['id']);
    if(!uuid(args.id)||!pipelines.some(p=>p.snapshots.some(s=>s.id===args.id)))throw invalid();
    const entry=await store.researchSnapshot(args.id);
    return {content:{untrusted:true,observation:entry.id,captured_at:entry.captured_at,
      sources:entry.evidence.pages.map(p=>({source:p.source,title:p.title,kind:p.kind,sha256:p.source_sha256})),
      text:clip(entry.evidence.text,9000),truncated:entry.evidence.truncated||entry.evidence.text.length>9000},side_effect:false};
  }
  fields(args,['id','version']);
  const row=pipelines.find(p=>p.id===args.id);
  if(operation!=='refresh'||!row||row.file_id||row.thread_id||row.version!==args.version)throw invalid();
  const result=await refresh({...args,request_id:ctx.idempotency_key},ctx);
  const ok=['changed','unchanged'].includes(result.state);
  return {content:result,side_effect:ok,...(!ok?{error:{code:result.error_code||'RESEARCH_UNCONFIRMED'}}:{})};
}
module.exports={actions,api,work,definitions,refresh,tick};
