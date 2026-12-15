'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync(require.resolve('../admin-studio-local-chat.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 14; i++) await new Promise(resolve => setImmediate(resolve)); };
const model = { id: 'qwen3:0.6b', digest: 'a'.repeat(64) };
const clone = value => JSON.parse(JSON.stringify(value));
function fixture(t) {
  const dom = new JSDOM('<main></main>', { url: 'https://getpurelabs.com', runScripts: 'outside-only' });
  const w = dom.window; w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.eval(source);
  const f = { dom, w, threads: [], calls: [], requests: [], counter: 1, failSave: false, failRecall: false, recalled: [] };
  f.api = async (name, body) => {
    f.calls.push({ name, body: clone(body || null) });
    if (name === 'threads') return { threads: clone(f.threads) };
    if (name.startsWith('thread&id=')) { const thread = f.threads.find(r => r.id === name.slice(10)); if (!thread) throw Object.assign(Error('Missing'), { status: 404 }); return { thread: clone(thread) }; }
    if (name === 'thread_save') {
      const thread = { ...body, id: '11111111-1111-4111-8111-' + String(f.counter++).padStart(12, '0'), version: 1, messages: [] };
      f.threads.push(thread); return { thread: clone(thread) };
    }
    if (name === 'local_context') {
      if (f.failRecall) throw Error('Recall service unavailable');
      return { memory: f.recalled.map(s => s.excerpt).join('\n'), sources: clone(f.recalled), limited: false };
    }
    if (name === 'local_save') {
      if (f.failSave) throw Error('Storage unavailable');
      const thread = f.threads.find(r => r.id === body.thread_id);
      assert.ok(thread); assert.equal(thread.version, body.version);
      thread.messages.push({ role: 'user', content: body.user, status: 'completed' }, { role: 'assistant', content: body.assistant, status: 'completed', sources: body.sources });
      thread.version++; thread.model = 'local/' + body.model;
      return { thread: clone(thread), replayed: false };
    }
    if (name === 'thread_delete') { f.threads = f.threads.filter(r => r.id !== body.thread_id); return { deleted: true }; }
    throw Error('Unexpected action ' + name);
  };
  f.service = { answer: async (m, request) => {
    f.requests.push(request);
    request.onContext({ contextLength: 32768, includedTurns: request.history.length / 2, omittedTurns: 0, nativeLimitVerified: true });
    if (f.respond) return f.respond(request);
    const text = request.text.includes('city just mentioned') ? request.history.some(r => r.content.includes('Toronto')) ? 'Toronto' : 'Manchester City' : 'We are discussing Toronto.';
    request.onText(text); return text;
  } };
  f.$ = selector => w.document.querySelector(selector);
  f.button = label => [...w.document.querySelectorAll('button')].find(b => b.textContent === label);
  f.fill = text => { const input = f.$('textarea'); input.value = text; input.dispatchEvent(new w.Event('input')); };
  f.open = (identity = 'owner', threadId) => {
    f.cleanup?.();
    f.cleanup = w.PureStudioLocalChat.open({ container: f.$('main'), model, api: f.api, service: f.service,
      identity, threadId, workOptions: f.workOptions, search: async () => [], clock: async () => ({}) });
  };
  f.send = async text => { f.fill(text); f.button('Send locally').click(); await settle(); };
  t.after(() => { f.cleanup?.(); dom.window.close(); });
  f.open(); return f;
}
test('web references are collapsed, expandable and restored without a duplicate source footer', async t => {
  const f = fixture(t); await settle();
  const refs = [{ title: 'Weather reference', url: 'https://example.org/weather' }];
  f.respond = request => { request.onSources(refs); return 'Snow is expected [1].\n\nSources\n[1] https://example.org/weather'; };
  await f.send('Weather update');
  const details = f.$('.st-local-source-details');
  assert.ok(details); assert.equal(details.open, false);
  assert.equal(details.querySelector('summary').textContent, '1 source');
  assert.equal(details.querySelector('a').href, refs[0].url);
  assert.equal(f.$('.st-local-answer').textContent, 'Snow is expected [1].');
  details.querySelector('summary').click(); assert.equal(details.open, true);
  f.open(); await settle(); assert.equal(f.$('.st-local-source-details').open, false);
  assert.equal(f.$('.st-local-answer').textContent, 'Snow is expected [1].');
  const genuine = 'Two steps\n\n1. Open Settings\n2. Save your changes';
  assert.equal(f.w.PureStudioLocalChat.withoutSourceFooter(genuine, refs), genuine);
  const unmatched = 'Answer [1].\n\n[1] https://another.example/reference';
  assert.equal(f.w.PureStudioLocalChat.withoutSourceFooter(unmatched, refs), unmatched);
});

