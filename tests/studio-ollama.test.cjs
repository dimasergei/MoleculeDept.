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
  vm.runInNewContext(source, { window, AbortController, DOMException, TextEncoder, TextDecoder, setTimeout, clearTimeout });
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
  assert.deepEqual(JSON.parse(JSON.stringify(await api.installed())), [model]);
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
  await assert.rejects(remove({...model,id:'other:tag'},opts),/catalog/);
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
