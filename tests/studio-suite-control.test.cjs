'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const c=require('../companion/suite-control.cjs');
const mk=(parameters=[],body)=>({parameters,...(body?{requestBody:{content:{'application/json':{schema:body}}}}:{})});
const raw={type:'object',additionalProperties:true},int={type:'integer',minimum:1};
const fixture={paths:{
 '/api/intelligence/web_index':{post:mk([],raw)},
 '/api/intelligence/model_panel/configure':{post:mk([],raw)},
 '/api/settings':{get:mk()},
 '/api/seo/drafts/{key}/publish/{platform}':{post:mk([{in:'path',name:'key',required:true,schema:int},{in:'path',name:'platform',required:true,schema:{type:'string',enum:['wordpress']}}],{type:'object',required:['confirmed'],properties:{confirmed:{type:'boolean'},title:{type:'string'}}})},
 '/api/audit':{post:mk([],{type:'object',properties:{url:{type:'string'},sitemap:{type:'string'},max_urls:int,max_depth:int,vpn:{type:'boolean'}},required:['url']})},
 '/api/private-audit':{get:mk()},
 '/api/unknown-future':{post:mk([],raw)}
}};
const cap=x=>({data:x,truncated:false});
test('manifest classifies every source route and excludes unknown/private operations',()=>{
assert.equal(c.manifest.length,216);assert.equal(c.manifest.filter(x=>x.risk!=='block').length,140);assert.equal(new Set(c.manifest.map(x=>x.name)).size,216);
const found=c.search(fixture,{query:'web index'});assert.ok(found.tools.some(x=>x.name==='post_api_intelligence_web_index'));
assert.equal(found.runtime_operation_count,7);
assert.throws(()=>c.resolve(fixture,{name:'get_api_private_audit'}));
assert.throws(()=>c.resolve(fixture,{name:'post_api_unknown_future',body:{}}));
assert.throws(()=>c.resolve(fixture,{name:'post_api_intelligence_web_index',body:{api_key:'forbidden'}}));
assert.throws(()=>c.resolve(fixture,{name:'post_api_intelligence_web_index',body:{arbitrary_url:'https://other.example'}}));
});
test('ordinary native local control uses actual named method, typed body and response',async()=>{
let seen;const result=await c.invoke(fixture,{name:'post_api_intelligence_model_panel_configure',body:{enabled:false,models:['installed']}},{request:async(route,opts)=>{seen={route,opts};return{enabled:false};},cap});
assert.equal(seen.route,'/api/intelligence/model_panel/configure');assert.equal(seen.opts.method,'POST');assert.deepEqual(seen.opts.body,{enabled:false,models:['installed']});assert.equal(result.data.enabled,false);
});
test('consequential effect requires exact local approval, never caller supplied confirm',async()=>{
let requests=0,pending;
const args={name:'post_api_seo_drafts_key_publish_platform',params:{key:4,platform:'wordpress'},body:{title:'Reviewed title'}};
const fixtureOps={networkConsent:async()=>true,request:async(route,opts)=>{requests++;assert.equal(route,'/api/seo/drafts/4/publish/wordpress');assert.equal(opts.body.confirmed,true);return{status:'accepted'};},cap,
 prepareApproval:async plan=>{pending=plan;return {id:'11111111-1111-4111-a111-111111111111',expires_at:'fixture'};},
 consumeApproval:async(id,plan)=>Boolean(id==='11111111-1111-4111-a111-111111111111'&&plan.fingerprint===pending?.fingerprint)};
const prepared=await c.invoke(fixture,args,fixtureOps);assert.equal(prepared.status,'approval_required');assert.equal(requests,0);
await assert.rejects(()=>c.invoke(fixture,{...args,body:{...args.body,confirmed:true}},fixtureOps));
await assert.rejects(()=>c.invoke(fixture,{...args,body:{title:'Changed'},approval_id:prepared.approval_id},fixtureOps));assert.equal(requests,0);
const out=await c.invoke(fixture,{...args,approval_id:prepared.approval_id},{...fixtureOps,consumeApproval:async(id,plan)=>plan.fingerprint===pending?.fingerprint});assert.equal(out.data.status,'accepted');assert.equal(requests,1);
});
test('local governance settings projection does not export values',async()=>{
const result=await c.invoke(fixture,{name:'get_api_settings'},{request:async()=>({fields:{KEY:{configured:true,value:'private-secret'}}}),cap});
assert.deepEqual(result.data,{fields:[{name:'KEY',configured:true}]});
});
test('required VPN approval and public PURE audit scope enforced before start',async()=>{
let calls=0;const req=async()=>{calls++;return{id:1};};
const args={name:'post_api_audit',body:{url:'https://www.moleculedept.com/',max_urls:20}};
await assert.rejects(()=>c.invoke(fixture,args,{request:req,cap,networkConsent:async()=>false}));assert.equal(calls,0);
await assert.rejects(()=>c.invoke(fixture,{...args,body:{url:'https://other.example/',max_urls:20}},{request:req,cap,networkConsent:async()=>true}));assert.equal(calls,0);
const out=await c.invoke(fixture,args,{request:req,cap,networkConsent:async()=>true});assert.equal(out.data.id,1);assert.equal(calls,1);
});

