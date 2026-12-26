'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const auto = require('../lib/studio-free-auto');
const catalog = require('../lib/studio-free-catalog');

const now = Date.UTC(2026, 11, 1);
const coding = 'free/groq/qwen/qwen3.8-27b';
const small = 'free/malibu/qwen3-8b';
const inferway = 'free/inferway/qwen/qwen4-35b-a3b-uncensored';
const unlid = 'free/unlid/deepseek-v4.1-flash-abliterated:free';
const kilo = 'free/kilo/nvidia/nemotron-3.5-lightning:free';
const malibu = 'free/malibu/glm-5.3-flash-uncensored';
// Use the real internal catalog shape. No keys leave the process, and no live
// provider or model calls are made in these tests.
async function inventory() {
  const env = Object.fromEntries(['GROQ', 'INFERWAY', 'KYRUNE', 'UNLID', 'MALIBU', 'ABUSEGPT', 'CROWLLM']
    .map(host => ['STUDIO_FREE_' + host + '_API_KEY', 'fixture-' + host]));
  const data = [
    ...['qwen3-8b', 'glm-5.3-flash-uncensored'].map(id => ({id, available:true, provider_count:1, owned_by:'macprovider'})),
    ...['glm-4.6-derestricted', 'kyrune-mini-1.0-free'].map(id => ({id, owned_by:'kammii', object:'model'})),
    {id:kilo.slice('free/kilo/'.length), isFree:true, pricing:{prompt:'0', completion:'0'}},
    {id:'koboldcpp/dynamic-uncensored', owned_by:'aihorde', x_horde:{workers:4}},
    {model_name:'new-uncensored:free', model_price:0, model_ratio:0, enable_groups:['free'], supported_endpoint_types:['openai']},
    // Hosts still offer OpenAI's models. Studio does not.
    {model_name:'gpt-oss-120b-uncensored:free', model_price:0, model_ratio:0, enable_groups:['free'], supported_endpoint_types:['openai']},
    {id:'koboldcpp/gpt-oss-20b-abliterated', owned_by:'aihorde', x_horde:{workers:4}}, {id:'openai/gpt-oss-20b'}, {id:'gpt-oss-20b:free'}
  ];
  return catalog.list({env, fetchImpl:async (_, req) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.Authorization, undefined);
    return Response.json({data});
  }});
}

