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
  if (options.offlineSpeech) {
    w.SpeechRecognition = class {
      start() { api.microphone = this; this.onstart(); }
      abort() { api.microphone = null; }
    };
    w.SpeechRecognition.prototype.processLocally = false;
    w.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    w.speechSynthesis = {
      getVoices: () => [{ lang: 'en-US', localService: true }],
      speak(utterance) { api.playing = utterance; },
      cancel() { api.playing = null; }
    };
  }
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
      ...w.PureStudioOllama,
      chat: async (model,request) => {
        requests.push({ model, request });
        if (options.work) return options.work(request);
        const calculate = request.text === 'Calculate the product of 7 and 13.';
        if (request.format) return JSON.stringify(calculate && !request.system.includes('"result":91')
          ? {action:'calculate',arguments:'{"operation":"product","values":[7,13]}'} : {action:'finish',arguments:'{}'});
        if (options.respond) return options.respond(request);
        const answer = calculate ? 'Local Work result is 91.' :
          request.history.some(row => row.content.includes('Toronto')) ? 'Toronto is the city.' : 'Toronto is the destination.';
        // The real Ollama adapter buffers Work decisions and accepts an optional stream observer.
        request.onText?.(answer); return answer;
      },
      installed: async () => options.disconnected ? [] : [w.PureStudioLocalModels.find(row => row.id === selectedId)]
    };
  }
  await settle();
  const el = name => d.getElementById('st-' + name);
  const chooseLocal = async () => {
    el('model-open').click(); await settle();
    const filter = d.querySelector('select[aria-label="Filter models"]'); assert.ok(filter);
    filter.value = 'local'; filter.dispatchEvent(new w.Event('change')); await settle();
    assert.doesNotMatch(el('dialog-content').textContent, /Set up or download|Pair or manage/);
    const option = d.querySelector('[data-local-model]'); assert.ok(option); option.click(); await settle();
  };
  const send = async text => { el('input').value = text; el('input').dispatchEvent(new w.Event('input')); el('composer').dispatchEvent(new w.Event('submit', {bubbles:true,cancelable:true})); await settle(); };
  t.after(() => { w.dispatchEvent(new w.Event('pagehide')); dom.window.close(); });
  // Work plans a task before writing its answer. Recall-only turns skip planning.
  const answers = () => requests.filter(r => !r.request.format);
  return {w,d,api,requests,answers,el,chooseLocal,send};
}

test('installed local models use the main composer and preserve context without hosted inference', async t => {
  const f = await setup(t); await f.chooseLocal();
  assert.equal(f.el('dialog').open, false);
  assert.ok(f.el('app').classList.contains('st-local-active'));
  assert.equal(f.d.querySelectorAll('#st-conversation textarea').length, 1);
  assert.match(f.el('model-open').title, /Local on your Mac/);
  await f.send('Tell me about Toronto.'); await f.send('Which city did we mention?');
  assert.equal(f.answers().length, 2);
  assert.equal(f.answers()[1].request.history.length, 2);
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
  await f.send('Continue'); assert.equal(f.answers().length,1);
  assert.equal(api.calls.filter(call=>['run_start','chat'].includes(call.action)).length,0);
});

test('switching from hosted history to a local model preserves the hosted conversation', async t => {
  const f = await setup(t);
  await f.send('Hosted question');
  assert.equal(f.api.threads.length,1);
  const old = JSON.stringify(f.api.threads[0]);
  await f.chooseLocal(); await f.send('Local question');
  assert.equal(f.api.threads.length,1);
  const updated = f.api.threads[0], before = JSON.parse(old);
  assert.equal(updated.id,before.id);
  assert.ok(updated.model.startsWith('local/'));
  assert.equal(JSON.stringify(updated.messages.slice(0,before.messages.length)),JSON.stringify(before.messages));
  assert.equal(updated.messages.at(-2).content,'Local question');
});

