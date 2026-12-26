'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const provider = require('../lib/studio-provider');
const rawModel = (id = 'fixture-general', extra = {}) => ({ id, type: 'text', model_spec: { name: id, availableContextTokens: 131072, offline: false, privacy: 'private', capabilities: { supportsFunctionCalling: true }, pricing: { input: { usd: 0, diem: 0 }, output: { usd: 0, diem: 0 } }, ...extra } });
const free = (id, extra = {}) => provider.normalizeModel(rawModel(id, extra));
const paid = free('fixture-paid', { pricing: { input: { usd: 1, diem: 1 }, output: { usd: 2, diem: 2 } } });
const env = { VENICE_API_KEY: 'synthetic-venice-key', OPENROUTER_API_KEY: 'unused-synthetic-old-key' };
const frame = value => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
function stream(text, size = 5) { const bytes = Buffer.from(text); return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.subarray(i, i + size)); controller.close(); } }), { headers: { 'content-type': 'text/event-stream' } }); }
const textStream = () => stream(frame({ model: 'fixture-general', id: 'gen-fixture', choices: [{ delta: { content: 'Ready café ☀' } }] }) + frame({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 }, cost: { usd: 0, diem: 0 } }) + 'data: [DONE]\r\n\r\n');



test('split UTF-8/CRLF tool streams preserve complete arguments and terminal usage', async () => {
  const events = [], text = ': heartbeat\r\n\r\n' + frame({ id: 'gen-tools', model: 'fixture-general', choices: [{ delta: { content: 'Café ', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"id":' } }] } }] }) + frame({ choices: [{ delta: { content: '☀', tool_calls: [{ index: 0, function: { arguments: '"abc"}' } }] }, finish_reason: 'tool_calls' }] }) + frame({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 10 }, cost: { usd: 0, diem: 0 } }) + 'data: [DONE]\r\n\r\n';
  const value = await provider.consumeTurn(stream(text, 1), { onEvent: event => events.push(event) });
  assert.equal(value.assistant.content, 'Café ☀'); assert.equal(value.assistant.tool_calls[0].function.arguments, '{"id":"abc"}'); assert.equal(value.usage.cost, 0); assert.equal(events.map(row => row.text).join(''), 'Café ☀');
});
test('reasoning is retained privately; EOF or incomplete tool JSON never completes a call', async () => {
  const frames = frame({ choices: [{ delta: { reasoning_content: 'private ' } }] }) + frame({ choices: [{ delta: { reasoning_content: 'continuation', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] });
  const events = []; await assert.rejects(provider.consumeTurn(stream(frames), { onEvent: event => events.push(event) }), { code: 'STREAM_INTERRUPTED' }); assert.deepEqual(events, []);
  assert.equal((await provider.consumeTurn(stream(frames + 'data: [DONE]\n\n'))).assistant.reasoning_content, 'private continuation');
  for (const args of ['{"unfinished":', '"not an object"', JSON.stringify({ payload: 'x'.repeat(33000) })]) await assert.rejects(provider.consumeTurn(stream(frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'lookup', arguments: args } }] }, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n', 4096)), { code: 'INVALID_TOOL_CALL' });
});

test('potentially billed paid connection failures never retry automatically', async () => {
  const route = provider.selectRoute({ models: [paid], routing: { mode: 'fixed_paid', model_id: paid.id, allow_paid: true, budget_usd: 1 } }); let calls = 0;
  await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, fetchImpl: async () => { calls++; throw new Error('private upstream error'); } }), value => value.code === 'PROVIDER_UNAVAILABLE' && !value.message.includes('private')); assert.equal(calls, 1);
});
test('vision context estimation counts image content rather than base64 transport size', () => {
  const make = count => [{ role: 'user', content: [{ type: 'text', text: 'Describe this image' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'a'.repeat(count) } }] }];
  assert.equal(provider.estimateContextTokens(make(100)), provider.estimateContextTokens(make(2000000))); assert.ok(provider.estimateContextTokens(make(2000000)) < 20000);
});



test('typed mid-stream errors use safe categories and preserve partial text without exposing raw provider details', async () => {
  const wire = frame({ choices: [{ delta: { content: 'Saved partial.' } }] }) + frame({ error: { code: 502, message: 'private provider diagnostic', metadata: { error_type: 'context_length_exceeded', raw: 'private-secret' } }, choices: [{ delta: {}, finish_reason: 'error' }] });
  await assert.rejects(provider.consumeTurn(stream(wire)), caught => caught.code === 'CONTEXT_TOO_LARGE' && caught.partial_text === 'Saved partial.' && !JSON.stringify(caught).includes('private'));
  const choiceError = frame({ choices: [{ delta: {}, error: { code: 400, message: 'Private prompt payload', metadata: { error_type: 'invalid_prompt' } }, finish_reason: 'error' }] });
  await assert.rejects(provider.consumeTurn(stream(choiceError)), caught => caught.code === 'MODEL_REQUEST_REJECTED' && !caught.message.includes('Private'));
});

test('malformed, oversized and stalled error bodies stay bounded and fall back to fixed status diagnostics', async () => {
  const route = provider.selectRoute({ models: [free()] });
  for (const body of ['not JSON with synthetic-secret', JSON.stringify({ error: { message: 'synthetic-secret'.repeat(2000) } })]) await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, fetchImpl: async () => new Response(body, { status: 404 }) }), caught => caught.code === 'MODEL_UNAVAILABLE' && !caught.message.includes('synthetic-secret'));
  let cancelled = false; const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(provider.streamTurn({ route, messages: [] }, { env: env, errorTimeoutMs: 10, fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 404 }) }), { code: 'MODEL_UNAVAILABLE' });
    assert.equal(cancelled, true);
  } finally { clearTimeout(keepAlive); }
});

