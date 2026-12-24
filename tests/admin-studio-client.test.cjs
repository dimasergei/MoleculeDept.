'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.join(__dirname, '..');
const sources = ['admin-auth.js', 'admin-experience.js', 'admin-studio.js'].map(file => fs.readFileSync(path.join(root, file), 'utf8'));
const html = fs.readFileSync(path.join(root, 'admin-studio.html'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
const owner = { authenticated: true, csrf_token: 'csrf-fixture', username: 'ownerfixture', role: 'ADMIN', workspaces: ['orders', 'marketing', 'inventory', 'studio'], can_manage_team: true, impersonating: null };
const team = { ...owner, username: 'memberfixture', role: 'TEAM', can_manage_team: false };
const one = '11111111-1111-4111-8111-111111111111', two = '22222222-2222-4222-8222-222222222222';
const models = [
  { id: 'provider-a/fast-chat', name: 'Fast Chat', context_length: 128000, pricing: { prompt: '0.000001', completion: '0.000003' }, supported_parameters: ['tools'], architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
  { id: 'provider-b/deep-reasoning', name: 'Deep Reasoning', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' }, supported_parameters: ['reasoning', 'tools'], architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
  { id: 'provider-c/open-chat:free', name: 'Open Chat', context_length: 64000, pricing: { prompt: '0', completion: '0' }, supported_parameters: [], architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
  { id: 'venice-example-text', name: 'A newly available model', context_length: 1000000, pricing: { prompt: '0.0000002', completion: '0.0000004' }, supported_parameters: ['tools'], architecture: { input_modalities: ['text', 'audio'], output_modalities: ['text'] } }
];
const thread = (id, title, extra = {}) => ({ id, title, focus: 'general', model: models[0].id, context: '', messages: [], version: 1, active_request: null, lease_expires_at: null, created_at: '2026-11-28T12:00:00Z', updated_at: '2026-11-28T12:00:00Z', ...extra });
function fixture() {
  const api = { session: clone(owner), calls: [], threads: new Map(), configured: true, connected: true, mode: 'complete', answer: 'A practical **next step**.', pending: null, defer: new Map(), copied: [], exports: [], clock: 0 };
  const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  function reply(action, response) { const gate = api.defer.get(action); if (!gate) return response; api.defer.delete(action); return new Promise(resolve => { gate.release = () => resolve(response); }); }
  function finish(status, content = api.answer) {
    const pending = api.pending; if (!pending) return;
    const saved = api.threads.get(pending.id); saved.messages.push({ role: 'assistant', content, model: saved.model, status, request_id: pending.requestId }); saved.version++; saved.active_request = null; saved.updated_at = '2026-11-28T14:00:00Z';
    return saved;
  }
  api.delta = text => { api.pending.text += text; api.pending.emit('delta', { text }); };
  api.complete = () => { const saved = finish('completed', api.pending.text || api.answer); api.pending.emit('done', { thread: clone(saved), request_id: api.pending.requestId }); api.pending.controller.close(); api.pending = null; };
  api.fail = () => { const saved = finish('failed', api.pending.text); api.pending.emit('error', { code: 'PROVIDER_ERROR', message: 'The provider could not complete this response.', retryable: true, request_id: api.pending.requestId, thread: clone(saved) }); api.pending.controller.close(); api.pending = null; };
  api.fetch = async (input, options = {}) => {
    const url = new URL(input, 'https://www.moleculedept.com'), body = options.body ? JSON.parse(options.body) : null, action = url.searchParams.get('studio');
    api.calls.push({ action, body, method: options.method || 'GET', headers: new Headers(options.headers || {}), signal: options.signal });
    if (!action) {
      if (body?.action === 'logout') { api.session = { authenticated: false }; return json(200, api.session); }
      return json(200, api.session);
    }
    if (api.session.role !== 'ADMIN' || api.session.impersonating) return json(403, { error: 'ADMIN required.' });
    if (body) assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'), 'csrf-fixture');
    if (action === 'status') return reply('status', json(200, { configured: api.configured, connected: api.connected, error: null, limits: { title: 120, context: 12000, message: 16000, assistant: 64000 } }));
    if (action === 'models') return reply('models', json(200, { models, updated_at: '2026-11-28T12:00:00Z' }));
    if (action === 'threads') return reply('threads', json(200, { threads: [...api.threads.values()].map(({ messages, ...value }) => value) }));
    if (action === 'thread') { const id = url.searchParams.get('id'); return reply('thread:' + id, api.threads.has(id) ? json(200, { thread: clone(api.threads.get(id)) }) : json(404, { error: 'Conversation not found.' })); }
    if(action==='thread_branch'){ const parent=api.threads.get(body.thread_id); const child=thread(two,'Branch · '+parent.title,{messages:clone(parent.messages.slice(0,body.index+1)),branch_info:{id:parent.id,title:parent.title,count:body.index+1,mode:body.mode}}); api.threads.set(two,child); return json(200,{thread:child}); }
    if (action === 'thread_save') {
      let saved = body.thread_id && api.threads.get(body.thread_id);
      if (saved && saved.version !== body.version) return json(409, { error: 'This conversation changed. Reload it before saving.' });
      if (!saved) { const id = `33333333-3333-4333-8333-${String(++api.clock).padStart(12, '0')}`; saved = thread(id, 'New conversation', { model: '', version: 0 }); api.threads.set(id, saved); }
      const fields = body.thread_id && Object.keys(body).length === 3 ? ['title'] : ['title', 'focus', 'model', 'context'];
      for (const key of fields) { assert.ok(Object.hasOwn(body, key), key + ' is sent'); saved[key] = body[key]; }
      saved.version++; return json(200, { thread: clone(saved) });
    }
    if (action === 'thread_delete') { const saved = api.threads.get(body.thread_id); if (saved.version !== body.version) return json(409, { error: 'Conversation changed.' }); api.threads.delete(body.thread_id); return reply('thread_delete', json(200, { deleted: true })); }
    if (action === 'chat') {
      const saved = api.threads.get(body.thread_id); assert.equal(body.version, saved.version);
      saved.messages.push({ role: 'user', content: body.message, request_id: body.request_id, status: 'completed' }); saved.version++; saved.active_request = body.request_id;
      const encoder = new TextEncoder();
      const stream = new ReadableStream({ start(controller) {
        const emit = (event, data) => { const encoded = encoder.encode('event: ' + event + '\r\ndata: ' + JSON.stringify(data) + '\r\n\r\n'); controller.enqueue(encoded.slice(0, 7)); controller.enqueue(encoded.slice(7)); };
        api.pending = { controller, emit, id: saved.id, requestId: body.request_id, text: '' };
        emit('start', { thread_id: saved.id, request_id: body.request_id, version: saved.version });
        options.signal?.addEventListener('abort', () => { if (api.pending?.requestId !== body.request_id) return; const stop = () => { finish('stopped', api.pending.text); api.pending = null; }; if (api.stopDelay) setTimeout(stop, api.stopDelay); else stop(); controller.error(new DOMException('Aborted', 'AbortError')); });
        if (api.mode === 'complete') { emit('delta', { text: api.answer }); api.pending.text = api.answer; api.complete(); }
        if (api.mode === 'error') api.fail();
      } });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    return json(400, { error: 'Unexpected fixture action.' });
  };
  return api;
}
async function harness(t, api = fixture()) {
  const errors = [], virtualConsole = new VirtualConsole(); virtualConsole.on('jsdomError', error => { if (!error.message.includes('navigation')) errors.push(error); });
  const dom = new JSDOM(html, { url: 'https://www.moleculedept.com/admin-studio.html', runScripts: 'outside-only', virtualConsole }); const { window } = dom;
  window.Headers = Headers; window.TextDecoder = TextDecoder; window.AbortController = AbortController; window.fetch = api.fetch;
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; };
  Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(value) { api.copied.push(value); } } });
  window.URL.createObjectURL = blob => { api.exports.push(blob); return 'blob:fixture'; }; window.URL.revokeObjectURL = () => {};
  window.eval(sources[0]); await window.PureAdminAuth.ready(); window.eval(sources[1]); window.document.dispatchEvent(new window.Event('DOMContentLoaded')); window.eval(sources[2]); await settle();
  t.after(() => { assert.deepEqual(errors, []); window.close(); });
  const doc = window.document, $ = id => doc.getElementById('st-' + id);
  const openModels = () => $('model-open').click();
  return { window, doc, $, api, openModels, auth: window.PureAdminAuth, async select(id) { doc.querySelector(`[data-thread-id="${id}"]`).click(); await settle(); }, async submit(text) { $('input').value = text; $('input').dispatchEvent(new window.Event('input')); $('composer').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); }, async choose(id) { openModels(); doc.querySelector(`[data-model="${id}"]`).click(); await settle(); }, async option(label) { $('rail-settings').click(); [...$('dialog-content').querySelectorAll('button')].find(b=>b.textContent==='Conversation tools').click(); [...$('dialog-content').querySelectorAll('button')].find(button => button.textContent === label).click(); await settle(); } };
}
const calls = (api, action) => api.calls.filter(call => call.action === action);
const submit = (h, form) => form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));