test('explicit hosted selection reuses the same thread and leaves saved local replies unchanged', async t => {
  const f = await setup(t); await f.chooseLocal(); await f.send('Local question');
  const old = JSON.stringify(f.api.threads[0]);
  f.el('model-open').click(); await settle();
  f.d.querySelector('[data-model="deepseek-v4-1-flash-uncensored"]').click(); await settle();
  assert.equal(f.el('app').classList.contains('st-local-active'),false);
  assert.equal(f.api.threads.length,1);
  assert.equal(f.api.threads[0].model,'deepseek-v4-1-flash-uncensored');
  assert.equal(f.api.threads[0].id,JSON.parse(old).id);
  assert.equal(JSON.stringify(f.api.threads[0].messages.slice(0,2)),JSON.stringify(JSON.parse(old).messages));
  assert.equal(f.w.localStorage.getItem('pure-studio-main-local-v1:ownerfixture'),null);
  await f.send('Hosted follow-up');
  assert.equal(f.answers().length,1);
  assert.equal(f.api.calls.filter(call=>call.action==='run_start').length,1);
  assert.equal(f.api.threads.length,1);
  assert.equal(f.api.threads[0].id,JSON.parse(old).id);
  assert.equal(JSON.stringify(f.api.threads[0].messages.slice(0,2)),JSON.stringify(JSON.parse(old).messages));
});

test('the main Stop button cancels local generation and no late reply is saved', async t => {
  let release;
  const f = await setup(t,{respond:request=>{request.onText?.('Partial');return new Promise(resolve=>{release=resolve;});}});
  await f.chooseLocal(); await f.send('Stop this reply');
  assert.doesNotMatch(f.el('messages').textContent,/Partial/);
  assert.equal(f.el('stop').hidden,false); f.el('stop').click(); release('Late answer'); await settle();
  assert.equal(f.answers()[0].request.signal.aborted,true);
  assert.equal(f.api.calls.filter(call=>call.action==='local_save').length,0);
  assert.equal(f.el('stop').hidden,true);
  assert.equal(f.el('model-open').disabled,false);
  assert.doesNotMatch(f.el('messages').textContent,/Late answer/);
});

test('the voice bubble routes an offline spoken turn through the main local transcript without paid voice', async t => {
  const f = await setup(t, { offlineSpeech: true });
  await f.chooseLocal(); f.el('voice-conversation').click(); await settle();
  const mic = f.api.microphone;
  assert.equal(mic?.processLocally, true);
  mic.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'Which city?' }, isFinal: true }] });
  assert.match(f.el('messages').textContent, /Which city/);
  assert.equal(f.requests.length, 0);
  f.d.querySelector('.st-voice-orb[data-send-now]').click(); await settle();
  assert.deepEqual(f.answers().map(r => r.request.text), ['Which city?']);
  assert.equal(f.el('messages').querySelectorAll('.is-user').length, 1);
  assert.match(f.el('messages').textContent, /Toronto is the destination/);
  assert.equal(f.api.microphone, null);
  assert.equal(f.api.playing?.voice.localService, true);
  assert.equal(f.api.playing.text, 'Toronto is the destination.');
  assert.ok(!f.api.calls.some(c => ['voice_speech', 'chat', 'run_start'].includes(c.action)));
  f.el('voice-conversation').click();
  assert.equal(f.api.playing, null);
});

