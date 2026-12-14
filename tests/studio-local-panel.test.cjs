'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../admin-studio-local.js'), 'utf8');
const qwen = { id: 'huihui_ai/qwen3.5-abliterated:4B', name: 'Qwen 3.5 4B', bytes: 3100000000,
  source: 'https://ollama.com/huihui_ai/qwen3.5-abliterated:4B', digest: 'a'.repeat(64) };
const small = { id: 'model:mini', name: 'Mini', bytes: 440000000, source: 'https://ollama.com/library/model:mini', digest: 'b'.repeat(64) };
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(t, service = {}, models = [small, qwen], paired = null) {
  const dom = new JSDOM('<dialog open><section id="content"></section></dialog>', { runScripts: 'outside-only', url: 'https://getpurelabs.com/admin-studio.html' });
  const { window } = dom;
  window.TextEncoder = TextEncoder;
  const copies = [], calls = [], $ = selector => window.document.querySelector(selector);
  const button = name => Array.from(window.document.querySelectorAll('button')).find(b => b.textContent === name);
  window.navigator.clipboard = { writeText: async value => copies.push(value) };
  window.PureStudioOllama = {
    answer: service.answer,
    download: service.download,
    installed: async signal => { calls.push('connect'); return service.installed ? service.installed(signal) : [qwen]; },
    chat: async (m, request) => { calls.push(request); return service.chat(m, request); }
  };
  if (paired) {
    Object.defineProperty(window.crypto, 'subtle', {value:require('node:crypto').webcrypto.subtle});
    if (paired.phone) window.document.documentElement.dataset.pureNative = 'ios';
    window.PureStudioMacLink = paired;
  }
  window.eval(source);
  const cleanup = window.PureStudioLocal.open({ content: $('#content'), models, api: paired ? async () => assert.fail('Unexpected relay') : null, back: () => calls.push('back') });
  t.after(() => { cleanup(); window.close(); });
  const fill = (field, text) => { field.value = text; field.dispatchEvent(new window.Event('input')); };
  return { window, calls, copies, $, fill, button, cleanup };
}

test('every published local build has a unique pinned manifest and a usable model row', t => {
  const data = {window:{}};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname, '../admin-studio-local-models.js'), 'utf8'), data);
  const rows = data.window.PureStudioLocalModels;
  assert.ok(rows.length && rows.some(r => r.id === qwen.id));
  assert.equal(new Set(rows.map(r => r.id.toLowerCase())).size, rows.length);
  assert.equal(new Set(rows.map(r => r.digest)).size, rows.length);
  for (const row of rows) {
    assert.ok(row.bytes > 0 && row.bytes <= 8e9);
    assert.equal(row.source, row.id.startsWith('hf.co/') ? 'https://huggingface.co/' + row.id.slice(6).split(':')[0]
      : 'https://ollama.com/' + (row.id.includes('/') ? '' : 'library/') + row.id);
  }
  const { window, calls, $, fill } = setup(t, {}, rows);
  assert.equal(window.document.querySelectorAll('.st-model-option').length, Math.min(48, rows.length));
  for (let shown = 48; shown < rows.length; shown += 48) $('.st-local-more').click();
  assert.equal(window.document.querySelectorAll('.st-model-option').length, rows.length);
  assert.equal($('.st-model-id').textContent, 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b');
  assert.match($('.st-model-option').textContent, /16 GB Mac pick/);
  const hf = rows.find(r => r.id.startsWith('hf.co/'));
  fill($('input'), hf.id);
  $('.st-model-option').click();
  assert.equal($('a').href, hf.source);
  assert.ok($('.st-local').textContent.includes('ollama pull ' + hf.id));
  assert.equal(calls.length, 0);
});

test('local catalogue is passive, searchable and sortable, with safe per-model setup commands', async t => {
  const { calls, copies, $, button, fill, window } = setup(t, {}, [small, qwen,
    {...qwen,id:'a/b:latest;exit'}, {...qwen,id:'a/b:$(test)'}, {...qwen,id:'remote:cloud'},
    {...qwen,source:'https://ollama.com.evil.test/tag'}, {...qwen,source:'javascript:bad()'}, {...qwen,digest:'invalid'}]);
  assert.equal(window.document.querySelectorAll('.st-model-option').length, 2);
  assert.equal($('.st-model-id').textContent, qwen.id);
  $('select').value = 'small'; $('select').dispatchEvent(new window.Event('change'));
  assert.equal($('.st-model-id').textContent, small.id);
  fill($('input'), 'Qwen 4B');
  $('.st-model-option').click();
  assert.equal($('a').href, qwen.source);
  assert.equal($('a').rel, 'noopener noreferrer');
  window.document.querySelector('[aria-label="Copy start ollama"]').click();
  window.document.querySelector('[aria-label="Copy download"]').click();
  assert.deepEqual(copies, ['OLLAMA_NO_CLOUD=1 OLLAMA_ORIGINS=https://getpurelabs.com OLLAMA_HOST=127.0.0.1:11435 ollama serve',
    'OLLAMA_HOST=127.0.0.1:11435 ollama pull ' + qwen.id]);
  assert.deepEqual(calls, []);
  assert.match(window.PureStudioLocal.startupCommand, /shasum -a 256/);
  assert.match(window.PureStudioLocal.startupCommand, /cf69fc5707cb5f43bf5ea3f2de692985a745b9f61147584b2d1733df48949674/);
  button('‹ Models').click();
  assert.equal($('input').value, 'Qwen 4B');
  button('‹ Free').click();
  assert.deepEqual(calls, ['back']);
  assert.equal($('#content').textContent, '');
});