test('Studio is gated before requests for true TEAM and delegated TEAM even with a malicious workspace grant', async t => {
  for (const impersonating of [null, { account_id: one, username: team.username, admin_username: owner.username }]) {
    const api = fixture(); api.session = { ...team, impersonating };
    const h = await harness(t, api);
    assert.equal(h.$('app').hidden, true); assert.equal(h.auth.canAccess('studio'), false);
    assert.equal(h.doc.querySelector('[data-admin-workspace=studio]').hidden, true);
    assert.equal(api.calls.filter(call => call.action).length, 0);
    assert.equal(h.doc.querySelector('.ap-account-manage').hidden, true);
  }
});

test('missing provider setup honestly disables generation while models, saved threads and work context remain usable', async t => {
  const api = fixture(); api.configured = false; api.connected = false;
  const h = await harness(t, api);
  assert.equal(h.$('app').hidden, false); assert.match(h.$('connection-detail').textContent, /Venice AI is not connected/);
  await h.choose(models[3].id);
  await h.option('Customize conversation'); const form = h.$('dialog-content').querySelector('form'); form.elements.focus.value = 'suppliers'; form.elements.context.value = 'Compare lead times and payment terms.'; submit(h, form); await settle();
  await h.submit('Prepare this draft.');
  assert.equal(calls(api, 'chat').length, 0); assert.equal(h.$('send').disabled, true);
  assert.equal([...api.threads.values()][0].context, 'Compare lead times and payment terms.');
  assert.equal(h.$('context-open'), null); await h.option('Customize conversation'); assert.equal(h.$('dialog-content').querySelector('select[name=focus]').value, 'suppliers'); h.$('dialog-close').click();
  assert.equal(h.doc.querySelector('input[name*=key]'), null);
  assert.equal(h.window.localStorage.length, 0); assert.equal(h.window.sessionStorage.length, 0);
});

