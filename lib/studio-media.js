'use strict';
const {problem}=require('./studio-network');
const provider=require('./studio-provider');
const ID=/^[A-Za-z0-9~][A-Za-z0-9._~:/@+\-]{0,199}$/;
const ASPECTS=new Set(['1:1','4:3','3:4','16:9','9:16','3:2','2:3']);
const RESOLUTIONS=['1K','2K','4K'],QUALITIES=['low','medium','high'];
const MAX_COST=0.5,MAX_IMAGE_BYTES=12582912;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
async function json(path,body,ctx,max=2097152){
  // Credentials only go to the fixed provider origin, without redirects.
  if(!((path==='/api/v1/models?type=image'&&!body)||(path==='/api/v1/image/generate'&&object(body))))throw problem('INVALID_PROVIDER_PATH','Invalid media endpoint.');
  const key=provider.apiKey(ctx.env||process.env);
  const response=await(ctx.fetchImpl||fetch)(provider.ORIGIN+path,{method:body?'POST':'GET',redirect:'error',signal:ctx.signal,headers:{Authorization:'Bearer '+key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const chunks=[];let size=0;
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    if(response.status===401)throw problem('PROVIDER_AUTH_FAILED','The Venice AI API key could not be authenticated.',503);
    if(response.status===402)throw problem('PROVIDER_CREDITS_REQUIRED','Venice AI credits are exhausted or this API key has reached its spending limit.',402);
    if(response.status===429)throw problem('PROVIDER_RATE_LIMITED','Venice AI is rate limited. Wait before retrying the image request.',429);
    throw problem('MEDIA_PROVIDER_ERROR','Venice AI could not complete this image request.',502);
  }
  if(!response.body)throw problem('MEDIA_RESPONSE','Venice AI returned an empty image response.',502);
  const reader=response.body.getReader();try{for(;;){const{value,done}=await reader.read();if(done)break;size+=value.length;if(size>max)throw problem('MEDIA_TOO_LARGE','The generated image exceeds the size limit.',413);chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw problem('MEDIA_RESPONSE','The image service returned an invalid response.',502);}
}
function price(value){
  if(!object(value)||Object.keys(value).some(key=>!['usd','diem'].includes(key)))return null;
  if(!['usd','diem'].every(key=>typeof value[key]==='number'&&Number.isFinite(value[key])&&value[key]>=0))return null;
  return {maximum:Math.max(value.usd,value.diem),free:value.usd===0&&value.diem===0};
}
// Resolution pricing replaces generation; quality pricing replaces legacy
// resolution pricing. No image megapixel schedule is currently published, so
// unknown schedules cannot qualify for a bounded request.
// https://docs.venice.ai/api-reference/endpoint/models/list
function quoteModel(model){
  const pricing=model?.model_spec?.pricing,constraints=model?.model_spec?.constraints;
  if(!object(pricing)||!object(constraints)||Object.keys(pricing).some(key=>!['generation','resolutions','quality','upscale'].includes(key)))return null;
  if(Object.hasOwn(pricing,'quality')){
    if(!object(pricing.quality)||!Array.isArray(constraints.resolutions)||!Array.isArray(constraints.qualities))return null;
    const choices=[];
    for(const resolution of RESOLUTIONS.filter(value=>constraints.resolutions.includes(value))){
      const row=pricing.quality[resolution];if(!object(row))continue;
      for(const quality of QUALITIES.filter(value=>constraints.qualities.includes(value))){
        const quoted=price(row[quality]);if(quoted)choices.push({...quoted,options:{resolution,quality}});
      }
    }
    choices.sort((a,b)=>a.maximum-b.maximum||Number(b.free)-Number(a.free));return choices[0]||null;
  }
  if(Array.isArray(constraints.qualities)&&constraints.qualities.length)return null;
  if(Object.hasOwn(pricing,'resolutions')){
    if(!object(pricing.resolutions)||!Array.isArray(constraints.resolutions))return null;
    const choices=RESOLUTIONS.filter(value=>constraints.resolutions.includes(value)).map(resolution=>{const quoted=price(pricing.resolutions[resolution]);return quoted&&{...quoted,options:{resolution}};}).filter(Boolean);
    choices.sort((a,b)=>a.maximum-b.maximum||Number(b.free)-Number(a.free));return choices[0]||null;
  }
  if(Array.isArray(constraints.resolutions)&&constraints.resolutions.length)return null;
  const quoted=price(pricing.generation);return quoted&&{...quoted,options:{}};
}
function imageOptions(model,{prompt,aspect_ratio,background}){
  const constraints=model.model_spec?.constraints;if(!object(constraints))return null;
  if(typeof constraints.promptCharacterLimit!=='number'||!Number.isFinite(constraints.promptCharacterLimit)||prompt.length>constraints.promptCharacterLimit)return null;
  if(background==='transparent'&&constraints.supportsTransparentBackground!==true)return null;
  const options={};
  if(Array.isArray(constraints.aspectRatios)&&constraints.aspectRatios.length){
    if(!constraints.aspectRatios.includes(aspect_ratio))return null;options.aspect_ratio=aspect_ratio;
  }else{
    // Preserve the exact requested ratio and advertised dimension divisibility,
    // with both canvas sides below Venice's native 1280 px limit.
    const divisor=constraints.widthHeightDivisor;if(!Number.isSafeInteger(divisor)||divisor<1||divisor>128)return null;
    const [wide,high]=aspect_ratio.split(':').map(Number),scale=Math.floor(1024/Math.max(wide,high)/divisor)*divisor;
    if(scale<1)return null;options.width=wide*scale;options.height=high*scale;
  }
  if(Number.isSafeInteger(constraints.steps?.default)&&constraints.steps.default>0&&constraints.steps.default<=constraints.steps.max)options.steps=constraints.steps.default;
  if(background==='transparent')options.transparent_background=true;
  return options;
}
async function select({prompt,reference_ids=[],aspect_ratio='1:1',background='opaque',model_id,allow_paid=false},ctx){
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>6000||!Array.isArray(reference_ids)||reference_ids.length>3||!ASPECTS.has(aspect_ratio)||!['opaque','transparent'].includes(background)||(model_id!==undefined&&(typeof model_id!=='string'||!ID.test(model_id)))||typeof allow_paid!=='boolean')throw problem('INVALID_IMAGE_REQUEST','Provide a valid image prompt, aspect ratio, and background.');
  if(reference_ids.length)throw problem('IMAGE_REFERENCE_UNSUPPORTED','Reference-image editing is not connected to Venice AI in Studio yet. This tool can generate a new image from a text prompt; no image request was sent.',409);
  if(allow_paid&&ctx.run?.routing?.allow_paid!==true)throw problem('PAID_IMAGE_BLOCKED','Enable paid use for this task before using Venice AI image credits.',403);
  const catalog=await json('/api/v1/models?type=image',null,ctx);if(!Array.isArray(catalog?.data))throw problem('MEDIA_RESPONSE','The Venice AI image catalogue is unavailable.',502);
  const candidates=catalog.data.filter(model=>model?.type==='image'&&typeof model.id==='string'&&ID.test(model.id)&&object(model.model_spec)&&model.model_spec.offline!==true&&(!model_id||model.id===model_id));
  if(!candidates.length)throw problem('IMAGE_MODEL_UNAVAILABLE','The requested Venice AI image model is not available in the current catalogue.',409);
  const counts=new Map();
  for(const row of catalog.data)if(row?.type==='image')counts.set(row.id,1+(counts.get(row.id)||0));
  const distinct=candidates.filter(row=>counts.get(row.id)===1);
  if(!distinct.length)throw problem('IMAGE_MODEL_UNAVAILABLE','Refresh the Venice catalogue. The selected image model has conflicting entries.',409);
  const compatible=distinct.map(model=>({model,options:imageOptions(model,{prompt,aspect_ratio,background})})).filter(value=>value.options);
  if(!compatible.length)throw problem('IMAGE_OPTIONS_UNSUPPORTED','No available Venice AI image model supports this prompt length, aspect ratio, and background. No image request was sent.',409);
  const choices=compatible.map(route=>{const quote=quoteModel(route.model);return quote&&{...route,...quote,options:{...route.options,...quote.options}};}).filter(route=>route&&route.maximum<=MAX_COST&&(allow_paid||route.free));
  choices.sort((a,b)=>a.maximum-b.maximum||Number(b.free)-Number(a.free)||a.model.id.localeCompare(b.model.id));
  if(!choices.length)throw problem(allow_paid?'IMAGE_BUDGET_UNAVAILABLE':'FREE_IMAGE_UNAVAILABLE',allow_paid?'No compatible Venice AI image model has verified pricing within the $0.50 image budget. No image request was sent.':'No compatible zero-priced Venice AI image model is available. Account credits still require explicit paid use for this task. No image request was sent.',409);
  return choices[0];
}
function terms(route,ctx,options){
  // Review the exact price, provider account and generated dimensions. This
  // binding stays in the server checkpoint and is excluded from tool results.
  const key=provider.apiKey(ctx.env||process.env);
  const review={provider:'venice',model_id:route.model.id,maximum_usd:Math.ceil(route.maximum*1e6)/1e6,
    options:route.options};
  const {stable}=require('./studio-compute/profiles');
  const binding=require('node:crypto').createHmac('sha256',key).update('studio-venice-image-v1\n'+stable({
    owner:ctx.actor.owner_hash,run:ctx.run.id,price:route.maximum,options,review
  })).digest('hex');
  return {binding,review};
}
async function review(options,ctx){
  return terms(await select(options,ctx),ctx,options);
}
async function generate(options,ctx){
  let route;
  try{
    route=await select(options,ctx);
    if(ctx.run?.mode==='work'&&ctx.run.id){
      const expected=terms(route,ctx,options);
      if(ctx.approved!==true||!require('node:util').isDeepStrictEqual(ctx.action_plan?.media,expected))
        throw problem('IMAGE_REVIEW_CHANGED','Review the current account, prompt, image model, options and price. No image request was sent.',409);
    }
  }catch(error){
    if(error&&typeof error==='object')error.effect_not_started=true;
    throw error;
  }
  return generateSelected(route,{prompt:options.prompt,name:options.name??'Generated image'},ctx);
}
async function generateSelected(route,{prompt,name},ctx){
  // Native generation honors transparency; the compatible image route ignores
  // its background parameter. Pin one model and one image, without paid extras.
  // https://docs.venice.ai/api-reference/endpoint/image/generate
  const payload={model:route.model.id,prompt,format:'png',return_binary:false,variants:1,enable_web_search:false,enhance_prompt:false,embed_exif_metadata:false,...route.options};
  const generated=await json('/api/v1/image/generate',payload,ctx,16777216);
  if(!Array.isArray(generated?.images)||generated.images.length!==1||typeof generated.images[0]!=='string'||!generated.images[0])throw problem('IMAGE_EMPTY','Venice AI returned no single image to save.',502);
  if(generated.request?.model&&generated.request.model!==route.model.id)throw problem('MEDIA_MODEL_MISMATCH','Venice AI returned a different image model. Review the provider request before retrying.',502);
  const encoded=generated.images[0];if(encoded.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))throw problem('MEDIA_RESPONSE','Venice AI returned invalid image data.',502);
  const bytes=Buffer.from(encoded,'base64');if(!bytes.length||bytes.length>MAX_IMAGE_BYTES)throw problem('MEDIA_TOO_LARGE','The generated image exceeds the size limit.',413);
  if(bytes.toString('base64')!==encoded||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw problem('IMAGE_FORMAT_UNSUPPORTED','Venice AI did not return the requested PNG image.',502);
  try{
    const raster=require('./studio-compute/raster').image(bytes,'image/png');
    await raster.raw().toBuffer();
  }catch{throw problem('IMAGE_FORMAT_UNSUPPORTED','The Venice image could not be decoded as a complete, bounded PNG.',502);}
  let reported;
  if(generated.cost!==undefined){
    if(!price(generated.cost)||!Number.isFinite(generated.cost.usd+generated.cost.diem))throw problem('INVALID_MEDIA_COST','Venice AI returned invalid billing information. Review the provider request before retrying.',502);
    reported=generated.cost.usd+generated.cost.diem;
  }
  // Native image responses need not include billing. Use the published quote as
  // a conservative ledger cost and identify it as an estimate in the receipt.
  const cost=reported===undefined?route.maximum:reported,costSource=reported===undefined?'published_quote':'provider';
  const files=ctx.files||require('./studio-files').createStudioFiles({store:ctx.store,db:ctx.db,ownerHash:ctx.actor.owner_hash});
  const file=await files.createArtifact({requestId:require('./studio-tools').stableUuid('image:'+ctx.idempotency_key),name:require('./studio-artifacts').nameFor(name,'png'),mime:'image/png',content:bytes,projectId:ctx.run?.project_id||null,threadId:ctx.run?.thread_id||null,runId:ctx.run_id||ctx.run?.id});
  const saved=file.file||file;
  return {content:{file:saved,model:route.model.id,cost_usd:cost,cost_source:costSource,...(cost>route.maximum+1e-9?{billing_discrepancy:true,note:'Venice AI reported more than its quoted price. Review account billing before another generation.'}:{})},artifact_ids:[saved.id],cost_usd:cost,receipt:{provider:'venice',model:route.model.id,file_id:saved.id,quoted_max_usd:route.maximum,cost_source:costSource,...route.options}};
}
module.exports={generate,quoteModel,json,review};
