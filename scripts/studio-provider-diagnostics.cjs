'use strict';
// Read-only, non-blocking production deployment check. No prompt, inference,
// secret, balance or account identifier is logged. CI and previews skip it.
if(process.env.VERCEL_ENV==='production'&&process.env.VENICE_API_KEY){
  (async()=>{
    try{
      const provider=require('../lib/studio-provider'),voice=require('../lib/studio-voice');
      const {providers,models}=await provider.discoverProviders();
      // Marketing falls back to another model when its favorites are gone, so say which of them are left.
      const speech=await fetch(provider.ORIGIN+'/api/v1/models?type=tts',{headers:{Authorization:'Bearer '+provider.apiKey()}}).then(r=>r.json()).catch(()=>null);
      const speaker=speech?.data?.find(m=>m.id===voice.MODEL);
      const report=providers.map(p=>({provider:p.id,configured:p.configured,connected:p.connected,models:models.length,code:p.error?.code||null,
        marketing_models:require('../lib/marketing-ai-engine').MODELS.filter(id=>models.some(m=>m.id===id)),
        voice_model:Boolean(speaker),voice_name:JSON.stringify(speaker||'').includes('"'+voice.VOICE+'"')}));
      console.log('[Studio provider diagnostics]',JSON.stringify(report));
    }catch{console.log('[Studio provider diagnostics] unavailable; check the owner-only Studio status.');}
  })();
}
if(process.env.VERCEL_ENV==='production'&&process.env.STRIPE_SECRET_KEY){
  (async()=>{
    try{
      const result=await require('../lib/studio-stripe').status();
      console.log('[Studio Stripe diagnostics]',JSON.stringify({configured:result.configured,connected:result.connected,access:result.access,mode:result.mode||null}));
    }catch{console.log('[Studio Stripe diagnostics] unavailable; check the owner-only Studio Connections panel.');}
  })();
}
