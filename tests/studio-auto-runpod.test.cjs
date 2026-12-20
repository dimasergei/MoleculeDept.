'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {service, record, price} = require('../admin-studio-external.js');
const custom=record({
  id:'external-ecde6759-459d-4f4e-9c15-1f13d4146e02:chat', model:'example/model',runpod:true,custom:true,
  gpu:'1 × 80 GB',name:'Community build · RunPod',base_url:'https://api.runpod.ai/v2/example/openai/v1'
});
const managed=record({
  id:'external-7b7be8cf-210c-4e8f-85fa-20ed65cfef5f:chat',model:'glm-5.3',runpod:true,
  inputPrice:0.77,outputPrice:2.42,name:'GLM-5.3 · RunPod',base_url:'https://api.runpod.ai/v2/example2/openai/v1'
});
test('managed and custom models require a fixed paid selection, with no automatic retry or reroute',async()=>{
  for (const m of [managed,custom]) {
    for(const code of ['PROVIDER_RATE_LIMIT','PROVIDER_ENDPOINT','PROVIDER_AUTH','MODEL_UNAVAILABLE','REQUEST_TIMEOUT']) {
      const calls=[];
      const api=async(action,data,opts)=>{
        calls.push({action,data,opts});
        throw Object.assign(new Error(code),{code});
      };
      assert.equal(service(m,api,true).beginTurn,undefined);
      await assert.rejects(service(m,api).chat(m,{text:'Hi'}),/paid use/);
      await assert.rejects(service(m,api,true).chat(m===custom?managed:custom,{text:'Hi'}),/Choose/);
      assert.equal(calls.length,0);
      await assert.rejects(service(m,api,true).chat(m,{text:'Hi'}),{code});
      assert.equal(calls.length,1);
      assert.equal(calls[0].data.id,m.id);
      assert.equal(calls[0].opts.coldGPU,!!m.custom);
      assert.equal(calls[0].data.confirm_runpod,true);
    }
  }
});
test('per-model pricing uses token rates only for managed endpoints',()=>{
  assert.match(price(custom),/80 GB.*runtime/);
  assert.doesNotMatch(price(custom),/token|\$/);
  assert.match(price(managed),/0\.77.*2\.42/);
});
test('a stopped request cannot dispatch a paid call or a fallback',async()=>{
  const controller=new AbortController();controller.abort();
  let posts=0;
  await assert.rejects(service(custom,async()=>{posts++;},true).chat(custom,{text:'Hi',signal:controller.signal}),{name:'AbortError'});
  assert.equal(posts,0);
});
