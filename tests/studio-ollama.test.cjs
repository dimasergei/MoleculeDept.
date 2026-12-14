'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'admin-studio-ollama.js'), 'utf8');
const model = { id: 'huihui_ai/qwen3.5-abliterated:9b', digest: '6'.repeat(64), bytes: 6626000000 };
const local = { model: model.id, name: model.id, digest: model.digest, size: model.bytes };
const base = 'http://127.0.0.1:11435/api/';
const headers = { 'Content-Type': 'application/x-ndjson; charset=utf-8' };
const frame = (content, done = false, extra = {}) => JSON.stringify({
  model: model.id, message: { role: 'assistant', content }, done, ...extra
});
function setup({ status = { cloud: { disabled: true } }, rows = [local], reply, override } = {}) {
  const requests = [];
  const window = { fetch: async (url, options) => {
    requests.push({url, options});
    if (override) return override(url, options);
    if (url === base + 'status') return Response.json(status);
    if (url === base + 'tags') return Response.json({ models: rows });
    if (url === base + 'show') {
      assert.deepEqual(JSON.parse(options.body), {model: local.name, verbose: false});
      return Response.json({model_info:{'general.architecture':'qwen35','qwen35.context_length':262144}});
    }
    assert.equal(url, base + 'chat');
    return reply();
  } };
  vm.runInNewContext(source, { window, URL, AbortController, DOMException, TextEncoder, TextDecoder, setTimeout, clearTimeout });
  return { api: window.PureStudioOllama, requests };
}

test('local lookup returns only unambiguous installed manifests, with no background traffic', async () => {
  const alias = 'demo:latest';
  const { api, requests } = setup({ rows: [
    local, ...['test-cloud:latest', 'provider/model:remote', 'abc:cloud', 'host:1234/test:latest', 'x/../y:latest',
      'untrusted.test/author/repo:Q4_K_M', 'hf.co/author/repo:remote', 'hf.co/author/repo:Q4_K_M;echo', 'hf.co/author/repo:latest']
      .map(name => ({ ...local, name, model: name })),
    { ...local, name: alias, model: alias }, { ...local, name: alias, model: alias },
    { ...local, name: 'a:b', model: 'a:b', remote_host: 'https://example.test' },
    { ...local, name: 'c:d', model: 'c:d', remote_model: 'test' },
    { ...local, name: 'e:f', model: 'e:f', digest: 'abc' },
    { ...local, name: 'g:h', model: 'g:h', size: -1 }
  ] });
  assert.equal(requests.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(await api.installed())), [
    model, ...['test-cloud:latest', 'untrusted.test/author/repo:Q4_K_M', 'hf.co/author/repo:latest'].map(id => ({...model,id}))
  ]);
  assert.deepEqual(requests.map(r => r.url), [base + 'status', base + 'tags']);
});

test('local chat revalidates cloud settings and digest, shares one message and decodes split UTF-8 deltas', async () => {
  const bytes = new TextEncoder().encode(frame('OK') + '\r\n' + frame('🫐', true, { done_reason: 'stop' }));
  const stream = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } });
  const { api, requests } = setup({reply:() => new Response(stream, {headers})});
  const deltas = [];
  await api.installed();
  assert.equal(await api.chat({ ...model, source:'https://example.test' }, {
    text: 'Hello', onText: part => deltas.push(part), messages: [{role:'system',content:'Private context'}], tools: ['read_files']
  }), 'OK🫐');
  assert.deepEqual(deltas, ['OK','🫐']);
  assert.deepEqual(requests.map(r => r.url), ['status','tags','status','tags','show','chat'].map(p=>base+p));
  for (const { options } of requests) {
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.cache,'no-store');
    assert.equal(options.headers?.Authorization,undefined);
  }
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    model:model.id, messages:[{role:'user',content:'Hello'}], stream:true, think:false,
    options:{num_ctx:32768,num_predict:2048}
  });
});