test('Toronto follow-up receives the completed previous exchange and refresh restores it', async t => {
  const f = fixture(t); await settle();
  await f.send('Tell me about Toronto.');
  await f.send('What was the city just mentioned?');
  assert.equal(f.requests.length, 2);
  assert.deepEqual(clone(f.requests[1].history), [{ role: 'user', content: 'Tell me about Toronto.' }, { role: 'assistant', content: 'We are discussing Toronto.' }]);
  assert.equal(f.threads[0].messages.at(-1).content, 'Toronto');
  assert.equal(f.requests[1].contextLength, 'maximum');
  f.open(); await settle();
  assert.equal(f.$('.st-local-transcript').querySelectorAll('article').length, 4);
  assert.match(f.$('.st-local-transcript').textContent, /Toronto/);
  assert.equal(f.w.localStorage.length, 1);
  assert.doesNotMatch(f.w.localStorage.getItem(f.w.localStorage.key(0)), /Tell me about|discussing/);
});
test('new chats receive source-labelled saved recall, with memory off and temporary chat controls', async t => {
  const f = fixture(t); await settle(); await f.send('Remember the Toronto trip.');
  f.recalled = [{ id: f.threads[0].id, kind: 'chat', title: 'Toronto trip', excerpt: 'The trip is to Toronto.' }];
  f.button('New chat').click(); await f.send('Where is my trip?');
  assert.equal(f.requests[1].memory, 'The trip is to Toronto.');
  assert.deepEqual(clone(f.requests[1].history), []);
  assert.match(f.$('.st-local-recall').textContent, /Toronto trip/);
  const memory = f.$('.st-local-toggle input'); memory.checked = false; memory.dispatchEvent(new f.w.Event('change'));
  const before = f.calls.filter(c => c.name === 'local_context').length;
  await f.send('What was the destination?');
  assert.equal(f.calls.filter(c => c.name === 'local_context').length, before);
  assert.equal(f.requests.at(-1).memory, '');
  const temp = f.w.document.querySelectorAll('.st-local-toggle input')[1]; temp.checked = true; temp.dispatchEvent(new f.w.Event('change'));
  const stored = f.threads.length, writes = f.calls.filter(c => c.name === 'local_save').length;
  await f.send('Temporary Toronto conversation'); await f.send('What was the city just mentioned?');
  assert.equal(f.requests.at(-1).history.length, 2);
  assert.equal(f.calls.filter(c => c.name === 'local_save').length, writes);
  assert.equal(f.threads.length, stored);
  f.open(); await settle(); assert.doesNotMatch(f.$('.st-local-transcript').textContent, /Temporary Toronto conversation/);
});
test('failed saves keep the answer, retry without generating again and protect against switching', async t => {
  const f = fixture(t); await settle(); f.failSave = true;
  await f.send('Tell me about Toronto.');
  assert.match(f.$('.st-local-status').textContent, /not saved/);
  assert.ok(f.button('New chat').disabled);
  const request = f.calls.find(c => c.name === 'local_save').body.request_id;
  f.open(); await settle(); assert.match(f.$('.st-local-transcript').textContent, /Toronto/);
  f.failSave = false; f.button('Retry saving reply').click(); await settle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.calls.filter(c => c.name === 'local_save').at(-1).body.request_id, request);
  assert.equal(f.threads[0].messages.length, 2);
});
test('deleting a chat removes it and failed recall never silently substitutes an empty memory', async t => {
  const f = fixture(t); await settle(); await f.send('Toronto');
  f.button('Delete chat').click(); f.button('Delete conversation').click(); await settle();
  assert.equal(f.threads.length, 0); assert.match(f.$('.st-local-status').textContent, /deleted/);
  f.failRecall = true; await f.send('Recall my trip');
  assert.equal(f.requests.length, 1); assert.match(f.$('.st-local-status').textContent, /Recall service unavailable/);
});
test('cancelling and closing never saves an incomplete reply or consumes a late reply', async t => {
  const f = fixture(t); await settle(); let release;
  f.respond = request => { request.onText('Partial'); return new Promise(resolve => { release = resolve; }); };
  f.fill('Toronto'); f.button('Send locally').click(); await settle(); f.button('Stop').click(); release('Late completion'); await settle();
  assert.equal(f.calls.filter(c => c.name === 'local_save').length, 0);
  f.fill('Toronto again'); f.button('Send locally').click(); await settle(); f.cleanup(); release('Late completion'); await settle();
  assert.equal(f.calls.filter(c => c.name === 'local_save').length, 0);
});
test('a full or conflicting conversation can preserve an unsaved reply in a new chat', async t => {
  const f = fixture(t); await settle();
  const original = f.api; let blocked = true;
  f.api = async (name, body, options) => {
    if (name === 'local_save' && blocked) throw Object.assign(Error('This conversation is full.'), { code: 'LOCAL_HISTORY_FULL', status: 409 });
    return original(name, body, options);
  };
  f.open(); await settle(); await f.send('Remember Toronto');
  assert.equal(f.button('Save reply in a new chat').hidden, false);
  const oldId = f.threads[0].id;
  blocked = false; f.button('Save reply in a new chat').click(); await settle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.threads.length, 2);
  assert.equal(f.threads[0].id, oldId);
  assert.equal(f.threads[1].messages.length, 2);
  assert.match(f.threads[1].messages[1].content, /Toronto/);
  assert.match(f.$('.st-local-status').textContent, /previous conversation remains saved/);
  assert.equal(f.button('New chat').disabled, false);
});
test('Stop cancels a stalled initial conversation creation and releases the composer', async t => {
  const f = fixture(t); await settle(); const original = f.api;
  f.api = (name, body, options) => name === 'thread_save' ? new Promise((resolve, reject) => {
    assert.ok(options.signal);
    options.signal.addEventListener('abort', () => reject(Object.assign(Error('Stopped'), { name: 'AbortError' })), { once: true });
  }) : original(name, body, options);
  f.open(); await settle(); f.fill('Toronto'); f.button('Send locally').click(); await settle();
  f.button('Stop').click(); await settle();
  assert.equal(f.requests.length, 0);
  assert.equal(f.$('textarea').readOnly, false);
  assert.match(f.$('.st-local-status').textContent, /Stopped/);
});
test('main chat surface uses the existing composer and transcript without a second chat window', async t => {
  const f = fixture(t); await settle(); f.cleanup();
  f.$('main').innerHTML = '<h1></h1><span id="save"></span><section id="timeline"><div id="empty">Ask anything</div><div id="messages"></div></section><div id="settings"></div><form><textarea aria-label="Ask anything"></textarea><button id="send" type="submit">Send</button><button id="stop" type="button">Stop</button></form>';
  const surface = { transcript:f.$('#messages'), input:f.$('textarea'), send:f.$('#send'), stop:f.$('#stop'), title:f.$('h1'), saveState:f.$('#save'), empty:f.$('#empty'), timeline:f.$('#timeline') }, states=[];
  f.cleanup = f.w.PureStudioLocalChat.open({ container:f.$('#settings'), model, api:f.api, service:f.service, identity:'owner', surface, onState:state=>states.push(state) });
  await settle(); surface.input.value='Tell me about Toronto.'; f.cleanup.refresh(); await f.cleanup.submit();
  assert.equal(f.w.document.querySelectorAll('textarea').length,1);
  assert.equal(surface.transcript.querySelectorAll('.st-message').length,2);
  assert.match(surface.transcript.textContent,/Toronto/);
  assert.equal(f.$('#settings').querySelector('.st-message'),null);
  assert.equal(surface.empty.hidden,true); assert.equal(states.at(-1).busy,false);
  const count=states.length; f.cleanup.refresh(); assert.equal(states.length,count);
  await f.cleanup.fresh(); assert.equal(surface.transcript.children.length,0); assert.equal(surface.empty.hidden,false);
  surface.input.value='what was i talking about earlier today'; f.cleanup.refresh();
  f.respond=async()=>{throw Error('Unreachable service');}; await f.cleanup.submit();
  assert.equal(surface.transcript.children.length,0); assert.match(f.$('.st-local-status').textContent,/Unreachable service/);
});