test('sidebar updates preserve an active local draft and the next turn uses its new version', async t => {
  const api = fixture(), fetchFixture = api.fetch;
  let holdRefresh = false, releaseRefresh;
  api.fetch = async (input, options) => {
    const response = await fetchFixture(input, options);
    if (holdRefresh && new URL(input, 'https://getpurelabs.com').searchParams.get('studio') === 'threads') {
      holdRefresh = false;
      await new Promise(resolve => { releaseRefresh = resolve; });
    }
    return response;
  };
  const f = await setup(t, { api }); await f.chooseLocal();
  holdRefresh = true;
  await f.send('Local question');
  if (f.el('history').hidden) f.el('rail-toggle').click();
  const oldMessages = f.el('messages').firstElementChild;
  f.el('input').value = 'Pending local draft';
  f.el('group-recents').querySelector('.st-chat-pin').click(); await settle();
  assert.equal(f.api.threads[0].pinned, true);
  releaseRefresh(); await settle();
  assert.equal(f.el('group-pinned').querySelectorAll('.st-chat-entry').length, 1, 'A delayed post-save refresh must not undo the pin.');
  f.el('group-pinned').querySelector('.st-chat-more').click();
  [...f.d.querySelectorAll('.st-chat-item')].find(b => b.textContent === 'Rename').click();
  const form = f.el('dialog-content').querySelector('form');
  form.elements.title.value = 'Updated local title';
  form.dispatchEvent(new f.w.Event('submit', { cancelable: true })); await settle();
  assert.equal(f.el('thread-title').textContent, 'Updated local title');
  assert.equal(f.el('messages').firstElementChild, oldMessages);
  assert.equal(f.el('input').value, 'Pending local draft');
  assert.equal(f.el('notice').hidden, true);
  const version = f.api.threads[0].version;
  await f.send('Pending local draft');
  assert.equal(f.api.calls.filter(c => c.action === 'local_save').at(-1).body.version, version);
  assert.equal(f.api.threads.length, 1);
  assert.equal(f.api.calls.filter(c => c.action === 'chat' || c.action === 'run_start').length, 0);
});

test('a local inference error has a dismissible alert, restores focus and preserves the draft', async t => {
  const f = await setup(t, { respond() { throw Error('The local model stopped.'); } });
  await f.chooseLocal();
  await f.send('Keep this local draft.');
  const notice = f.el('notice');
  assert.equal(notice.hidden, false);
  assert.equal(notice.getAttribute('role'), 'alert');
  assert.match(notice.textContent, /The local model stopped/);
  const close = notice.querySelector('button[aria-label="Dismiss notification"]');
  assert.ok(close && !close.hidden && !close.disabled);
  close.focus(); close.click();
  assert.equal(notice.hidden, true);
  assert.equal(f.d.activeElement, f.el('input'));
  assert.equal(f.el('input').value, 'Keep this local draft.');
  assert.equal(f.el('send').disabled, false);
  assert.equal(f.answers().length, 1);
  assert.ok(!f.api.calls.some(c => ['chat', 'run_start', 'local_save'].includes(c.action)));
});

test('Work keeps the local model, draft, thread and tools after reopening with a legacy Chat preference', async t => {
  const f = await setup(t); await f.chooseLocal();
  const draft = 'Calculate the product of 7 and 13.';
  f.el('input').value = draft; f.el('input').dispatchEvent(new f.w.Event('input'));
  assert.equal(f.d.querySelector('#st-mode, [data-mode]'), null);
  f.el('model-open').click(); await settle();
  f.el('dialog-close').click(); await settle();
  assert.equal(f.el('input').value, draft);
  assert.equal(f.el('add-open').disabled,false);
  assert.doesNotMatch(f.el('notice').textContent, /Local models support Chat/);
  f.el('composer').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests.every(r => r.model.id === selectedId && r.request.text === draft));
  assert.match(f.requests[2].request.system, /"result":91/);
  assert.match(f.el('messages').textContent, /Local Work result is 91/);
  assert.doesNotMatch(f.el('messages').textContent, /"action"/);
  assert.equal(f.api.calls.filter(c=>c.action==='local_work').length,1);
  assert.deepEqual(f.api.calls.find(c=>c.action==='local_save').body.tools,['calculate']);
  assert.equal(f.api.threads[0].model, 'local/' + selectedId);
  const key = 'pure-studio-main-local-v1:ownerfixture', preference = f.w.localStorage.getItem(key);
  assert.equal(JSON.parse(preference).model, selectedId);
  assert.equal(JSON.parse(preference).mode, 'work');
  const legacy = JSON.stringify({...JSON.parse(preference), mode:'chat'});
  const reopened = await setup(t,{api:f.api,preferences:{[key]:legacy}});
  assert.equal(reopened.d.querySelector('#st-mode, [data-mode]'),null);
  assert.equal(JSON.parse(reopened.w.localStorage.getItem(key)).mode, 'work');
  assert.match(reopened.el('messages').textContent, /Local Work result is 91/);
  const activity = reopened.el('messages').querySelector('.st-local-activity[data-state=completed]');
  assert.match(activity.querySelector('.st-activity-label').textContent,/^Worked for [0-9]+s$/);
  const details = activity.querySelector('details.st-activity-disclosure');
  assert.equal(details.open,false);
  details.querySelector('summary').click();
  assert.equal(details.open,true);
  assert.equal(details.querySelectorAll('li').length,1);
  assert.equal(details.querySelector('li .st-step-label').textContent,'Calculation');
  assert.equal(reopened.el('add-open').disabled,false);
  await reopened.send('Follow up');
  assert.ok(reopened.requests[0].request.format, 'A legacy mode must not disable the Work planner');
  assert.equal(reopened.answers()[0].request.history[1].content,'Local Work result is 91.');
  assert.equal(f.api.threads.length,1);
  assert.ok(!f.api.calls.some(c => ['chat', 'run_start', 'run_steer', 'voice_speech'].includes(c.action)));
});

