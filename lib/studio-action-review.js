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
  const {price_lock,scope_lock,...routing}=task.routing;
  return {...task,routing};
}
async function plan(name,args,ctx){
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
module.exports={plan,verifySchedule,visible,requiresApproval:name=>names.has(name)};
