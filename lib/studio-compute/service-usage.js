'use strict';
const {createStudioStore}=require('../studio-store');
const {problem}=require('../studio-network');
const {UUID}=require('./protocol');
const {micros}=require('./hardware');

// Checked 2026-12-25 against https://docs.venice.ai/overview/pricing: Kokoro costs $3.50 per million characters.
// The longest passage is 1000 characters. Even if each one counts twice it costs $0.007. Reserve to the next cent.
const voice=Object.freeze({model:'tts-kokoro',maximum_usd:0.01,minutes:30,characters:1000,per_million:3.5});
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=9999999999;

// Venice sends no price with the sound, so this is the published rate times the text.
const voiceReceipt=text=>({amount:Math.ceil(text.length*voice.per_million)/1e6,basis:'estimate'});
function chatReceipt(usage){
  if(!Number.isFinite(usage?.cost)||usage.cost<0||usage.cost>1000000)return null;
  const counters={};
  if(count(usage.prompt_tokens))counters.input_tokens=usage.prompt_tokens;
  if(count(usage.completion_tokens))counters.output_tokens=usage.completion_tokens;
  return {amount:micros(usage.cost)/1e6,basis:'provider',counters};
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