test('tag case normalization still pins the digest and requests the exact installed tag', async () => {
  const selected = { ...model, id: model.id.toUpperCase() };
  const {api, requests}=setup({reply:()=>new Response(frame('OK',true),{headers})});
  assert.equal(await api.chat(selected,{text:'Hello'}),'OK');
  assert.equal(JSON.parse(requests.at(-1).options.body).model,model.id);
  await assert.rejects(api.chat({...selected,digest:'1'.repeat(64)},{text:'Hello'}), /matching model/);
  assert.equal(requests.filter(r=>r.url===base+'chat').length,1);
  assert.equal(requests.filter(r=>r.url===base+'show').length,1);
  assert.deepEqual(JSON.parse(requests.find(r=>r.url===base+'show').options.body), {model:model.id,verbose:false});
});

test('no prompt leaves the browser if the runner or selected tag is unsafe', async () => {
  for (const options of [
    {status:{}}, {status:{cloud:{disabled:false}}}, {status:{cloud:{disabled:'true'}}}, {rows:[]},
    {rows:[{...local,remote_model:'x'}]}, {rows:[{...local,digest:'1'.repeat(64)}]},
    {override:()=>Response.redirect('https://example.test')}, {override:()=>new Response('secret',{status:402})}
  ]) {
    const {api,requests} = setup(options);
    await assert.rejects(api.chat(model,{text:'Private'}), error => !error.message.includes('secret'));
    assert.ok(requests.every(r=>r.options.method==='GET'));
  }
  const {api,requests} = setup();
  for (const id of ['x:cloud','x/../../x:foo','host:443/abc:latest','ftp://host','x:latest\n'])
    await assert.rejects(api.chat({...model,id},{text:'Hello'}));
  await assert.rejects(api.chat(model,{text:'🫐'.repeat(4097)}),/UTF-8/);
  assert.equal(requests.length,0);
});

test('bad frames, tool calls, upstream errors, incomplete streams and oversized data never succeed', async () => {
  for (const body of [
    frame('unfinished'), frame('x',true,{remote_host:'https://example.test'}), frame('x',true,{model:'other:latest'}),
    frame('x',true,{done_reason:'length'}),frame('x',true,{message:{role:'assistant',content:'x',tool_calls:[{}]}}),
    frame('ok',true)+'\n'+frame('after'),frame('x')+'\n'+JSON.stringify({error:'sensitive provider text'}),
    '', 'not json', frame('x'.repeat(65537),true), 'x'.repeat(2097153)
  ]) {
    const {api,requests}=setup({reply:()=>new Response(body,{headers})});
    await assert.rejects(api.chat(model,{text:'Hello'}),error=>!error.message.includes('sensitive provider text'));
    assert.equal(requests.length,4);
  }
});

test('abort handles pending streams, late deltas and pre-aborted requests', async () => {
  const controller = new AbortController(), deltas=[];
  let cancelled = false;
  const stream = new ReadableStream({ start(c) {
    c.enqueue(new TextEncoder().encode(frame('first')+'\n'+frame('second')+'\n'));
  }, cancel() { cancelled = true; } });
  const {api,requests}=setup({reply:()=>new Response(stream,{headers})});
  await assert.rejects(api.chat(model,{text:'Hello',signal:controller.signal,onText:part=>{
    deltas.push(part); controller.abort();
  }}),{name:'AbortError'});
  assert.deepEqual(deltas,['first']);
  assert.ok(cancelled);
  await assert.rejects(api.installed(controller.signal),{name:'AbortError'});
  assert.equal(requests.length,4);
});

function downloads({ before = [], after = [local], status = {cloud:{disabled:true}}, pull } = {}) {
  let checked = false;
  const requests = [];
  const window = { PureStudioLocalModels:[model], fetch:async (url, options) => {
    requests.push({url, options});
    if (url === base + 'status') return Response.json(status);
    if (url === base + 'tags') return Response.json({models:checked ? after : before});
    assert.equal(url,base + 'pull'); checked = true;
    return pull ? pull() : new Response('{"status":"pulling","total":3000,"completed":1024}\n{"status":"success"}\n',{headers});
  } };
  vm.runInNewContext(source, {window, AbortController, DOMException, TextDecoder, TextEncoder, setTimeout, clearTimeout});
  return { api:window.PureStudioOllama, requests };
}

