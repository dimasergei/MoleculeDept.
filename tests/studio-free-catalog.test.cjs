'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { list, resolveForRun, modelForRun } = require('../lib/studio-free-catalog');
const provider = require('../lib/studio-provider');

const horde = { id: 'koboldcpp/Test-7B-abliterated', owned_by:'aihorde', x_horde:{workers:1}, context_length:8192, top_provider:{max_completion_tokens:512} };
const mac = { id:'glm-5.3-flash-uncensored', owned_by:'macprovider', provider_count:1, available:true };
const crow = { model_name:'example-uncensored:free', model_ratio:0, model_price:0, enable_groups:['free'], supported_endpoint_types:['openai'] };
const kyruneUrl = 'https://kyrune.com/api/v1/models';
const electronUrl = 'https://api.electronhub.ai/v1/models';
const jollyUrl = 'https://jolly4927-obsidian.hf.space/v1/models';
const jolly = {id:'qwen35-4b-uncensored',object:'model',owned_by:'jolly'};
const kyrune = ['gemma-4-31b-sdft-heretic-rp', 'glm-5.3-flash-uncensored', 'glm-4.6-derestricted']
  .map(id => ({ id, object: 'model', owned_by: 'kammii', created: 1700000000 }));
const electron = ['gemma-4-26b-a4b-uncensored:free', 'venice-uncensored-1.2:free', 'venice-uncensored-role-play:free', 'deepseek-v4.1-flash-uncensored:free']
  .map(id => {
    const pricing = { type: 'per_request', coefficient: id.startsWith('deepseek') ? 2 : 1 };
    const owned_by = id.startsWith('deepseek') ? 'deepseekai' : id.startsWith('venice') ? 'mistralai' : 'google';
    return { id, object: 'model', owned_by, pricing, context_length: 40000, premium_model: false, ultimate_model: false,
      endpoints: ['/v1/chat/completions'], providers: [{ id: owned_by, pricing }] };
  });
