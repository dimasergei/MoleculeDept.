'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const model = {id:'local:latest', digest:'e'.repeat(64), bytes:5000000000};
const read = file => fs.readFileSync(require.resolve('../admin-studio-' + file + '.js'), 'utf8');

function runner(respond) {
  const calls = [], posts = [];
  const window = {fetch:async (url, opts) => {
    const path = new URL(url).pathname.slice(5);
    calls.push(path);
    if (path === 'chat') posts.push(JSON.parse(opts.body));
    const special = respond?.(path, calls, posts);
    if (special) return special;
    if (path === 'status') return Response.json({cloud:{disabled:true}});
    if (path === 'tags') return Response.json({models:[{name:model.id, size:model.bytes, digest:model.digest}]});
    if (path === 'show') return Response.json({model_info:{'general.architecture':'qwen', 'qwen.context_length':32768}});
    assert.equal(path, 'chat');
    return Response.json({model:model.id, done:true, message:{role:'assistant', content:'OK'}});
  }};
  vm.runInNewContext(read('ollama'), {window, TextEncoder, TextDecoder, AbortController, DOMException, setTimeout, clearTimeout});
  return {calls, posts, ask:opts=>window.PureStudioOllama.chat(model, {text:'Hi', ...opts})};
}

test('a transient model list failure rechecks cloud policy before any prompt', async () => {
  const f = runner((path, calls) => {
    if (calls.length === 2 && path === 'tags') return new Response(null, {status:503});
    if (calls.length === 3 && path === 'status') return Response.json({cloud:{disabled:false}});
  });
  await assert.rejects(f.ask(), /cloud disabled/);
  assert.deepEqual(f.calls, ['status','tags','status']);
  const g = runner((path, calls) => {
    if (calls.length === 1 || path === 'chat') return new Response(null, {status:503});
  });
  await assert.rejects(g.ask(), /HTTP 503/);
  assert.deepEqual(g.calls, ['status','status','tags','show','chat']);
});

test('a manual context that exceeded memory does not retry failed allocations at every Work step', async () => {
  const f = runner((path, calls, posts) => {
    if (path === 'chat' && posts.at(-1).options.num_ctx > 8192)
      return Response.json({error:'out of memory'}, {status:500});
  });
  for (const size of [32768,32768,4096]) assert.equal(await f.ask({contextLength:size}), 'OK');
  assert.deepEqual(f.posts.map(p=>p.options.num_ctx), [32768,16384,8192,8192,4096]);
  assert.equal(f.calls.filter(p=>p==='status').length, 5);
});

test('short replies to larger prompts preserve mandatory text and system data at 4K', async () => {
  const f = runner(), text = 'q'.repeat(3000), system = 'Use only supplied facts.';
  const details = [];
  assert.equal(await f.ask({text, system, contextLength:4096, onContext:v=>details.push(v)}), 'OK');
  assert.deepEqual(f.posts[0].messages.map(m=>m.content), [system,text]);
  assert.ok(details[0].inputUpperBound <= details[0].inputBudget);
  assert.ok(f.posts[0].options.num_predict >= 256);
  await assert.rejects(f.ask({text:'q'.repeat(3600), contextLength:4096}), /does not fit/);
  assert.equal(f.posts.length, 1);
});

function chat(t) {
  const dom = new JSDOM('<main></main>', {url:'https://getpurelabs.com', runScripts:'outside-only'});
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  w.eval(read('local-chat'));
  const main = w.document.querySelector('main'), api = w.PureStudioLocalChat;
  let close;
  t.after(()=>{close?.(); w.close();});
  function open(opts) {
    close?.();
    close = api.open({identity:'owner', container:main, model, api:async ()=>({threads:[]}), ...opts});
    return close;
  }
  async function send(text) {
    const input = main.querySelector('textarea');
    input.value = text; input.dispatchEvent(new w.Event('input'));
    await close.submit();
  }
  return {w, api, main, open, send};
}

test('external recall is opt-in per owner and model, independent from local memory', t => {
  const f = chat(t);
  const recall = (identity, id) => f.api.preferences({identity, model:id ? {id, name:id, external:true} : model}).querySelector('input');
  assert.equal(recall('owner').checked,true);
  const first = recall('owner','external-a');
  assert.equal(first.checked,false);
  assert.match(first.parentNode.textContent, /Share saved excerpts with external-a/);
  first.checked = true; first.dispatchEvent(new f.w.Event('change'));
  assert.equal(recall('owner','external-a').checked,true);
  assert.equal(recall('owner','external-b').checked,false);
  assert.equal(recall('other','external-a').checked,false);
});

