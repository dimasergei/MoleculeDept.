'use strict';
const {createStudioStore}=require('../studio-store');
const {problem}=require('../studio-network');
const {UUID}=require('./protocol');
const {micros}=require('./hardware');

// Checked 2026-12-15 against https://developers.openai.com/api/docs/pricing/
// and https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini/.
// A text-only input over the entire 128k context and 4096 all-audio output
// tokens cost at most $0.15872 at these rates. Reserve to the next cent.
const voice=Object.freeze({model:'gpt-realtime-2.1-mini',maximum_usd:0.16,minutes:30,
  input_per_million:0.60,cached_input_per_million:0.06,text_per_million:2.40,audio_per_million:20});
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=9999999999;

function voiceReceipt(usage){
  const input=usage?.input_tokens,output=usage?.output_tokens;
  const detail=usage?.input_token_details,voiceOut=usage?.output_token_details;
  const cached=detail?.cached_tokens??0,audio=voiceOut?.audio_tokens,text=voiceOut?.text_tokens;
  if(![input,output,cached,audio,text].every(count)||input<1||input>128000||cached>input||output<1||audio<1||
      output!==audio+text||output>4096||detail?.text_tokens!=null&&detail.text_tokens!==input||
      usage?.total_tokens!=null&&usage.total_tokens!==input+output||
      (detail?.audio_tokens??0)!==0||(detail?.image_tokens??0)!==0)return null;
  // Integer hundredths of a microdollar avoid rounding down at a boundary.
  const price=key=>Math.round(voice[key+'_per_million']*100);
  const units=(input-cached)*price('input')+cached*price('cached_input')+text*price('text')+audio*price('audio');
  return {amount:Math.ceil(units/100)/1e6,basis:'estimate',
    counters:{input_tokens:input,output_tokens:output,audio_tokens:audio,cached_tokens:cached}};
}
function chatReceipt(usage,model){
  if(!Number.isFinite(usage?.cost)||usage.cost<0||usage.cost>1000000)return null;
  const counters={};
  if(count(usage.prompt_tokens))counters.input_tokens=usage.prompt_tokens;
  if(count(usage.completion_tokens))counters.output_tokens=usage.completion_tokens;
  return {amount:micros(usage.cost)/1e6,basis:model.startsWith('openai/')?'estimate':'provider',counters};
}

async function begin(db,actor,config){
  const store=createStudioStore({db,ownerHash:actor.owner_hash});
  const row=await store.beginService(config);
  if(!UUID.test(row?.id)||row.basis!=='reserved')throw problem('STORAGE_UNAVAILABLE','Studio could not reserve this request.',503);
  const start=Date.now();
  let dispatched=false,settlement;
  return {
    dispatch(){dispatched=true;},
    finish(receipt,completed,bytes){
      if(settlement)return settlement;
      const fallback=!dispatched||!config.reserve?{amount:0,basis:'free'}:
        completed?{amount:config.reserve,basis:'estimate'}:{amount:null,basis:'unresolved'};
      const {amount,basis,counters={}}=receipt||fallback;
      const args={id:row.id,request:config.request,basis,amount,counters:{...counters,runtime_ms:Math.max(0,Date.now()-start),
        ...(count(bytes)?{output_bytes:bytes}:{})}};
      // The charge and counters are frozen across a lost database acknowledgement.
      // A failed write leaves the reservation in place. Never repeat generation.
      settlement=(async()=>{
        let saved;
        try{saved=await store.endService(args);}
        catch(error){
          if(error.status&&error.status<500)throw error;
          saved=await store.endService(args);
        }
        if(!saved?.accepted)throw problem('STORAGE_UNAVAILABLE','Studio could not confirm this charge. Review usage before retrying.',503);
        return saved;
      })();
      return settlement;
    }
  };
}
module.exports={voice,voiceReceipt,chatReceipt,begin};
