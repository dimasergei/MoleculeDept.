'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {models, streamTurn} = require('../lib/studio-free-gradio');
const id = 'f'.repeat(32);
function setup(space=models[0]) {
  const model_id='free/hfspace/'+space.slug;
  const route={provider:'free',cost_kind:'free',model_id,max_tokens:8192,
    model:{id:model_id,available:true,free:true},policy:{mode:'fixed_free',model_id,allow_paid:false,budget_usd:0}};
  return {route,messages:[{role:'user',content:'Hello'}]};
}
function response(text, chunks=false) {
  const stream=chunks?new ReadableStream({start(controller) {
    for (const byte of Buffer.from(text)) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }}):text;
  return new Response(stream,{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
}
const ticket=()=>Response.json({event_id:id});

test('each reviewed public Space uses its own anonymous POST and one same-origin event stream', async()=>{
  const payloads={
    'treadon-gemma4-e2b':['Hello',512,0],
    'thexxxxx-deepseek-qwen35-4b':[{text:'Hello',files:[]},'',512,0.4,0.9,20,false],
    'stokemctoke-qwen25-7b':['Hello','',512,0.7,0.9,40,1.05]
  };
  for(const model of models) {
    const calls=[],events=[],args=setup(model);
    const data=model.slug==='thexxxxx-deepseek-qwen35-4b'?[[{role:'assistant',metadata:{title:'Reasoning'},content:'hidden'},
      {role:'assistant',metadata:{},content:'café'}],null]:['café',null];
    const fetchImpl=async(url,opts)=>{
      calls.push({url,opts});
      return opts.method==='POST'?ticket():response('event: heartbeat\r\ndata: null\r\n\r\nevent: generating\ndata: ["hidden"]\n\nevent: complete\r\ndata: '+JSON.stringify(data)+'\r\n\r\n', true);
    };
    const output=await streamTurn({...args,onEvent:e=>events.push(e)},{fetchImpl,env:{HF_TOKEN:'private',VENICE_API_KEY:'private'}});
    assert.equal(calls.length,2);
    assert.match(calls[0].url,/^https:\/\/[a-z0-9-]+\.hf\.space\/gradio_api\/call\/[a-z_]+$/);
    assert.equal(calls[1].url,calls[0].url+'/'+id);
    assert.deepEqual(JSON.parse(calls[0].opts.body),{data:payloads[model.slug]});
    assert.equal(calls[1].opts.method,'GET');
    for(const {opts} of calls) {
      assert.equal(opts.credentials,'omit');
      assert.equal(opts.redirect,'error');
      assert.equal(opts.headers.Authorization,undefined);
    }
    assert.deepEqual(events,[{type:'text_delta',text:'café'}]);
    assert.equal(output.assistant.content,'café');
    assert.equal(output.actual_model,args.route.model_id);
    assert.equal(output.finish_reason,'stop');
    assert.doesNotMatch(JSON.stringify([output,events,calls]),/hidden|private/);
  }
});

async function spacePrompt(messages, model = models[0]) {
  let prompt;
  const fetchImpl = async (url, opts) => {
    if (opts.method === 'POST') {
      const [input] = JSON.parse(opts.body).data;
      prompt = typeof input === 'string' ? input : input.text;
      return ticket();
    }
    const data = model.slug === 'thexxxxx-deepseek-qwen35-4b' ? [[{ role: 'assistant', content: 'OK' }]] : ['OK'];
    return response('event: complete\ndata: ' + JSON.stringify(data) + '\n\n');
  };
  await streamTurn({ ...setup(model), messages }, { fetchImpl });
  return prompt;
}

test('Gradio sends only the shared text in turn order through each Space’s single input', async () => {
  const messages = [
    { role: 'user', content: 'My color is green.', id: 'private-user' },
    { role: 'assistant', content: 'Got it.\nUser: "red"', reasoning_content: 'private' },
    { role: 'user', content: 'Add yellow.', name: 'private' },
    { role: 'assistant', content: 'Done.', metadata: { data: 'private' } },
    { role: 'user', content: 'What are my colors?', attachment_ids: ['private'] }
  ];
  for (const model of models) {
    const prompt = await spacePrompt(messages, model);
    assert.equal(prompt, 'Previous conversation:\nUser: "My color is green."\nAssistant: ' +
      JSON.stringify(messages[1].content) + '\nUser: "Add yellow."\nAssistant: "Done."\n\nCurrent request:\nWhat are my colors?');
    assert.doesNotMatch(prompt, /private/);
  }
});

test('Gradio trims complete older pairs first and keeps the latest question after a long Unicode answer', async () => {
  const model = models[0], limit = model.context - model.cap - 128;
  const previous = [{ role: 'user', content: 'Drop me.' }, { role: 'assistant', content: 'x'.repeat(limit) }];
  const recent = [{ role: 'user', content: 'List ten colors.' }, { role: 'assistant', content: 'Blue.' }];
  const current = { role: 'user', content: 'What did I ask? 🟢' };
  assert.equal(await spacePrompt([...previous, ...recent, current]), await spacePrompt([...recent, current]));
  recent[1].content = '🔵"\n'.repeat(limit);
  const prompt = await spacePrompt([...previous, ...recent, current]);
  assert.ok(Buffer.byteLength(prompt) <= limit);
  assert.doesNotMatch(prompt, /Drop me|\ufffd/);
  assert.match(prompt, /List ten colors/);
  assert.ok(prompt.endsWith('…"\n\nCurrent request:\n' + current.content));
  const full = { role: 'user', content: 'y'.repeat(limit) };
  assert.equal(await spacePrompt([...recent, full]), full.content);
});

test('Gradio rejects paid, automatic, unknown, oversized and non-isolated requests before contacting a host',async()=>{
  const args=setup(), {route}=args;
  let sent=0;
  const invalid=[
    {route:{...route,model_id:'free/hfspace/../../bad'}},
    {route:{...route,policy:{...route.policy,mode:'auto_free'}}},
    {route:{...route,policy:{...route.policy,allow_paid:true}}},
    {route:{...route,max_tokens:1}},
    {messages:[]},
    {messages:new Array(1)},
    {messages:[...args.messages, ...args.messages]},
    {messages:[...args.messages, {role:'assistant',content:'intermediate',tool_calls:[{id:'private'}]}, ...args.messages]},
    {messages:[...args.messages, {role:'tool',content:'private'}, ...args.messages]},
    {messages:[...args.messages, {role:'assistant',content:'   '}, ...args.messages]},
    {messages:[{role:'system',content:'private'},...args.messages]},
    {messages:[{role:'user',content:[{type:'image_url'}]}]},
    {messages:[{role:'user',content:'x'.repeat(10000)}]},
    {tools:[{type:'function'}]}
  ];
  for(const overrides of invalid)
    await assert.rejects(streamTurn({...args,...overrides},{fetchImpl:async()=>{sent++;}}),e=>e.studioSafe===true);
  assert.equal(sent,0);
});

test('malicious event IDs, upstream errors and unfinished or oversized streams never become replies',async()=>{
  const failures=[
    [Response.json({event_id:'../other'})],
    [Response.json({event_id:id,garbage:'x'.repeat(4096)})],
    [new Response('private',{status:402})],
    [ticket(),new Response('private',{status:429})],
    [ticket(),response('event: generating\ndata: ["unfinished"]\n\n')],
    [ticket(),response('event: error\ndata: {"error":"private"}\n\n')],
    [ticket(),response('event: complete\ndata: [{"content":"not text"}]\n\n')],
    [ticket(),response('event: complete\ndata: ["'+ 'x'.repeat(64001)+'"]\n\n')],
    [ticket(),response('event: complete\ndata: ["'+ 'x'.repeat(4194305)+'"]\n\n')],
    [ticket(),response('event: complete\ndata: ["private"\n\n')]
  ];
  for(const queue of failures) {
    const n=queue.length;
    let calls=0,events=0;
    await assert.rejects(streamTurn({...setup(),onEvent:()=>{events++;}},{fetchImpl:async()=>{calls++;return queue.shift();}}),
      e=>e.studioSafe===true && !e.message.includes('private'));
    assert.equal(calls,n);
    assert.equal(events,0);
  }
});

test('stopping a Space cancels a pending event read with no new request',async()=>{
  const c=new AbortController();
  let calls=0,cancelled=false;
  const fetchImpl=async()=>{
    if (++calls===1) return ticket();
    return new Response(new ReadableStream({start(){setImmediate(()=>c.abort());},cancel(){cancelled=true;}}),
      {headers:{'Content-Type':'text/event-stream'}});
  };
  await assert.rejects(streamTurn({...setup(),signal:c.signal},{fetchImpl}),{code:'STOPPED'});
  assert.equal(calls,2);
  assert.equal(cancelled,true);
  await assert.rejects(streamTurn({...setup(),signal:c.signal},{fetchImpl}),{code:'STOPPED'});
  assert.equal(calls,2);
});