test('text completion routes distinguish vision input from media generation on fixed and automatic routes', () => {
  const model = free('vision',{capabilities:{supportsVision:true}});
  for (const routing of [{mode:'fixed_free',model_id:model.id},{mode:'auto_free'}]) {
    const route = (requirements, models=[model]) => provider.selectRoute({models,routing,requirements});
    assert.equal(route({image:true}).model_id,model.id);
    for (const output_modality of ['video','image','audio']) assert.throws(()=>route({output_modality}));
    assert.throws(()=>route({structured_output:true}));
    assert.throws(()=>route({},[{...model,architecture:{...model.architecture,output_modalities:['video']}}]));
  }
});

test('hosted context replaces only the provisional output, preserving media, tools and all prompt tokens',()=>{
  const tools=[{type:'function',function:{name:'read_table',description:'Read approved data.'}}];
  const chat=[{role:'user',content:'Use the attached observations. '.repeat(36)}];
  const requirements={tools:true,output_tokens:8192,context_tokens:provider.estimateContextTokens(chat,tools)};
  const input=requirements.context_tokens-requirements.output_tokens;
  const cap=256;
  for(const mode of ['auto_free','fixed_free','auto_paid','fixed_paid']){
    const id='fixture-'+mode;
    const paid=mode.endsWith('paid');
    const routing={mode,...(paid?{allow_paid:true,budget_usd:1}:{}),...(mode.startsWith('fixed')?{model_id:id}:{})};
    const candidate=free(id,{maxCompletionTokens:cap,availableContextTokens:input+cap,
      ...(paid?{pricing:{input:{usd:1,diem:1},output:{usd:2,diem:2}}}:{})});
    const models=[candidate];
    const route=provider.selectRoute({models,requirements,routing});
    assert.equal(route.model_id,id);
    assert.equal(route.max_tokens,cap);
    assert.equal(provider.requestBody({route,messages:chat,tools}).max_completion_tokens,cap);
    for(const patch of [{context_tokens:requirements.context_tokens+1},{context_tokens:20},
      {output_tokens:Infinity},{output_tokens:-1},{context_tokens:NaN},{output_tokens:undefined}])
      assert.throws(()=>provider.selectRoute({models,requirements:{...requirements,...patch},routing}));
  }
  const image=[{role:'user',content:[{type:'image_url',image_url:{url:'https://example.invalid/fixture'}}]}];
  const vision=free('vision',{capabilities:{supportsVision:true},availableContextTokens:8192,maxCompletionTokens:cap});
  assert.throws(()=>provider.selectRoute({models:[vision],requirements:{image:true,output_tokens:8192,
    context_tokens:provider.estimateContextTokens(image)}}),{code:'FREE_CAPACITY_UNAVAILABLE'});
});

