'use strict';

// An owner can price the selected model without sending a prompt, attachment,
// history or tool schema to a model service. Only catalogue/access reads occur.
// Actual requests are priced again against the assembled context in studio-agent.
const {createHmac,timingSafeEqual}=require('node:crypto');
const provider=require('../studio-provider');
const {stable,digest,availableBudget}=require('./profiles');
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

const providers=scope=>scope==='both'?['openai','venice']:[scope];
// Automatic routing can pick different models, never different accounts.
// Scope changes, a removed credential or a replacement key require a new
// owner decision. The per-occurrence spending limit is checked independently.
function scopeLock(scope,{actor,env=process.env}){
  if(!actor?.owner_hash||!['both','openai','venice'].includes(scope))
    provider.error(400,'INVALID_ROUTING','Choose a provider scope.');
  return digest(providers(scope).map(id=>{
    const key=id==='openai'?require('../studio-openai').key(env):provider.apiKey(env);
    if(!key)provider.error(403,'PAID_MODEL_BLOCKED','Check access to each selected provider.');
    return createHmac('sha256',key).update('studio-work-accounts-v1\n'+stable({
      id,scope,owner:actor.owner_hash
    })).digest('hex');
  }));
}
function verify(run,route,ctx){
  const grant=run.routing?.scope_lock;
  if(grant!==undefined){
    const scope=run.routing.provider_scope;
    if(run.mode!=='work'||run.routing.mode!=='auto_paid'||!providers(scope).includes(route.provider)||
      !Number.isFinite(run.routing.budget_usd)||run.routing.budget_usd<=0||
      typeof grant!=='string'||!/^[a-f0-9]{64}$/.test(grant)||
      !timingSafeEqual(Buffer.from(grant),Buffer.from(scopeLock(scope,ctx))))
      provider.error(409,'MODEL_PRICE_CHANGED','The scheduled provider scope or account changed. Review the model settings.');
  }
  const expected=run.routing?.price_lock;
  if(expected===undefined)return;
  if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected)||route.model_id!==run.routing.model_id||
      route.policy?.price_lock!==expected||!timingSafeEqual(Buffer.from(expected),Buffer.from(lock(route,run.mode,ctx))))
    provider.error(409,'MODEL_PRICE_CHANGED','The selected account, model or price changed. Review the current estimate before sending again.');
}

function estimate(route,{attachments,mode,draft_bytes,history_bytes=0}){
  const images=attachments.filter(type=>type==='image').length;
  const bounds={bytes:draft_bytes+64,count:1,multimedia:attachments.length>0,images};
  const draft=provider.estimateFromBounds(route,bounds);
  // Budget suggestions include a visible allowance for system prompts,
  // registered Work tools and context. This is never a billing receipt
  // or a substitute for pricing the actual assembled request at dispatch.
  const allowance=bounds.multimedia?0:mode==='work'?65536:16384;
  const bytes=Math.max(bounds.bytes,Math.min(route.model.context_length||Infinity,
    bounds.bytes+(allowance?history_bytes:0)+allowance));
  const withContext=provider.estimateFromBounds(route,{...bounds,bytes});
  if(!Number.isFinite(draft)||draft<=0||!Number.isFinite(withContext)||withContext<draft)
    provider.error(400,'UNBOUNDED_MODEL','A current price is unavailable for this model.');
  return {estimate_usd:draft,context_usd:withContext,output_tokens:route.max_tokens,
    full_window:bounds.multimedia,allowance_bytes:allowance};
}
function automatic(scope,models,body,ctx){
  const scope_lock=scopeLock(scope,ctx);
  const counts=new Map(),groups=providers(scope).map(provider=>({provider,count:0,min_usd:Infinity,max_usd:0,draft:Infinity}));
  for(const row of models)counts.set(row.id,(counts.get(row.id)||0)+1);
  for(const row of models){
    const group=groups.find(g=>g.provider===(row.provider||'venice'));
    if(!group||row.free||counts.get(row.id)!==1)continue;
    try{
      const route=provider.selectRoute({models:[row],requirements:{tools:true},
        routing:{mode:'fixed_paid',allow_paid:true,model_id:row.id}});
      const price=estimate(route,body);
      group.count++;
      group.min_usd=Math.min(price.context_usd,group.min_usd);
      group.max_usd=Math.max(price.context_usd,group.max_usd);
      group.draft=Math.min(price.estimate_usd,group.draft);
    }catch(e){
      if(!e.studioSafe)throw e;
    }
  }
  if(groups.some(g=>!g.count))provider.error(409,'MODEL_UNAVAILABLE',
    'Each selected provider needs a compatible priced Work model. Refresh the catalogue or narrow the scope.');
  return {scope_lock,provider_scope:scope,mode:'work',groups,
    estimate_usd:Math.min(...groups.map(g=>g.draft)),context_usd:Math.min(...groups.map(g=>g.min_usd))};
}
async function quote(req,ctx){
  if(req.method!=='POST')provider.error(405,'METHOD_NOT_ALLOWED','Send a model estimate request.');
  return price(input(req,2048),ctx);
}
async function price(body,ctx){
  const {model_id,provider_scope,mode,draft_bytes,attachments,reasoning_effort,history_bytes=0}=body;
  const auto=provider_scope!==undefined;
  if(!Object.keys(body).every(k=>['model_id','provider_scope','mode','draft_bytes','attachments','reasoning_effort','history_bytes'].includes(k))||
    !['chat','work'].includes(mode)||!Number.isSafeInteger(draft_bytes)||draft_bytes<1||draft_bytes>128000||
    !Number.isSafeInteger(history_bytes)||history_bytes<0||history_bytes>2097152||
    !Array.isArray(attachments)||attachments.length>20||attachments.some(k=>!['image','audio','document'].includes(k))||
    (auto?mode!=='work'||!['both','openai','venice'].includes(provider_scope)||model_id!==undefined||
      reasoning_effort!==undefined||attachments.length>0:
      typeof model_id!=='string'||model_id!==model_id.trim()||/^(free|local|studio-compute)\//.test(model_id)))
    provider.error(400,'INVALID_REQUEST','Check the selected model and draft size.');
  const id=auto?provider_scope:model_id.startsWith('openai/')?'openai':'venice';
  const routing=auto?null:provider.normalizeRouting({mode:'fixed_paid',model_id,allow_paid:true,reasoning_effort});
  const store=ctx.store||require('../studio-store').createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const [models,settings]=await Promise.all([
    (ctx.provider||provider).catalog({...ctx,catalogProvider:id,catalogModelId:model_id,requireRunnable:true},ctx.signal),
    store.resourceSettings()
  ]);
  const left=availableBudget({...settings,policy:settings.policy||defaults});
  if(!(left>=0))provider.error(409,'BUDGET_EXCEEDED','Check the current spending limits.');
  const remaining_usd=Number.isFinite(left)?left:null;
  if(auto)return {...automatic(id,models,body,ctx),remaining_usd};
  // This endpoint is a price quote, not a statement that a specific task is
  // executable. A fixed text-only model may still answer a standalone greeting
  // in Work. Dispatch rechecks actual tool and media requirements before inference.
  const requirements={tools:false,image:attachments.includes('image'),audio:attachments.includes('audio')};
  const route=provider.selectRoute({models,routing,requirements});
  if(route.provider!==id||route.cost_kind!=='paid')
    provider.error(409,'MODEL_PRICE_CHANGED','Refresh the model list and review this selection again.');
  return {provider:id,model_id,mode,price_lock:lock(route,mode,ctx),...estimate(route,body),remaining_usd};
}
module.exports={lock,quote,price,verify};
