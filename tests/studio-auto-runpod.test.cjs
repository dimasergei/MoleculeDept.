'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rankRunPod, automaticService, autoRoute, record } = require('../admin-studio-external.js');

const ids = ['glm-5.3','kimi-k3.1-pro','kimi-k3.1-pro-highspeed','kimi-k3','kimi-k2.7-code','kimi-k2.6','Qwen/Qwen3-32B-AWQ'];
const rows = Object.freeze(ids.map((model,i) => Object.freeze({model,id:'m'+i,runpod:true})));
const [glm,pro,fast,k3,code,legacy,qwen] = rows;
const first = (text, options = {}) => rankRunPod(rows,{text,...options})[0];

test('ordinary Work, chat and lightweight tools keep the value route', () => {
  for (const work of [true,false]) {
    assert.equal(first('hi',{work}),glm);
    assert.equal(first('Quick question, what does this discount code mean?',{work}),glm);
    assert.equal(first('Open a Chrome tab and read the title.',{work, files:[]}),glm);
  }
  assert.equal(first('Use a low-cost model to review this code quickly.'),glm);
});

test('distinguishes a focused patch, synthesis and complex reasoning', () => {
  assert.equal(first('Debug the TypeScript parser and add unit tests.'),code);
  assert.equal(first('Patch src/cart.js so the tax calculation rounds once.'),code);
  assert.equal(first('Compare these two vacation options.'),k3);
  assert.equal(first('Summarize the attachment.',{files:true}),k3);
  assert.equal(first('Analyze both files for inconsistent totals.',{files:true}),pro);
  assert.equal(first('Prove that the greedy algorithm is optimal.'),pro);
  assert.equal(first('Inspect the repository, fix the checkout bug, then verify the release.'),pro);
  assert.equal(first('Design a migration architecture for a distributed database.'),pro);
});

test('speed requests favor Highspeed for coding, complex work and active tools', () => {
  assert.equal(first('Quickly refactor this function.'),fast);
  assert.equal(first('Find the root cause of the outage ASAP.'),fast);
  assert.equal(first('Check Gmail right away for my invoice.',{work:true}),fast);
  assert.equal(first('Write a fast SQL query for this table.'),code);
  assert.equal(first('Quickly reword this greeting.',{work:true}),glm);
});

test('short follow-ups inherit bounded user intent without leaking into unrelated requests', () => {
  const turn = content => [{role:'user',content},{role:'assistant',content:'I can help.'}];
  const history = Object.freeze([...turn('Write a Python script to sort these names.'),...turn('Do it.')]);
  assert.equal(first('Continue',{history}),code);
  assert.equal(first('What time is it in London?',{history}),glm);
  assert.equal(first('Go on',{history:[...history,...turn('Write a short poem.')]}),glm);
  const older = [...history,...turn('Continue'),...turn('Continue'),...turn('Continue')];
  assert.equal(first('Go ahead',{history:older}),glm);
  assert.equal(first('Continue',{history:[{role:'assistant',content:'Debug the TypeScript implementation.'}]}),glm);
});

test('large current inputs and long referenced turns favor stronger reasoning', () => {
  assert.equal(first('Read this report. '+'detail '.repeat(1250)),pro);
  const history = [{role:'user',content:'Read the report.'},{role:'assistant',content:'observation '.repeat(850)}];
  assert.equal(first('Explain that further.',{history}),pro);
  assert.equal(first('Good morning!',{history}),glm);
});

test('returns original eligible records once per exact ID in a deterministic order', () => {
  assert.deepEqual(rankRunPod(null),[]);
  assert.deepEqual(rankRunPod([]),[]);
  assert.deepEqual(rankRunPod([null,{}, {model:'new-model'}, {model:'GLM-5.3'}]),[]);
  assert.deepEqual(rankRunPod([qwen,legacy]),[legacy,qwen]);
  const duplicate = {...glm,id:'z'};
  const candidates = [duplicate,code,pro,glm,{...fast,available:false}];
  const options = {text:'Quickly debug this SQL query.'};
  const order = rankRunPod(candidates,options);
  assert.deepEqual(order,[code,pro,glm]);
  assert.strictEqual(order[2],glm);
  assert.deepEqual(rankRunPod(candidates.reverse(),options),order);
  assert.deepEqual(rankRunPod(rows),rankRunPod([...rows].reverse()));
  assert.equal(rankRunPod(rows).length,rows.length);
});