test('the compact searchable model picker matches exact IDs while displaying names and capabilities', async t => {
  const h = await harness(t); h.openModels();
  assert.equal(h.doc.querySelectorAll('.st-model-option').length, 4);
  const search = h.$('dialog-content').querySelector('input'); search.value = 'venice-example'; search.dispatchEvent(new h.window.Event('input'));
  assert.equal(h.doc.querySelectorAll('.st-model-option').length, 1);
  const option = h.doc.querySelector('.st-model-option'); assert.doesNotMatch(option.textContent, /token context|Input|1M/); assert.match(option.textContent, /Audio/);
  assert.equal(option.dataset.model, models[3].id); assert.equal(option.querySelector('.st-model-id'), null); assert.equal(option.querySelector('.st-model-meta'), null);
  option.click(); await settle(); assert.equal(h.$('model-label').textContent, models[3].name);
  const saved = calls(h.api, 'thread_save')[0].body; assert.equal(saved.model, models[3].id); assert.equal(saved.thread_id, null); assert.equal(saved.version, null);
});

test('saved conversation CRUD uses stable IDs and optimistic versions, and search narrows the history', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Supplier comparison', { focus: 'suppliers' })); api.threads.set(two, thread(two, 'Shipment planning', { focus: 'logistics' }));
  const h = await harness(t, api); h.$('history-search').value = 'supplier'; h.$('history-search').dispatchEvent(new h.window.Event('input')); assert.equal(h.doc.querySelectorAll('#st-thread-list .st-thread-row').length, 1);
  await h.select(one); await h.option('Rename conversation'); const form = h.$('dialog-content').querySelector('form'); form.elements.title.value = 'Supplier lead times'; submit(h, form); await settle();
  assert.equal(h.$('thread-title').textContent, 'Supplier lead times'); assert.equal(calls(api, 'thread_save').at(-1).body.version, 1);
  await h.option('Delete conversation'); [...h.$('dialog-content').querySelectorAll('button')].find(button => button.textContent === 'Delete conversation').click(); await settle();
  assert.equal(api.threads.has(one), false); assert.equal(calls(api, 'thread_delete')[0].body.version, 2);
  h.$('new').click(); await settle(); assert.equal(h.$('thread-title').textContent, 'New conversation'); assert.equal(api.threads.size, 2);
});