test('only matching versions can chat and only the entered message is forwarded', async t => {
  const { calls, $, button, fill, window } = setup(t, {
    installed: async () => [{...small,digest:qwen.digest}, {...qwen,id:qwen.id.toLowerCase()}],
    chat: async (m, request) => { assert.equal(m.digest,qwen.digest); request.onText('<img>'); return '<img src=bogus>'; }
  });
  button('Connect Ollama').click(); await tick();
  assert.match($('.st-model-list').textContent, /Version differs/);
  const options = window.document.querySelectorAll('.st-model-option');
  options[1].click();
  assert.equal($('textarea'), null);
  button('‹ Models').click(); $('.st-model-option').click();
  fill($('textarea'), '😀'.repeat(769));
  assert.ok(button('Send locally').disabled);
  fill($('textarea'), 'Hi'); button('Send locally').click(); await tick();
  assert.equal(calls.length,2);
  assert.equal(calls[1].text,'Hi');
  assert.deepEqual(Object.keys(calls[1]).sort(), ['onText','signal','text']);
  assert.equal($('.st-local-answer').textContent, '<img src=bogus>');
  assert.equal($('img'), null);
  button('‹ Models').click();
  assert.equal($('.st-local-answer'), null);
  assert.equal(window.localStorage.length,0);
});

test('Stop and closing the local dialog abort in-flight replies and discard late deltas', async t => {
  const pending = [];
  const { calls, $, button, fill, cleanup } = setup(t,{chat:(_,request) => {
    request.onText('Partial');
    return new Promise(resolve => pending.push(resolve));
  }});
  button('Connect Ollama').click(); await tick(); $('.st-model-option').click();
  fill($('textarea'), 'Hello'); button('Send locally').click();
  assert.equal($('.st-local-answer').textContent, 'Partial');
  button('Stop').click();
  assert.ok(calls[1].signal.aborted);
  calls[1].onText('late'); pending[0]('Late response'); await tick();
  assert.equal($('.st-local-answer').textContent, 'Partial');
  button('Send locally').click(); cleanup();
  assert.ok(calls[2].signal.aborted);
  pending[1]('Late response'); await tick();
  assert.equal($('#content').textContent, '');
});

test('fallback chat keeps web references collapsed and resets expansion for the next reply', async t => {
  const f = setup(t, { answer: async (_model, request) => {
    request.onSources([{ title: 'Reference', url: 'https://example.org/reference' }]);
    return 'Answer [1].\n\n[1] https://example.org/reference';
  } }, [qwen], { host() {} });
  f.window.eval(fs.readFileSync(path.join(__dirname, '../admin-studio-local-chat.js'), 'utf8'));
  f.button('Connect Ollama').click(); await tick(); f.$('.st-model-option').click();
  f.fill(f.$('textarea'), 'Question'); f.button('Send locally').click(); await tick();
  const details = f.$('.st-local-source-details');
  assert.equal(details.hidden, false); assert.equal(details.open, false);
  assert.equal(details.querySelector('summary').textContent, '1 source');
  assert.equal(f.$('.st-local-answer').textContent, 'Answer [1].');
  details.querySelector('summary').click(); assert.equal(details.open, true);
  f.button('Send locally').click(); await tick(); assert.equal(details.open, false);
});

test('a failed localhost check never starts a request to a remote model', async t => {
  const { $, button, calls } = setup(t, { installed: async () => { throw Error('Check Ollama'); } });
  button('Connect Ollama').click(); await tick();
  assert.equal($('.st-local-status').textContent, 'Check Ollama');
  $('.st-model-option').click();
  assert.equal($('textarea'), null);
  assert.deepEqual(calls, ['connect']);
});

