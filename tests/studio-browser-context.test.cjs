'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');
const auto = require('../lib/studio-free-auto');

const id = 'free/groq/openai/gpt-oss-120b';
const groq = {
  id, name: 'GPT-OSS 120B', provider: 'free', provider_id: 'groq', provider_name: 'Groq', standard: true,
  free_catalog: true, available: true, free: true, dynamic: false, key_required: true, key_saved: true,
  pricing: { prompt: 0, completion: 0 }, pricing_bounds: { prompt: 0, completion: 0 },
  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
  supported_parameters: ['tools'], context_length: 8000, top_provider: {max_completion_tokens: 2048}
};
const larger = {...groq, id:'free/inferway/qwen/qwen4-35b-a3b-uncensored', standard:false,
  provider_id:'inferway', provider_name:'Inferway', context_length:16384};
const fixed = { mode:'fixed_free', model_id: id };
const all = { mode:'fixed_free', model_id:'free/auto/all' };
const standard = { mode:'fixed_free', model_id:'free/auto/standard' };
const req = input => ({tools:true, compact_output:true, context_tokens:input+8192, output_tokens:8192});
const route = (input, routing=fixed, models=[groq, larger])=>provider.selectRoute({models,routing,requirements:req(input)});

test('small free Work model keeps full input and reserves only the output that can fit',()=>{
  assert.equal(route(5952).max_tokens, 2048);
  assert.equal(route(5953).max_tokens, 2047);
  assert.equal(route(7000).max_tokens, 1000);
  assert.equal(route(7488).max_tokens, 512);
  const actual=route(7000);
  assert.equal(actual.model_id,id);
  assert.equal(actual.cost_kind,'free');
  assert.equal(actual.policy.allow_paid,false);
  assert.equal(actual.policy.budget_usd,0);
  assert.equal(7000+actual.max_tokens,groq.context_length);
  assert.throws(()=>route(7489),e=>e.code==='CONTEXT_TOO_LARGE' &&
    e.message.includes('7489 input tokens') && e.message.includes('8000 total'));
});

test('Free Auto ranking and selected route agree; no fixed model or standard pool silently crosses provider scope',()=>{
  assert.equal(auto.rank([groq,larger],{scope:'standard', requirements:req(7000)})[0].id,id);
  assert.equal(route(7000,standard).max_tokens,1000);
  assert.throws(()=>route(7489,standard),{code:'FREE_AUTO_EXHAUSTED'});
  assert.equal(auto.rank([groq,larger],{scope:'all',requirements:req(7489)})[0].id,larger.id);
  const chosen=route(7489,all);
  assert.equal(chosen.model_id,larger.id);
  assert.equal(chosen.cost_kind,'free');
  assert.equal(chosen.policy.allow_paid,false);
});

test('non-Work routes, unavailable models, missing tools and invalid reservations preserve existing fail-closed behavior',()=>{
  assert.equal(auto.outputCap(groq,{...req(7000),compact_output:false}),2048);
  assert.equal(auto.outputCap({...groq,available:false},req(7000)),2048);
  for(const model of [{...groq,available:false},{...groq,supported_parameters:[]}])
    assert.throws(()=>route(7000,fixed,[model]),{code:'MODEL_UNAVAILABLE'});
  assert.throws(()=>provider.selectRoute({models:[groq],routing:fixed,
    requirements:{...req(7000),output_tokens:-1}}),{code:'MODEL_UNAVAILABLE'});
});