test('settings work before model selection, remain owner-scoped and clear notes only after confirmation', async t => {
  const f = fixture(t); await settle(); f.cleanup();
  const deleted = [];
  const preferences = f.w.PureStudioLocalChat.preferences;
  const panel = preferences({ identity: 'owner', api: async (name, body) => {
    if (name === 'memories') return { memories: [
      {id:'workspace-note',version:4,project_id:null}, {id:'project-note',version:2,project_id:'project'}
    ] };
    assert.equal(name, 'memory_delete');
    deleted.push(clone(body));
    return { deleted:true };
  } });
  f.$('main').append(panel); panel.open = true;
  const context = panel.querySelector('select'), [recall, temporary] = panel.querySelectorAll('input');
  assert.equal(context.selectedOptions[0].textContent,'Maximum, adaptive');
  context.value = '8192'; context.dispatchEvent(new f.w.Event('change'));
  recall.click(); temporary.click();
  assert.equal(recall.disabled, true);
  assert.equal(preferences({identity:'other'}).querySelector('select').value,'maximum');
  f.button('Clear saved memory').click(); await settle();
  assert.deepEqual(deleted, []);
  f.button('Cancel').click(); await settle();
  assert.deepEqual(deleted, []);
  f.button('Clear saved memory').click(); await settle();
  f.button('Delete notes').click(); await settle();
  assert.deepEqual(deleted, [{id:'workspace-note',version:4}]);
  panel.remove(); f.open(); await settle(); await f.send('Do not save this question');
  assert.equal(f.requests.at(-1).contextLength,8192);
  assert.ok(f.cleanup.snapshot().temporary);
  assert.equal(f.threads.length,0);
  assert.equal(f.calls.some(call => ['local_save','local_context','thread_save'].includes(call.name)),false);
  assert.doesNotMatch(f.w.localStorage.getItem('pure-studio-local-preferences-v1:owner'), /Do not save/);
});

