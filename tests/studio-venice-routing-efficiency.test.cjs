'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const provider = require('../lib/studio-provider');
const source = fs.readFileSync(path.join(__dirname,'../admin-studio.js'),'utf8');
const routeSource = source.slice(source.indexOf('  const defaultModel'),source.indexOf('  const uuidPattern'));
const requestSource = source.slice(source.indexOf('  const requestRouting'),source.indexOf('  function selectionHaptic'));
const selectStart = source.indexOf('  function selectPaidModel');
const selectSource = source.slice(selectStart,source.indexOf('  // Only the server',selectStart));
const client = new Function('let state={routing:null},thinkHarder=false;const supportedReasoningLevels=()=>[], reasoningEffort="none",locked=()=>false,modelRunnable=()=>true;const chooseRouting=routing=>{state.routing=routing};'+routeSource+requestSource+selectSource+';return {defaultRouting,threadRouting,requestRouting,selectPaidModel,set:r=>state.routing=r};')();

test('default and selected Venice models create valid backend fixed paid requests', () => {
  assert.equal(provider.normalizeRouting(client.defaultRouting()).model_id,'deepseek-v4-1-flash-uncensored');
  client.selectPaidModel({id:'deepseek-v4-1-flash-uncensored'});
  assert.equal(provider.normalizeRouting(client.requestRouting()).model_id,'deepseek-v4-1-flash-uncensored');
  assert.equal(Object.hasOwn(client.requestRouting(),'provider_scope'),false);
});

test('saved fixed model selections never silently switch model or provider', () => {
  for(const id of ['deepseek-v4-1-flash-uncensored','qwen3-coder','openai/gpt-5']) {
    const route = client.threadRouting(id);
    assert.equal(provider.normalizeRouting(route).model_id,id);
    assert.equal(route.allow_paid,true);
  }
  const free = client.threadRouting('free/auto/all');
  assert.equal(provider.normalizeRouting(free).allow_paid,false);
  assert.equal(free.budget_usd,0);
});

test('legacy fixed routing is canonicalized without weakening price locks or paid consent', () => {
  const price_lock='a'.repeat(64);
  client.set({mode:'fixed_paid',model_id:'deepseek-v4-1-flash-uncensored',allow_paid:true,provider_scope:'venice',budget_usd:1,price_lock});
  assert.deepEqual(provider.normalizeRouting(client.requestRouting()),{mode:'fixed_paid',model_id:'deepseek-v4-1-flash-uncensored',price_lock,allow_paid:true,budget_usd:1});
  client.set({mode:'auto_paid',allow_paid:true,provider_scope:'venice',scope_lock:price_lock,budget_usd:1});
  assert.equal(provider.normalizeRouting(client.requestRouting()).provider_scope,'venice');
  client.set({mode:'fixed_paid',model_id:'deepseek-v4-1-flash-uncensored',allow_paid:false,provider_scope:'venice'});
  assert.throws(()=>provider.normalizeRouting(client.requestRouting()),err=>err.code==='PAID_CONSENT_REQUIRED');
});
