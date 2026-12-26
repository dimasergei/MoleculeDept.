'use strict';

// The model proposes the arguments. The owner sees the public review, while
// account bindings stay in the private checkpoint. Neither a previous model
// call nor the tool arguments can authorize a new schedule or an image.
const {isDeepStrictEqual}=require('node:util');
const {digest}=require('./studio-compute/profiles');
const {normalizeRouting}=require('./studio-provider');
const {problem}=require('./studio-network');
const names=new Set(['schedule_task','cancel_scheduled_task','generate_image','generate_image_paid']);
const changed=()=>problem('ACTION_REVIEW_CHANGED','This request has changed. Review the current task or image terms before trying again.',409);
function visible(task){
  // A task saved with a model that is gone has no route. It is listed as it is, so the owner can change or cancel it.
  if(!task.routing)return task;
  const {price_lock,scope_lock,...routing}=task.routing;
  return {...task,routing};
}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// A request for one of the owner's computers that the owner approves first: ssh_exec, git_commit and git_push
// always, a write only outside the paired work folders. This is the bare request. The task loop asks the computer
// what it would do and adds that as the review the owner reads; nothing here trusts the model's wording.
async function computerPlan(args,ctx){
  const devices=require('./studio-devices');
  if(!devices.approvalOperation(args?.operation)||typeof args.device_id!=='string'||!UUID.test(args.device_id))return null;
  const store=ctx.store||require('./studio-store').createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const id=args.device_id.toLowerCase(),row=await store.recordGet({namespace:'device',key:id});
  const need=row?devices.approvalNeeded(row,args.operation,args.args):null;
  return need?{kind:'computer',gate:need.gate,operation:args.operation,device_id:id,device:need.device,...(need.target?{target:need.target}:{})}:null;
}
async function plan(name,args,ctx){
  if(name==='computer_action'){const computer=await computerPlan(args,ctx);if(computer)return computer;}
  if(name==='computer_action'&&args.operation==='suite_invoke'&&!args.args?.approval_id){
    const suite=require('../companion/suite-control.cjs');
    try{suite.input(args.args);}catch(error){throw problem('INVALID_SUITE_REQUEST',error.message,400);}
    const op=suite.manifest.find(x=>x.name===args.args.name&&x.risk==='approval');
    if(op){
      const input={name:op.name,params:args.args.params||{},query:args.args.query||{},body:args.args.body||{}};
      return {kind:'suite_native',review:{name:op.name,description:op.desc},binding:suite.digest(input),device_id:args.device_id};
    }
  }
  if(!names.has(name))return null;
  if(name==='generate_image'||name==='generate_image_paid'){
    const media=await require('./studio-media').review({...args,allow_paid:name==='generate_image_paid'},ctx);
    return {kind:'image',media,review:media.review};
  }
  const store=ctx.store||require('./studio-store').createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  if(name==='cancel_scheduled_task'){
    const row=await store.recordGet({namespace:'schedule',key:args.id});
    if(!row||row.version!==args.version)throw changed();
    return {kind:'schedule_delete',review:{name:row.value.name,version:row.version}};
  }
  const when=Date.parse(args.start_at);
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(args.start_at)||
      !Number.isFinite(when)||when<=Date.now()||!args.prompt?.trim()||!args.name?.trim())
    throw problem('INVALID_SCHEDULE','Use a future start time, task name and instructions.');
  const ids=[...new Set(ctx.enabled_connection_ids||ctx.run.connection_ids||[])];
  const plugins=await Promise.all(ids.map(async id=>{
    const row=await store.recordGet({namespace:'connection',key:id});
    if(!row||row.value.state!=='connected'||row.value.cost_kind!=='free')
      throw problem('INVALID_SCHEDULE','Use Tasks to schedule with connected, free plugins only.',409);
    return {id,name:row.value.name,version:row.version};
  }));
  let routing=normalizeRouting(ctx.run.routing);
  if(routing.model_id?.startsWith('free/'))throw problem('INVALID_SCHEDULE','Choose a scheduled model in Tasks. This model is interactive only.',409);
  const review={plugins:plugins.map(p=>p.name),start:new Date(when).toISOString(),
    interval_minutes:args.interval_minutes??null,model:routing.model_id||null,maximum_usd:0,scope:'venice'};
  if(routing.allow_paid){
    const auto=routing.mode==='auto_paid';
    const selection=auto?{provider_scope:routing.provider_scope||'venice'}:
      {model_id:routing.model_id,...(routing.reasoning_effort?{reasoning_effort:routing.reasoning_effort}:{})};
    const q=await require('./studio-compute/hosted-review').price({mode:'work',...selection,
      draft_bytes:Buffer.byteLength(JSON.stringify(args.prompt.trim())),attachments:[]},{...ctx,store});
    if(routing.price_lock&&routing.price_lock!==q.price_lock||routing.scope_lock&&routing.scope_lock!==q.scope_lock)
      throw changed();
    const budget=routing.budget_usd??Math.min(q.remaining_usd??Infinity,Math.ceil(q.context_usd*300)/100);
    if(budget<q.estimate_usd||q.remaining_usd!==null&&q.remaining_usd<q.estimate_usd)
      throw problem('BUDGET_EXCEEDED','A scheduled call exceeds the available limit. Review the per-run price in Tasks.',409);
    routing=normalizeRouting({...routing,...selection,budget_usd:budget,
      ...(auto?{scope_lock:q.scope_lock}:{price_lock:q.price_lock})});
    Object.assign(review,{scope:auto?q.provider_scope:q.provider,maximum_usd:routing.budget_usd,
      context_usd:q.context_usd,...(auto?{groups:q.groups}:{})});
  }
  return {kind:'schedule',routing,review,binding:digest([ctx.run.id,ctx.actor.owner_hash,ctx.run.project_id,plugins,args])};
}
async function verifySchedule(ctx){
  try{
    if(ctx.run?.mode!=='work'||!ctx.step_id||ctx.approved!==true||!ctx.action_plan||
       !isDeepStrictEqual(ctx.action_plan,await plan(ctx.tool_id,ctx.args,ctx)))throw changed();
  }catch(err){
    if(err&&typeof err==='object')err.effect_not_started=true;
    throw err;
  }
}
async function verifySuite(ctx){
  if(ctx.approved!==true||!ctx.step_id||ctx.action_plan?.kind!=='suite_native'||!isDeepStrictEqual(ctx.action_plan,await plan(ctx.tool_id,ctx.args,ctx)))throw changed();
  return {fingerprint:ctx.action_plan.binding};
}
// What travels to the computer with an approved request: the fingerprint of what the owner read on the card, which
// the computer compares with what it is about to do, or the owner's grant for the rest of this task. It is taken
// from the task's private checkpoint and only for the step the owner answered.
function verifyComputer(ctx){
  const saved=ctx.action_plan,args=ctx.args||{};
  const stale=()=>Object.assign(problem('ACTION_REVIEW_CHANGED','This computer request is not the one the owner approved, so nothing was run. Ask again to get a fresh approval.',409),{effect_not_started:true});
  if(ctx.approved!==true||!ctx.step_id||saved?.kind!=='computer'||saved.operation!==args.operation||saved.device_id!==String(args.device_id||'').toLowerCase())throw stale();
  if(saved.grant==='run')return {grant:'run',...(typeof saved.folder==='string'&&saved.folder?{folder:saved.folder}:{})};
  if(!/^[a-f0-9]{64}$/.test(saved.binding||''))throw stale();
  return {fingerprint:saved.binding};
}
module.exports={plan,verifySchedule,verifySuite,verifyComputer,visible,requiresApproval:name=>names.has(name)};
