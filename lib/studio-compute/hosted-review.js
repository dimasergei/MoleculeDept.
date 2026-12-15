'use strict';

// An owner can price the selected model without sending a prompt, attachment,
// history or tool schema to a model service. Only catalogue/access reads occur.
// Actual requests are priced again against the assembled context in studio-agent.
const {createHmac,timingSafeEqual}=require('node:crypto');
const provider=require('../studio-provider');
const {stable,availableBudget}=require('./profiles');
const {defaults}=require('./policy');
const {input}=require('../studio-connections');

function lock(route,mode,{actor,env=process.env}){
  const {model,model_id,max_tokens,policy}=route;
  const key=route.provider==='openai'?require('../studio-openai').key(env):
    route.provider==='venice'?provider.apiKey(env):null;
  if(!key||!actor?.owner_hash||route.cost_kind!=='paid'||policy.mode!=='fixed_paid'||
     policy.model_id!==model_id||model.id!==model_id||!['work','chat'].includes(mode))
    provider.error(403,'PAID_MODEL_BLOCKED','Review a single connected model before using credits.');
  // Domain-separated, opaque change detector. It cannot authorize a request.
  // In particular it is not the provider key or a hash of that key.
  return createHmac('sha256',key).update('studio-hosted-price-v1\n'+stable({
    owner:actor.owner_hash,mode,provider:route.provider,model_id,max_tokens,
    effort:policy.reasoning_effort||null,context:model.context_length,pricing:model.pricing,
    bounds:model.pricing_bounds||model.pricing
  })).digest('hex');
}

function verify(run,route,ctx){
  const expected=run.routing?.price_lock;
  if(expected===undefined)return;
  if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)||route.model_id!==run.routing.model_id||
      route.policy?.price_lock!==expected||!timingSafeEqual(Buffer.from(expected),Buffer.from(lock(route,run.mode,ctx))))
    provider.error(409,'MODEL_PRICE_CHANGED','The selected account, model or price changed. Review the current estimate before sending again.');
}

async function quote(req,ctx){
  if(req.method!=='POST')provider.error(405,'METHOD_NOT_ALLOWED','Send a model estimate request.');
  const body=input(req,2048);
  const {model_id,mode,draft_bytes,attachments,reasoning_effort,history_bytes=0}=body;
  if(!Object.keys(body).every(k=>['model_id','mode','draft_bytes','attachments','reasoning_effort','history_bytes'].includes(k))||
    typeof model_id!=='string'||model_id!==model_id.trim()||/^(free|local|studio-compute)\//.test(model_id)||
    !['chat','work'].includes(mode)||!Number.isSafeInteger(draft_bytes)||draft_bytes<1||draft_bytes>128000||
    !Number.isSafeInteger(history_bytes)||history_bytes<0||history_bytes>2097152||
    !Array.isArray(attachments)||attachments.length>20||attachments.some(k=>!['image','audio','document'].includes(k)))
    provider.error(400,'INVALID_REQUEST','Check the selected model and draft size.');
  const id=model_id.startsWith('openai/')?'openai':'venice';
  const routing=provider.normalizeRouting({mode:'fixed_paid',model_id,allow_paid:true,reasoning_effort});
  const store=ctx.store||require('../studio-store').createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const [models,settings]=await Promise.all([
    (ctx.provider||provider).catalog({...ctx,catalogProvider:id,catalogModelId:model_id,requireRunnable:true},ctx.signal),
    store.resourceSettings()
  ]);
  const requirements={tools:mode==='work',image:attachments.includes('image'),audio:attachments.includes('audio')};
  const route=provider.selectRoute({models,routing,requirements});
  if(route.provider!==id||route.cost_kind!=='paid')
    provider.error(409,'MODEL_PRICE_CHANGED','Refresh the model list and review this selection again.');
  const images=attachments.filter(type=>type==='image').length;
  const bounds={bytes:draft_bytes+64,count:1,multimedia:attachments.length>0,images};
  const estimate=provider.estimateFromBounds(route,bounds);
  // Budget suggestions include a visible allowance for system prompts,
  // registered Work tools and context. This is never a billing receipt
  // or a substitute for pricing the actual assembled request at dispatch.
  const allowance=bounds.multimedia?0:mode==='work'?65536:16384;
  const bytes=Math.max(bounds.bytes,Math.min(route.model.context_length||Infinity,
    bounds.bytes+history_bytes+allowance));
  const withContext=provider.estimateFromBounds(route,{...bounds,bytes});
  const left=availableBudget({...settings,policy:settings.policy||defaults});
  if(!Number.isFinite(estimate)||estimate<=0||!(left>=0)||!Number.isFinite(withContext)||withContext<estimate)provider.error(400,'UNBOUNDED_MODEL','A current price is unavailable for this model.');
  return {provider:id,model_id,mode,price_lock:lock(route,mode,ctx),estimate_usd:estimate,
    remaining_usd:Number.isFinite(left)?left:null,output_tokens:route.max_tokens,
    full_window:bounds.multimedia,context_usd:withContext,allowance_bytes:allowance};
}
module.exports={lock,quote,verify};