test('local Work starts automatically, Stop aborts planning and restores the draft', async t => {
  const f = await setup(t, { work: r => new Promise((_,reject) => {
    r.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
  }) });
  await f.chooseLocal();
  await f.send('List the inventory.');
  assert.equal(f.el('stop').hidden,false);
  assert.equal(f.el('model-open').disabled,true);
  f.el('stop').click(); await settle();
  assert.equal(f.requests[0].request.signal.aborted,true);
  assert.equal(f.el('input').value,'List the inventory.');
  assert.equal(f.el('model-open').disabled,false);
  assert.equal(f.el('stop').hidden,true);
  assert.ok(!f.api.calls.some(c=>['local_work','run_start','chat','local_save'].includes(c.action)));
});

test('local Work handles an unavailable model without any hosted request or losing draft', async t => {
  const f = await setup(t, { work: async () => {throw Error('Cannot reach this Mac.');} });
  await f.chooseLocal();
  await f.send('Check open orders');
  assert.match(f.el('notice').textContent,/Cannot reach this Mac/);
  assert.equal(f.el('input').value,'Check open orders');
  assert.ok(!f.api.calls.some(c=>['local_work','run_start','chat','local_save'].includes(c.action)));
});

test('Temporary chat set before local selection skips recall and saving and forgets the temporary transcript on New chat', async t => {
  const f = await setup(t);
  f.el('rail-settings').click();
  const settings = f.el('dialog-content');
  [...settings.querySelectorAll('button')].find(b => b.textContent === 'Memory and context').click();
  const toggle = name => [...settings.querySelectorAll('label')].find(label => label.textContent === name).querySelector('input');
  const temporary = toggle('Temporary chat'), memory = toggle('Recall other chats and saved memory');
  assert.equal(memory.checked, true);
  temporary.click();
  assert.equal(temporary.checked, true); assert.equal(memory.disabled, true);
  f.el('dialog-close').click(); await settle();
  await f.chooseLocal();
  assert.match(f.el('model-open').title, /Temporary chat/);
  await f.send('Temporary Toronto plan'); await f.send('Which city did I mention?');
  assert.equal(f.answers()[0].request.memory, '');
  assert.equal(f.answers()[0].request.history.length, 0);
  assert.equal(f.answers()[1].request.history.length, 2);
  assert.match(f.el('messages').textContent, /Toronto is the city/);
  f.el('new-top').click(); await settle();
  assert.equal(f.el('messages').childElementCount, 0);
  await f.send('New temporary conversation');
  assert.equal(f.answers()[2].request.history.length, 0);
  assert.equal(f.answers()[2].request.memory, '');
  assert.equal(f.api.threads.length, 0);
  assert.equal(f.d.querySelectorAll('.st-chat-entry').length, 0);
  assert.ok(!f.api.calls.some(c => ['local_context', 'local_save', 'thread_save', 'chat', 'run_start', 'memory_save'].includes(c.action)));
  assert.doesNotMatch(JSON.stringify(f.w.localStorage), /Temporary Toronto plan|Which city did I mention|New temporary conversation/);
});

