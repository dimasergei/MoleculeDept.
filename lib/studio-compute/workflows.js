'use strict';
const {problem}=require('../studio-network');
const {createStudioStore}=require('../studio-store');
const {input}=require('../studio-connections');
const {privateData}=require('../studio-knowledge/extract');
const {digest,ID,SHA}=require('./profiles');
const {UUID}=require('./protocol');
const {TASKS}=require('./registry');
const {SECRET,validateInput}=require('./payload');
const library=require('./model-library');
const specialists=require('./specialists');
const actions=new Set(['workflow_catalog','workflow_preview','workflow_save','workflow_open','workflow_delete']);
const prefix='studio-compute/workflow/';
const selected=routing=>routing?.model_id?.startsWith(prefix)===true;
const store=ctx=>ctx.store?.workflowSource?ctx.store:createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
const uuid=v=>typeof v==='string'&&UUID.test(v);
const version=v=>Number.isInteger(v)&&v>=1&&v<=100;
const shape=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
function check(ok){
  if(!ok)throw problem('INVALID_WORKFLOW','Choose an eligible completed job, a workflow version and valid inputs. Remove credentials and private identifiers.');
}
function stale(){
  throw problem('WORKFLOW_CHANGED','The source or worker changed. Review the workflow and its current profiles.',409);
}
// Only the original, approved graph is reusable. No results, worker handoffs,
// file names, file IDs, provider quotes or historical consents are projected.
function compile(source,keep) {
  const {job_id,step_id,direct,route,name,args}=source;
  const team=name==='delegate_work';
  check(uuid(job_id)&&uuid(step_id)&&typeof keep==='boolean'&&(!keep||direct===true));
  const rows=team?route.nodes:[{args,route,id:'task'}];
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=6&&(!team||args.steps?.length===rows.length));
  const steps=rows.map((row,i)=>{
    const r=row.route,s=team?args.steps[i]:args;
    check(Object.hasOwn(TASKS,r.operation)&&s.task===r.operation&&ID.test(r.profile)&&SHA.test(r.fingerprint)&&
      !['cache','voice','extension'].includes(r.engine)&&
      !['custom','model-install','model-remove','capability-test','voice-cloning'].includes(s.task));
    const attachment=team?!!s.attachment:!!s.file_id;
    const [type]=TASKS[s.task];
    const step={id:row.id,task:r.operation,profile:r.profile,attachment,
      ...(team?{role:row.role,after:row.after,read:row.read,
        ...(row.read.length?{max_handoff_bytes:row.max_bytes}:{}),...(row.file_from?{file_from:row.file_from}:{})}:{}),
      ...(Number.isInteger(s.seed)?{seed:s.seed}:{})};
    if(team)check(s.id===row.id&&s.role===row.role&&specialists.supports(s.role,s.task)&&r.max_usd===0&&r.location==='local');
    const fields=keep?{text:s.text||'',...(row.expect?{expect:row.expect}:{})}:{text:''};
    const binding={profile:r.profile,worker:r.worker,fingerprint:r.fingerprint,model:r.model,version:r.version,
      location:r.location,max_usd:r.max_usd,workflow:r.workflow??null,account:r.account??null,
      ...(r.acquisition?{acquisition:r.acquisition}:{})};
    return {step,fields,binding,input:type,required:!team||type==='text'||type==='code',checked:!!row.expect};
  });
  const recipe={schema:1,team,steps,context:team&&keep?args.context||'':'',attachment:steps.some(item=>item.step.attachment)};
  check(!privateData(recipe.context)&&steps.every(({fields})=>!privateData(fields.text)&&!privateData(fields.expect||'')));
  check(!SECRET.test(JSON.stringify(recipe))&&Buffer.byteLength(JSON.stringify(recipe))<=56000);
  return {job_id,recipe,can_keep:direct===true,digest:digest({step_id,recipe,keep})};
}
async function load(s,params){
  const original=await s.workflowSource(params);
  const {saved}=original;
  if(!saved||saved.id!==params.id||saved.version!==params.version)stale();
  const snapshot=compile(original,saved.keep_instructions);
  if(snapshot.digest!==saved.digest)stale();
  return {...snapshot,saved};
}
function matches(item,row){
  const {step,binding}=item;
  return row&&row.task===step.task&&row.id===step.profile&&library.current(row,binding)&&
    row.max_usd===binding.max_usd&&row.worker===binding.worker;
}
async function api(action,req,ctx){
  const s=store(ctx);
  if(action==='workflow_catalog'&&req.method==='GET')return {versions:await s.workflowCatalog()};
  if(req.method!=='POST')throw problem('METHOD_NOT_ALLOWED','Use POST for workflow reviews and changes.',405);
  const body=input(req);
  if(action==='workflow_open'||action==='workflow_delete'){
    check(uuid(body.id)&&version(body.version));
    if(action==='workflow_delete'){
      check(shape(body,['id','version','confirm'])&&body.confirm===true);
      return s.workflowDelete(body);
    }
    check(shape(body,['id','version']));
    const item=await load(s,body);
    const data=await require('./work').overview({...ctx,store:s});
    const checks=item.recipe.steps.map(entry=>{
      const row=data.profiles.find(p=>p.id===entry.step.profile);
      if(!matches(entry,row))return {state:'profile_changed'};
      return {state:row.state,guide:row.input_guide,estimate_usd:row.estimate_usd,seconds:row.seconds};
    });
    return {...item,checks,ready:checks.every(x=>x.state==='ready')};
  }
  const save=action==='workflow_save';
  check((save||action==='workflow_preview')&&uuid(body.job_id)&&typeof body.keep_instructions==='boolean'&&
    shape(body,['job_id','keep_instructions',...(save?['id','previous','request_id','title','digest','confirm']:[])]));
  const preview=compile(await s.workflowSource({job_id:body.job_id}),body.keep_instructions);
  if(!save)return preview;
  check(body.confirm===true&&uuid(body.id)&&uuid(body.request_id)&&Number.isInteger(body.previous)&&
    body.previous>=0&&body.previous<100&&typeof body.title==='string'&&body.title.trim()&&body.title.length<=80&&
    !/[\u0000-\u001f\u007f<>]/.test(body.title)&&!privateData(body.title));
  if(body.digest!==preview.digest)stale();
  return s.workflowSave({...body,title:body.title.trim()});
}
function edited(recipe,text){
  if(!recipe.team)return {...recipe.steps[0].step,text};
  const spec=specialists.parse(text);
  check(shape(spec,['steps','context'])&&spec.steps.length===recipe.steps.length&&
    (spec.context===undefined||typeof spec.context==='string'&&spec.context.length<=1800));
  for(const [i,row] of recipe.steps.entries()){
    const input=spec.steps[i];
    check(shape(input,[...Object.keys(row.step),'text','expect']));
    const {text,expect,...structure}=input;
    check(digest(structure)===digest(row.step)&&typeof text==='string'&&text.length<=8000&&(!row.required||text.trim())&&
      (row.checked?typeof expect==='string'&&expect.trim()&&expect.length<=512:expect===undefined));
  }
  return spec;
}
// Rebuild the ordinary compute call at submission and before the first step.
// This never carries forward a past job's budget, lease or confirmation.
async function call(run,ctx,config){
  const parts=run.routing.model_id.slice(prefix.length).split('/');
  const [id,v]=parts;
  check((parts.length===2||parts.length===3&&parts[2]==='team')&&uuid(id)&&/^[1-9]\d{0,2}$/.test(v)&&version(Number(v))&&run.mode==='work'&&!run.connection_ids?.length);
  const {recipe}=await load(store(ctx),{id,version:Number(v)});
  const files=run.attachment_ids||[];
  check(recipe.team===(parts.length===3)&&files.length===(recipe.attachment?1:0));
  for(const row of recipe.steps)if(!matches(row,config.profiles.find(p=>p.id===row.step.profile)))stale();
  const cost=recipe.steps[0].binding.max_usd;
  check(run.routing.mode===(cost?'fixed_paid':'fixed_free')&&run.routing.budget_usd===cost&&run.routing.allow_paid===!!cost);
  const parsed=edited(recipe,run.text);
  let args=parsed;
  if(!recipe.team){
    const {id,attachment,...spec}=parsed;
    args={...spec,...(attachment?{file_id:files[0]}:{})};
    validateInput(args);
  }
  return {id:'runtime_saved_'+run.id.replaceAll('-',''),type:'function',function:{
    name:recipe.team?'delegate_work':cost?'compute_run_paid':'compute_run',arguments:JSON.stringify(args)}};
}
// The planning slice can run on a different process or after an operator
// configuration change. Pin the plan again before showing the approval.
async function verifyPlan(ctx,action,args,plan,data){
  const run=ctx.run;
  if(!selected(run.routing))return plan;
  const proposed=await call(run,ctx,data);
  if(proposed.function.name!==action||digest(JSON.parse(proposed.function.arguments))!==digest(args))stale();
  const steps=plan.operation==='specialists'?plan.nodes.map(n=>n.route):[plan];
  for(const r of steps)if(!data.profiles.some(p=>library.current(p,r)))stale();
  return plan;
}
module.exports={actions,selected,api,call,compile,edited,verifyPlan};
