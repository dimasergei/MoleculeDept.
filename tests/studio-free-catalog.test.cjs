'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { list, resolveForRun, modelForRun } = require('../lib/studio-free-catalog');
const provider = require('../lib/studio-provider');

const horde = { id: 'koboldcpp/Test-7B-abliterated', owned_by:'aihorde', x_horde:{workers:1}, context_length:8192, top_provider:{max_completion_tokens:512} };
const mac = { id:'glm-5.3-flash-uncensored', owned_by:'macprovider', provider_count:1, available:true };
const crow = { model_name:'example-uncensored:free', model_ratio:0, model_price:0, enable_groups:['free'], supported_endpoint_types:['openai'] };
function fixture(env = {}) {
  const inventories = {
    'https://oai.aihorde.net/v1/models':[horde],
    'https://api.malibu.tech/v1/models':[mac],
    'https://crowllm.com/api/pricing':[crow]
  };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push([url,options]);
    assert.ok(Object.hasOwn(inventories,url));
    return Response.json({data:inventories[url]});
  };
  return {env, fetchImpl, calls, inventories};
}
test('Free catalog separates keyless endpoints, zero prices and ephemeral workers from provider credentials',async()=>{
  const deps = fixture({OPENAI_API_KEY:'private-openai',VENICE_API_KEY:'private-venice',KITANI_API_KEY:'paid-possible'});
  const rows = await list(deps);
  assert.equal(new Set(rows.map(r=>r.id)).size, rows.length);
  const publicIds = ['apisfreellm', 'aiapifreekey', 'freeapillm', 'freekeyaiapi', ...Object.keys(require('../lib/studio-free-spaces')), 'hfspace', 'aihorde'];
  assert.deepEqual([...new Set(rows.filter(r=>r.available).map(r=>r.provider_id))],publicIds);
  assert.equal(new Set(rows.filter(r=>r.key_required).map(r=>r.provider_id)).size,6);
  for(const row of rows) {
    assert.ok(row.id.startsWith('free/'+row.provider_id+'/'));
    assert.equal(row.free,true);
    assert.deepEqual(row.pricing,{prompt:0,completion:0});
    assert.ok(row.privacy_notice && row.free_limit);
    assert.deepEqual(row.architecture.input_modalities,['text']);
  }
  assert.doesNotMatch(JSON.stringify(rows),/private-|paid-possible|chat\/completions|0000000000/);
  assert.equal(deps.calls.length,3);
  for(const [,opts] of deps.calls) {
    assert.equal(opts.method,'GET'); assert.equal(opts.redirect,'error'); assert.deepEqual(opts.headers,{Accept:'application/json'});
  }
  await assert.rejects(resolveForRun('free/kitani/qwen/qwen4-35b-a3b-uncensored',deps),{code:'PROVIDER_AUTH'});
  const spec=await resolveForRun('free/aihorde/'+horde.id,deps);
  assert.equal(spec.key,'0000000000');
  assert.equal(spec.maxOutput,512);
});
test('Crow rechecks price and group on every run and never calls a paid alias',async()=>{
  const deps=fixture({STUDIO_FREE_CROWLLM_API_KEY:'secret-crow'}),id='free/crowllm/'+crow.model_name;
  const row=await modelForRun(id,deps);
  assert.doesNotMatch(JSON.stringify(row),/secret-crow/);
  const route=provider.selectRoute({models:[row],routing:{mode:'fixed_free',model_id:id}});
  for (const override of [{model_price:1},{model_ratio:0.01},{model_price:null},{enable_groups:['pro']},{model_name:'example-uncensored'}]) {
    deps.inventories['https://crowllm.com/api/pricing']=[{...crow,...override}];
    await assert.rejects(provider.streamTurn({route,messages:[{role:'user',content:'Hello'}]},deps),{code:'MODEL_UNAVAILABLE'});
  }
  assert.ok(deps.calls.every(([,options])=>options.method==='GET'));
});
test('Malibu accepts only allowlisted online community Mac models and fails closed on duplicate or routed entries',async()=>{
  const deps=fixture({STUDIO_FREE_MALIBU_API_KEY:'secret-mac'}), id='free/malibu/'+mac.id;
  assert.equal((await resolveForRun(id,deps)).key,'secret-mac');
  for(const data of [[mac,mac],[{...mac,routed:true}],[{...mac,available:false}],[{...mac,provider_count:0}],[{...mac,owned_by:'router'}]]) {
    deps.inventories['https://api.malibu.tech/v1/models']=data;
    await assert.rejects(resolveForRun(id,deps),{code:'MODEL_UNAVAILABLE'});
  }
});
test('Malformed discovery, offline pools and arbitrary model IDs never expand access',async()=>{
  const deps=fixture();
  deps.inventories['https://oai.aihorde.net/v1/models']=['hello','../abliterated','<script>heretic','uncensored//evil','https://example.org/uncensored'].map(id=>({...horde,id}));
  assert.deepEqual((await list(deps)).filter(r=>r.available && ['aihorde','malibu','crowllm'].includes(r.provider_id)),[]);
  deps.fetchImpl=async()=>new Response('x'.repeat(2097153));
  assert.deepEqual((await list(deps)).filter(r=>r.available && ['aihorde','malibu','crowllm'].includes(r.provider_id)),[]);
  for(const id of ['openai/test','free/__proto__/free-ai','free/apisfreellm/paid','free/aihorde/../heretic','free/aihorde/'+horde.id])
    await assert.rejects(resolveForRun(id,deps),{code:'MODEL_UNAVAILABLE'});
});
test('a configured dedicated key resolves only its own free routes and cannot appear in the picker',async()=>{
  const deps=fixture({STUDIO_FREE_INFERWAY_API_KEY:'secret-inferway'});
  const rows=(await list(deps)).filter(r=>r.provider_id==='inferway');
  assert.equal(rows.length,2);
  assert.ok(rows.every(r=>r.available&&!r.key_required&&!r.key_saved));
  assert.doesNotMatch(JSON.stringify(rows),/secret-inferway/);
  await assert.rejects(resolveForRun('free/inferway/z-ai/glm-5.3-flash-uncensored',deps),{code:'MODEL_UNAVAILABLE'});
  const spec=await resolveForRun(rows[0].id,deps);
  assert.equal(spec.endpoint,'https://api.inferway.ai/v1/chat/completions');
  assert.equal(spec.key,'secret-inferway');
});
test('all new public routes resolve and deliver a response through the fixed-free provider without credentials',async()=>{
  const rows=(await list(fixture())).filter(r=>r.provider_id.startsWith('hf')||['freeapillm','freekeyaiapi'].includes(r.provider_id));
  assert.ok(rows.length>=11);
  for(const row of rows){
    const urls=[], received=[];
    const deps={env:{OPENAI_API_KEY:'paid-private',VENICE_API_KEY:'paid-private'}, catalogModelId:row.id, catalogProvider:'free', fetchImpl:async (url,opts)=>{
      urls.push(url);
      assert.equal(opts.credentials,'omit');
      assert.equal(opts.redirect,'error');
      assert.equal(opts.headers.Authorization,undefined);
      assert.doesNotMatch(JSON.stringify(opts),/paid-private/);
      if (row.provider_id==='hfspace') {
        assert.match(url,/^https:\/\/[a-z0-9-]+\.hf\.space\/gradio_api\/call\//);
        if(opts.method==='POST')return Response.json({event_id:'b'.repeat(32)});
        const payload=row.id.includes('thexxxxx')?[[{role:'assistant',content:'OK'}]]:['OK'];
        return new Response('event: complete\ndata: '+JSON.stringify(payload)+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
      }
      assert.match(url,/^https:\/\/(?:[a-z0-9-]+\.hf\.space|api\.(?:freeapillm|freekeyaiapi)\.com)\/v1\/chat\/completions$/);
      const body=JSON.parse(opts.body);
      assert.equal('free/'+row.provider_id+'/'+body.model,row.id);
      assert.deepEqual(body.messages,[{role:'user', content:'Hello'}]);
      return Response.json({choices:[{message:{role:'assistant',content:'OK'},finish_reason:'stop'}]});
    }};
    const models=await provider.catalog(deps);
    const route=provider.selectRoute({models,routing:{mode:'fixed_free',model_id:row.id}});
    const result=await provider.streamTurn({route,messages:[{role:'user',content:'Hello'}],onEvent:e=>received.push(e)},deps);
    assert.equal(result.actual_model,row.id);
    assert.equal(result.assistant.content,'OK');
    assert.equal(received.filter(e=>e.type==='text_delta').map(e=>e.text).join(''),'OK');
    assert.equal(urls.length,row.provider_id==='hfspace'?2:1);
    assert.equal(provider.estimateCost(route,[]),0);
  }
});