// Like the managed catalogue, Kimi variants share an endpoint. All requests
// stay in this mock, including the enabled-model check before each message.
const inventory = ids.map((model,i) => record({
  id:'external-00000000-0000-4000-8000-00000000000'+i+':chat', name:model+' · RunPod',
  model, runpod:true, inputPrice:2, outputPrice:10,
  base_url:'https://example.invalid/'+(model.startsWith('kimi-') ? 'kimi' : i)+'/openai/v1'
}));
const [basic,reason,speed,medium,developer] = inventory;
const refusal = code => Object.assign(new Error(code),{code});
function mockAuto(pool=inventory) {
  const mock = {models:pool, posts:[], reports:[], reads:0, reply:()=>({text:'answer'})};
  const api = async (op, body, {signal}) => {
    if (op === 'external_models') {
      assert.equal(body,undefined);
      mock.reads++;
      return {models:mock.models};
    }
    assert.equal(op,'external_model_chat');
    assert.equal(body.confirm_runpod,true);
    assert.ok(!JSON.stringify(body).includes(autoRoute.id));
    assert.ok(pool.some(m=>m.runpod && m.id===body.id && !m.automatic));
    mock.posts.push(body);
    return mock.reply(body,signal);
  };
  const service = automaticService(pool,api,name=>mock.reports.push(name));
  mock.begin = service.beginTurn;
  mock.send = async request => (await service.beginTurn(request)).chat(autoRoute,request);
  mock.sent = () => mock.posts.map(post=>post.id);
  return mock;
}

test('Auto rechecks and reranks each new message without posting its history identity', async () => {
  const mock = mockAuto();
  assert.equal(await mock.send({text:'Good morning'}),'answer');
  await mock.send({text:'Prove the bound by induction.'});
  await mock.send({text:'Refactor this JavaScript function.'});
  assert.equal(mock.reads,3);
  assert.deepEqual(mock.sent(),[basic.id,reason.id,developer.id]);
  assert.deepEqual(mock.reports,[basic.model,reason.model,developer.model]);
  assert.equal(mock.posts[1].max_tokens,12288);
  assert.equal(mock.posts[2].messages.at(-1).content,'Refactor this JavaScript function.');
  const turn = await mock.begin({text:'hi'});
  await assert.rejects(turn.chat({...autoRoute},{text:'hi'}),/Choose Auto/);
  assert.equal(mock.posts.length,3);
});

test('Auto cannot expand consent to new, unmanaged, disabled, changed or more expensive models', async () => {
  const mock = mockAuto([reason,autoRoute,{...basic,runpod:false}]);
  const request = {text:'hello'};
  // external_models omits disabled records. An empty list means all are off.
  mock.models = [];
  await assert.rejects(mock.send(request),/Choose Auto again/);
  for (const change of [
    {id:medium.id}, {model:speed.model}, {base_url:basic.base_url}, {runpod:false}, {enabled:false},
    {inputPrice:2.01}, {outputPrice:10.01}
  ]) {
    mock.models = [basic,developer,{...reason,...change}];
    await assert.rejects(mock.send(request),/Choose Auto again/);
  }
  assert.deepEqual(mock.posts,[]);
  mock.models = [basic,developer,{...reason,inputPrice:1,outputPrice:8}];
  await mock.send(request);
  assert.deepEqual(mock.sent(),[reason.id]);
});