test('version conflicts preserve context edits and offer an explicit reload without overwriting newer work', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Plan')); const h = await harness(t, api); await h.select(one);
  await h.option('Customize conversation'); const form = h.$('dialog-content').querySelector('form'); form.elements.context.value = 'My unsaved context'; api.threads.get(one).version = 7; api.threads.get(one).context = 'Changed elsewhere'; submit(h, form); await settle();
  assert.match(h.$('dialog-content').textContent, /conversation changed/); assert.equal(form.elements.context.value, 'My unsaved context'); assert.equal(api.threads.get(one).context, 'Changed elsewhere');
  h.$('dialog-content').querySelector('[data-reload]').click(); await settle(); await h.option('Customize conversation'); assert.equal(h.$('dialog-content').querySelector('textarea').value, 'Changed elsewhere');
});

test('late conversation and history responses cannot overwrite a newer selection or repopulate after logout', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'First private thread')); api.threads.set(two, thread(two, 'Second private thread'));
  const h = await harness(t, api), gate = {}; api.defer.set('thread:' + one, gate);
  h.doc.querySelector(`[data-thread-id="${one}"]`).click(); await settle(); await h.select(two); gate.release(); await settle(); assert.equal(h.$('thread-title').textContent, 'Second private thread');
  const late = {}; api.defer.set('threads', late); h.$('connect-retry').click(); await settle(); await h.auth.logout(); late.release(); await settle();
  assert.equal(h.$('app').hidden, true); assert.doesNotMatch(h.$('thread-list').textContent, /private thread/); assert.equal(h.$('messages').textContent, '');
});