test('broad native invocation without JSON body sends correct same-origin mutation header',async()=>{
 const suite=require('../companion/suite-tools.cjs');
 const schema={paths:{'/api/ads/watch/{key}':{delete:mk([{name:'key',in:'path',required:true,schema:int}])}}};
 const calls=[];
 const out=await suite.execute('suite_invoke',{name:'delete_api_ads_watch_key',params:{key:4}},{fetchImpl:async(url,opts)=>{
 calls.push({url,opts});
 return new Response(JSON.stringify(url.endsWith('/openapi.json')?schema:{status:'deleted'}),{headers:{'content-type':'application/json'}});
 }});
 assert.equal(calls[1].opts.method,'DELETE');assert.equal(calls[1].opts.headers.Origin,'http://127.0.0.1:8000');assert.equal(calls[1].opts.body,undefined);assert.equal(out.data.status,'deleted');
});

test('hosted approval envelope can execute only exact fingerprint and cannot be supplied as model argument',async()=>{
 const args={name:'post_api_seo_drafts_key_publish_platform',params:{key:4,platform:'wordpress'},body:{title:'Owner-reviewed title'}};
 const plan=c.resolve(fixture,args);let calls=0,prepared=0;
 const tools={networkConsent:async()=>true,request:async()=>{calls++;return{status:'accepted'};},prepareApproval:async()=>{prepared++;return{id:'11111111-1111-4111-a111-111111111111',expires_at:'fixture'};},cap};
 const wrong=await c.invoke(fixture,args,{...tools,hostedApproval:{fingerprint:'a'.repeat(64)}});assert.equal(wrong.status,'approval_required');assert.equal(calls,0);
 assert.throws(()=>c.input({...args,hostedApproval:{fingerprint:plan.fingerprint}}));assert.throws(()=>c.input({...args,approved:true}));
 const ok=await c.invoke(fixture,args,{...tools,hostedApproval:{fingerprint:plan.fingerprint}});assert.equal(ok.data.status,'accepted');assert.equal(calls,1);assert.equal(prepared,1);
});
test('hosted action review verifies exact Suite operation against durable approval',async()=>{
 const actionReview=require('../lib/studio-action-review');
 const args={device_id:'11111111-1111-4111-a111-111111111111',operation:'suite_invoke',args:{name:'post_api_seo_drafts_key_publish_platform',params:{key:4,platform:'wordpress'},body:{title:'Owner-reviewed title'}}};
 const plan=await actionReview.plan('computer_action',args,{});assert.equal(plan.kind,'suite_native');
 await assert.rejects(actionReview.verifySuite({tool_id:'computer_action',args,action_plan:plan,step_id:'fixture',approved:false}));
 const receipt=await actionReview.verifySuite({tool_id:'computer_action',args,action_plan:plan,step_id:'fixture',approved:true});
 assert.equal(receipt.fingerprint,c.resolve(fixture,args.args).fingerprint);
 await assert.rejects(actionReview.verifySuite({tool_id:'computer_action',args:{...args,args:{...args.args,body:{title:'Changed'}}},action_plan:plan,step_id:'fixture',approved:true}));
});