test('automatic choices preserve provider consent even if a mixed catalogue marks another provider free',()=>{
  const model=free('known');
  for(const candidate of [{...model,provider:'third-party'},{...model,provider:'venice',id:'openai/known'},
    {...model,provider:'openai',id:'openai/known'},{...model,pricing_bounds:{...model.pricing_bounds,request:.01}},
    {...model,provider:'openai',id:'known'}]){
    assert.throws(()=>provider.selectRoute({models:[candidate],routing:{mode:'auto_free'}}),{code:'FREE_CAPACITY_UNAVAILABLE'});
    assert.throws(()=>provider.selectRoute({models:[candidate],routing:{mode:'auto_paid',allow_paid:true,budget_usd:1}}),
      {code:'BUDGET_EXCEEDED'});
  }
  assert.throws(()=>provider.selectRoute({models:[{...model,provider:'unreviewed'}],
    routing:{mode:'auto_paid',provider_scope:'venice',allow_paid:true,budget_usd:1}}));
  assert.equal(provider.selectRoute({models:[model]}).provider,'venice');
  const unprefixed={...paid,id:'catalogue-alias',provider:'openai'};
  assert.throws(()=>provider.selectRoute({models:[unprefixed],routing:{mode:'auto_paid',allow_paid:true}}));
  assert.throws(()=>provider.selectRoute({models:[unprefixed],routing:{mode:'fixed_paid',allow_paid:true,model_id:unprefixed.id}}));
});

test('OpenAI models are gone from the list and from every way to choose one',async()=>{
  const names=['openai-gpt-62-sol','openai-gpt-oss-120b','reviewed'];
  const listed=await provider.catalog({env:{VENICE_API_KEY:'fixture-venice'},fetchImpl:async()=>Response.json({data:names.map(id=>({id,type:'text',
    model_spec:{name:id,availableContextTokens:32768,capabilities:{},pricing:{input:{usd:1,diem:1},output:{usd:2,diem:2}}}}))})});
  assert.deepEqual(listed.map(m=>m.id),['reviewed']);
  for(const model_id of ['openai/gpt-6.2-sol','openai-gpt-62-sol'])
    assert.throws(()=>provider.normalizeRouting({mode:'fixed_paid',model_id,allow_paid:true}),{code:'MODEL_REMOVED'});
  assert.throws(()=>provider.normalizeRouting({mode:'auto_paid',provider_scope:'openai',allow_paid:true}),{code:'MODEL_REMOVED'});
  assert.throws(()=>provider.normalizeRouting({mode:'auto_paid',provider_scope:'both',allow_paid:true}),{code:'MODEL_REMOVED'});
  // OpenAI's open GPT-OSS models went too, on every free host and under any spelling. Other free models stay.
  for(const model_id of ['free/groq/openai/gpt-oss-120b','free/electronhub/gpt-oss-20b:free','free/crowllm/gpt-oss-120b-uncensored:free','free/cerebras/GPT-OSS-120B','free/kilo/openai/o9-mini:free'])
    assert.throws(()=>provider.normalizeRouting({mode:'fixed_free',model_id}),{code:'MODEL_REMOVED',message:/Choose another Free model\./},model_id);
  assert.throws(()=>provider.normalizeRouting({mode:'fixed_paid',model_id:'openai/gpt-5.5',allow_paid:true}),{code:'MODEL_REMOVED',message:/Choose a Venice model\./});
  assert.equal(provider.normalizeRouting({mode:'fixed_free',model_id:'free/groq/qwen/qwen3.8-27b'}).mode,'fixed_free');
});

test('paid candidate filtering uses the same price ceiling as reservation and only the unspent amount',()=>{
  const messages=[{role:'user',content:'private draft'}],tools=[{type:'function',function:{name:'example'}}];
  const inputBounds=provider.costInputBounds(messages,tools);
  assert.doesNotMatch(JSON.stringify(inputBounds),/private|example/);
  const fixed=provider.selectRoute({models:[paid],routing:{mode:'fixed_paid',allow_paid:true,model_id:paid.id,budget_usd:1}});
  const maximum=provider.estimateCost(fixed,messages,tools);
  const expensive={...paid,id:'higher-scoring',optimized_for_code:true,pricing_bounds:{...paid.pricing_bounds,request:.5}};
  const unknown={...expensive,id:'unpriced-extra',pricing_bounds:{...paid.pricing_bounds,unclassified:.01}};
  const options={models:[expensive,unknown,paid],inputBounds,remainingUsd:maximum,task:'Write code',
    routing:{mode:'auto_paid',allow_paid:true,budget_usd:1}};
  const chosen=provider.selectRoute(options);
  assert.equal(chosen.model_id,paid.id);
  assert.equal(provider.estimateCost(chosen,messages,tools),maximum);
  assert.throws(()=>provider.selectRoute({...options,remainingUsd:maximum-.000001}),{code:'BUDGET_EXCEEDED'});
  const costlier={...paid,id:'reasoning',pricing_bounds:{...paid.pricing_bounds,internal_reasoning:0.1}};
  assert.throws(()=>provider.selectRoute({...options,models:[costlier]}),{code:'BUDGET_EXCEEDED'});
});
