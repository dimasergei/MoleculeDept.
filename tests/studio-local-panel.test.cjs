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
  const copies = [], calls = [], selections = [], $ = selector => window.document.querySelector(selector);
  const button = name => Array.from(window.document.querySelectorAll('button')).find(b => b.textContent === name);
  window.navigator.clipboard = { writeText: async value => copies.push(value) };
  window.PureStudioOllama = {
    answer: service.answer,
    download: service.download, describe:service.describe, remove:service.remove,
    installed: async signal => { calls.push('connect'); return service.installed ? service.installed(signal) : [qwen]; },
    chat: async (m, request) => { calls.push(request); return service.chat(m, request); }
  };
  if (paired) {
    Object.defineProperty(window.crypto, 'subtle', {value:require('node:crypto').webcrypto.subtle});
    if (paired.phone) window.document.documentElement.dataset.pureNative = 'ios';
    window.PureStudioMacLink = paired;
  }
  window.PureStudioMacStatus = { probe: service.probe || (async () => ({status:'ready', freeBytes:117610000000})) };
  window.eval(source);
  const cleanup = window.PureStudioLocal.open({ content: $('#content'), models, onSelect: (model, selection) => selections.push({model,selection}), api: paired ? async () => assert.fail('Unexpected relay') : null, back: () => calls.push('back') });
  t.after(() => { cleanup(); window.PureStudioLocal.stop(); window.close(); });
  const fill = (field, text) => { field.value = text; field.dispatchEvent(new window.Event('input')); };
  return { window, calls, copies, $, fill, button, cleanup, selections };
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
  assert.match($('.st-model-option').textContent, /Main model/);
  const hf = rows.find(r => r.id.startsWith('hf.co/'));
  fill($('input'), hf.id);
  $('.st-model-option').click();
  assert.equal($('a[target]').href, hf.source);
  assert.ok($('.st-local').textContent.includes(hf.id));
  assert.equal($('a[download]').download, 'pure-studio-mac.zip');
  assert.equal(calls.length, 0);
});

test('local catalogue is passive, searchable and sortable, with dashboard setup and no shell workaround', async t => {
  const { calls, copies, $, button, fill, window } = setup(t, {}, [small, qwen,
    {...qwen,id:'a/b:latest;exit'}, {...qwen,id:'a/b:$(test)'}, {...qwen,id:'remote:cloud'},
    {...qwen,source:'https://ollama.com.evil.test/tag'}, {...qwen,source:'javascript:bad()'}, {...qwen,digest:'invalid'}]);
  assert.equal(window.document.querySelectorAll('.st-model-option').length, 2);
  assert.equal($('.st-model-id').textContent, qwen.id);
  $('select').value = 'small'; $('select').dispatchEvent(new window.Event('change'));
  assert.equal($('.st-model-id').textContent, small.id);
  fill($('input'), 'Qwen 4B');
  $('.st-model-option').click();
  assert.equal($('a[target]').href, qwen.source);
  assert.equal($('a[target]').rel, 'noopener noreferrer');
  assert.deepEqual(copies, []);
  assert.deepEqual(calls, []);
  assert.doesNotMatch($('.st-local').textContent, /ollama pull|ollama serve|Terminal/);
  assert.equal($('a[download]').textContent, 'Set up Ollama on this Mac');
  assert.equal(window.PureStudioLocal.startupCommand, undefined);
  button('‹ Models').click();
  assert.equal($('input').value, 'Qwen 4B');
  button('‹ Back').click();
  assert.deepEqual(calls, ['back']);
  assert.equal($('#content').textContent, '');
});

test('installed versions can enter main chat, while absent catalog versions remain unavailable', async t => {
  const { calls, $, button, window, selections } = setup(t, {
    installed: async () => [{...small,digest:qwen.digest}, {...qwen,id:qwen.id.toLowerCase()}],
    describe: async () => ({ native: 32768, practical: 8192 })
  });
  button('Connect Ollama').click(); await tick();
  assert.match($('.st-model-list').textContent, /Another installed version is available/);
  $(`[data-build="${small.id}"][data-digest="${small.digest}"]`).click();
  assert.equal(button('Select model'),undefined);
  button('‹ Models').click();
  $(`[data-build="${small.id}"][data-digest="${qwen.digest}"]`).click();
  assert.ok(button('Select model'));
  button('‹ Models').click(); $(`[data-build="${qwen.id}"][data-digest="${qwen.digest}"]`).click();
  await tick();
  assert.match($('.st-local-page').textContent, /32,768 tokens.*8,192 tokens/);
  button('Select model').click();
  assert.equal(selections.length,1);
  assert.equal(selections[0].model.id,qwen.id);
  assert.equal(selections[0].selection.service,window.PureStudioOllama);
  assert.equal($('textarea'),null);
  assert.deepEqual(calls,['connect']);
  assert.equal(window.localStorage.length,0);
});