test('streaming accepts fragmented SSE, renders readable Markdown, and never interprets raw HTML or unsafe links', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Draft')); api.mode = 'hold'; const h = await harness(t, api); await h.select(one);
  await h.submit('Draft the plan.'); assert.equal(h.$('stop').hidden, false); assert.equal(calls(api, 'chat').length, 1);
  const priorUserNode = h.$('messages').querySelector('.is-user');
  api.delta('# Plan\n\n**Clear** next steps 🪷\n\n- Check timing\n- Confirm quantities\n\n| Step | Owner |\n| --- | --- |\n| Review | Team |\n\n```js\nconst value = "<script>";\n```\n\n<script>window.xss=1</script> <img src=x onerror=alert(1)>\n\n[Unsafe](javascript:alert) [Safe](https://example.test/plan)'); await new Promise(resolve => setTimeout(resolve, 90)); await settle();
  assert.equal(h.$('messages').querySelector('.is-user'), priorUserNode, 'stream updates leave previous message DOM intact');
  assert.ok(h.$('messages').querySelector('strong')); assert.ok(h.$('messages').querySelector('table')); assert.ok(h.$('messages').querySelector('pre code'));
  assert.equal(h.$('messages').querySelector('script,img,iframe'), null); assert.equal(h.$('messages').querySelector('a[href^="javascript"]'), null); assert.equal(h.window.xss, undefined);
  const link = h.$('messages').querySelector('a'); assert.equal(link.rel, 'noopener noreferrer'); assert.equal(link.referrerPolicy, 'no-referrer');
  api.complete(); await settle(); assert.equal(h.$('stop').hidden, true); assert.match(h.$('stream-status').textContent, /Response saved/);
  h.$('messages').querySelector('.is-assistant .st-message-copy').click(); await settle(); assert.match(api.copied[0], /Clear/);
});

test('provider errors retain the saved conversation and Retry starts a fresh request only on an explicit click', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Error test')); api.mode = 'error'; const h = await harness(t, api); await h.select(one); await h.submit('Compare options.');
  assert.equal(calls(api, 'chat').length, 1); const previous = calls(api, 'chat')[0].body.request_id;
  assert.ok(h.doc.querySelector('.st-message-retry')); api.mode = 'complete'; h.doc.querySelector('.st-message-retry').click(); await settle();
  assert.equal(calls(api, 'chat').length, 2); assert.notEqual(calls(api, 'chat')[1].body.request_id, previous); assert.match(h.$('messages').textContent, /practical next step/);
});

test('Stop aborts the request, reconciles saved partial output and leaves the thread ready for an explicit retry', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Stop test')); api.mode = 'hold'; const h = await harness(t, api); await h.select(one); await h.submit('Write a long answer.'); api.delta('Partial response'); await settle(); h.$('stop').click(); await settle();
  assert.equal(calls(api, 'chat')[0].signal.aborted, true); assert.equal(api.threads.get(one).messages.at(-1).status, 'stopped'); assert.match(h.$('messages').textContent, /Partial response/); assert.match(h.$('stream-status').textContent, /Response stopped/); assert.ok(h.doc.querySelector('.st-message-retry'));
});

test('identity changes clear private messages, draft inputs and open dialogs and abort active generation', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Private owner history')); api.mode = 'hold'; const h = await harness(t, api); await h.select(one); await h.submit('Private question'); api.delta('Private answer'); await settle();
  api.session = { ...team, impersonating: { account_id: one, username: team.username, admin_username: owner.username } }; await h.auth.refresh(); await settle();
  assert.equal(calls(api, 'chat')[0].signal.aborted, true); assert.equal(h.$('app').hidden, true); assert.equal(h.$('input').value, ''); assert.equal(h.$('messages').textContent, ''); assert.doesNotMatch(h.$('thread-list').textContent, /Private/); assert.equal(h.$('dialog').open, false);
});

test('keyboard input supports multiline and composition, and Enter sends exactly once', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Keyboard test')); const h = await harness(t, api); await h.select(one); h.$('input').value = 'A composed question'; h.$('input').dispatchEvent(new h.window.Event('input'));
  for (const props of [{ shiftKey: true }, { isComposing: true }]) h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...props }));
  await settle(); assert.equal(calls(api, 'chat').length, 0);
  h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await settle(); assert.equal(calls(api, 'chat').length, 1); assert.equal(h.$('input').value, '');
});

test('copy/export includes the thread context and messages without storing private histories in browser storage', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Export plan', { context: 'Useful background', messages: [{ role: 'user', content: 'A question' }, { role: 'assistant', content: 'An answer', status: 'completed' }] })); const h = await harness(t, api); await h.select(one);
  await h.option('Copy conversation'); assert.match(api.copied[0], /Useful background/); assert.match(api.copied[0], /## You\n\nA question/); h.$('dialog-close').click();
  await h.option('Export Markdown'); assert.equal(api.exports.length, 1); assert.equal(api.exports[0].type, 'text/markdown;charset=utf-8');
  assert.equal(h.window.sessionStorage.length, 0); assert.equal(h.window.localStorage.length, 0);
});

