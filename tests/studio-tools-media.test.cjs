'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const media=require('../lib/studio-media'),tools=require('../lib/studio-tools');
const OWNER='a'.repeat(64),actor={owner_hash:OWNER,role:'ADMIN',actor_role:'ADMIN',method:'session'},id='11111111-1111-4111-a111-111111111111';
const response=data=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
const currency=(usd,diem=usd)=>({usd,diem});
const model=(price=0,overrides={})=>({id:'fixture-image',type:'image',model_spec:{pricing:{generation:currency(price)},constraints:{promptCharacterLimit:7500,widthHeightDivisor:8,steps:{default:8,max:8}},...overrides}});
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWMI7VyKFTEMLQkAufNgwa30TwoAAAAASUVORK5CYII=';
function fixture(models,generated={images:[PNG]}){
  const calls=[],stored=[];
  const ctx={actor,env:{VENICE_API_KEY:'test-only'},idempotency_key:'same-step',run_id:id,run:{id,thread_id:id,routing:{mode:'auto_free'}},files:{createArtifact:async value=>{stored.push(value);return {file:{id,name:value.name,mime:value.mime,size:value.content.length}};}},fetchImpl:async(url,options)=>{calls.push({url,options});assert.equal(new URL(url).origin,'https://api.venice.ai');return response(url.endsWith('/models?type=image')?{data:models}:generated);}};
  return {ctx,calls,stored};
}
test('Venice image quotes require explicit published USD and DIEM prices and reject unknown units',()=>{
  assert.deepEqual(media.quoteModel(model(.02)),{maximum:.02,free:false,options:{}});
  assert.deepEqual(media.quoteModel(model(0,{pricing:{generation:currency(.02,.2)}})),{maximum:.2,free:false,options:{}});
  assert.deepEqual(media.quoteModel(model(0)),{maximum:0,free:true,options:{}});
  assert.equal(media.quoteModel(model(0,{pricing:{generation:currency(0,.01)}})).free,false);
  for(const pricing of [{generation:{usd:0}},{generation:{usd:'0',diem:0}},{generation:currency(null)},{generation:currency(-1)},{generation:currency(0),per_megapixel:currency(.01)},{generation:{...currency(0),unit:'megapixel'}}])assert.equal(media.quoteModel(model(0,{pricing})),null);
});
test('Venice image quotes use explicit resolution and quality prices instead of legacy base values',()=>{
  const constraints={resolutions:['1K','2K'],qualities:['low','high']};
  const quality=model(0,{constraints,pricing:{generation:currency(0),resolutions:{'1K':currency(.001)},quality:{'1K':{low:currency(.02),high:currency(.27)},'2K':{low:currency(.03),high:currency(.5)}}}});
  assert.deepEqual(media.quoteModel(quality),{maximum:.02,free:false,options:{resolution:'1K',quality:'low'}});
  delete quality.model_spec.pricing.quality;assert.equal(media.quoteModel(quality),null);
  delete quality.model_spec.constraints.qualities;
  assert.deepEqual(media.quoteModel(quality),{maximum:.001,free:false,options:{resolution:'1K'}});
  delete quality.model_spec.pricing.resolutions;assert.equal(media.quoteModel(quality),null);
});
test('free-only image discovery never sends a generation when only paid models exist',async()=>{
  const {ctx,calls}=fixture([{...model(.01),id:'fixture-paid:free'}]);
  const result=await tools.execute({...ctx,tool_id:'generate_image',args:{prompt:'A test image'}});
  assert.equal(result.content.request_sent,false);assert.equal(result.content.error.code,'FREE_IMAGE_UNAVAILABLE');assert.equal(result.cost_usd,0);assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');
});
test('verified free generation uses the native Venice endpoint and persists a private PNG artifact',async()=>{
  const {ctx,calls,stored}=fixture([model(0)]);
  const result=await media.generate({prompt:'test'},ctx);assert.equal(result.cost_usd,0);assert.deepEqual(result.artifact_ids,[id]);
  assert.equal(calls.length,2);assert.equal(calls[1].url,'https://api.venice.ai/api/v1/image/generate');
  assert.equal(calls[1].options.redirect,'error');assert.equal(calls[1].options.headers.Authorization,'Bearer test-only');
  const request=JSON.parse(calls[1].options.body);assert.equal(request.provider,undefined);assert.equal(request.variants,1);assert.equal(request.model,'fixture-image');assert.equal(request.format,'png');assert.equal(request.return_binary,false);assert.equal(request.enable_web_search,false);assert.equal(request.enhance_prompt,false);assert.equal(request.embed_exif_metadata,false);assert.equal(request.width,1024);assert.equal(request.height,1024);
  assert.deepEqual(stored[0].content,Buffer.from(PNG,'base64'));assert.equal(stored[0].requestId,tools.stableUuid('image:same-step'));assert.equal(stored[0].threadId,id);assert.equal(stored[0].runId,id);assert.equal(stored[0].mime,'image/png');assert.equal(result.receipt.provider,'venice');assert.equal(result.content.cost_source,'published_quote');
});
test('paid media requires explicit permission and rejects an endpoint exceeding the reserved amount',async()=>{
  await assert.rejects(media.generate({prompt:'test',allow_paid:true},{run:{routing:{mode:'auto_free'}}}),error=>error.code==='PAID_IMAGE_BLOCKED');
  const {ctx,calls}=fixture([model(.51)]);ctx.run.routing.allow_paid=true;
  await assert.rejects(media.generate({prompt:'test',allow_paid:true},ctx),error=>error.code==='IMAGE_BUDGET_UNAVAILABLE');assert.equal(calls.length,1);
  const diem=fixture([model(0,{pricing:{generation:currency(.01,.51)}})]);diem.ctx.run.routing.allow_paid=true;
  await assert.rejects(media.generate({prompt:'test',allow_paid:true},diem.ctx),error=>error.code==='IMAGE_BUDGET_UNAVAILABLE');assert.equal(diem.calls.length,1);
});
test('paid native generation pins its quoted quality, tier, aspect ratio, and supported transparency',async()=>{
  const tiered=model(0,{constraints:{promptCharacterLimit:3000,aspectRatios:['1:1','16:9'],resolutions:['1K'],qualities:['low','high'],supportsTransparentBackground:true},pricing:{resolutions:{'1K':currency(.001)},quality:{'1K':{low:currency(.07),high:currency(.27)}}}});
  const {ctx,calls}=fixture([tiered]);ctx.run.routing.allow_paid=true;
  const result=await media.generate({prompt:'test',allow_paid:true,aspect_ratio:'16:9',background:'transparent'},ctx),payload=JSON.parse(calls[1].options.body);
  assert.equal(payload.aspect_ratio,'16:9');assert.equal(payload.width,undefined);assert.equal(payload.height,undefined);assert.equal(payload.resolution,'1K');assert.equal(payload.quality,'low');assert.equal(payload.transparent_background,true);assert.equal(result.cost_usd,.07);assert.equal(result.receipt.quoted_max_usd,.07);
});
test('reference editing is explicitly rejected before credentials, file reads, or network calls',async()=>{
  let calls=0;const ctx={actor,files:{getContext:async()=>{calls++;}},fetchImpl:async()=>{calls++;}};
  const result=await tools.execute({...ctx,tool_id:'generate_image',args:{prompt:'Edit this',reference_ids:[id]}});
  assert.equal(result.content.error.code,'IMAGE_REFERENCE_UNSUPPORTED');assert.equal(result.content.request_sent,false);assert.equal(calls,0);
});
test('unsupported transparency, aspect ratios, prompt lengths and absent models send no inference',async()=>{
  const supported=model(0,{constraints:{promptCharacterLimit:3,aspectRatios:['1:1'],widthHeightDivisor:8}});
  for(const args of [{prompt:'ok',background:'transparent'},{prompt:'ok',aspect_ratio:'16:9'},{prompt:'long'}]){
    const {ctx,calls}=fixture([supported]);await assert.rejects(media.generate(args,ctx),error=>error.code==='IMAGE_OPTIONS_UNSUPPORTED');assert.equal(calls.length,1);
  }
  const {ctx,calls}=fixture([model(0)]);await assert.rejects(media.generate({prompt:'test',model_id:'unknown-model'},ctx),error=>error.code==='IMAGE_MODEL_UNAVAILABLE');assert.equal(calls.length,1);
  const offline=fixture([model(0,{offline:true})]);await assert.rejects(media.generate({prompt:'test'},offline.ctx),error=>error.code==='IMAGE_MODEL_UNAVAILABLE');assert.equal(offline.calls.length,1);
});
test('native exact-canvas dimensions preserve ratios and the model divisor',async()=>{
  const {ctx,calls}=fixture([model(0)]);await media.generate({prompt:'test',aspect_ratio:'3:2'},ctx);
  const payload=JSON.parse(calls[1].options.body);assert.equal(payload.width/payload.height,1.5);assert.equal(payload.width%8,0);assert.equal(payload.height%8,0);assert.ok(payload.width<=1280&&payload.height<=1280);assert.equal(payload.aspect_ratio,undefined);
});
test('only validated inline PNG bytes are stored; arbitrary download URLs are never fetched',async()=>{
  for(const generated of [{images:['https://private.example/image.png']},{images:['not base64!!']},{images:[Buffer.from('<svg/>').toString('base64')]},{data:[{url:'https://private.example/image.png'}]},{images:[PNG,PNG]},{images:[PNG],request:{model:'substituted-model'}}]){
    const {ctx,calls,stored}=fixture([model(0)],generated);ctx.request=async()=>assert.fail('Unexpected image download');
    await assert.rejects(media.generate({prompt:'test'},ctx),error=>['MEDIA_RESPONSE','IMAGE_FORMAT_UNSUPPORTED','IMAGE_EMPTY','MEDIA_MODEL_MISMATCH'].includes(error.code));assert.equal(calls.length,2);assert.equal(stored.length,0);
  }
});
test('native billing is validated and an unexpectedly higher reported cost is disclosed',async()=>{
  const {ctx}=fixture([model(.02)],{images:[PNG],cost:{usd:.01,diem:.02}});ctx.run.routing.allow_paid=true;
  const result=await media.generate({prompt:'test',allow_paid:true},ctx);assert.equal(result.cost_usd,.03);assert.equal(result.content.billing_discrepancy,true);assert.equal(result.content.cost_source,'provider');
  for(const cost of [{usd:-1,diem:0},{usd:'0',diem:0},{usd:0},{diem:0},{usd:0,diem:-1},{usd:0,diem:'0'},{usd:0,diem:0,unknown_currency:1},{usd:Number.MAX_VALUE,diem:Number.MAX_VALUE},null,{}]){
    const invalid=fixture([model(0)],{images:[PNG],cost});await assert.rejects(media.generate({prompt:'test'},invalid.ctx),error=>error.code==='INVALID_MEDIA_COST');assert.equal(invalid.stored.length,0);
  }
});
test('image credit quotes remain charged when billing is absent or paid entirely in DIEM',async()=>{
  const priced=model(0,{pricing:{generation:currency(.01,.1)}});
  const quoted=fixture([priced]);quoted.ctx.run.routing.allow_paid=true;
  const estimate=await media.generate({prompt:'test',allow_paid:true},quoted.ctx);assert.equal(estimate.cost_usd,.1);assert.equal(estimate.receipt.quoted_max_usd,.1);assert.equal(estimate.content.cost_source,'published_quote');
  const billed=fixture([priced],{images:[PNG],cost:currency(0,.08)});billed.ctx.run.routing.allow_paid=true;
  const actual=await media.generate({prompt:'test',allow_paid:true},billed.ctx);assert.equal(actual.cost_usd,.08);assert.equal(actual.content.cost_source,'provider');assert.equal(actual.content.billing_discrepancy,undefined);
});
test('media only accepts Venice credentials and fixed provider paths, and redacts provider errors',async()=>{
  let calls=0;await assert.rejects(media.json('/api/v1/models?type=image',null,{env:{OPENROUTER_API_KEY:'retired-key'},fetchImpl:async()=>{calls++;}}),error=>error.code==='NOT_CONFIGURED');assert.equal(calls,0);
  for(const path of ['https://example.org/api/v1/image/generate','/api/v1/images','/api/v1/models?type=image&redirect=elsewhere'])await assert.rejects(media.json(path,null,{env:{VENICE_API_KEY:'test-only'},fetchImpl:async()=>{calls++;}}),error=>error.code==='INVALID_PROVIDER_PATH');assert.equal(calls,0);
  for(const [status,code]of [[401,'PROVIDER_AUTH_FAILED'],[402,'PROVIDER_CREDITS_REQUIRED'],[429,'PROVIDER_RATE_LIMITED'],[500,'MEDIA_PROVIDER_ERROR']]){
    await assert.rejects(media.json('/api/v1/models?type=image',null,{env:{VENICE_API_KEY:'test-only'},fetchImpl:async()=>new Response(JSON.stringify({error:'sensitive prompt, credential'}),{status})}),error=>{assert.equal(error.code,code);assert.doesNotMatch(error.message,/sensitive|credential/);return true;});
  }
});
test('tools use actual arithmetic and protect external connections from undeclared use',async()=>{
  assert.deepEqual(tools.calculate({operation:'median',values:[9,1,2,5]}),{operation:'median',result:3.5,count:4});assert.throws(()=>tools.calculate({operation:'divide',values:[1,0]}),/undefined/);
  await assert.rejects(tools.execute({actor,tool_id:'call_connection_tool',args:{connection_id:id,tool_name:'write',arguments:{}},enabled_connection_ids:[]}),error=>error.code==='CONNECTION_NOT_ENABLED');
  await assert.rejects(tools.list({actor:{...actor,role:'TEAM'}}),error=>error.code==='ACCESS_DENIED');
});
test('public web reads preserve source URLs and revalidate every redirect',async()=>{
  const visited=[],ctx={request:async url=>{visited.push(url);return visited.length===1?{status:302,headers:{location:'https://docs.example.org/page'}}:{status:200,headers:{'content-type':'text/html'},text:'<title>Reference</title><script>hidden secret</script><p>Useful text</p><a href="/more">More</a>'};}};
  const result=await tools.webFetch('https://example.com/start',ctx);assert.equal(result.url,'https://docs.example.org/page');assert.equal(result.title,'Reference');assert.doesNotMatch(result.text,/hidden secret/);assert.equal(result.links[0].url,'https://docs.example.org/more');
  await assert.rejects(tools.webFetch('https://example.com/',{request:async()=>({status:302,headers:{location:'http://127.0.0.1/private'}})}),/HTTPS|public/);
});