test('a rejected hosted thread save keeps the original local transcript, draft and model selected', async t => {
  const api = fixture(), fetchFixture = api.fetch, attempts = [];
  api.fetch = async (input, options) => {
    if (new URL(input, 'https://getpurelabs.com').searchParams.get('studio') === 'thread_save') {
      const body = JSON.parse(options.body);
      if (body.model === 'deepseek-v4-1-flash-uncensored') {
        attempts.push(body);
        return Response.json({ error: 'Cannot save the hosted conversation.' }, { status: 503 });
      }
    }
    return fetchFixture(input, options);
  };
  const f = await setup(t, { api }); await f.chooseLocal(); await f.send('Private Toronto question');
  const saved = JSON.stringify(api.threads), transcript = f.el('messages').textContent;
  const key = 'pure-studio-main-local-v1:ownerfixture', preference = f.w.localStorage.getItem(key);
  const draft = 'Private follow-up';
  f.el('input').value = draft; f.el('input').dispatchEvent(new f.w.Event('input'));
  f.el('model-open').click(); await settle();
  f.d.querySelector('[data-model="deepseek-v4-1-flash-uncensored"]').click(); await settle();
  assert.equal(attempts.length, 1); assert.equal(attempts[0].thread_id, JSON.parse(saved)[0].id);
  assert.doesNotMatch(JSON.stringify(attempts), /Private follow-up|Toronto is the destination/);
  assert.equal(attempts[0].messages,undefined);
  assert.equal(f.el('dialog').open, true);
  const error = f.el('dialog-content').querySelector('[role=alert]');
  assert.match(error.textContent, /Cannot save the hosted conversation/);
  error.querySelector('button[aria-label="Dismiss notification"]').click();
  assert.equal(error.hidden, true);
  f.el('dialog-close').click(); await settle();
  assert.equal(JSON.stringify(api.threads), saved);
  assert.equal(f.el('messages').textContent, transcript);
  assert.equal(f.el('input').value, draft);
  assert.equal(f.w.localStorage.getItem(key), preference);
  assert.equal(f.el('app').classList.contains('st-local-active'), true);
  assert.equal(f.el('send').disabled, false);
  f.el('composer').dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true })); await settle();
  assert.equal(f.answers().length, 2);
  assert.equal(f.answers()[1].request.text, draft);
  assert.equal(f.answers()[1].request.history.length, 2);
  assert.equal(api.threads.length, 1); assert.equal(api.threads[0].model, 'local/' + selectedId);
  assert.ok(!api.calls.some(c => ['chat', 'run_start'].includes(c.action)));
});

test('one inline local Work status measures elapsed time, reports real events and persists without exposing planner output', async t => {
  let release, now = 5000;
  const f = await setup(t, {work: async r => {
    if (r.format) {
      await new Promise(done => {release=done;});
      return JSON.stringify({action:'finish',arguments:'{}'});
    }
    now += 72000; r.onText?.('Complete');
    return 'Complete';
  }});
  Object.defineProperty(f.w.performance,'now',{value:()=>now});
  await f.chooseLocal();
  await f.send('Make a plan');
  const find = () => f.el('messages').querySelector('.st-local-activity');
  assert.equal(find().dataset.state,'running');
  assert.equal(find().querySelector('.st-activity-label').textContent,'Thinking');
  assert.equal(f.d.querySelector('.st-local-main-mount .st-local-status').textContent,'');
  release(); await settle();
  assert.equal(find().dataset.state,'completed');
  assert.equal(find().querySelector('.st-activity-label').textContent,'Worked for 1m 12s');
  assert.equal(f.api.calls.find(c=>c.action==='local_save').body.elapsed_ms,72000);
  assert.doesNotMatch(f.el('messages').textContent, /arguments|finish"/);
  assert.equal(f.d.querySelectorAll('.st-local-activity').length,1);
});