test('only exact Free Auto IDs and statically reviewed hosts are allowed', async () => {
  for (const group of ['all','standard','modified']) assert.equal(auto.scope('free/auto/' + group),group);
  for (const id of [null,1,coding,'free/auto','free/auto/ALL','free/auto/all\n','free/auto/all/x','auto_free','openai/gpt'])
    assert.equal(auto.scope(id),null);
  assert.deepEqual(auto.providerIdsFor('standard').sort(),['groq','kilo','kyrune','malibu']);
  assert.deepEqual(auto.providerIdsFor('modified').sort(),['apisfreellm','inferway','kyrune','malibu','unlid']);
  assert.equal(auto.providerIdsFor('all').length,7);
  assert.deepEqual(auto.providerIdsFor('invalid'),[]);
  const rows = await inventory();
  assert.equal(rows.filter(auto.approved).length,9);
  assert.equal(auto.rank(rows,{scope:'standard'}).length,4);
  assert.ok(!rows.some(r => /gpt-oss|openai\//i.test(r.id)), 'No OpenAI model is listed, whatever the hosts answer.');
  assert.equal(auto.rank(rows,{scope:'modified'}).length,5);
  assert.ok(rows.some(r => r.provider_id === 'abusegpt' && r.available));
  assert.ok(rows.some(r => r.provider_id === 'aihorde' && r.available));
  assert.ok(rows.some(r => r.provider_id === 'crowllm' && r.available));
  assert.ok(auto.rank(rows).every(r => auto.providerIdsFor('all').includes(r.provider_id)));
});

test('disabled or unpriced records never enter Auto even if preferred, and duplicates fail closed', async () => {
  const row = (await inventory()).find(r => r.id === coding);
  assert.ok(auto.approved({...row,available:false}));
  for (const change of [
    {id:'free/groq/unknown'}, {id:'free/electronhub/deepseek-v3.2:free'}, {id:'free/crowllm/gemma-4-31b-uncensored:free'},
    {id:'free/groq/openai/gpt-oss-20b'}, {id:'free/groq/openai/gpt-oss-120b'},
    {provider:'openai'}, {provider_id:'venice'}, {standard:false}, {standard:undefined}, {available:false},
    {key_required:true,key_saved:false}, {free:false}, {free_catalog:false}, {dynamic:true}, {dynamic:undefined},
    {pricing:null}, {pricing_bounds:null}, {pricing:{prompt:0}}, {pricing:{prompt:0,completion:0,request:0.01}},
    {pricing_bounds:{prompt:0,completion:0,cache:1}}, {pricing_bounds:{prompt:0,completion:'0'}},
    {architecture:{input_modalities:['text'],output_modalities:['image']}}, {context_length:null}, {top_provider:{}}
  ]) {
    const candidate = {...row,...change};
    assert.equal(auto.eligible(candidate),false);
    assert.deepEqual(auto.rank([candidate],{preferredId:candidate.id}),[]);
  }
  assert.deepEqual(auto.rank([row,row]),[]);
  assert.deepEqual(auto.rank([row],{scope:'typo'}),[]);
  assert.deepEqual(auto.rank([row],{scope:'modified',preferredId:coding}),[]);
});

test('task fit, context reservation, tools and sticky continuation respect pool boundaries', async () => {
  const rows = await inventory();
  const best = (task, opts) => auto.rank(rows,{task,...opts})[0]?.id;
  assert.equal(best('Hi'),kilo);
  assert.equal(best('Analyze these numbers'),kilo);
  assert.equal(best('Analyze these numbers',{scope:'modified'}),inferway);
  assert.equal(best('Debug my SQL query'),coding);
  assert.equal(best('Draft a poem'),kilo);
  assert.equal(best('Draft a poem',{scope:'modified'}),malibu);
  assert.equal(best('Write a Python script',{scope:'modified'}),unlid);
  assert.equal(best('Hi',{scope:'modified',preferredId:coding}),inferway);
  assert.equal(best('Hi',{preferredId:coding}),coding);
  assert.equal(best('Hi',{scope:'standard',requirements:{context_tokens:12288,output_tokens:8192,tools:true}}),coding);
  assert.equal(best('Hi',{requirements:{context_tokens:14145,output_tokens:8192,tools:true}}),inferway);
  assert.equal(best('Hi',{scope:'standard',requirements:{context_tokens:14145,output_tokens:8192,tools:true}}),undefined);
  for (const requirements of [{file:true},{audio:true},{image:true},{context_tokens:2e6},{context_tokens:50,output_tokens:100}])
    assert.equal(best('Hi',{requirements}),undefined);
  // After a failure the same host goes last, even for the model the conversation was on.
  const failed = [small];
  const next = auto.rank(rows,{task:'analysis',failedModels:failed,preferredId:malibu});
  assert.equal(next[0].id,kilo);
  assert.equal(next.at(-1).id,malibu);
  assert.ok(!next.some(r => r.id === small));
  assert.deepEqual(failed,[small]);
  assert.deepEqual(auto.rank([...rows].reverse()),auto.rank(rows));
});

test('quota pauses all siblings, honors bounded Retry-After and cannot be reset by an overlapping success', async () => {
  const rows = await inventory(), router = auto.createRouter();
  const row = rows.find(r => r.id === small);
  // Malibu has two reviewed models. Both stop together.
  const onHost = (time, route = router) => route.rank(rows,{now:time}).filter(r => r.provider_id === 'malibu').length;
  const quota = duration => ({code:'PROVIDER_RATE_LIMITED',retry_at:new Date(now+duration).toISOString()});
  router.failure(row,quota(90000),now);
  router.failure(row,quota(5000),now+1);
  router.success(row,120,now+100);
  assert.equal(onHost(now+89999),0);
  assert.equal(onHost(now+90000),2);
  router.failure(row,quota(999999999),now+90000);
  assert.equal(onHost(now+90000+86400000),2);
  router.failure(row,{status:429,retry_at:'invalid'},now+90000+86400000);
  assert.equal(onHost(now+90000+86400001),0);
  assert.equal(onHost(now+150000+86400000),2);
  assert.equal(onHost(now,auto.createRouter()),2);
});

test('provider outages, model-only failures and slow responses temporarily adjust rankings without retaining prompts', async () => {
  const rows = await inventory(), router = auto.createRouter();
  const row = rows.find(r => r.id === kilo);
  const rank = time => router.rank(rows,{now:time,task:'Hi'});
  router.failure(row,{code:'STOPPED'},now);
  assert.equal(rank(now)[0].id,kilo);
  router.failure(row,{code:'FREE_AUTO_TIMEOUT'},now);
  assert.ok(!rank(now).some(r => r.provider_id === 'kilo'));
  assert.equal(rank(now+30000)[0].id,kilo);
  // One model that fails leaves the other model of its host in place.
  router.failure(rows.find(r => r.id === small),{code:'MODEL_UNAVAILABLE'},now+30000);
  assert.ok(!rank(now+30000).some(r => r.id === small));
  assert.ok(rank(now+30000).some(r => r.id === malibu));
  assert.ok(rank(now+90000).some(r => r.id === small));
  router.success(row,18000,now+90000);
  assert.equal(rank(now+90001)[0].id,inferway);
  assert.equal(rank(now+390000)[0].id,kilo);
});