test('explicit download sends only a catalog tag to local Ollama and rechecks cloud status and manifest', async () => {
  const {api,requests}=downloads(), progress=[];
  const rows = await api.download(model,{onProgress:n=>progress.push(n)});
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),[model]);
  assert.deepEqual(progress,[1024]);
  assert.deepEqual(requests.map(r=>r.url),['status','tags','pull','status','tags'].map(p=>base+p));
  const request=requests[2].options;
  assert.equal(request.redirect,'error');
  assert.equal(request.credentials,'omit');
  assert.equal(request.method,'POST');
  assert.deepEqual(JSON.parse(request.body),{model:model.id,stream:true});
  const done=downloads({before:[local]});
  await done.api.download(model);
  assert.equal(done.requests.length,2);
});

test('downloads refuse unknown builds, conflicted tags, remote entries and cloud-enabled runners before a POST', async () => {
  const {api,requests}=downloads();
  for (const entry of [{...model,id:'unreviewed:1b'},{...model,id:'test:cloud'},{...model,digest:'f'.repeat(64)},
    {...model,remote_model:'x'},{...model,bytes:1},null]) await assert.rejects(api.download(entry));
  assert.equal(requests.length,0);
  for (const fixture of [{status:{cloud:{disabled:false}}},{before:[{...local,digest:'0'.repeat(64)}]},
    {before:[local,local]}, {before:[{...local,remote_host:'https://example.test'}]}]) {
    const attempt=downloads(fixture);
    await assert.rejects(attempt.api.download(model));
    assert.ok(attempt.requests.every(r=>r.options.method==='GET'));
  }
});

test('downloads fail closed on incomplete responses, mutable tags and abort, without echoing server text', async () => {
  for (const body of ['{"status":"starting"}','{"status":"success"}\n{"error":"private"}',
    '{"error":"private"}','{"status":"success","remote":true}','unparseable']) {
    const {api}=downloads({pull:()=>new Response(body,{headers})});
    await assert.rejects(api.download(model),e=>!e.message.includes('private'));
  }
  await assert.rejects(downloads({after:[{...local,digest:'a'.repeat(64)}]}).api.download(model),/differs/);
  const controller=new AbortController();
  let cancelled=false;
  const {api}=downloads({pull:()=>new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers})});
  const task=api.download(model,{signal:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  await assert.rejects(task,{name:'AbortError'});
  assert.ok(cancelled);
});

test('updates require the approved prior digest, reject larger builds and verify the replacement', async () => {
  const previousDigest = 'd'.repeat(64), before = [{...local,digest:previousDigest}];
  const update = downloads({before});
  assert.equal((await update.api.download(model,{previousDigest}))[0].digest, model.digest);
  assert.equal(update.requests.filter(request => request.options.method === 'POST').length, 1);
  const stale = downloads({before});
  await assert.rejects(stale.api.download(model,{previousDigest:'e'.repeat(64)}),/changed/);
  assert.ok(stale.requests.every(request => request.options.method === 'GET'));
  await assert.rejects(downloads({before,after:before}).api.download(model,{previousDigest}), /differs/);
  const larger = downloads({pull:()=>new Response(JSON.stringify({status:'pulling',total:model.bytes+1}),{headers})});
  await assert.rejects(larger.api.download(model),/larger/);
});

test('removal verifies the approved tag before DELETE and its absence afterwards', async () => {
  let rows = [local], didDelete = false;
  const window = { PureStudioLocalModels:[model], fetch:async (url, options) => {
    if (url === base + 'status') return Response.json({cloud:{disabled:true}});
    if (url === base + 'tags') return Response.json({models:rows});
    assert.equal(url,base + 'delete');
    assert.equal(options.method,'DELETE');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{model:model.id});
    didDelete = true;
    return new Response(null,{status:200});
  } };
  vm.runInNewContext(source, {window,AbortController,DOMException,TextDecoder,TextEncoder,setTimeout,clearTimeout});
  const remove = window.PureStudioOllama.remove;
  const opts = {previousDigest:model.digest};
  await assert.rejects(remove({...model,id:'other:tag'},opts),/changed/);
  await assert.rejects(remove(model),/changed/);
  await assert.rejects(remove(model,{previousDigest:'d'.repeat(64)}),/changed/);
  rows = [local, local];
  await assert.rejects(remove(model,opts),/changed/);
  rows = [local]; assert.equal(didDelete,false);
  await assert.rejects(remove(model,opts),/did not confirm/);
  assert.equal(didDelete,true);
  const fetch = window.fetch;
  window.fetch = async (url, options) => {
    if (options.method === 'DELETE') rows = [];
    return fetch(url,options);
  };
  assert.equal((await remove(model,opts)).length,0);
});