test('discovery retries automatically, separates a temporary process from setup and stops on sign-out', async t => {
  let checks=0, proof='unavailable';
  const { window, $, calls } = setup(t, {
    installed: async () => { if (!checks++) throw new Error('unreachable'); return [qwen]; },
    probe: async () => ({ status: proof, freeBytes: 117610000000 })
  });
  let retry;
  window.setTimeout = callback => { retry = callback; return 1000; };
  const local = window.PureStudioLocal;
  await Promise.all([local.start(),local.start()]);
  assert.equal(calls.length,1);
  assert.equal(typeof retry,'function');
  await retry();
  assert.match($('.st-local').textContent,/Setup required.*Ollama is running/s);
  assert.doesNotMatch($('.st-local').textContent,/Connected/);
  assert.equal(calls.length,2);
  proof='ready';
  await retry();
  assert.match($('.st-local').textContent,/Connected/);
  assert.equal($('a[download]').download,'pure-studio-mac-remove.zip');
  assert.equal($('.st-local-setup'), null);
  assert.equal(calls.length,3);
  local.stop(); await retry();
  assert.equal(calls.length,3);
});

test('startup states and local network failures are distinct and never report unverified connections',async t=>{
  let proof='ready';
  const { window, $, button } = setup(t, {
    installed:async()=>{throw Error('Ollama unavailable');},
    probe:async()=>({status:proof})
  });
  for (const [status,text] of [['ready','Connection failed'],['starting','Starting'],['stopped','Ollama installed but stopped'],
      ['incorrect','Incorrect port/configuration'],['permission','Local network permission required'],['unavailable','Setup required']]) {
    proof=status;
    await window.PureStudioLocal.start();
    assert.equal($('.st-local-line [role=status]').textContent,text);
    assert.equal(button('Retry').hidden,status==='starting');
  }
});

test('a failed localhost check never starts a request to a remote model', async t => {
  const { $, button, calls } = setup(t, { installed: async () => { throw Error('Check Ollama'); } });
  button('Connect Ollama').click(); await tick();
  assert.match($('.st-local').textContent, /Connection failed/);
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
  const {window, $, fill, button, calls, selections} = setup(t,{},[qwen],pair);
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
  $('.st-model-option').click();
  assert.equal(selections.length,1);
  const {model, selection} = selections[0];
  assert.equal(selection.phone, true);
  assert.equal(await selection.service.chat(model,{text:'phone prompt'}),'linked reply');
  assert.equal(prompt,'phone prompt');
  selection.close();
  assert.equal(ended,1);
  assert.equal($('textarea'),null);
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
  assert.match(mac.$('.st-local-queue').textContent,/Model downloading/);
  await tick();
  assert.equal(started,1);
  assert.equal(mac.$('textarea'),null); assert.ok(mac.button('Select model'));
  assert.equal(mac.button('Share with iPhone').hidden,false);
  const phone=setup(t,service,[qwen],{phone:true});
  phone.$('.st-model-option').click();
  assert.equal(phone.button('Download 3.10 GB'),undefined);
  assert.equal(phone.calls.length,0);
});

test('downloads proceed sequentially, keep their queue across navigation and verify both choices', async t => {
  const jobs=[], models=[];
  const f = setup(t, { installed:async()=>models, download: (m,o)=>new Promise(resolve=>jobs.push({
    m, o, complete(){ models.push(m); resolve([...models]); }
  }))});
  await f.window.PureStudioLocal.start();
  f.$('[data-build="'+qwen.id+'"]').click();
  f.button('Download 3.10 GB').click(); await tick();
  f.button('‹ Models').click(); f.$('[data-build="'+small.id+'"]').click();
  f.button('Download 440 MB').click(); await tick();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].m.id, qwen.id);
  assert.match(f.$('.st-local').textContent,/114.07 GB estimated after queue/);
  assert.match(f.$('.st-local-queue').textContent,/Queued/);
  jobs[0].o.onProgress(1024000000);
  assert.match(f.$('.st-local-queue').textContent,/1.02 GB/);
  jobs[0].complete(); await tick();
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].m.id, small.id);
  jobs[1].complete(); await tick();
  assert.equal(f.$('.st-local-queue').childElementCount,0);
  f.button('Select model').click();
  f.button('‹ Models').click();
  assert.match(f.$('.st-local').textContent,/3.54 GB installed/);
  f.$('[data-build="'+qwen.id+'"]').click(); f.button('Select model').click();
  assert.deepEqual(f.selections.map(s=>s.model.id),[small.id,qwen.id]);
});