test('the app pairs explicitly, never contacts phone loopback and ends the link when Studio closes', async t => {
  const code = '1a'.repeat(16);
  let joined = 0, ended = 0, prompt;
  const pair = { phone:true, join(options) {
    joined++;
    assert.equal(options.code,code);
    return {
      installed:async () => [qwen],
      chat:async (m, request) => {
        assert.equal(m.digest,qwen.digest);
        prompt = request.text;
        return 'linked reply';
      }, close() { ended++; }
    };
  }};
  const {window, $, fill, button, calls} = setup(t,{},[qwen],pair);
  assert.equal(window.PureStudioLocal.isPhone(),true);
  assert.equal(button('Connect Ollama'),undefined);
  button('Pair Mac').click();
  const field = $('input[type=password]');
  assert.equal(field.autocomplete,'off');
  fill(field, 'invalid'); button('Connect to Mac').click();
  assert.equal(joined,0);
  fill(field,code);button('Connect to Mac').click();await tick();
  assert.equal(field.value,'');
  assert.equal(joined,1);
  assert.equal(window.localStorage.length,0);
  assert.ok(!$('#content').textContent.includes(code));
  $('.st-model-option').click();fill($('textarea'),'phone prompt');
  button('Send to Mac').click();await tick();
  assert.equal(prompt,'phone prompt');
  assert.equal($('.st-local-answer').textContent,'linked reply');
  window.dispatchEvent(new window.Event('pure-studio-background'));
  assert.equal(ended,1);
  assert.equal($('textarea'),null);
  assert.equal(button('Pair Mac').hidden,false);
  assert.deepEqual(calls,[]);
});

test('Mac sharing requires an explicit action after connecting and only exposes matching builds', async t => {
  const code='bb'.repeat(16);
  let hosted=0, closed=0;
  const pair={host({models}){
    hosted++;
    assert.equal(models.length,1);
    assert.equal(models[0].digest,qwen.digest);
    return {code,close(){closed++;}};
  }};
  const {window,button,$,cleanup} = setup(t,{},[qwen,small],pair);
  assert.equal(button('Share with iPhone').hidden,true);
  button('Connect Ollama').click();await tick();
  assert.equal(hosted,0);
  button('Share with iPhone').click();assert.equal(hosted,1);
  assert.equal($('pre').textContent,code);
  assert.equal(window.localStorage.length,0);
  button('Stop sharing').click();assert.equal(closed,1);assert.equal($('pre'),null);
  button('Share with iPhone').click();cleanup();assert.equal(closed,2);
});

test('returning to Models after sharing from a Mac model detail stops sharing and clears the code', async t => {
  const code = 'ba'.repeat(16);
  let closed = 0;
  const pair = { host: () => ({ code, close() { closed++; } }) };
  const { button, $, calls } = setup(t, {}, [qwen], pair);
  $('.st-model-option').click();
  button('Connect Ollama').click();
  await tick();
  button('Share with iPhone').click();
  assert.equal($('pre').textContent, code);
  button('‹ Models').click();
  assert.equal(closed, 1);
  assert.equal($('#content').textContent.includes(code), false);
  assert.equal($('.st-local-status').textContent, 'Sharing stopped.');
  assert.equal($('.st-model-id').textContent, qwen.id);
  assert.equal(button('Share with iPhone').hidden, false);
  assert.deepEqual(calls, ['connect']);
});

test('only the Mac offers explicit downloads, then enables chat and sharing after verification', async t => {
  let started=0;
  const service={installed:async()=>[], download:async (record,options)=>{
    assert.equal(record.id,qwen.id); started++; options.onProgress(440000000); return [qwen];
  }};
  const mac=setup(t,service,[qwen],{host(){assert.fail('Cannot share automatically');}});
  mac.$('.st-model-option').click();
  assert.equal(mac.button('Download 3.10 GB'),undefined);
  mac.button('Connect Ollama').click(); await tick();
  assert.equal(started,0);
  assert.ok(mac.button('Share with iPhone').hidden);
  mac.button('Download 3.10 GB').click();
  assert.match(mac.$('.st-local-status').textContent,/440 MB/);
  await tick();
  assert.equal(started,1);
  assert.ok(mac.$('textarea'));
  assert.equal(mac.button('Share with iPhone').hidden,false);
  const phone=setup(t,service,[qwen],{phone:true});
  phone.$('.st-model-option').click();
  assert.equal(phone.button('Download 3.10 GB'),undefined);
  assert.equal(phone.calls.length,0);
});

test('stopping or leaving a Mac download cancels and ignores stale progress and late completion', async t => {
  const calls=[];
  const mac=setup(t,{installed:async()=>[],download:(_,options)=>new Promise(resolve=>calls.push({resolve,...options}))},[small]);
  mac.button('Connect Ollama').click(); await tick();
  mac.$('.st-model-option').click();
  for (const back of ['Stop download','‹ Models']) {
    mac.button('Download 440 MB').click();
    const call=calls.at(-1);
    mac.button(back).click();
    assert.ok(call.signal.aborted);
    call.onProgress(100000000);
    call.resolve([small]); await tick();
    assert.equal(mac.$('textarea'),null);
    assert.doesNotMatch(mac.$('.st-local-status').textContent,/100 MB|verified/);
  }
});