test('a valid PNG header and trailer cannot stand in for a complete decoded Venice image',async()=>{
  const malformed='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEr8AAAAASUVORK5CYII=';
  const {ctx,stored}=fixture([model(0)],{images:[malformed]});
  await assert.rejects(media.generate({prompt:'test'},ctx),{code:'IMAGE_FORMAT_UNSUPPORTED'});
  assert.equal(stored.length,0);
  const duplicate=fixture([model(0),model(.1)]);
  await assert.rejects(media.generate({prompt:'test'},duplicate.ctx),{code:'IMAGE_MODEL_UNAVAILABLE'});
  assert.equal(duplicate.calls.length,1);
});
test('a durable Work image review cannot be transferred to another account, output setting or quote',async()=>{
  const image=model(0.0150002),{ctx,calls,stored}=fixture([image]);
  ctx.run.mode='work';ctx.run.routing.allow_paid=true;
  const options={prompt:'Sample for isolated tests',allow_paid:true};
  const proposal=await media.review(options,ctx);
  assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');
  assert.equal(proposal.review.maximum_usd,0.015001);
  assert.equal(proposal.review.options.width,1024);
  assert.ok(!JSON.stringify(proposal).includes(ctx.env.VENICE_API_KEY));
  ctx.action_plan={media:proposal};
  await assert.rejects(media.generate(options,ctx),{code:'IMAGE_REVIEW_CHANGED'});
  ctx.approved=true;
  await assert.rejects(media.generate({...options,prompt:'Different private text'},ctx),{code:'IMAGE_REVIEW_CHANGED',effect_not_started:true});
  await assert.rejects(media.generate({...options,aspect_ratio:'9:16'},ctx),{code:'IMAGE_REVIEW_CHANGED'});
  await assert.rejects(media.generate(options,{...ctx,env:{VENICE_API_KEY:'other-account'}}),{code:'IMAGE_REVIEW_CHANGED'});
  image.model_spec.pricing.generation=currency(0.0150003);
  await assert.rejects(media.generate(options,ctx),{code:'IMAGE_REVIEW_CHANGED'});
  assert.ok(calls.every(x=>x.options.method==='GET'));
  assert.equal(stored.length,0);
  ctx.action_plan={media:await media.review(options,ctx)};
  const saved=await media.generate(options,ctx);
  assert.ok(!JSON.stringify(saved).includes(ctx.action_plan.media.binding));
  assert.equal(stored.length,1);
  assert.equal(calls.filter(x=>x.options.method==='POST').length,1);
});