test('cancellation ignores stale completion while keeping the previous verified inventory', async t => {
  const jobs=[];
  const f=setup(t,{installed:async()=>[qwen],download:(_,options)=>new Promise(resolve=>jobs.push({resolve,...options}))});
  await f.window.PureStudioLocal.start();
  f.$('[data-build="'+small.id+'"]').click(); f.button('Download 440 MB').click(); await tick();
  f.button('Cancel download').click();
  assert.ok(jobs[0].signal.aborted);
  jobs[0].onProgress(100000000);
  jobs[0].resolve([small]); await tick();
  assert.equal(f.button('Select model'),undefined);
  f.button('‹ Models').click();
  assert.doesNotMatch(f.$('.st-local-queue').textContent,/100 MB/);
  assert.match(f.$('[data-build="'+qwen.id+'"]').textContent,/Model ready/);
  assert.doesNotMatch(f.$('[data-build="'+small.id+'"]').textContent,/Model ready/);
});

test('low space blocks downloads and an owner-confirmed remove or update pins the displayed digest', async t => {
  let bytes=21e9, current={...qwen,digest:small.digest}, accepted=false;
  const actions=[];
  const f = setup(t,{probe:async()=>({status:'ready',freeBytes:bytes}),installed:async()=>[current],
    download:async(m,opts)=>{actions.push(['update',m.id,opts.previousDigest]);current=m;return [m];},
    remove:async(m,opts)=>{actions.push(['remove',m.id,opts.previousDigest]);return [];}});
  f.window.confirm = () => accepted;
  await f.window.PureStudioLocal.start();
  f.$(`[data-build="${qwen.id}"][data-digest="${qwen.digest}"]`).click();
  assert.equal(f.button('Update'),undefined);
  assert.match(f.$('.st-local-page').textContent,/less than 20 GB/);
  bytes=70e9; await f.window.PureStudioLocal.start();
  f.button('Update').click(); f.button('Remove model').click(); await tick();
  assert.deepEqual(actions,[]);
  accepted=true; f.button('Update').click(); await tick();
  assert.equal(f.button('Update'),undefined);
  assert.ok(f.button('Select model'));
  f.button('Remove model').click(); await tick();
  assert.deepEqual(actions,[['update',qwen.id,small.digest],['remove',qwen.id,qwen.digest]]);
  assert.equal(f.button('Select model'),undefined);
  assert.ok(f.button('Download 3.10 GB'));
});

test('free space is measured again immediately before each pull', async t => {
  let bytes=80e9;
  const f=setup(t,{probe:async()=>({status:'ready',freeBytes:bytes}),installed:async()=>[],
    download:()=>assert.fail('Unreserved pull')},[qwen]);
  await f.window.PureStudioLocal.start();
  f.$('.st-model-option').click(); bytes=22e9;
  f.button('Download 3.10 GB').click(); await tick();
  assert.match(f.$('[role=alert]').textContent,/keep 20 GB free/);
  f.$('[aria-label="Dismiss model warning"]').click();
  assert.equal(f.$('.st-local-warning').hidden,true);
});

test('saved host resumes once without setup, survives panel close and stops at logout', async t=>{
  const code='ab'.repeat(16);
  let opened=0,closed=0;
  const {window,cleanup,$}=setup(t,{},[qwen],{host(options){
    assert.equal(options.resumeCode,code);opened++;
    return {code,close(){closed++;}};
  }});
  cleanup();
  const local=window.PureStudioLocal;
  window.sessionStorage.setItem('pure.mac.session.v2:owner:host',code);
  await local.start();
  await local.reconnectHost('owner',async()=>{});
  assert.equal(opened,1);
  const close=local.open({identity:'owner',content:$('#content'),models:[qwen],api:async()=>{},back(){}});
  assert.equal($('pre').textContent,code);
  close();
  assert.equal(closed,0);
  await local.reconnectHost('owner',async()=>{});
  assert.equal(opened,1);
  local.stop();assert.equal(closed,1);
});

test('phone reconnect reuses its owner pairing without a new code',async t=>{
  const code='ca'.repeat(16);
  let joined=0;
  const {window,cleanup}=setup(t,{},[qwen],{phone:true,join(options){
    assert.equal(options.code,code);joined++;
    return {installed:async()=>[qwen],close(){}};
  }});
  cleanup();
  window.sessionStorage.setItem('pure.mac.session.v2:owner:phone',code);
  const local=window.PureStudioLocal;
  assert.equal(await local.reconnectPhone('other',async()=>{},[qwen]),undefined);
  const result=await local.reconnectPhone('owner',async()=>{},[qwen]);
  assert.equal(result.rows[0].id,qwen.id);result.close();assert.equal(joined,1);
});
