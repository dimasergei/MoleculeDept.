'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {monitorCardStart,observeCardRequest}=require('../lib/checkout-diagnostics');
const route='https://api.stripe.com/v1/payment_intents',post={method:'POST'};
test('card diagnostics record only safe status data without reissuing a request or reading the response',async()=>{
 for(const [status,result] of [[401,'http_error'],[502,'http_error'],[200,'unconfirmed_response']]){
  const response=new Response('private',{status}),args={method:'POST',headers:{Authorization:'secret'},body:'private'};
  const log=[];let requests=0;
  const out=await monitorCardStart(async(url,opts)=>{requests++;assert.equal(url,route);assert.equal(opts,args);return response},
   async request=>{assert.equal(await request(route,args),response);return {state:'unknown'}},(...entry)=>log.push(entry));
  assert.equal(out.state,'unknown');assert.equal(requests,1);
  assert.equal(response.bodyUsed,false);assert.equal(log.length,1);
  const event=JSON.parse(log[0][1]);assert.ok(Number.isInteger(event.elapsed_ms));
  assert.deepEqual(event,{operation:'create',status,result,elapsed_ms:event.elapsed_ms});
  assert.doesNotMatch(JSON.stringify(log),/private|secret|fixture/);
 }
});
test('timeouts are distinct and a failed log sink cannot change checkout',async()=>{
 for(const name of ['TimeoutError','TypeError']){
  const failure=Object.assign(Error('private'),{name});let logged;
  await assert.rejects(monitorCardStart(async()=>{throw failure},request=>request(route,post),
   (_,entry)=>{logged=JSON.parse(entry);throw Error('write failure')}),e=>e===failure);
  assert.equal(logged.result,name==='TimeoutError'?'timeout':'connection_error');
  assert.equal(logged.status,null);
 }
});
test('no warnings for success or replay and no collection of other network responses',async()=>{
 const logs=[],write=(...message)=>logs.push(message),send=async()=>new Response('ok');
 await monitorCardStart(send,async request=>{await request(route,post);return {state:'redirected'}},write);
 await monitorCardStart(send,async()=>({state:'unknown',already_started:true}),write);
 const trace=observeCardRequest(send,write);
 await trace.request('https://other.test/v1/payment_intents',post);trace.report();
 assert.deepEqual(logs,[]);
});
