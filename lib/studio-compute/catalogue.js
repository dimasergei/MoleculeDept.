'use strict';

// Read-only snapshot for Infrastructure. The provider modules have already
// resolved account access. Discovery and historical evidence convey no grant.
const {hosted}=require('./registry');
const {SECRET}=require('./patterns');
const {createStudioStore}=require('../studio-store');
const accounts=new Set(['free','openai','venice']);
const label=/^[a-z0-9~][a-z0-9._~:/@+-]{0,199}$/i;
function project(catalogue,history,now=Date.now()){
  const connected=new Set(catalogue.providers.filter(p=>p.connected===true&&accounts.has(p.id)).map(p=>p.id));
  const count=new Map();
  for(const r of catalogue.models)count.set(r.id,1+(count.get(r.id)||0));
  const models=[];
  for(const r of catalogue.models){
    if(!accounts.has(r.provider)||typeof r.id!=='string'||!label.test(r.id)||SECRET.test(r.id))continue;
    const pool=r.provider==='free';
    if(pool&&(!r.free_catalog||!r.free||!r.id.startsWith('free/'+r.provider_id+'/')||
       !/^[a-z0-9-]{1,48}$/i.test(r.provider_id)||SECRET.test(r.provider_id)))continue;
    const unique=count.get(r.id)===1;
    const stats=unique&&history&&Object.hasOwn(history,r.id)?history[r.id]:null;
    const recent=Number.isSafeInteger(stats?.successes)&&stats.successes>0&&Date.parse(stats.verified_at)<=now;
    const cooling=Date.parse(stats?.cooldown_until)>now;
    const state=!unique?'ambiguous':!connected.has(r.provider)||r.available===false||pool&&r.available!==true?
      'catalogue':cooling?'cooldown':'connected';
    // Copy only fields emitted by the trusted adapters. A stale benchmark
    // never overrides a disconnected account or a live cooldown.
    const model=hosted({
      id:r.id,name:typeof r.name==='string'&&!SECRET.test(r.name)?r.name:r.id,
      provider:pool?r.provider_id:r.provider,
      architecture:{input_modalities:r.architecture?.input_modalities,output_modalities:r.architecture?.output_modalities},
      supported_parameters:r.supported_parameters,optimized_for_code:r.optimized_for_code,
      capabilities:{streaming:r.capabilities?.streaming},context_length:r.context_length,top_provider:r.top_provider,
      pricing:{prompt:r.pricing?.prompt,completion:r.pricing?.completion,request:r.pricing?.request,dynamic:r.dynamic},
      catalog_only:state==='catalogue'||state==='ambiguous',available:state==='connected',
      health:state==='cooldown'?'degraded':'unknown',
      verified_at:recent?stats.verified_at:null,benchmark:recent?{successes:stats.successes,mean_ms:stats.mean_ms}:null
    });
    if(model)models.push({model,state,account:r.provider,
      cost:r.free===true&&!r.dynamic&&r.pricing?.prompt===0&&r.pricing?.completion===0?'free':'paid'});
  }
  return {models,history:!!history,checked_at:new Date(now).toISOString()};
}
async function read(ctx,discover) {
  const store=ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const [rows,history]=await Promise.all([discover(),Promise.resolve().then(()=>store.routeHealth()).catch(()=>null)]);
  return project(rows,history,(ctx.now||Date.now)());
}
module.exports={read,project};