test('local metadata changes preserve the transcript, draft and current optimistic version', async t => {
  const f = fixture(t); await settle(); await f.send('Toronto');
  const old = f.cleanup.snapshot().thread;
  const content = f.$('.st-local-transcript').textContent;
  f.fill('Half-written follow-up');
  assert.equal(f.cleanup.updateMetadata({...old,id:'unrelated'}),false);
  assert.equal(f.cleanup.updateMetadata({...old,version:old.version - 1}),false);
  f.threads[0].version++;
  assert.equal(f.cleanup.updateMetadata({...old,version:f.threads[0].version,title:'Travel',pinned:true,messages:[]}),true);
  assert.equal(f.$('.st-local-transcript').textContent,content);
  assert.equal(f.$('textarea').value,'Half-written follow-up');
  assert.equal(f.cleanup.snapshot().thread.messages.length,2);
  assert.equal(f.cleanup.snapshot().thread.title,'Travel');
  const version = f.threads[0].version;
  const promise = f.cleanup.submit();
  assert.equal(f.$('textarea').value,'');
  assert.equal(f.cleanup.updateMetadata({...old,title:'Busy'}),false);
  assert.equal(await promise,'We are discussing Toronto.');
  assert.equal(f.calls.filter(call => call.name === 'local_save').at(-1).body.version,version);
});

test('shared chat has no inline settings or idle notices and restores a failed prompt', async t => {
  const f = fixture(t); await settle(); await f.send('A previous saved thread');
  f.cleanup();
  f.$('main').innerHTML = '<section><h1></h1><span></span><div id="messages"></div><div id="controls"></div><textarea></textarea><button id="send">Send</button><button id="stop">Stop</button></section>';
  const errors = [], surface = { transcript:f.$('#messages'), input:f.$('textarea'), send:f.$('#send'), stop:f.$('#stop'), title:f.$('h1'), saveState:f.$('span'), onError:error=>errors.push(error) };
  f.cleanup = f.w.PureStudioLocalChat.open({container:f.$('#controls'), model, api:f.api, service:f.service, identity:'owner', surface});
  await settle();
  assert.equal(f.$('.st-local-settings'),null);
  assert.ok(f.cleanup.settings.querySelector('select'));
  assert.equal(f.cleanup.snapshot().thread,null);
  assert.equal(f.$('#messages').childElementCount,0);
  surface.input.value = 'Try this local question';
  f.cleanup.refresh(); f.respond=async()=>{throw Error('Runner unavailable.');};
  assert.equal(await f.cleanup.submit(),undefined);
  assert.equal(surface.input.value,'Try this local question');
  assert.deepEqual(errors,['Runner unavailable.']);
  assert.equal(f.$('.st-local-status').textContent,'');
  f.respond=async()=> 'Spoken reply';
  assert.equal(await f.cleanup.submit(),'Spoken reply');
  assert.equal(surface.input.value,'');
  assert.equal(f.$('.st-local-status').textContent,'');
  assert.equal(f.threads.length,2);
});

test('live time does not depend on availability of cross-chat recall', async t => {
  const f = fixture(t); await settle();
  f.failRecall = true;
  f.service.clockRequest = text => text === 'Current time in Toronto?';
  f.respond = async request => { assert.equal(request.memory, ''); return 'Server time'; };
  await f.send('Current time in Toronto?');
  assert.equal(f.calls.some(call => call.name === 'local_context'), false);
  assert.equal(f.threads[0].messages.at(-1).content,'Server time');
});

test('a worker attachment stops direct desktop submission before the draft or any file leaves the composer',async t=>{
  const f=fixture(t);await settle();
  f.workOptions=()=>({blocked:'Choose a worker in Work to use this file.',files:[{mime:'audio/wav'}]});
  f.open();await settle();
  const draft='Transcribe this recording.';
  await f.send(draft);
  assert.equal(f.$('textarea').value,draft);
  assert.equal(f.requests.length,0);
  assert.equal(f.calls.filter(c=>c.name==='thread_save'||c.name==='local_work').length,0);
  assert.match(f.$('main').textContent,/Choose a worker in Work/);
});
