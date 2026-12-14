'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { webcrypto } = require('node:crypto');
const { fixture } = require('./helpers/admin-studio-work-fixture.cjs');
const { groups } = require('../scripts/build-studio-assets.cjs');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const settle = async () => { for (let i = 0; i < 25; i++) await new Promise(resolve => setImmediate(resolve)); };
const selectedId = 'fredrezones55/Qwen3.5-Uncensored-HauhauCS-Aggressive:9b';

async function setup(t, options = {}) {
  const dom = new JSDOM(read('admin-studio.html'), { url: 'https://getpurelabs.com/admin-studio.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document, api = options.api || fixture(), requests = [];
  Object.assign(w, { TextEncoder, TextDecoder, Headers, AbortController, matchMedia: () => ({matches:false,addEventListener(){}}) });
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; this.dispatchEvent(new w.Event('close')); };
  if (options.preferences) for (const [key, value] of Object.entries(options.preferences)) w.localStorage.setItem(key, value);
  w.fetch = api.fetch;
  w.eval(read('admin-auth.js')); await w.PureAdminAuth.ready();
  w.eval(read('admin-experience.js')); d.dispatchEvent(new w.Event('DOMContentLoaded'));
  for (const file of groups.js) {
    w.eval(read(file));
    if (file === 'admin-studio-ollama.js') w.PureStudioOllama = {
      installed: async () => options.disconnected ? [] : [w.PureStudioLocalModels.find(row => row.id === selectedId)],
      answer: async (model, request) => {
        requests.push({ model, request });
        if (options.respond) return options.respond(request);
        const answer = request.history.some(row => row.content.includes('Toronto')) ? 'Toronto is the city.' : 'Toronto is the destination.';
        request.onText(answer); return answer;
      }
    };
  }
  await settle();
  const el = name => d.getElementById('st-' + name);
  const chooseLocal = async () => {
    el('model-open').click(); el('model-picker-open').click(); await settle();
    const filter = d.querySelector('select[aria-label="Filter models"]'); assert.ok(filter);
    filter.value = 'local'; filter.dispatchEvent(new w.Event('change')); await settle();
    const option = d.querySelector('[data-local-model]'); assert.ok(option); option.click(); await settle();
  };
  const send = async text => { el('input').value = text; el('input').dispatchEvent(new w.Event('input')); el('composer').dispatchEvent(new w.Event('submit', {bubbles:true,cancelable:true})); await settle(); };
  t.after(() => { w.dispatchEvent(new w.Event('pagehide')); dom.window.close(); });
  return {w,d,api,requests,el,chooseLocal,send};
}

test('installed local models use the main composer and preserve context without hosted inference', async t => {
  const f = await setup(t); await f.chooseLocal();
  assert.equal(f.el('dialog').open, false);
  assert.ok(f.el('app').classList.contains('st-local-active'));
  assert.equal(f.d.querySelectorAll('#st-conversation textarea').length, 1);
  assert.match(f.el('model-open').title, /Local on your Mac/);
  await f.send('Tell me about Toronto.'); await f.send('Which city did we mention?');
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].request.history.length, 2);
  assert.match(f.el('messages').textContent, /Toronto is the city/);
  assert.equal(f.api.calls.filter(call => ['run_start','chat'].includes(call.action)).length, 0);
  assert.ok(f.api.threads[0].model.startsWith('local/'));
  f.el('new-top').click(); await settle();
  assert.equal(f.el('messages').childElementCount, 0);
  assert.match(f.el('model-open').title, /Local on your Mac/);
  await f.send('Another conversation');
  assert.equal(f.api.threads.length, 2);
  const rows = [...f.d.querySelectorAll('.st-thread-row')], first = rows.find(row => row.textContent.includes('Tell me about Toronto'));
  assert.ok(first); first.click(); await settle();
  assert.equal(f.el('dialog').open, false);
  assert.match(f.el('messages').textContent, /Toronto is the city/);
});

test('a saved local selection restores in the main interface without a hosted provider', async t => {
  const api = fixture(); api.configured = false;
  api.threads.push({id:'11111111-1111-4111-8111-000000009999',version:3,title:'Local saved',focus:'general',context:'',model:'local/'+selectedId,
    messages:[{role:'user',content:'Toronto'},{role:'assistant',content:'Saved Toronto answer'}]});
  const f = await setup(t,{api,preferences:{'pure-studio-main-local-v1:ownerfixture':JSON.stringify({model:selectedId,phone:false,threadId:api.threads[0].id})}});
  assert.ok(f.el('app').classList.contains('st-local-active'));
  assert.match(f.el('messages').textContent,/Saved Toronto answer/);
  assert.equal(f.el('connection').hidden,true);
  await f.send('Continue'); assert.equal(f.requests.length,1);
  assert.equal(api.calls.filter(call=>['run_start','chat'].includes(call.action)).length,0);
});

test('switching from hosted history to a local model preserves the hosted conversation', async t => {
  const f = await setup(t);
  await f.send('Hosted question');
  assert.equal(f.api.threads.length,1);
  const old = JSON.stringify(f.api.threads[0]);
  await f.chooseLocal(); await f.send('Local question');
  assert.equal(f.api.threads.length,2);
  assert.equal(JSON.stringify(f.api.threads[0]),old);
  assert.ok(f.api.threads[1].model.startsWith('local/'));
});

test('explicit hosted selection starts a separate thread and leaves saved local replies unchanged', async t => {
  const f = await setup(t); await f.chooseLocal(); await f.send('Local question');
  const old = JSON.stringify(f.api.threads[0]);
  f.el('model-open').click(); f.el('model-picker-open').click(); await settle();
  f.d.querySelector('[data-model="openai/gpt-6.2-astra"]').click(); await settle();
  assert.equal(f.el('app').classList.contains('st-local-active'),false);
  assert.equal(JSON.stringify(f.api.threads[0]),old);
  assert.equal(f.w.localStorage.getItem('pure-studio-main-local-v1:ownerfixture'),null);
  await f.send('Hosted follow-up');
  assert.equal(f.requests.length,1);
  assert.equal(f.api.calls.filter(call=>call.action==='run_start').length,1);
  assert.equal(JSON.stringify(f.api.threads[0]),old);
});

test('the main Stop button cancels local generation and no late reply is saved', async t => {
  let release;
  const f = await setup(t,{respond:request=>{request.onText('Partial');return new Promise(resolve=>{release=resolve;});}});
  await f.chooseLocal(); await f.send('Stop this reply');
  assert.equal(f.el('stop').hidden,false); f.el('stop').click(); release('Late answer'); await settle();
  assert.equal(f.requests[0].request.signal.aborted,true);
  assert.equal(f.api.calls.filter(call=>call.action==='local_save').length,0);
  assert.equal(f.el('stop').hidden,true);
  assert.equal(f.el('model-open').disabled,false);
  assert.doesNotMatch(f.el('messages').textContent,/Late answer/);
});