test('temporary Chrome tasks skip memory lookup and identify their unsaved state', async t => {
  const f = chat(t), requests = [], calls = [];
  f.w.PureStudioLocalWork = {skipsRecall:()=>true, run:async (m, req, cfg)=>{ requests.push(cfg); return 'No navigation.'; }};
  f.open({service:{},workOptions:()=>({files:[]}), api:async (name,body)=>{
    calls.push(name);
    if (name === 'threads') return {threads:[]};
    if (name === 'thread_save') return {thread:{id:'00000000-0000-4000-8000-000000000001',model:body.model,version:1,messages:[]}};
    if (name === 'local_save') return {thread:{id:body.thread_id,model:'local/'+body.model,version:2,messages:['user','assistant'].map(role=>({role,status:'completed',content:body[role],request_id:body.request_id}))}};
    throw Error('Unexpected recall');
  }});
  await f.send('Open a Chrome tab');
  const temporary = f.main.querySelectorAll('input')[1];
  temporary.checked = true; temporary.dispatchEvent(new f.w.Event('change'));
  await f.send('Open a Chrome tab');
  assert.equal(requests.length,2,JSON.stringify([calls, f.main.querySelector('.st-local-status').textContent]));
  assert.equal(requests[0].temporary,false); assert.ok(requests[0].threadId);
  assert.equal(requests[1].temporary,true); assert.equal(requests[1].threadId,null);
  assert.equal(calls.includes('local_context'),false);
  assert.equal(calls.filter(v=>v==='local_save').length,1);
});

test('a long chat supplies only complete recent pairs without deleting saved history', async t => {
  const f = chat(t), requests = [];
  const thread = {id:'00000000-0000-4000-8000-000000000001',model:'local/'+model.id,version:2,
    messages:Array.from({length:402}, (_,i)=>({role:i%2 ? 'assistant':'user', content:String(i) + '🌱'.repeat(400)}))};
  f.open({threadId:thread.id, api:async name=>name.startsWith('thread&') ? {thread} : {threads:[]},
    service:{answer:async (_,req)=>{requests.push(req); throw Error('Offline');}}});
  await new Promise(resolve=>setImmediate(resolve));
  await f.send('Continue');
  assert.equal(requests.length,1);
  const history = requests[0].history;
  assert.ok(history.length <= 400 && history.length % 2 === 0);
  assert.ok(history.reduce((sum,m)=>sum+Buffer.byteLength(m.content),0) <= 524288);
  assert.equal(history.at(-1).content,thread.messages.at(-1).content);
  assert.equal(thread.messages.length,402);
});

test('routine recall reads one batch, keeps notes and strong title matches, and deep recall retains all threads', async () => {
  const {context} = require('../lib/studio-local-history');
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
  const rows = Array.from({length:100}, (_,i)=>({
    id:id(i), title: i===0 ? 'Velvet' : 'Discussion', updated_at:new Date(2026000000000 + i*1000).toISOString()
  }));
  const owner_hash = 'a'.repeat(64), reads = [];
  const deps = {actor:{owner_hash}, db:{async rpc(name,args) {
    assert.equal(args.p_actor_owner_hash,owner_hash);
    if (name === 'pure_admin_studio_list_threads') return {data:rows};
    if (name === 'pure_admin_studio_memory_list') return {data:[{id:id(100),content:'Saved note for today'}]};
    assert.equal(name,'pure_admin_studio_get_thread');
    reads.push(args.p_thread_id);
    const row = rows.find(row=>row.id===args.p_thread_id);
    return {data:{...row, messages:[
      {role:'user',content:row.id===id(1)?'The preferred city is Waterloo.':'Title '+row.title},
      {role:'assistant',content:'Acknowledged.'}
    ]}};
  }}};
  const regular = await context({query:'Explain velvet'},deps);
  assert.equal(reads.length,8);
  assert.ok(reads.includes(id(99)));
  assert.match(regular.memory,/Saved note/);
  assert.match(regular.memory,/Velvet/);
  assert.equal(regular.limited,true);
  for (const query of ['What did we discuss about Waterloo?', 'Continue the Waterloo plan', 'What is my preferred city?']) {
    reads.length = 0;
    const recall = await context({query},deps);
    assert.equal(reads.length,100,query);
    assert.match(recall.memory,/Waterloo/);
  }
});