test('New chat supersedes a delayed thread load without leaving the composer permanently disabled', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Delayed thread')); const h = await harness(t, api), gate = {}; api.defer.set('thread:' + one, gate);
  h.doc.querySelector(`[data-thread-id="${one}"]`).click(); await settle(); assert.equal(h.$('input').disabled, true);
  h.$('new').click(); await settle(); gate.release(); await settle();
  assert.equal(h.$('input').disabled, false); assert.equal(h.$('model-open').disabled, false); assert.equal(h.$('thread-title').textContent, 'New conversation');
  assert.equal(calls(api, 'thread_save').length, 1);
});

test('an already open model picker refreshes when the initial catalogue request completes', async t => {
  const api = fixture(), gate = {}; api.defer.set('models', gate); const h = await harness(t, api); h.openModels(); assert.equal(h.doc.querySelectorAll('.st-model-option').length, 0);
  gate.release(); await settle(); assert.equal(h.doc.querySelectorAll('.st-model-option').length, models.length);
});

test('a complete saved thread event above 300 KB is accepted within the bounded 1 MiB frame allowance', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Large saved history', { messages: Array.from({ length: 8 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: '\\"'.repeat(10000), status: 'completed' })) }));
  const h = await harness(t, api); await h.select(one); await h.submit('Continue the plan.');
  assert.ok(JSON.stringify({ thread: api.threads.get(one) }).length > 300000); assert.equal(h.$('stop').hidden, true); assert.equal(h.$('notice').hidden, true); assert.match(h.$('stream-status').textContent, /Response saved/);
});

test('malformed streaming frames abort the provider request before reconciling the saved partial result', async t => {
  const api = fixture(); api.mode = 'hold'; api.threads.set(one, thread(one, 'Malformed stream')); const h = await harness(t, api); await h.select(one); await h.submit('Plan the next step.');
  api.pending.controller.enqueue(new TextEncoder().encode('event: delta\ndata: {broken-json}\n\n')); await settle();
  assert.equal(calls(api, 'chat')[0].signal.aborted, true); assert.equal(api.threads.get(one).messages.at(-1).status, 'stopped'); assert.equal(h.$('stop').hidden, true); assert.equal(calls(api, 'chat').length, 1);
});

test('Stop retries reconciliation once when the first read races the server abort cleanup', async t => {
  const api = fixture(); api.mode = 'hold'; api.stopDelay = 80; api.threads.set(one, thread(one, 'Stop timing')); const h = await harness(t, api); await h.select(one); await h.submit('Start this response.'); api.delta('Saved partial output'); h.$('stop').click();
  await new Promise(resolve => setTimeout(resolve, 360)); await settle();
  assert.match(h.$('stream-status').textContent, /Response stopped/); assert.match(h.$('messages').textContent, /Saved partial output/); assert.equal(api.threads.get(one).active_request, null); assert.equal(calls(api, 'chat').length, 1);
});

test('closing a pending delete dialog does not leave the deleted conversation in the workspace', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Delete this thread')); const h = await harness(t, api); await h.select(one); await h.option('Delete conversation'); const gate = {}; api.defer.set('thread_delete', gate);
  [...h.$('dialog-content').querySelectorAll('button')].find(button => button.textContent === 'Delete conversation').click(); await settle(); h.$('dialog-close').click(); gate.release(); await settle();
  assert.equal(h.$('dialog').open, false); assert.equal(h.$('thread-title').textContent, 'New conversation'); assert.equal(h.doc.querySelector(`[data-thread-id="${one}"]`), null); assert.equal(h.$('input').disabled, false);
});