test('definite pre-response refusals can switch only within the confirmed pool', async () => {
  for (const code of ['MODEL_UNAVAILABLE','PROVIDER_ENDPOINT']) {
    const mock = mockAuto([reason,developer]);
    mock.models = inventory;
    mock.reply = body => {
      if (body.id===reason.id) throw refusal(code);
      return {text:'fallback'};
    };
    assert.equal(await mock.send({text:'Prove this theorem.'}),'fallback');
    assert.deepEqual(mock.sent(),[reason.id,developer.id]);
    assert.deepEqual(mock.posts[0].messages,mock.posts[1].messages);
  }
});

test('a rate limit skips all variants at that endpoint through the cooldown', async t => {
  let now = 100000;
  t.mock.method(Date,'now',()=>now);
  const mock = mockAuto();
  const request = {text:'Prove this theorem.'};
  mock.reply = () => {
    if (mock.posts.length===1) throw refusal('PROVIDER_RATE_LIMIT');
    return {text:'ok'};
  };
  await mock.send(request);
  assert.deepEqual(mock.sent(),[reason.id,basic.id]);
  mock.models = [reason,speed,developer];
  now += 29999;
  await assert.rejects(mock.send(request),/busy/);
  assert.equal(mock.posts.length,2);
  now += 1;
  await mock.send(request);
  assert.deepEqual(mock.sent(),[reason.id,basic.id,reason.id]);
});

test('ambiguous, billable or unauthorized failures never trigger a second request', async () => {
  for (const code of ['REQUEST_TIMEOUT','PROVIDER_TIMEOUT','PROVIDER_RESPONSE','OUTPUT_LIMIT','PROVIDER_AUTH']) {
    const mock = mockAuto();
    mock.reply = () => { throw refusal(code); };
    await assert.rejects(mock.send({text:'hello'}),{code});
    assert.deepEqual(mock.sent(),[basic.id]);
  }
});

test('cancellation blocks new requests and a late provider refusal cannot trigger fallback', async () => {
  const mock = mockAuto(), controller = new AbortController();
  const request = {text:'hello',signal:controller.signal};
  mock.reply = (body,signal) => {
    assert.strictEqual(signal,controller.signal);
    controller.abort();
    throw refusal('PROVIDER_RATE_LIMIT');
  };
  await assert.rejects(mock.send(request),{code:'PROVIDER_RATE_LIMIT'});
  await assert.rejects(mock.send(request),{name:'AbortError'});
  assert.equal(mock.reads,1);
  assert.deepEqual(mock.sent(),[basic.id]);
});

test('cancellation during discovery or inference stops dispatch and suppresses stale text', async () => {
  const mock = mockAuto(), discovery = new AbortController(), active = new AbortController();
  const checking = mock.send({text:'hello',signal:discovery.signal});
  discovery.abort();
  await assert.rejects(checking,{name:'AbortError'});
  assert.deepEqual(mock.posts,[]);
  const displayed = [];
  mock.reply = () => { active.abort(); return {text:'stale answer'}; };
  await assert.rejects(mock.send({text:'hello',signal:active.signal,onText:s=>displayed.push(s)}),{name:'AbortError'});
  assert.deepEqual(mock.sent(),[basic.id]);
  assert.deepEqual(displayed,[]);
});

test('Work stays pinned after a successful structured reply, including after initial fallback', async () => {
  const mock = mockAuto([reason,basic,medium]);
  const turn = await mock.begin({text:'Prove the bound.',work:true});
  mock.reply = () => {
    if (mock.posts.length===1) throw refusal('MODEL_UNAVAILABLE');
    if (mock.posts.length===2) return {text:'{"action":"read"}'};
    throw refusal('PROVIDER_RATE_LIMIT');
  };
  assert.equal(await turn.chat(autoRoute,{text:'Choose a tool.',format:{type:'object'}}),'{"action":"read"}');
  assert.equal(mock.posts[1].max_tokens,8192);
  await assert.rejects(turn.chat(autoRoute,{text:'hello'}),{code:'PROVIDER_RATE_LIMIT'});
  assert.equal(mock.reads,1);
  assert.deepEqual(mock.sent(),[reason.id,medium.id,medium.id]);
});