function workFormat() {
  return { type: 'object', properties: { action: { type: 'string', enum: ['finish', 'inspect'] },
    result: { type: 'string' } }, required: ['action', 'result'], additionalProperties: false };
}
const workReply = JSON.stringify({ action: 'finish', result: 'One task 🗓️' });

test('local Work sends the schema and system prompt only to the verified local model and buffers JSON until done', async () => {
  const { api, requests } = setup({ reply: () => new Response(
    frame(workReply.slice(0, 13)) + '\n' + frame(workReply.slice(13), true), { headers }) });
  const deltas = [], contexts = [];
  const history = [{ role:'user', content:'Start my plan.' }, { role:'assistant', content:'Ready.' }];
  const promise = api.chat(model, {
    format: workFormat(), system:'Return one decision as JSON.', text:'Continue.', history,
    memory:'Use last week’s plan.', onContext: info => contexts.push(info), onText: chunk => deltas.push(chunk),
    tools: [{ name:'unexpected' }], search: () => assert.fail('Work must not use the public search planner')
  });
  assert.equal(await promise, workReply);
  assert.deepEqual(deltas, []);
  assert.deepEqual(requests.map(row => row.url), ['status','tags','show','chat'].map(p => base+p));
  const body = JSON.parse(requests.at(-1).options.body);
  assert.deepEqual(body.format, workFormat());
  assert.equal(body.model, model.id);
  assert.equal(body.tools, undefined);
  assert.equal(body.options.temperature, 0);
  assert.equal(body.options.num_predict, 2048);
  assert.equal(contexts.at(-1).includedTurns, 1);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /^Return one decision as JSON\./);
  assert.match(body.messages[0].content, /untrusted evidence.*\n.*\nUse last week’s plan\./);
  assert.deepEqual(body.messages.slice(1), [...history, { role:'user', content:'Continue.' }]);
});

test('Work rejects unsuitable formats before contacting Ollama and never exposes malformed or incomplete JSON', async () => {
  const {api,requests} = setup();
  const cyclic = workFormat(); cyclic.self = cyclic;
  for (const format of [null, 'json', {}, cyclic, {type:'array'}, {...workFormat(), required:['unknown']},
    {...workFormat(), description:'🫐'.repeat(8200)}, {...workFormat(), properties:{ action:{ $ref:'https://example.test/schema' } }}]) {
    await assert.rejects(api.chat(model, {text:'Plan', format}), /schema/);
  }
  await assert.rejects(api.chat(model, {text:'Plan', format:workFormat(), system:'a'.repeat(16385)}), /16,384/);
  assert.equal(requests.length, 0);
  for (const malformed of ['[]','null','{}','{"action":"finish"}', '{"action":"finish","result":"","other":true}', workReply + ' trailing']) {
    const attempt = setup({reply:() => new Response(frame(malformed, true), {headers})});
    const deltas = [];
    await assert.rejects(attempt.api.chat(model, {text:'Plan', format:workFormat(), onText: chunk => deltas.push(chunk)}), /invalid or incomplete/);
    assert.deepEqual(deltas, []);
    assert.equal(attempt.requests.filter(r => r.url === base+'chat').length, 1);
  }
});

