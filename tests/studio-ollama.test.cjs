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
  assert.deepEqual(requests.map(r => r.url), ['status','tags','status','tags','chat'].map(p=>base+p));
  for (const { options } of requests) {
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.cache,'no-store');
    assert.equal(options.headers?.Authorization,undefined);
  }
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    model:model.id, messages:[{role:'user',content:'Hello'}], stream:true, think:false,
    options:{num_ctx:4096,num_predict:768}
  });
});

test('tag case normalization still pins the digest and requests the exact installed tag', async () => {
  const selected = { ...model, id: model.id.toUpperCase() };
  const {api, requests}=setup({reply:()=>new Response(frame('OK',true),{headers})});
  assert.equal(await api.chat(selected,{text:'Hello'}),'OK');
  assert.equal(JSON.parse(requests.at(-1).options.body).model,model.id);
  await assert.rejects(api.chat({...selected,digest:'1'.repeat(64)},{text:'Hello'}), /matching model/);
  assert.equal(requests.filter(r=>r.options.method==='POST').length,1);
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
  await assert.rejects(api.chat(model,{text:'🫐'.repeat(769)}),/UTF-8/);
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
    assert.equal(requests.length,3);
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
  assert.equal(requests.length,3);
});