test('a delayed clipboard failure after logout cannot reopen a dialog containing the previous account history', async t => {
  const api = fixture(); api.threads.set(one, thread(one, 'Private copied title')); const h = await harness(t, api); await h.select(one); let reject;
  h.window.navigator.clipboard.writeText = () => new Promise((resolve, failure) => { reject = failure; });
  await h.option('Copy conversation'); await h.auth.logout(); reject(new Error('Clipboard unavailable')); await settle();
  assert.equal(h.$('dialog').open, false); assert.equal(h.$('dialog-content').textContent, ''); assert.equal(h.$('app').hidden, true);
});

test('inline title commits once on Enter or blur, Escape cancels; branch opens the prefix and links back',async t=>{
 const api=fixture(); api.threads.set(one,thread(one,'Setup',{messages:[{role:'user',content:'first'},{role:'assistant',content:'one',model:'private-model',created_at:'2026-11-28T12:00:00Z'},{role:'user',content:'later'}]})); const h=await harness(t,api); await h.select(one);
 const input=h.$('inline-title'); for(const [key,title] of [['Enter','Renamed'],['blur','Updated'],['Escape','Discard']]){h.$('thread-title').click(); input.value=title; if(key==='blur') input.blur(); else input.dispatchEvent(new h.window.KeyboardEvent('keydown',{key})); await settle();}
 assert.equal(calls(api,'thread_save').length,2); assert.equal(h.$('thread-title').textContent,'Updated');
 const row=h.doc.querySelector('.is-assistant'); assert.equal(row.querySelector('.st-message-head,.st-message-model'),null); row.querySelector('.st-reply-more').click(); assert.equal(row.querySelector('.st-reply-menu').hidden,false); row.querySelector('.st-branch-trigger').click(); row.querySelector('.st-branch-submenu button').click(); await settle(); assert.equal(h.$('thread-title').textContent,'Branch · Updated'); assert.equal(h.doc.querySelectorAll('.st-message').length,2); assert.equal(calls(api,'chat').length,0); h.doc.querySelector('.st-branch-origin button').click(); await settle(); assert.equal(h.doc.querySelectorAll('.st-message').length,3);
});

test('Settings checks GPU and public candidates only on request without changing selection', async t => {
  const api = fixture(), original = api.fetch, queries = [];
  api.fetch = async (input, options) => {
    const params = new URL(input,'https://www.moleculedept.com').searchParams;
    const action = params.get('studio');
    if (!['gpu_quote','model_discovery'].includes(action)) return original(input,options);
    queries.push(params);
    return Response.json(action === 'gpu_quote' ? {status:'unconfigured'} :
      {status:'checked',candidates:[{id:'org/video',revision:'a'.repeat(40),source:'https://huggingface.co/org/video'}]});
  };
  const h = await harness(t,api);
  const content = h.$('dialog-content');
  const click = name => [...content.querySelectorAll('button')].find(b => b.textContent === name).click();
  h.openModels(); assert.doesNotMatch(content.textContent, /Discover|GPU|Infrastructure/);
  h.$('dialog-close').click(); h.$('rail-settings').click(); click('GPU');
  assert.equal(queries.length,0);
  content.querySelector('[name=minutes]').value = '45';
  click('Check RunPod'); await settle();
  assert.equal(queries[0].get('memory'),'24');
  assert.equal(queries[0].get('minutes'),'45');
  assert.match(content.textContent,/not configured/);
  click('Back to settings'); click('Discover');
  content.querySelector('select').value = 'text-to-video';
  click('Search Hugging Face'); await settle();
  assert.equal(queries[1].get('task'),'text-to-video');
  assert.equal(content.querySelector('a').textContent,'org/video');
  click('Back to settings'); click('GPU');
  assert.equal(content.querySelector('[name=minutes]').value, '45');
  click('Back to settings'); click('Discover');
  assert.equal(content.querySelector('select').value, 'text-to-video');
  assert.equal(queries.length, 2, 'Restoring preferences never sends a request');
  assert.equal(calls(api,'thread_save').length,0);
});