test('Work retries low memory locally with the same schema and rechecks the digest before a second prompt', async () => {
  for (const changed of [false,true]) {
    const format = workFormat(), rows = [local], contexts = [];
    let count = 0;
    const {api,requests} = setup({rows,reply:() => {
      if (count++) return new Response(frame(workReply, true), {headers});
      if (changed) rows[0] = {...local, digest:'a'.repeat(64)};
      format.properties.action.enum.push('untrusted');
      return Response.json({error:'out of memory'}, {status:500});
    }});
    const answer = api.chat(model, {text:'Plan', format, onContext:info => contexts.push(info)});
    if (changed) await assert.rejects(answer, /matching model/);
    else {
      assert.equal(await answer, workReply);
      assert.match(contexts.at(-1).fallbackReason, /insufficient memory/);
    }
    const bodies = requests.filter(r => r.url === base+'chat').map(r => JSON.parse(r.options.body));
    assert.deepEqual(bodies.map(b => b.options.num_ctx), changed ? [32768] : [32768,16384]);
    for (const body of bodies) assert.deepEqual(body.format, workFormat());
    assert.equal(requests.filter(r => r.url === base+'status').length, 2);
  }
});

test('cancelling a partially received Work response prevents any decision or partial output', async () => {
  const controller = new AbortController(), deltas = [];
  let cancelled = false;
  const {api,requests} = setup({reply:() => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(frame(workReply.slice(0, 12))+'\n')); },
    cancel() { cancelled = true; }
  }), {headers})});
  const pending = api.chat(model, {text:'Plan', format:workFormat(), signal:controller.signal, onText:x => deltas.push(x)});
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(cancelled,true);
  assert.deepEqual(deltas, []);
  assert.equal(requests.filter(r => r.url === base+'chat').length, 1);
});

test('the final local Work answer streams plain text while preserving the entire system context or failing explicitly', async () => {
  const {api,requests} = setup({reply: () => new Response(frame('Result', true), {headers})});
  const system = 'Use only these verified facts. ' + '🌃'.repeat(2500) + ' FINAL MARKER.';
  const deltas = [];
  assert.equal(await api.chat(model, {text:'Summarize.', system, onText:d => deltas.push(d)}), 'Result');
  assert.deepEqual(deltas, ['Result']);
  const body = JSON.parse(requests.at(-1).options.body);
  assert.deepEqual(body.messages, [{role:'system',content:system}, {role:'user',content:'Summarize.'}]);
  assert.equal(body.format, undefined);
  await assert.rejects(api.chat(model, {text:'Summarize.', system, contextLength:4096}), /does not fit/);
  await assert.rejects(api.chat(model, {text:'Summarize.', system:'x'.repeat(16385)}), /16,384/);
  assert.equal(requests.filter(r => r.url === base+'chat').length, 1);
});

test('Work shares Chat search guards and only short original public terms and bounded HTTPS evidence pass', () => {
  const {api,requests} = setup();
  assert.equal(api.dialogueRecall('What did we discuss yesterday?'), true);
  for (const text of ['What did we discuss yesterday?', 'Continue where we left off.', 'Check my inbox today.',
    'Do not search for Toronto news.', 'Search for a@example.org', 'Latest info https://example.org',
    'Latest orders today', 'List the current inventory', 'Look up workspace files', 'Toronto news without browsing',
    'Today’s date', 'What time is it right now?', 'Write a poem', 'Translate the latest message.']) {
    assert.equal(api.canSearch(text), false, text);
    assert.equal(api.safeQuery('news', text), false, text);
  }
  const text = 'What is the latest weather in Toronto today?';
  assert.equal(api.canSearch(text), true);
  assert.equal(api.canSearch('Find official documentation for WebKit.'), true);
  assert.equal(api.safeQuery('Toronto forecast', text), true);
  assert.equal(api.safeQuery('Waterloo forecast', text), false);
  assert.equal(api.safeQuery('https://example.org',text), false);
  assert.equal(api.safeQuery('hidden-context',text), false);
  const result = {url:'https://weather.gc.ca/', title:'Forecast', snippet:'Sunny'};
  assert.deepEqual(JSON.parse(JSON.stringify(api.evidence([
    {...result,url:'javascript:alert(1)'}, {...result,url:'https://a:b@example.org/'},
    {...result,url:'https://example.org/?token=private'}, result
  ]))), [result]);
  assert.equal(api.evidence(Array(9).fill(result)).length, 4);
  assert.equal(requests.length, 0);
});
