'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {project,read}=require('../lib/studio-compute/catalogue');
const {candidate,compatible}=require('../lib/studio-compute/registry');
const now=Date.parse('2026-10-09T12:00:00Z');
const observed={verified_at:new Date(now-60000).toISOString(),mean_ms:1884,successes:2};
const account={id:'openai',connected:true,limits:{secret:'stay-private'}};
const record={id:'openai/example',provider:'openai',name:'Example',context_length:5000,
  pricing:{prompt:0.000002,completion:.00003},supported_parameters:['tools','response_format'],
  architecture:{name:'stay-private',input_modalities:['text','image'],output_modalities:['text']},
  top_provider:{max_completion_tokens:4096},source:'stay-private',tasks:['training'],token:'stay-private'};
const rows=(models,providers=[account])=>({models,providers});
test('hosted inventory derives only advertised tasks and keeps operational history distinct from account access',()=>{
  const history={[record.id]:{...observed,transcript:'stay-private'}};
  const result=project(rows([record]),history,now);
  const [{model,state,cost}]=result.models;
  assert.equal(state,'connected');
  assert.equal(cost,'paid');
  assert.equal(compatible(model,{task:'vision',tools:true,output_tokens:4096}),true);
  assert.equal(model.structured_output,true);
  assert.equal(model.streaming,null);
  assert.equal(model.pricing.prompt,.000002);
  assert.equal(model.verified_at,observed.verified_at);
  assert.equal(model.health,'unknown');
  assert.equal(model.benchmark.successes,2);
  assert.equal(model.benchmark.mean_ms,1884);
  assert.equal(model.tasks.includes('training'),false);
  assert.doesNotMatch(JSON.stringify(result),/stay-private/);
  for(const [catalogue,stats,expected] of [
    [rows([record],[]),history,'catalogue'],
    [rows([record],[{...account,connected:false}]),history,'catalogue'],
    [rows([record]),{[record.id]:{...observed,cooldown_until:new Date(now+1).toISOString()}},'cooldown'],
    [rows([record,record]),history,'ambiguous']]){
    for(const r of project(catalogue,stats,now).models){
      assert.equal(r.state,expected);
      assert.equal(compatible(r.model),false);
      assert.equal(r.model.verified_at,expected==='ambiguous'?null:observed.verified_at);
    }
  }
});
test('unauthorized or ambiguous entries never inherit free access, status, URLs or secret-looking names',async()=>{
  const free={...record,provider:'free',id:'free/example/small',provider_id:'example',available:true,
    free_catalog:true,free:true,pricing:{prompt:0,completion:0},capabilities:{streaming:false},
    key_saved:true,signup_url:'stay-private',name:'Bearer abcdefghijklmnopqrstuvwxyz'};
  const result=await read({now:()=>now,store:{routeHealth(){throw Error('unavailable');}}},async()=>rows([
    free,{...free,id:'free/example/other',available:false},{...free,id:'free/mismatch/other'},
    {...record,id:'constructor'},{...record,id:'sk-abcdefghijklmnopqrstuvwxyz'},{...record,provider:'invented'},
  ],[account,{id:'free',connected:true}]));
  assert.equal(result.history,false);
  assert.deepEqual(result.models.map(r=>[r.state,r.cost]),[['connected','free'],['catalogue','free'],['connected','paid']]);
  assert.equal(result.models[0].model.name,free.id);
  assert.equal(result.models[0].model.streaming,false);
  assert.doesNotMatch(JSON.stringify(result),/key_saved|signup_url|stay-private|abcdefg/);
  const inherited=project(rows([{...record,id:'constructor'}]),Object.create({constructor:observed}),now);
  assert.equal(inherited.models[0].model.verified_at,null);
  assert.equal(candidate({id:'test/repo',task:'text-to-audio',available:true}).available,false);
});
