'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../lib/studio-free-catalog');
const provider = require('../lib/studio-provider');

const messages = [{role:'user',content:'Hello'}];
const select = model => provider.selectRoute({models:[model], routing:{mode:'fixed_free',model_id:model.id}});
const mockAnswer = model => Response.json({model,choices:[{message:{role:'assistant',content:'OK'},finish_reason:'stop'}]});
const env = {STUDIO_FREE_GROQ_API_KEY:'groq-only', STUDIO_FREE_ELECTRONHUB_API_KEY:'electron-only',
  STUDIO_FREE_KYRUNE_API_KEY:'kyrune-only', STUDIO_FREE_MALIBU_API_KEY:'mac-only', GROQ_API_KEY:'general-key'};

test('standard Groq models require a dedicated key and can only run by explicit selection', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({url,...options});
    return mockAnswer(JSON.parse(options.body).model);
  };
  for (const upstream of ['qwen/qwen3.8-27b']) {
    const id = 'free/groq/' + upstream;
    const deps = {env,fetchImpl,catalogProvider:'free',catalogModelId:id};
    await assert.rejects(catalog.resolveForRun(id,{env:{GROQ_API_KEY:'general-key'},fetchImpl}), {code:'PROVIDER_AUTH'});
    const [model] = await provider.catalog(deps);
    assert.equal(model.standard,true);
    assert.equal(model.free,true);
    assert.equal(model.signup_url,'https://console.groq.com/keys');
    assert.doesNotMatch(JSON.stringify(model), /groq-only|general-key/);
    assert.throws(() => provider.selectRoute({models:[model],routing:{mode:'auto_free'}}),{code:'FREE_CAPACITY_UNAVAILABLE'});
    const route = select(model);
    const result = await provider.streamTurn({route,messages},deps);
    assert.equal(result.actual_model,id);
    const post = requests.at(-1);
    assert.equal(post.url,'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(post.headers.Authorization,'Bearer groq-only');
    assert.equal(post.redirect,'error');
    assert.equal(post.credentials,'omit');
    const body = JSON.parse(post.body);
    assert.equal(body.model,upstream);
    assert.equal(body.max_completion_tokens,2048);
    assert.equal(body.max_tokens,undefined);
    assert.equal(body.tools,undefined);
    assert.doesNotMatch(post.body,/fallback|service_tier|general-key|groq-only/);
  }
  // OpenAI's GPT-OSS models were taken out of Studio, so Groq no longer serves them here.
  for (const id of ['free/groq/groq/compound','free/groq/qwen/qwen3-32b','free/cerebras/gpt-oss-120b','free/groq/openai/gpt-oss-120b','free/groq/openai/gpt-oss-20b']) {
    await assert.rejects(catalog.resolveForRun(id,{env,fetchImpl}),{code:'MODEL_UNAVAILABLE'});
  }
  assert.equal(requests.length,1);
});

test('only standard allowlists broaden eligibility and they still recheck the free plan before each POST', async () => {
  const pricing = {type:'per_request',coefficient:3};
  const electron = {id:'glm-5.2:free',object:'model',owned_by:'zhipuai',pricing,premium_model:false,ultimate_model:false,
    endpoints:['/v1/chat/completions'],providers:[{id:'zhipuai',pricing}]};
  const mini = {id:'kyrune-mini-1.0-free',object:'model',owned_by:'kammii'};
  const mac = {id:'qwen3-8b',owned_by:'macprovider',available:true,provider_count:2};
  const cases = [
    ['kyrune', 'https://kyrune.com/api/v1', mini, {pricing:{billing:'pay_as_you_go_balance'}}],
    ['electronhub', 'https://api.electronhub.ai/v1', electron, {pricing:{type:'per_token'}}],
    ['malibu', 'https://api.malibu.tech/v1', mac, {routed:true}]
  ];
  for (const [host, base, live, change] of cases) {
    let inventory = [live], posts = 0;
    const deps = {env,fetchImpl: async (url,opts) => {
      if (opts.method === 'GET') {
        assert.equal(url, base + '/models');
        assert.equal(opts.headers.Authorization, undefined);
        return Response.json({data:inventory});
      }
      posts++;
      assert.equal(opts.headers.Authorization,'Bearer ' + env['STUDIO_FREE_' + host.toUpperCase() + '_API_KEY']);
      assert.equal(url,base + '/chat/completions');
      return mockAnswer(live.id);
    }};
    const id = 'free/' + host + '/' + live.id;
    const model = await catalog.modelForRun(id,deps);
    assert.equal(model.standard,true);
    if (host === 'kyrune') {
      assert.equal(model.context_length,28672);
      assert.match(model.free_limit,/100\/day/);
    }
    const route = select(model);
    await provider.streamTurn({route,messages},deps);
    for (const rows of [[{...live,...change}],[],[live,live]]) {
      inventory = rows;
      await assert.rejects(provider.streamTurn({route,messages},deps),{code:'MODEL_UNAVAILABLE'});
    }
    inventory = [{...live,id:'unreviewed:free'}];
    await assert.rejects(catalog.resolveForRun('free/' + host + '/unreviewed:free',deps),{code:'MODEL_UNAVAILABLE'});
    assert.equal(posts,1);
  }
});

test('standard model metadata is explicit, text-only and does not expand Crow or volunteer discovery', async () => {
  const rows = await catalog.list({env,fetchImpl: async () => Response.json({data:[
    {id:'other',owned_by:'aihorde',x_horde:{workers:1}},
    {model_name:'other:free',model_price:0,model_ratio:0,enable_groups:['free'],supported_endpoint_types:['openai']}
  ]})});
  for (const [host,n] of Object.entries({groq:1,kyrune:13,malibu:2,electronhub:19,crowllm:0,aihorde:0})) {
    const choices = rows.filter(r => r.provider_id === host && r.standard);
    assert.equal(choices.length,n);
    for (const row of choices) {
      assert.deepEqual(row.pricing,{prompt:0,completion:0});
      assert.deepEqual(row.architecture,{input_modalities:['text'],output_modalities:['text']});
      assert.doesNotMatch(row.id,/abliterat|uncensor|heretic|derestrict/);
      if (host === 'electronhub') assert.match(row.id,/:free$/);
    }
  }
  assert.ok(rows.every(row=>typeof row.standard==='boolean'));
  assert.ok(!rows.some(row=>row.id.includes('/other')||/gpt-oss|openai\//i.test(row.id)));
});