function fixture(env = {}) {
  const inventories = {
    ...Object.fromEntries(Object.values(require('../lib/studio-standard-public')).map(p => [p.origin + p.discovery, []])),
    'https://oai.aihorde.net/v1/models':[horde],
    'https://api.malibu.tech/v1/models':[mac],
    'https://crowllm.com/api/pricing':[crow],
    [kyruneUrl]: kyrune, [electronUrl]: electron, [jollyUrl]: [jolly]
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
  assert.equal(new Set(rows.filter(r=>r.key_required).map(r=>r.provider_id)).size,9);
  for(const row of rows) {
    assert.ok(row.id.startsWith('free/'+row.provider_id+'/'));
    assert.equal(row.free,true);
    assert.deepEqual(row.pricing,{prompt:0,completion:0});
    assert.ok(row.privacy_notice && row.free_limit);
    assert.deepEqual(row.architecture.input_modalities,['text']);
  }
  assert.doesNotMatch(JSON.stringify(rows),/private-|paid-possible|chat\/completions|0000000000/);
  assert.equal(deps.calls.length,Object.keys(deps.inventories).length);
  for(const [,opts] of deps.calls) {
    assert.equal(opts.method,'GET'); assert.equal(opts.redirect,'error'); assert.deepEqual(opts.headers,{Accept:'application/json'});
  }
  await assert.rejects(resolveForRun('free/kitani/qwen/qwen4-35b-a3b-uncensored',deps),{code:'PROVIDER_AUTH'});
  const spec=await resolveForRun('free/aihorde/'+horde.id,deps);
  assert.equal(spec.key,'0000000000');
  assert.equal(spec.maxOutput,512);
});
test('OpenAI models stay out even when a host offers one at a zero price, in the list and on a direct request',async()=>{
  const deps=fixture({STUDIO_FREE_CROWLLM_API_KEY:'test-key',STUDIO_FREE_GROQ_API_KEY:'test-key',STUDIO_FREE_ELECTRONHUB_API_KEY:'test-key'});
  // This alias also once reported a cost while its price said zero. It is gone with the rest.
  const suspect='gpt-oss-120b-uncensored:free', id='free/crowllm/'+suspect;
  // Other spellings a host could use for the same models. Crow and the Horde, whose lists are read live, offer them all here.
  const spelled=['free/aihorde/koboldcpp/Huihui-GPT_OSS-20b-abliterated','free/aihorde/koboldcpp/gpt.oss.20b.uncensored','free/aihorde/koboldcpp/OpenAI-20B-NEO-uncensored',
    'free/crowllm/gpt_oss_120b-uncensored:free','free/crowllm/gptoss-120b-uncensored:free','free/crowllm/openai-oss-120b-uncensored:free','free/crowllm/gpt-5-nano-uncensored:free'];
  const offered=host=>spelled.filter(gone=>gone.startsWith('free/'+host+'/')).map(gone=>gone.slice(6+host.length));
  deps.inventories['https://crowllm.com/api/pricing']=[{...crow,model_name:suspect},{...crow,model_name:'gpt-oss-safeguard-120b-uncensored:free'},...offered('crowllm').map(model_name=>({...crow,model_name})),crow];
  deps.inventories['https://oai.aihorde.net/v1/models']=[horde,...offered('aihorde').map(name=>({...horde,id:name}))];
  const rows=await list(deps);
  assert.ok(!rows.some(m=>/gpt|open-?ai/i.test(m.id.replace(/^free\/[^/]+\//,''))),rows.map(m=>m.id).filter(name=>/gpt|open-?ai/i.test(name)).join(' '));
  assert.equal(rows.find(m=>m.id==='free/crowllm/'+crow.model_name).available,true);
  assert.equal(rows.find(m=>m.id==='free/aihorde/'+horde.id).available,true);
  for(const gone of [id,'free/groq/openai/gpt-oss-120b','free/electronhub/gpt-oss-20b:free',...spelled]){
    assert.equal(provider.removed(gone),true,gone);
    assert.throws(()=>provider.normalizeRouting({mode:'fixed_free',model_id:gone}),{status:410,code:'MODEL_REMOVED'},gone);
    await assert.rejects(resolveForRun(gone,deps),{code:'MODEL_UNAVAILABLE'},gone);
  }
  // A host whose own name holds "gpt" keeps its rows, and so do the other models and the automatic choices.
  for(const kept of ['free/abusegpt/qwen3-32b-uncensored','free/groq/qwen/qwen3.8-27b','free/auto/all','free/crowllm/'+crow.model_name,'free/aihorde/'+horde.id])assert.equal(provider.removed(kept),false,kept);
  assert.ok(deps.calls.every(([,options])=>options.method==='GET'));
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
      if (row.provider_id === 'hfjolly' && opts.method === 'GET') {
        assert.equal(url, jollyUrl);
        return Response.json({object:'list',data:[jolly]});
      }
      if (row.provider_id==='hfspace') {
        assert.match(url,/^https:\/\/[a-z0-9-]+\.hf\.space\/gradio_api\/call\//);
        if(opts.method==='POST')return Response.json({event_id:'b'.repeat(32)});
        const payload=row.id.includes('thexxxxx')?[[{role:'assistant',content:'OK'}]]:['OK'];
        return new Response('event: complete\ndata: '+JSON.stringify(payload)+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
      }
      assert.match(url,/^https:\/\/(?:[a-z0-9-]+\.hf\.space|api\.(?:freeapillm|freekeyaiapi)\.com)\/v1\/chat\/completions$/);
      const body=JSON.parse(opts.body);
      if (row.provider_id === 'hfjolly') {
        assert.equal(body.think, false);
        assert.equal(body.stream, false);
      }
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
    assert.equal(urls.length,row.provider_id==='hfspace'?2:row.provider_id==='hfjolly'?3:1);
    assert.equal(provider.estimateCost(route,[]),0);
  }
});

test('Jolly requests stop when the active model switches or the inventory is ambiguous', async () => {
  const deps = fixture(), id = 'free/hfjolly/' + jolly.id;
  const model = await modelForRun(id, deps);
  const route = provider.selectRoute({models:[model], routing:{mode:'fixed_free', model_id:id}});
  const other = {...jolly, id:'other-uncensored'};
  for (const data of [null, [], [other], [jolly,other], [{...jolly, owned_by:'other'}], [{...jolly,pricing:{prompt:1}}]]) {
    deps.inventories[jollyUrl] = data;
    await assert.rejects(provider.streamTurn({route, messages:[{role:'user',content:'Hello'}]}, deps), {code:'MODEL_UNAVAILABLE'});
  }
  deps.inventories[jollyUrl] = [other];
  await assert.rejects(resolveForRun('free/hfjolly/' + other.id, deps), {code:'MODEL_UNAVAILABLE'});
  assert.ok(deps.calls.every(([url,opts]) => url === jollyUrl && opts.method === 'GET' && !opts.headers.Authorization));
});

test('Kyrune and Electron Hub probe publicly and send only their own key to the reviewed chat URL', async () => {
  const deps = fixture({ STUDIO_FREE_KYRUNE_API_KEY: 'secret-kyrune', STUDIO_FREE_ELECTRONHUB_API_KEY: 'secret-electronhub' });
  const get = deps.fetchImpl;
  deps.fetchImpl = async (url, options) => {
    if (options.method === 'GET') return get(url, options);
    deps.calls.push([url, options]);
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] });
  };
  const rows = await list(deps);
  assert.doesNotMatch(JSON.stringify(rows), /secret-/);
  for (const [host, url, inventory] of [['kyrune', kyruneUrl, kyrune], ['electronhub', electronUrl, electron]]) {
    const models = rows.filter(r => r.provider_id === host && !r.standard);
    assert.deepEqual(models.map(r => r.id), inventory.map(r => 'free/' + host + '/' + r.id));
    for (const model of models) {
      assert.deepEqual(model.supported_parameters, ['max_tokens']);
      const route = provider.selectRoute({models, routing:{mode:'fixed_free', model_id:model.id}});
      deps.calls.length = 0;
      const result = await provider.streamTurn({route, messages:[{role:'user', content:'Hello'}]}, deps);
      assert.equal(result.assistant.content, 'OK');
      assert.deepEqual(deps.calls.map(([u,o]) => [u,o.method]), [[url,'GET'], [url.replace('/models','/chat/completions'),'POST']]);
      const [, discovery] = deps.calls[0], [, post] = deps.calls[1];
      assert.deepEqual(discovery.headers, {Accept:'application/json'});
      assert.equal(discovery.body, undefined);
      assert.equal(post.redirect, 'error');
      assert.equal(post.credentials, 'omit');
      assert.equal(post.headers.Authorization, 'Bearer secret-' + host);
      const body = JSON.parse(post.body);
      assert.equal('free/' + host + '/' + body.model, model.id);
      assert.doesNotMatch(post.body, /secret-|fallback/);
    }
  }
});

test('changed plans, prices, duplicate rows, new aliases and unverified inventories block the POST', async () => {
  const deps = fixture({ STUDIO_FREE_KYRUNE_API_KEY: 'key-1', STUDIO_FREE_ELECTRONHUB_API_KEY: 'key-2' });
  const [k] = kyrune, [e] = electron;
  const cases = [
    ['kyrune', kyruneUrl, k, [
      {owned_by:'RouterHub'}, {pricing:null}, {pricing:{billing:'pay_as_you_go_balance',prompt:'0.001'}}, {paid:true}
    ]],
    ['electronhub', electronUrl, e, [
      {premium_model:true}, {ultimate_model:true}, {premium_model:undefined}, {endpoints:['/v1/responses']},
      {pricing:null}, {pricing:{type:'per_token',coefficient:1}}, {pricing:{...e.pricing, prompt:1}}, {billing:'paid'},
      {pricing:{...e.pricing, coefficient:2}}, {providers:[]}, {providers:[...e.providers,...e.providers]},
      {providers:[{id:e.owned_by,pricing:{type:'per_token'}}]}, {providers:[{...e.providers[0],id:'other'}]}
    ]]
  ];
  for (const [host, url, entry, overrides] of cases) {
    const id = 'free/' + host + '/' + entry.id;
    const model = await modelForRun(id, deps);
    const route = provider.selectRoute({models:[model], routing:{mode:'fixed_free', model_id:id}});
    const invalid = [[], null, [entry,entry], ...overrides.map(change => [{...entry,...change}])];
    for (const rows of invalid) {
      deps.inventories[url] = rows;
      await assert.rejects(provider.streamTurn({route, messages:[{role:'user',content:'Hello'}]}, deps), {code:'MODEL_UNAVAILABLE'});
    }
    for (const alias of ['new-uncensored:free','glm-5.3-abliterated', 'venice-uncensored-1.2']) {
      deps.inventories[url] = [{...entry,id:alias}];
      await assert.rejects(resolveForRun('free/' + host + '/' + alias,deps), {code:'MODEL_UNAVAILABLE'});
    }
  }
  assert.ok(deps.calls.every(([,o]) => o.method === 'GET' && !o.headers.Authorization));
});

test('Horde picks up active obliterated models with the same worker checks', async () => {
  const deps = fixture(), id = 'koboldcpp/Test-Obliterated';
  deps.inventories['https://oai.aihorde.net/v1/models'] = [{ ...horde, id }];
  const spec = await resolveForRun('free/aihorde/' + id, deps);
  assert.equal(spec.upstream, id);
  deps.inventories['https://oai.aihorde.net/v1/models'] = [{ ...horde, id, x_horde:{workers:0} }];
  await assert.rejects(resolveForRun(spec.id, deps), {code:'MODEL_UNAVAILABLE'});
});

test('CrowLLM chat accepts final text but drops foreign reasoning metadata and rejects unexpected tools', async () => {
  const id = 'free/crowllm/' + crow.model_name;
  let tools = false;
  const deps = {env:{STUDIO_FREE_CROWLLM_API_KEY:'test-key'}, catalogModelId:id, catalogProvider:'free', fetchImpl:async(url,options)=>{
    if (options.method === 'GET') return Response.json({data:[crow]});
    assert.equal(url, 'https://crowllm.com/v1/chat/completions');
    assert.equal(JSON.parse(options.body).stream,false);
    const message = {role:'assistant', content:'BLUE', reasoning_details:[{internal:'not-for-chat'}]};
    if (tools) message.tool_calls = [{id:'x',type:'function',function:{name:'clock',arguments:'{}'}}];
    return Response.json({choices:[{message,finish_reason:tools?'tool_calls':'stop'}]});
  }};
  const models = await provider.catalog(deps);
  const route = provider.selectRoute({models,routing:{mode:'fixed_free',model_id:id}});
  const run = () => provider.streamTurn({route,messages:[{role:'user',content:'Reply BLUE'}]},deps);
  const result = await run();
  assert.equal(result.assistant.content,'BLUE');
  assert.doesNotMatch(JSON.stringify(result),/not-for-chat/);
  tools=true;
  await assert.rejects(run(), {code:'INVALID_TOOL_CALL'});
});
