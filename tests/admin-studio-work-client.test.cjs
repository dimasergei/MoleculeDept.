'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.join(__dirname, '..'), clone = value => JSON.parse(JSON.stringify(value));
const sources = ['admin-auth.js', 'admin-experience.js', 'admin-studio-apps.js', 'admin-studio-voice.js', 'admin-studio-runs.js', 'admin-studio-library.js', 'admin-studio-capabilities.js', 'admin-studio-research.js', 'admin-studio-workflows.js', 'admin-studio-specialists.js', 'admin-studio-price.js', 'admin-studio-routes.js', 'admin-studio-registry.js', 'admin-studio-infrastructure.js', 'admin-studio-data.js', 'admin-studio-mesh.js', 'admin-studio-files.js', 'admin-studio-plugins.js', 'admin-studio-knowledge.js', 'admin-studio-openapi.js', 'admin-studio-workspace.js', 'admin-studio-activity.js', 'admin-studio-confirmation.js', 'admin-studio-auto.js', 'admin-studio.js'].map(name => fs.readFileSync(path.join(root, name), 'utf8'));
const html = fs.readFileSync(path.join(root, 'admin-studio.html'), 'utf8'), tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const id = n => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
const models = [{ id: 'test/free', name: 'Free model', free_eligible: true, cost_kind: 'free', pricing: { prompt: '0', completion: '0' }, context_length: 128000, supported_parameters: ['tools'] }, { id: 'test/paid', name: 'Paid model', free_eligible: false, cost_kind: 'paid', pricing: { prompt: '0.000001', completion: '0.000002' }, context_length: 128000, supported_parameters: ['tools'] }];
const { fixture, defaultModels, voiceCapability, approveConversation } = require('./helpers/admin-studio-work-fixture.cjs');
const chatRouting = { mode: 'fixed_paid', model_id: 'deepseek-v4-1-flash-uncensored', allow_paid: true };
const workRouting = { mode: 'fixed_paid', model_id: 'deepseek-v4-1-flash-uncensored', allow_paid: true };
const { modelCatalog } = require('./helpers/studio-model-catalog-fixture.cjs');
const venice = require('./helpers/studio-venice-fixture.cjs');
async function harness(t, api = fixture(), speech = false) {
  const errors = [], virtualConsole = new VirtualConsole(); virtualConsole.on('jsdomError', error => { if (!/navigation/.test(error.message)) errors.push(error.message); });
  const dom = new JSDOM(html, { url: 'https://www.moleculedept.com/admin-studio.html' + (api.initialHash || ''), runScripts: 'outside-only', virtualConsole }), { window } = dom;
  if (api.reviewPrice) window.localStorage.setItem('pure-studio-price-review-v1', 'on');
  window.Headers = Headers; window.TextDecoder = TextDecoder; window.AbortController = AbortController; window.Blob = Blob; window.fetch = api.fetch; window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; };
  api.recognitions = []; api.spoken = []; api.speechCancelled = 0;
  api.previewUrls = []; api.revokedUrls = []; window.URL.createObjectURL = value => { api.previewUrls.push(value); return 'blob:fixture-image-' + api.previewUrls.length; }; window.URL.revokeObjectURL = value => api.revokedUrls.push(value);
  if (speech) {
    api.voice = voiceCapability;
    window.SpeechRecognition = class { constructor() { api.recognitions.push(this); } start() { this.started = true; this.onstart?.(); } stop() { this.onend?.(); } abort() { this.aborted = true; } };
    window.Audio = class { constructor() { this.paused = true; } play() { this.paused = false; if (this.src?.startsWith('blob:')) api.spoken.push(this); this.onplaying?.(); return Promise.resolve(); } pause() { if (!this.paused) api.speechCancelled++; this.paused = true; } load() {} removeAttribute(name) { delete this[name]; } };
    if (speech === 'native') {
      api.nativeCommands = []; window.PureNativeLifecycle = {};
      api.nativeEvent = (type, values = {}, id = api.captureID) => window.dispatchEvent(new window.CustomEvent('pure-studio-speech', { detail: { id, type, ...values } }));
      // Integration tests choose the explicit send gesture. The voice tests
      // use a deterministic clock to exercise the three-second silence path.
      api.spokenTurn = (utterance, text) => {
        api.nativeEvent('result', { utterance, text, final: true });
        window.document.querySelector('.st-voice-orb[aria-label="Send voice message now"]').click();
      };
      api.playbackEvent = (type, id = api.playbackID) => window.dispatchEvent(new window.CustomEvent('pure-studio-playback', { detail: { id, type } }));
      window.PureNative = { speech: { version: 2, continuous: true, playback: true,
        start(id) { api.captureID = id; api.nativeCommands.push({ type: 'start', id }); api.nativeEvent('start', { echoCancellation: true }); },
        stop(id) { api.nativeCommands.push({ type: 'stop', id }); }, abort(id) { api.nativeCommands.push({ type: 'abort', id }); },
        play(id) { api.playbackID = id; api.spoken.push({ id }); api.playbackEvent('playing'); }, cancelPlayback(id) { api.nativeCommands.push({ type: 'cancelPlayback', id }); api.speechCancelled++; }
      } };
    }
  }
  Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText() {} } });
  for (let i = 0; i < sources.length; i++) { window.eval(sources[i]); if (i === 0) await window.PureAdminAuth.ready(); if (i === 1) window.document.dispatchEvent(new window.Event('DOMContentLoaded')); }
  await settle(); const doc = window.document, $ = key => doc.getElementById('st-' + key);
  t.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); assert.deepEqual(errors, []); });
  const click = text => { const target = [...$('dialog-content').querySelectorAll('button')].find(item => item.textContent === text); assert.ok(target, text); target.click(); };
  const openSidebar = () => { if ($('dialog').open) $('dialog-close').click(); if ($('history').hidden) $('history-open').click(); };
  const settings = async () => { openSidebar(); $('workspace-open').click(); await settle(); assert.equal($('dialog-title').textContent, 'Studio settings'); };
  const openFiles = async () => { openSidebar(); doc.querySelector('#st-workspace-links [data-st-files]').click(); await settle(); assert.equal($('dialog-title').textContent, 'Files'); };
  const openModels = () => $('model-open').click();
  return { api, window, doc, $, click, settings, openFiles, openModels,
    async send(text) { $('input').value = text; $('input').dispatchEvent(new window.Event('input')); $('composer').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); },
    async setupPlugin(id) {
      click('Browse plugins');
      const plugin = window.PureStudioModules.plugins.catalog.find(p => p.id === id);
      const search = doc.querySelector('[aria-label="Search plugins"]');
      search.value = plugin.name; search.dispatchEvent(new window.Event('input'));
      const row = () => doc.querySelector('.st-plugin-directory [data-plugin="' + id + '"]');
      row().querySelector('button').click(); await settle();
      row().querySelector('button').click();
    },
    async panel(tab) {
      await settings();
      if (tab === 'Memory') { click('Memory and context'); await settle(); click('Manage saved memory'); }
      else click({ Projects: 'Projects and instructions', Tasks: 'Scheduled tasks', Plugins: 'Plugins', Computer: 'Computer access' }[tab]);
      await settle();
    },
    async upload(type = 'text/plain') { await openFiles(); const input = $('dialog-content').querySelector('input[type=file]'), file = new window.File(['The supplier lead time is 12 days.'], 'quote.txt', { type }); assert.ok(input, 'saved Files opens its real upload input'); Object.defineProperty(input, 'files', { value: [file], configurable: true }); input.dispatchEvent(new window.Event('change')); await settle(); return file; }
  };
}
const calls = (api, action) => api.calls.filter(call => call.action === action);
const submit = (h, form) => form.dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
function preparationClock(h) {
  const set = h.window.setTimeout.bind(h.window), clear = h.window.clearTimeout.bind(h.window), pending = new Map(); let id = 1000000;
  h.window.setTimeout = (callback, delay, ...args) => {
    if (delay >= 10000 && delay <= 30000) { const key = ++id; pending.set(key, () => callback(...args)); return key; }
    return set(callback, delay, ...args);
  };
  h.window.clearTimeout = key => { if (!pending.delete(key)) clear(key); };
  return { pending, expire() { const callbacks = [...pending.values()]; pending.clear(); for (const callback of callbacks) callback(); } };
}

test('Work starts with the same default model and no unconfigured connections', async t => {
  const h = await harness(t); assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored'); await h.send('Plan this task.');
  const body = calls(h.api, 'run_start')[0].body; assert.deepEqual(body.routing, chatRouting); assert.equal(body.mode, 'work'); assert.deepEqual(body.enabled_connection_ids, []);
  assert.match(h.$('messages').textContent, /A useful result/); await new Promise(resolve => setTimeout(resolve, 85)); assert.equal(h.$('run').querySelector('.st-run-route'), null); assert.doesNotMatch(h.$('run').textContent, /Selected by you|Eligible for this task|GPT-6\.2 Astra.*paid/); assert.equal(calls(h.api, 'chat').length, 0);
});
test('Work stays on for explicit model choices and new conversations without a mode switch', async t => {
  const h = await harness(t);
  assert.equal(h.doc.querySelector('[data-mode], #st-mode'), null);
  h.openModels(); h.doc.querySelector('[data-model="test/free"]').click(); await settle();
  await h.send('Use my explicit model.');
  assert.deepEqual(calls(h.api, 'run_start').at(-1).body.routing, { mode: 'fixed_free', model_id: 'test/free' });
  h.openModels(); catalogOption(h, { id: workRouting.model_id }).click(); await settle();
  await h.send('Now work with this other model.'); assert.deepEqual(calls(h.api, 'run_start').at(-1).body.routing, workRouting);
  h.$('new').click(); await settle(); await h.send('Start again.');
  assert.deepEqual(calls(h.api, 'run_start').at(-1).body.routing, chatRouting);
  assert.deepEqual(calls(h.api, 'run_start').map(row => row.body.mode), ['work', 'work', 'work']);
});
test('model catalogue failures expose a refresh action that recovers the same requested default', async t => {
  const api = fixture(), fetch = api.fetch; let failModels = true;
  api.fetch = async (input, options) => {
    if (failModels && new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'models') return new Response(JSON.stringify({ error: 'Temporary model catalogue outage.' }), { status: 503 });
    return fetch(input, options);
  };
  const h = await harness(t, api); await h.send('Keep the draft during the outage.');
  assert.equal(calls(api, 'run_start').length, 0); assert.match(h.$('input-help').textContent, /Models could not load/);
  h.openModels(); failModels = false; h.click('Refresh'); await settle();
  assert.ok(h.doc.querySelector('[data-model="deepseek-v4-1-flash-uncensored"]')); assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
  h.$('dialog-close').click(); assert.equal(h.$('input').value, 'Keep the draft during the outage.');
  await h.send(h.$('input').value); assert.deepEqual(calls(api, 'run_start').at(-1).body.routing, chatRouting);
});
test('Think harder uses the actual public catalog capabilities and the toggle changes the actual Work request', async t => {
  const api = fixture(), capable = venice.model({ ...models[0], supported_parameters: ['tools', 'reasoning'] });
  capable.model_spec.capabilities.reasoningEffortOptions = ['low', 'high'];
  const medium = venice.model({ ...models[0], id: 'test/medium', name: 'Medium effort only', supported_parameters: ['tools', 'reasoning'] });
  medium.model_spec.capabilities.reasoningEffortOptions = ['low', 'medium'];
  api.models = (await modelCatalog({ veniceModels: [capable, medium, venice.model({ ...models[0], id: 'test/plain', name: 'Reasoning name without effort options', supported_parameters: ['tools', 'reasoning'] })] })).body.models;
  api.models.push(...clone(defaultModels));
  const h = await harness(t, api), harder = h.$('think-harder');
  assert.equal(harder.hidden, true, 'a model without advertised effort settings must not promise support');
  await h.send('Use the default route.'); assert.equal(Object.hasOwn(calls(api, 'run_start').at(-1).body.routing, 'reasoning_effort'), false);

  const select = async id => { h.openModels(); h.doc.querySelector('[data-model="' + id + '"]').click(); await settle(); };
  await select('test/free'); assert.equal(harder.hidden, false); assert.equal(harder.getAttribute('aria-checked'), 'false');
  await h.send('Use the selected model normally.'); assert.equal(Object.hasOwn(calls(api, 'run_start').at(-1).body.routing, 'reasoning_effort'), false);
  const beforeToggle = calls(api, 'run_start').length; h.$('add-open').click(); harder.click();
  assert.equal(harder.getAttribute('aria-checked'), 'true'); assert.equal(h.$('add-open').getAttribute('aria-expanded'), 'false'); assert.equal(calls(api, 'run_start').length, beforeToggle);
  await h.send('Analyze this with extra reasoning.');
  assert.equal(calls(api, 'run_start').at(-1).body.mode, 'work'); assert.deepEqual(calls(api, 'run_start').at(-1).body.routing, { mode: 'fixed_free', model_id: 'test/free', reasoning_effort: 'high' });
  h.$('add-open').click(); harder.click(); await h.send('Use ordinary effort again.'); assert.equal(Object.hasOwn(calls(api, 'run_start').at(-1).body.routing, 'reasoning_effort'), false);
  h.$('add-open').click(); harder.click(); await select('test/plain'); assert.equal(harder.hidden, true); assert.equal(harder.getAttribute('aria-checked'), 'false');
  await select('test/medium'); assert.equal(harder.hidden, false, 'a model exposes its own supported levels without requiring a high option');
  await select('test/free'); assert.equal(harder.hidden, false); assert.equal(harder.getAttribute('aria-checked'), 'false', 'unsupported selection clears the prior override');
});

test('one tap opens models and Auto, with setup and tooling only in Settings', async t => {
  const h = await harness(t);
  h.$('model-open').click();
  assert.equal(h.$('dialog').open, true); assert.equal(h.$('dialog-title').textContent, 'Models');
  assert.equal(h.$('model-popover'), null);
  assert.doesNotMatch(h.$('dialog-content').textContent,/Infrastructure|Discover|GPU|API keys|Choose workers|Think harder/);
  assert.deepEqual(Array.from(h.doc.querySelector('[aria-label="Filter models"]').options, option => option.textContent), ['All', 'OpenAI', 'Venice', 'Free', 'Local']);
  for (const row of h.doc.querySelectorAll('.st-model-option')) {
    assert.equal(row.children.length, 2); assert.ok(row.querySelector('strong'));
    assert.ok(row.querySelector('.st-model-capabilities')); assert.equal(row.textContent.includes(row.dataset.model), false);
    assert.doesNotMatch(row.textContent, /credits|\/ 1M|token context/);
  }
  await h.settings();
  for (const text of ['Compute and RunPod', 'Connect model providers', 'Choose workers']) {
    assert.ok([...h.$('dialog-content').querySelectorAll('button')].some(b => b.textContent === text), text);
  }
  assert.equal(calls(h.api, 'run_start').length, 0); assert.equal(calls(h.api, 'thread_save').length, 0);
});

test('a stepped reasoning gesture pulses each changed detent and transmits the exact supported Work level', async t => {
  const api = fixture(), raw = venice.model({ ...models[1], id: 'deepseek-v4-1-flash-uncensored', name: 'DeepSeek V4.1 Flash Uncensored', supported_parameters: ['tools', 'reasoning'] });
  raw.model_spec.capabilities.reasoningEffortOptions = ['max', 'none', 'high', 'low'];
  api.models = (await modelCatalog({ veniceModels: [raw] })).body.models;
  const h = await harness(t, api), feedback = [];
  h.window.PureNative = { haptic: kind => feedback.push(kind) };
  h.openModels(); catalogOption(h, { id: workRouting.model_id }).click(); await settle(); h.$('add-open').click(); h.$('think-harder').click(); feedback.length = 0;
  assert.equal(h.$('model-label').hidden, false); assert.equal(h.$('model-gauge').hasAttribute('hidden'), false, 'the SVG gauge must remove the actual hidden attribute');
  await h.settings(); const slider = h.$('reasoning-slider');
  assert.equal(h.$('reasoning-control').hidden, false); assert.equal(slider.max, '3');
  assert.equal(h.$('reasoning-stops').dataset.levels, 'none,low,high,max'); assert.equal(slider.value, '2');
  slider.dispatchEvent(new h.window.Event('pointerdown'));
  slider.value = '1'; slider.dispatchEvent(new h.window.Event('input'));
  assert.deepEqual(feedback, ['selection'], 'crossing a level pulses immediately before release');
  slider.dispatchEvent(new h.window.Event('input'));
  assert.deepEqual(feedback, ['selection'], 'repeated input at the same level does not pulse again');
  slider.value = '3'; slider.dispatchEvent(new h.window.Event('input'));
  assert.equal(slider.getAttribute('aria-valuetext'), 'Maximum'); assert.equal(h.$('reasoning-output').textContent, 'Maximum');
  assert.equal(h.$('model-gauge').style.getPropertyValue('--st-gauge-angle'), '120deg');
  assert.deepEqual(feedback, ['selection', 'selection']);
  slider.dispatchEvent(new h.window.Event('change')); assert.deepEqual(feedback, ['selection', 'selection'], 'release does not duplicate the final detent');
  assert.equal(calls(api, 'run_start').length, 0);
  const enter = new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); slider.dispatchEvent(enter); assert.equal(enter.defaultPrevented, true);
  h.$('dialog-close').click();
  assert.equal(h.$('dialog').open, false); assert.equal(h.$('reasoning-control').parentElement, h.$('reasoning-home'));
  await h.send('Compare these records with maximum reasoning.');
  assert.deepEqual(calls(api, 'run_start').at(-1).body.routing, { ...workRouting, reasoning_effort: 'max' });
  assert.equal(calls(api, 'run_start').at(-1).body.mode, 'work');
});

test('Venice prioritizes the requested uncensored work models using their capabilities', async t => {
  const api = fixture(), base = { ...models[1], optimized_for_code: true, supported_parameters: ['tools', 'reasoning'], architecture: { input_modalities: ['text', 'image'] } };
  api.models = [
    { ...base, id: 'ordinary-vision', name: 'A general model' },
    { ...base, id: 'abliteration-abliterated-model-large-flash', name: 'Abliterated Large Flash' },
    { ...base, id: 'deepseek-v4-1-flash-uncensored', name: 'DeepSeek V4.1 Flash Uncensored' },
    { ...base, id: 'uncensored-chat', name: 'Uncensored Chat', supported_parameters: [] },
    { ...base, id: 'deepseek-v4-1-flash-1017-uncensored', name: 'DeepSeek V4.1 Flash 1017 Uncensored' }
  ];
  const h = await harness(t, api); h.openModels();
  const choices = () => [...h.doc.querySelectorAll('.st-model-option')].map(row => row.dataset.model);
  assert.deepEqual(choices().slice(0, 3), ['deepseek-v4-1-flash-uncensored', 'deepseek-v4-1-flash-1017-uncensored', 'abliteration-abliterated-model-large-flash']);
  const search = h.doc.querySelector('[aria-label="Search models"]'); search.value = '1017'; search.dispatchEvent(new h.window.Event('input'));
  assert.deepEqual(choices(), ['deepseek-v4-1-flash-1017-uncensored']);
});

test('an explicit Work selection wins over a late saved Chat run response', async t => {
  const api = fixture(), h = await harness(t, api); await h.send('Saved Chat task.'); const threadId = api.runs[0].thread_id; api.runs[0].mode = 'chat';
  h.$('new').click(); await settle(); api.holdRunsList = true; h.doc.querySelector('[data-thread-id="' + threadId + '"]').click(); await settle();
  assert.ok(api.releaseRunsList); assert.equal(h.doc.querySelector('[data-mode]'), null);
  api.releaseRunsList(); await settle(); assert.equal(h.doc.querySelector('[data-mode]'), null);
  await h.send('Run the requested Work task.'); assert.equal(calls(api, 'run_start').at(-1).body.mode, 'work');
});
for (const phase of ['preparing', 'active']) test('old saved activity cannot replace a newer Work run while it is ' + phase, async t => {
  const api = fixture(), fetch = api.fetch; let holdSettings = false, releaseSettings;
  api.fetch = async (input, options) => { const response = await fetch(input, options); if (holdSettings && new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'settings') return new Promise(resolve => { releaseSettings = () => resolve(response); }); return response; };
  const h = await harness(t, api); await h.send('Earlier Chat task.'); const previous = api.runs[0];
  h.$('new').click(); await settle(); api.holdRunsList = true; h.doc.querySelector('[data-thread-id="' + previous.thread_id + '"]').click(); await settle(); assert.ok(api.releaseRunsList);
  api.mode = 'hold'; holdSettings = phase === 'preparing'; await h.send('Continue with a new live Work task.');
  if (phase === 'preparing') { assert.ok(releaseSettings); assert.equal(calls(api, 'run_start').length, 1); api.holdRunRead = true; }
  api.releaseRunsList(); await settle();
  if (phase === 'preparing') { assert.equal(api.releaseRunRead, undefined); releaseSettings(); await settle(); }
  const active = api.runs.at(-1), request = calls(api, 'run_start').at(-1); assert.notEqual(active.id, previous.id); assert.equal(active.mode, 'work');
  assert.equal(request.signal.aborted, false); assert.equal(h.$('stop').hidden, false); assert.equal(h.$('send').hidden, true); assert.equal(h.doc.querySelector('[data-mode]'), null);
  api.delta(active, 'Fresh progress from the current Work task.'); await settle(); assert.match(h.$('messages').textContent, /Fresh progress from the current Work task/);
  h.$('stop').click(); await settle(); assert.equal(calls(api, 'run_cancel')[0].body.run_id, active.id); assert.equal(active.status, 'cancelled');
});
test('Work waits for fresh connection settings and an older initial load cannot overwrite them', async t => {
  const api = fixture(), fetch = api.fetch, pendingSettings = []; api.connections.push({ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' });
  api.fetch = async (input, options) => { const response = await fetch(input, options); if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'settings') return new Promise(resolve => pendingSettings.push(() => resolve(response))); return response; };
  const h = await harness(t, api); assert.equal(pendingSettings.length, 1);
  api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 }; await h.send('Verify the connected repository.');
  assert.equal(pendingSettings.length, 2); assert.equal(calls(api, 'run_start').length, 0); assert.equal(h.$('input').value, 'Verify the connected repository.');
  pendingSettings[1](); await settle(); assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, [id(81)]);
  pendingSettings[0](); await settle(); await h.panel('Plugins'); assert.equal(h.$('dialog-content').querySelector('input[type=checkbox]').checked, true);
});
for (const phase of ['headers', 'body']) test('a stalled follow-up Work preflight ' + phase + ' times out without losing its draft or submitting twice', async t => {
  const api = fixture(), fetch = api.fetch; let hold = false, release, signal;
  api.fetch = async (input, options) => {
    const response = await fetch(input, options);
    if (!hold || new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'connections') return response;
    signal = options.signal;
    if (phase === 'headers') return new Promise(resolve => { release = () => resolve(response); });
    return { ok: true, status: 200, json: () => new Promise(resolve => { release = async () => resolve(await response.json()); }) };
  };
  const h = await harness(t, api); await h.send('Complete the first task.');
  assert.equal(api.runs[0].status, 'completed'); const clock = preparationClock(h); hold = true;
  await h.send('Keep this follow-up exactly as written.');
  assert.equal(h.$('save-status').textContent, 'Saving…'); assert.equal(h.$('input').disabled, true); assert.equal(calls(api, 'run_start').length, 1);
  assert.equal(clock.pending.size, 1); clock.expire(); await settle();
  assert.equal(signal.aborted, true); assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('input').value, 'Keep this follow-up exactly as written.');
  assert.equal(h.$('input').disabled, false); assert.equal(h.$('new-top').disabled, false); assert.equal(h.$('model-open').disabled, false); assert.equal(h.$('send').disabled, false);
  assert.match(h.$('notice').textContent, /message was not submitted.*draft is still here/); assert.equal(h.$('stop').hidden, true);
  hold = false; await h.send(h.$('input').value); assert.equal(calls(api, 'run_start').length, 2); assert.equal(api.runs[1].status, 'completed');
  await release(); await settle(); assert.equal(calls(api, 'run_start').length, 2); assert.equal(clock.pending.size, 0);
  assert.equal(api.threads[0].messages.filter(item => item.role === 'user').length, 2);
});
test('Work refreshes connections authorized in another tab and preserves free connected scope', async t => {
  const api = fixture(); api.connections = [{ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' }]; api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 };
  const h = await harness(t, api);
  api.connections.push({ id: id(82), name: 'Vercel', state: 'connected', cost_kind: 'free' }, { id: id(83), name: 'Supabase', state: 'connected', cost_kind: 'free' }, { id: id(84), name: 'Paid service', state: 'connected', cost_kind: 'paid' }, { id: id(85), name: 'Unverified fees', state: 'connected', cost_kind: 'unknown' }, { id: id(86), name: 'Disconnected', state: 'error', cost_kind: 'free' });
  api.settings = { value: { enabled_connection_ids: [81, 82, 83, 84, 85, 86].map(id) }, version: 2 };
  await h.send('Check the three connected services.');
  const body = calls(api, 'run_start')[0].body; assert.equal(body.mode, 'work'); assert.deepEqual(body.routing, chatRouting); assert.deepEqual(body.enabled_connection_ids, [81, 82, 83].map(id));
});
test('Work waits for queued Enable for Work preference saves before preparing its connections', async t => {
  const api = fixture(), fetch = api.fetch, releaseSaves = [];
  api.connections.push({ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' }, { id: id(82), name: 'Vercel', state: 'connected', cost_kind: 'free' }); api.settings = { value: { enabled_connection_ids: [] }, version: 1 };
  api.fetch = (input, options) => new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'settings_save' ? new Promise(resolve => { releaseSaves.push(() => resolve(fetch(input, options))); }) : fetch(input, options);
  const h = await harness(t, api); await h.panel('Plugins'); const use = h.$('dialog-content').querySelector('input[type=checkbox]'); use.checked = true; use.dispatchEvent(new h.window.Event('change')); await settle(); assert.equal(releaseSaves.length, 1);
  h.$('dialog-close').click(); await h.send('Use the account I just enabled.'); assert.equal(calls(api, 'run_start').length, 0);
  await h.panel('Plugins'); const second = h.$('dialog-content').querySelectorAll('input[type=checkbox]')[1]; second.checked = true; second.dispatchEvent(new h.window.Event('change')); h.$('dialog-close').click();
  releaseSaves[0](); await settle(); assert.equal(releaseSaves.length, 2); assert.equal(calls(api, 'run_start').length, 0);
  releaseSaves[1](); await settle(); assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, [id(81), id(82)]);
});
for (const applied of [true, false]) test('a timed-out queued preference write is reconciled when its server effect is ' + (applied ? 'saved' : 'absent'), async t => {
  const api = fixture(), fetch = api.fetch; let writes = 0, releaseFirst;
  api.connections.push({ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' }, { id: id(82), name: 'Vercel', state: 'connected', cost_kind: 'free' });
  api.settings = { value: { enabled_connection_ids: [] }, version: 1 };
  api.fetch = async (input, options) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio'), previous = clone(api.settings), response = await fetch(input, options);
    if (action !== 'settings_save' || ++writes !== 1) return response;
    if (!applied) api.settings = previous;
    return new Promise(resolve => { releaseFirst = () => resolve(response); });
  };
  const h = await harness(t, api); await h.send('Complete the first task.');
  const clock = preparationClock(h); await h.panel('Plugins');
  const toggles = h.$('dialog-content').querySelectorAll('input[type=checkbox]');
  toggles[0].checked = true; toggles[0].dispatchEvent(new h.window.Event('change')); await settle();
  toggles[1].checked = true; toggles[1].dispatchEvent(new h.window.Event('change')); h.$('dialog-close').click();
  await h.send('Use both accounts after their settings are confirmed.'); assert.equal(calls(api, 'run_start').length, 1);
  assert.equal(clock.pending.size, 2); clock.expire(); await settle();
  assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('input').disabled, false); assert.equal(h.$('new-top').disabled, false);
  assert.equal(h.$('input').value, 'Use both accounts after their settings are confirmed.');
  const saves = calls(api, 'settings_save'); assert.equal(saves.length, 2, 'the uncertain first write is not submitted again');
  assert.equal(saves[0].signal.aborted, true); assert.equal(saves[1].body.version, applied ? 2 : 1, 'the next queued edit uses the read-back version');
  assert.deepEqual(api.settings.value.enabled_connection_ids, [id(81), id(82)]);
  await h.send(h.$('input').value); assert.equal(calls(api, 'run_start').length, 2); assert.deepEqual(calls(api, 'run_start')[1].body.enabled_connection_ids, [id(81), id(82)]);
  releaseFirst(); await settle(); assert.equal(calls(api, 'run_start').length, 2); assert.equal(calls(api, 'settings_save').length, 2); assert.equal(clock.pending.size, 0);
});
for (const selectAgain of [false, true]) test('an unresolved Stripe selection survives a queued project edit' + (selectAgain ? ' and its latest same-field choice wins' : ''), async t => {
  const api = fixture(), fetch = api.fetch; let writes = 0, releaseFirst;
  api.projects.push({ id: id(80), name: 'Operations', version: 1 });
  api.connections.push({ id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com', auth_type: 'oauth', state: 'connected', cost_kind: 'free', tool_count: 2 });
  api.settings = { value: { enabled_connection_ids: [id(81)], default_project_id: null }, version: 1 };
  api.fetch = async (input, options) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio'), previous = clone(api.settings), response = await fetch(input, options);
    if (action !== 'settings_save' || ++writes !== 1) return response;
    api.settings = previous; return new Promise(resolve => { releaseFirst = () => resolve(response); });
  };
  const h = await harness(t, api); await h.send('Earlier completed task.');
  const clock = preparationClock(h); await h.panel('Plugins'); const use = h.$('dialog-content').querySelector('[data-stripe-work-selection]');
  use.checked = false; use.dispatchEvent(new h.window.Event('change')); await settle();
  h.click('Projects'); await settle(); h.$('project-select').value = id(80); h.$('project-select').dispatchEvent(new h.window.Event('change'));
  if (selectAgain) { h.click('Plugins'); await settle(); const again=h.$('dialog-content').querySelector('[data-stripe-work-selection]'); again.checked=true; again.dispatchEvent(new h.window.Event('change')); }
  h.$('dialog-close').click(); await h.send('Use only my confirmed settings.'); assert.equal(calls(api, 'run_start').length, 1);
  clock.expire(); await settle();
  const expected = selectAgain ? [id(81)] : [], saves = calls(api, 'settings_save');
  assert.equal(saves.length, selectAgain ? 3 : 2); assert.equal(saves[1].body.version, 1);
  for (const saved of saves.slice(1)) { assert.deepEqual(saved.body.value.enabled_connection_ids, expected); assert.equal(saved.body.value.default_project_id, id(80)); }
  assert.deepEqual(api.settings.value.enabled_connection_ids, expected); assert.equal(api.settings.value.default_project_id, id(80));
  assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('input').disabled, false);
  await h.send(h.$('input').value); assert.deepEqual(calls(api, 'run_start')[1].body.enabled_connection_ids, expected); assert.equal(calls(api, 'run_start')[1].body.project_id, id(80));
  releaseFirst(); await settle(); assert.equal(calls(api, 'run_start').length, 2); assert.deepEqual(api.settings.value.enabled_connection_ids, expected);
});
test('an unresolved connection selection stays visible and blocks every retry until persistence is proven', async t => {
  const api = fixture(), fetch = api.fetch; let releaseFirst;
  api.connections.push({ id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com', auth_type: 'oauth', state: 'connected', cost_kind: 'free', tool_count: 2 });
  api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 };
  api.fetch = async (input, options) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio'), previous = clone(api.settings), response = await fetch(input, options);
    if (action !== 'settings_save') return response;
    api.settings = previous; return new Promise(resolve => { releaseFirst = () => resolve(response); });
  };
  const h = await harness(t, api); await h.send('Earlier completed task.');
  const clock = preparationClock(h); await h.panel('Plugins'); const use = h.$('dialog-content').querySelector('[data-stripe-work-selection]');
  use.checked = false; use.dispatchEvent(new h.window.Event('change')); await settle(); h.$('dialog-close').click();
  await h.send('Keep Stripe out of this task.'); clock.expire(); await settle();
  for (let attempt = 0; attempt < 2; attempt++) {
    await h.send(h.$('input').value); assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('input').value, 'Keep Stripe out of this task.');
    assert.match(h.$('notice').textContent, /preferences could not be saved/); assert.equal(h.$('input').disabled, false);
  }
  await h.panel('Plugins'); assert.equal(h.$('dialog-content').querySelector('[data-stripe-work-selection]').checked, false); h.$('dialog-close').click();
  assert.equal(calls(api, 'settings_save').length, 1, 'retrying a task does not silently repeat the uncertain preference write');
  api.settings = { value: { enabled_connection_ids: [] }, version: 2 };
  await h.send(h.$('input').value); assert.equal(calls(api, 'run_start').length, 2); assert.deepEqual(calls(api, 'run_start')[1].body.enabled_connection_ids, []);
  releaseFirst(); await settle(); assert.equal(calls(api, 'run_start').length, 2);
});
test('a pending new-thread save retains its original lifecycle without a preparation deadline or duplicate send', async t => {
  const api = fixture(), fetch = api.fetch; let releaseSave;
  api.fetch = async (input, options) => {
    const response = await fetch(input, options);
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'thread_save') return response;
    return new Promise(resolve => { releaseSave = () => resolve(response); });
  };
  const h = await harness(t, api), clock = preparationClock(h);
  await h.send('Preserve the original unsaved-conversation request.');
  assert.equal(calls(api, 'thread_save').length, 1); assert.equal(calls(api, 'run_start').length, 0); assert.equal(clock.pending.size, 0);
  clock.expire(); await h.send('A duplicate submit must stay blocked.'); assert.equal(calls(api, 'thread_save').length, 1); assert.equal(calls(api, 'run_start').length, 0);
  assert.equal(calls(api, 'thread_save')[0].signal.aborted, false);
  releaseSave(); await settle(); assert.equal(calls(api, 'run_start').length, 1); assert.equal(api.threads.length, 1);
  assert.equal(calls(api, 'run_start')[0].body.message.text, 'Preserve the original unsaved-conversation request.');
});
test('preparation deadlines do not abort an active model stream and Stop remains functional', async t => {
  const api = fixture(), h = await harness(t, api), clock = preparationClock(h); api.mode = 'hold';
  await h.send('Work until I stop you.');
  const request = calls(api, 'run_start')[0]; assert.equal(api.runs[0].status, 'running'); assert.equal(clock.pending.size, 0);
  clock.expire(); await settle(); assert.equal(request.signal.aborted, false); assert.equal(h.$('stop').hidden, false);
  api.delta(api.runs[0], 'Still working.'); await settle(); assert.match(h.$('messages').textContent, /Still working/);
  h.$('stop').click(); await settle(); assert.equal(calls(api, 'run_cancel').length, 1); assert.equal(api.runs[0].status, 'cancelled');
});
test('a failed Work connection refresh preserves the draft and starts no partial task', async t => {
  const api = fixture(), fetch = api.fetch; let failConnections = false;
  api.connections.push({ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' }); api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 };
  api.fetch = (input, options) => failConnections && new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'connections' ? Promise.resolve(new Response(JSON.stringify({ error: 'Connections temporarily unavailable.' }), { status: 503 })) : fetch(input, options);
  const h = await harness(t, api); failConnections = true; await h.send('Keep this exact task draft.');
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'thread_save').length, 0); assert.equal(h.$('input').value, 'Keep this exact task draft.'); assert.match(h.$('notice').textContent, /Connections temporarily unavailable/);
  failConnections = false; await h.send(h.$('input').value); assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, [id(81)]);
});
test('a rejected connection preference save is visible and cannot silently start a task with old grants', async t => {
  const api = fixture(), fetch = api.fetch; api.connections.push({ id: id(81), name: 'GitHub', state: 'connected', cost_kind: 'free' }); api.settings = { value: { enabled_connection_ids: [] }, version: 1 };
  api.fetch = (input, options) => new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'settings_save' ? Promise.resolve(new Response(JSON.stringify({ error: 'Preferences changed in another tab.' }), { status: 409 })) : fetch(input, options);
  const h = await harness(t, api); await h.panel('Plugins'); const use = h.$('dialog-content').querySelector('input[type=checkbox]'); use.checked = true; use.dispatchEvent(new h.window.Event('change')); await settle();
  h.$('dialog-close').click(); await h.send('Use the newly enabled account.');
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(h.$('input').value, 'Use the newly enabled account.'); assert.match(h.$('notice').textContent, /preferences could not be saved/);
  await h.panel('Plugins'); assert.equal(h.$('dialog-content').querySelector('input[type=checkbox]').checked, true);
});
test('choosing a paid model selects it directly without a spending form', async t => {
  const h = await harness(t); h.openModels(); assert.ok(h.doc.querySelector('[data-model="test/paid"]'));
  const select = h.$('dialog-content').querySelector('select'); select.value = 'all'; select.dispatchEvent(new h.window.Event('change'));
  h.doc.querySelector('[data-model="test/paid"]').click(); await settle();
  assert.equal(h.$('dialog').open,false); assert.equal(h.$('dialog-content').querySelector('[name=budget_usd]'),null);
  await h.send('Use this paid model.');
  assert.deepEqual(calls(h.api, 'run_start')[0].body.routing, { mode: 'fixed_paid', model_id: 'test/paid', allow_paid: true });
});
test('an unavailable default never silently switches models or loses the draft', async t => {
  const api = fixture(); api.models = [models[1]]; const h = await harness(t, api);
  assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
  h.openModels(); assert.equal(h.$('dialog-content').querySelector('select').value, 'all');
  assert.ok(h.doc.querySelector('[data-model="test/paid"]'));
  h.$('dialog-close').click(); await h.send('Keep this draft until the requested model is available.');
  assert.equal(h.$('input').value, 'Keep this draft until the requested model is available.'); assert.equal(h.$('send').disabled, true);
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'thread_save').length, 0);
  assert.match(h.$('notice').textContent, /DeepSeek V4.1 Flash Uncensored is unavailable/);
});
function freeCatalogFixture() {
  const api = fixture();
  api.providers = [{ id: 'free', configured: true, connected: true }];
  const model = { id: 'free/sample/team/model', name: 'Sample Uncensored', provider: 'Sample AI', provider_id: 'sample', cost_kind: 'free', free_eligible: true, free_catalog: true, available: true, availability_label: 'Ready', free_limit: '20 requests per day', privacy_notice: 'Public community provider. Messages may be logged.', supported_parameters: ['tools'] };
  api.models.push(model);
  return { api, model };
}
function filterModels(h, value) {
  const filter = h.$('dialog-content').querySelector('[aria-label="Filter models"]');
  filter.value = value; filter.dispatchEvent(new h.window.Event('change'));
}
const catalogOption = (h, model) => h.doc.querySelector('[data-model="' + model.id + '"]');

function freeAutoFixture() {
  const { api, model } = freeCatalogFixture();
  model.auto_eligible = true;
  const standard = { ...model, id: 'free/second/fast', name: 'Fast', provider: 'Second', provider_id: 'second', standard: true, supported_parameters: [], privacy_notice: 'Second may retain messages.' };
  api.models.push(standard);
  return { api, model, standard };
}

test('Free Auto is visible in All and Free, discloses reviewed providers before opt-in, and restores the scope', async t => {
  const { api, model, standard } = freeAutoFixture();
  api.models.push(
    { ...standard, id: 'free/second/other' },
    { ...standard, id: 'free/offline/test', provider_id: 'offline', provider: 'Offline', available: false },
    { ...standard, id: 'free/manual/test', provider_id: 'manual', provider: 'Manual', auto_eligible: false },
    { ...standard, id: 'free/paid/test', provider_id: 'paid', provider: 'Paid', cost_kind: 'paid' });
  const h = await harness(t, api), auto = () => h.doc.querySelector('.st-free-auto');
  h.openModels(); assert.match(auto().textContent, /Auto/);
  for (const category of ['venice', 'openai']) { filterModels(h, category); assert.equal(auto(), null); }
  filterModels(h, 'free'); assert.match(auto().textContent, /2 providers/);
  h.click('Standard'); assert.match(auto().textContent, /Auto · Standard.*1 provider/);
  const search = h.$('dialog-content').querySelector('input[type=search]');
  search.value = 'fast'; search.dispatchEvent(new h.window.Event('input'));
  assert.equal(auto(), null); assert.ok(catalogOption(h, standard));
  search.value = 'auto'; search.dispatchEvent(new h.window.Event('input'));
  auto().click();
  assert.match(h.$('dialog-content').textContent, /another free provider.*current message.*recent Free messages and final replies.*across Free models.*paid chats.*no paid fallback/i);
  assert.equal(h.doc.querySelector('.st-free-context input').checked, true);
  const hosts = h.doc.querySelector('.st-auto-hosts');
  assert.match(hosts.textContent, /Second may retain messages/);
  assert.deepEqual([...hosts.querySelectorAll('strong')].map(item => item.textContent), ['Second', 'Offline']);
  h.click('Cancel'); assert.equal(calls(api, 'thread_save').length, 0);
  assert.equal(h.$('dialog-content').querySelector('input[type=search]').value, 'auto');
  assert.equal(h.doc.querySelector('[data-kind=standard]').getAttribute('aria-pressed'), 'true');
  auto().click(); h.click('Use Free Auto'); await settle();
  assert.equal(calls(api, 'thread_save')[0].body.model, 'free/auto/standard');
  assert.equal(calls(api, 'run_start').length, 0);
  assert.equal(h.$('model-label').textContent, 'Free · Auto · Standard');
  assert.doesNotMatch(h.$('model-open').title, /free\/auto/);
  await h.send('Pick a standard model.');
  assert.deepEqual(calls(api, 'run_start')[0].body.routing, { mode: 'fixed_free', model_id: 'free/auto/standard', free_context: true });
  const restored = await harness(t, api);
  restored.doc.querySelector('[data-thread-id="' + api.threads[0].id + '"]').click(); await settle();
  restored.openModels();
  assert.equal(restored.doc.querySelector('.st-free-auto').getAttribute('aria-pressed'), 'true');
  assert.equal(restored.doc.querySelector('[data-kind=standard]').getAttribute('aria-pressed'), 'true');
  restored.click('Modified'); assert.equal(restored.doc.querySelector('.st-free-auto').getAttribute('aria-pressed'), 'false');
  catalogOption(restored, model).click(); restored.click('Use free model'); await settle();
  assert.equal(restored.$('model-label').textContent, 'Free · Sample Uncensored');
  restored.$('new').click(); await settle(); assert.equal(restored.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
});

test('Free Auto isolates text-only scopes in Work and fails closed on stale catalogues', async t => {
  const { api, model } = freeAutoFixture();
  api.providers.push({ id: 'openai', configured: true, connected: true });
  const h = await harness(t, api), auto = () => h.doc.querySelector('.st-free-auto');
  h.openModels(); filterModels(h, 'free'); h.click('Standard');
  auto().click(); h.click('Use Free Auto'); await settle();
  await h.send('Text only.');
  const restricted = calls(api, 'run_start')[0].body;
  assert.equal(restricted.mode, 'chat');
  assert.deepEqual(restricted.enabled_connection_ids, []);
  assert.equal(restricted.routing.mode, 'fixed_free');
  h.openModels(); assert.equal(auto().disabled, false);
  h.click('Modified'); assert.equal(auto().disabled, false);
  auto().click(); h.click('Use Free Auto'); await settle();
  await h.send('Run with tools.');
  const request = calls(api, 'run_start')[1].body; assert.equal(request.mode, 'work');
  assert.deepEqual(request.routing, { mode: 'fixed_free', model_id: 'free/auto/modified', free_context: true });
  assert.deepEqual(request.enabled_connection_ids, []); assert.equal(request.project_id, undefined);
  model.auto_eligible = false; h.openModels(); h.click('Refresh'); await settle();
  assert.equal(auto().disabled, true); h.$('dialog-close').click();
  await h.send('Keep my draft.'); assert.match(h.$('input-help').textContent, /No Auto models/);
  assert.equal(calls(api, 'run_start').length, 2); assert.equal(h.$('input').value, 'Keep my draft.');
});

test('Free Auto displays the responding model and switches without pausing or changing the saved scope', async t => {
  const { api, model, standard } = freeAutoFixture(); api.mode = 'hold';
  const h = await harness(t, api); h.openModels(); filterModels(h, 'free');
  h.doc.querySelector('.st-free-auto').click(); h.click('Use Free Auto'); await settle();
  await h.send('Try a free model.');
  const run = api.runs[0];
  assert.deepEqual(run.routing, { mode: 'fixed_free', model_id: 'free/auto/all', free_context: true });
  activityEvent(run, 'route_selected', { model_id: model.id, reason: 'Free Auto selected Sample AI.' }); await paintActivity();
  assert.match(h.$('run').textContent, /Auto · Sample Uncensored · Sample AI/);
  activityEvent(run, 'waiting', { reason: 'trying_another_free_model', retryable: true }); await paintActivity();
  assert.match(h.$('run').textContent, /Switching free models/);
  assert.doesNotMatch(h.$('run').textContent, /Paused|Continue|Sample AI/);
  run.selected_model = standard.id;
  activityEvent(run, 'route_selected', { model_id: standard.id, reason: 'Free Auto switched to Second.' });
  api.delta(run, 'A quick answer.'); api.finish(run); await paintActivity();
  assert.match(h.$('run').textContent, /Switched to Fast · Second/);
  assert.equal(h.$('model-label').textContent, 'Free · Auto');
  assert.equal(calls(api, 'run_continue').length, 0);
});

test('Standard filters the Free picker and preserves that selection through the consent dialog', async t => {
  const { api,model } = freeCatalogFixture();
  const standard = { ...model, id:'free/kilo/chat:free', name:'Sample standard', provider_id:'kilo', provider:'Kilo', standard:true };
  api.models.push(standard);
  const h = await harness(t, api);
  h.openModels(); filterModels(h,'free');
  h.click('Standard');
  assert.ok(catalogOption(h,standard)); assert.equal(catalogOption(h,model),null);
  catalogOption(h,standard).click(); h.click('Cancel'); await settle();
  assert.equal(h.doc.querySelector('[data-kind="standard"]').getAttribute('aria-pressed'),'true');
  h.click('Modified');
  assert.equal(catalogOption(h,standard),null); assert.ok(catalogOption(h,model));
  filterModels(h,'openai');
  assert.ok(h.doc.querySelector('.st-free-kinds').hidden);
  assert.equal(calls(api,'run_start').length,0);
});

test('Standard suggests four independent hosts and leaves access checks and explicit selection intact', async t => {
  const { api, model } = freeCatalogFixture();
  const row = (host, slug, fields = {}) => ({ ...model, id:'free/'+host+'/'+slug, provider_id:host,
    provider:host, name:slug, standard:true, supported_parameters:[], ...fields });
  const picks = [row('kilo','nvidia/nemotron-3.5-lightning:free'),row('malibu','qwen3-8b'),row('kyrune','kyrune-mini-1.0-free')];
  const restricted = row('electronhub','example:free'), limited = row('abusegpt','example',{standard:false});
  const other = row('kilo','other:free');
  api.models.push(restricted,limited,other,...picks.slice().reverse());
  const h = await harness(t,api);
  h.openModels(); filterModels(h,'free');
  for (const target of [restricted,limited]) {
    assert.match(catalogOption(h,target).textContent,/Access unverified/);
    assert.doesNotMatch(catalogOption(h,target).textContent,/Ready|Suggested/);
  }
  h.click('Standard');
  const rows = () => [...h.doc.querySelectorAll('.st-model-option')].map(b=>b.dataset.model);
  assert.deepEqual(rows(), [...picks,other,restricted].map(m=>m.id));
  for (const target of picks) assert.match(catalogOption(h,target).textContent,/Suggested/);
  Object.assign(picks[0], { available:false, availability_label:'No capacity' });
  h.click('Refresh'); await settle();
  assert.equal(rows().at(-1),picks[0].id);
  assert.equal(catalogOption(h,picks[0]).disabled,true);
  assert.match(catalogOption(h,picks[0]).textContent,/No capacity/);
  assert.doesNotMatch(catalogOption(h,picks[0]).textContent,/Suggested/);
  assert.equal(calls(api,'run_start').length,0);
});

test('Free counts selectable routes, separates mirrors and keeps account setup within reach', async t => {
  const { api, model } = freeCatalogFixture();
  const entry = id => ({...model, id:'free/'+id+'/test', provider_id:id, provider:id});
  api.models.push({ ...entry('freeapillm'), free_limit:'Alternate endpoint · shared limits' }, entry('apisfreellm'), entry('aihorde'));
  for (const id of ['first','second','third']) api.models.push({ ...entry(id), available:false, key_required:true });
  const h = await harness(t, api);
  h.openModels(); filterModels(h, 'free');
  const rows = [...h.doc.querySelectorAll('.st-model-option')].map(b=>b.dataset.model);
  assert.deepEqual(rows.slice(0,4), ['free/apisfreellm/test',model.id,'free/aihorde/test','free/freeapillm/test']);
  assert.match(h.doc.querySelector('.st-free-summary').textContent, /4 of 7 hosted routes selectable/);
  assert.doesNotMatch(h.$('dialog-content').textContent, /API keys|Connect first/);
  await h.settings(); h.click('Connect model providers');
  h.click('Connect first');
  assert.ok(h.doc.querySelector('input[type=password]'));
  assert.equal(calls(api, 'run_start').length, 0);
});

test('Free catalogue is separate from Venice and OpenAI, searchable by provider, and requires consent before selecting', async t => {
  const { api, model } = freeCatalogFixture(), fetch = api.fetch, queries = [];
  api.fetch = async (input, options) => {
    const query = new URL(input, 'https://www.moleculedept.com').searchParams;
    if (['models', 'status'].includes(query.get('studio'))) queries.push([query.get('studio'), query.get('include_free')]);
    return fetch(input, options);
  };
  const down = { ...model, id: 'free/offline/unavailable', provider_id: 'offline', provider: 'Offline', available: false, availability_label: 'Temporarily unavailable' };
  const invalid = { ...model, id: 'free/sample/invalid', cost_kind: 'paid' };
  api.models.push(down, invalid);
  const h = await harness(t, api);
  assert.deepEqual(queries.sort(), [['models', '1'], ['status', '1']]);
  assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
  await h.send('Keep the current provider.'); assert.equal(calls(api, 'run_start').length, 0);
  h.openModels();
  assert.equal(catalogOption(h, model).disabled, false);
  assert.equal(catalogOption(h, { id: chatRouting.model_id }).disabled, true);
  for (const value of ['openai', 'venice']) {
    filterModels(h, value); assert.equal(catalogOption(h, model), null);
  }
  filterModels(h, 'free');
  assert.equal(catalogOption(h, models[0]), null, 'legacy zero-cost Venice models remain under Venice');
  assert.equal(catalogOption(h, down).disabled, true); assert.match(catalogOption(h, down).textContent, /Temporarily unavailable/);
  assert.equal(catalogOption(h, invalid).disabled, true);
  assert.match(catalogOption(h, model).textContent, /Sample AI.*Ready.*Tools.*20 requests per day/);
  const search = h.$('dialog-content').querySelector('input[type=search]');
  search.value = 'sample ai'; search.dispatchEvent(new h.window.Event('input'));
  assert.equal(catalogOption(h, down), null);
  catalogOption(h, model).click();
  assert.ok(h.$('dialog-content').textContent.includes(model.privacy_notice));
  assert.match(h.$('dialog-content').textContent, /current message.*public web.*recent Free messages and final replies.*this conversation.*paid chats, saved memory, files and connected accounts.*no paid fallback/);
  assert.equal(h.doc.querySelector('.st-free-context input').checked, true);
  h.click('Cancel'); await settle();
  assert.equal(h.$('dialog-content').querySelector('select').value, 'free');
  assert.equal(h.$('dialog-content').querySelector('input').value, 'sample ai');
  assert.equal(calls(api, 'thread_save').length, 0); assert.equal(calls(api, 'run_start').length, 0);
  catalogOption(h, model).click(); h.click('Use free model'); await settle();
  assert.equal(calls(api, 'thread_save')[0].body.model, model.id);
  assert.equal(calls(api, 'run_start').length, 0);
  assert.equal(h.$('model-label').textContent, 'Free · Sample Uncensored'); assert.match(h.$('model-open').title, /Sample AI.*Free/);
  const routing = { mode: 'fixed_free', model_id: model.id, free_context: true };
  await h.send('Start this conversation.'); assert.deepEqual(calls(api, 'run_start')[0].body.routing, routing);
  await h.send('Run with the selected provider.');
  assert.deepEqual(calls(api, 'run_start')[1].body.routing, routing);
  const restored = await harness(t, api);
  restored.doc.querySelector('[data-thread-id="' + api.threads[0].id + '"]').click(); await settle();
  assert.equal(restored.$('model-label').textContent, 'Free · Sample Uncensored');
  await restored.send('Continue the saved conversation.');
  assert.equal(calls(api, 'run_start').length, 2);
  assert.equal(restored.$('dialog-title').textContent, 'Use conversation context?');
  assert.match(restored.$('dialog-content').textContent, /Sample AI.*recent Free messages and final replies/);
  restored.$('dialog-close').click();
  assert.equal(restored.$('input').value, 'Continue the saved conversation.');
  await restored.send(restored.$('input').value);
  restored.click('Use context'); await settle();
  assert.deepEqual(calls(api, 'run_start')[2].body.routing, routing);
  assert.equal(calls(api, 'run_start')[2].body.message.text, 'Continue the saved conversation.');
  await restored.send('What did I ask for?');
  assert.equal(calls(api, 'run_start').length, 4);
  assert.deepEqual(calls(api, 'run_start')[3].body.routing, routing);
  restored.$('new').click(); await settle();
  assert.doesNotMatch(restored.$('model-label').textContent, /^Free/);
});

test('Free context opt-out persists after reopening and stays scoped to this thread and selection', async t => {
  const { api, model } = freeAutoFixture();
  const h = await harness(t, api);
  h.openModels(); filterModels(h, 'free'); h.doc.querySelector('.st-free-auto').click();
  h.doc.querySelector('.st-free-context input').click(); h.click('Use Free Auto'); await settle();
  await h.send('No history for this prompt.');
  const noHistory = { mode: 'fixed_free', model_id: 'free/auto/all', free_context: false };
  assert.deepEqual(calls(api, 'run_start')[0].body.routing, noHistory);
  const prefs = Object.entries(h.window.localStorage);
  assert.doesNotMatch(JSON.stringify(prefs), /No history for this prompt/);
  const reopened = await harness(t, api);
  for (const [key, value] of prefs) reopened.window.localStorage.setItem(key, value);
  reopened.doc.querySelector('[data-thread-id="' + api.threads[0].id + '"]').click(); await settle();
  await reopened.send('Without earlier text.');
  assert.deepEqual(calls(api, 'run_start')[1].body.routing, noHistory);
  reopened.openModels(); reopened.doc.querySelector('.st-free-auto').click();
  assert.equal(reopened.doc.querySelector('.st-free-context input').checked, false);
  reopened.click('Cancel'); catalogOption(reopened, model).click();
  assert.equal(reopened.doc.querySelector('.st-free-context input').checked, true);
  reopened.click('Use free model'); await settle(); await reopened.send('Share this Free turn.');
  assert.deepEqual(calls(api, 'run_start')[2].body.routing, { mode: 'fixed_free', model_id: model.id, free_context: true });
  reopened.$('new').click(); await settle(); reopened.openModels(); filterModels(reopened, 'free');
  reopened.doc.querySelector('.st-free-auto').click();
  assert.equal(reopened.doc.querySelector('.st-free-context input').checked, true);
});

test('Free Auto restored without a preference lets the owner send only this turn even with storage blocked', async t => {
  const { api } = freeAutoFixture(), original = await harness(t, api);
  original.openModels(); filterModels(original, 'free'); original.doc.querySelector('.st-free-auto').click();
  original.click('Use Free Auto'); await settle(); await original.send('Original question.');
  const h = await harness(t, api);
  Object.defineProperty(h.window, 'localStorage', { get() { throw Error('Storage unavailable'); } });
  h.doc.querySelector('[data-thread-id="' + api.threads[0].id + '"]').click(); await settle();
  await h.send('Follow-up.');
  assert.equal(calls(api, 'run_start').length, 1);
  assert.match(h.$('dialog-content').textContent, /switch providers.*Providers and privacy.*Sample AI.*Second/);
  h.click('Current only'); await settle();
  assert.equal(calls(api, 'run_start')[1].body.routing.free_context, false);
  await h.send('Keep this isolated.');
  assert.equal(calls(api, 'run_start')[2].body.routing.free_context, false);
});

test('Your chats lists and opens unassigned Free conversations across projects despite a saved default project', async t => {
  const { api, model } = freeCatalogFixture();
  api.projects.push({ id: id(80), name: 'Operations', version: 1 }, { id: id(81), name: 'Marketing', version: 1 });
  api.settings = { value: { default_project_id: id(80) }, version: 1 };
  const saved = { version: 1, focus: 'general', messages: [], model: 'deepseek-v4-1-flash-uncensored' };
  api.threads.push(
    { ...saved, id: id(90), title: 'Supplier costs', project_id: id(80) },
    { ...saved, id: id(91), title: 'Launch calendar', project_id: id(81) },
    { ...saved, id: id(92), title: 'Rainy day plans', project_id: null, model: model.id, messages: [{ role: 'user', content: 'Start at Union Station.' }] },
    { ...saved, id: id(93), title: 'Old budget', project_id: id(80), archived: true }
  );
  const h = await harness(t, api), search = h.$('history-search');
  const rows = () => [...h.$('thread-list').querySelectorAll('[data-thread-id]')];
  const filter = query => { search.value = query; search.dispatchEvent(new h.window.Event('input')); };
  await h.panel('Projects');
  const project = h.$('project-select');
  assert.equal(project.value, id(80));
  h.$('dialog-close').click(); h.$('history-open').click();
  assert.equal(h.$('history').hidden, false);
  assert.deepEqual(rows().map(row => row.dataset.threadId).sort(), [id(90), id(91), id(92)]);
  filter('budget');
  assert.deepEqual(rows().map(row => row.dataset.threadId), [id(93)]);
  filter('launch');
  assert.deepEqual(rows().map(row => row.dataset.threadId), [id(91)]);
  rows()[0].click(); await settle();
  assert.equal(project.value, id(81));
  h.$('history-open').click(); filter('RAINY');
  assert.deepEqual(rows().map(row => row.dataset.threadId), [id(92)]);
  rows()[0].click(); await settle();
  assert.match(h.$('messages').textContent, /Start at Union Station/);
  assert.equal(project.value, '');
  assert.equal(api.settings.value.default_project_id, id(80));
  assert.equal(calls(api, 'run_start').length, 0);
});

test('Free catalogue keeps a private prompt staged on Retry, branches safely and excludes paid voice, projects and tools', async t => {
  const { api, model } = freeCatalogFixture(), fetch = api.fetch;
  api.providers.push({ id: 'openai', configured: true, connected: true });
  api.projects.push({ id: id(80), name: 'Operations', version: 2 });
  api.connections.push({ id: id(81), name: 'Account data', state: 'connected', cost_kind: 'free' });
  api.settings = { value: { default_project_id: id(80), enabled_connection_ids: [id(81)] }, version: 1 };
  api.fetch = async (input, options) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'thread_branch') return fetch(input, options);
    const body = JSON.parse(options.body), parent = api.threads.find(row => row.id === body.thread_id);
    const thread = { ...parent, id: id(90), version: 1, model: '', messages: parent.messages.slice(0, body.index + 1), branch_info: { id: parent.id, title: parent.title, mode: body.mode, count: body.index + 1 } };
    api.threads.push(thread); return Response.json({ thread });
  };
  const h = await harness(t, api, true); await h.send('Original private prompt.');
  h.$('voice-open').click(); const readback = h.$('dialog-content').querySelector('input[type=checkbox]');
  readback.checked = true; readback.dispatchEvent(new h.window.Event('change')); h.click('Approve voice'); h.$('dialog-close').click();
  h.openModels(); catalogOption(h, model).click(); h.click('Use free model'); await settle();
  assert.equal(h.$('voice-conversation').hidden, true);
  h.doc.querySelector('.st-message-retry').click(); await settle();
  assert.equal(h.$('input').value, 'Original private prompt.'); assert.equal(calls(api, 'run_start').length, 1);
  await h.send('Public message.');
  h.$('voice-open').click();
  const read = [...h.$('dialog-content').querySelectorAll('button')].find(row => row.textContent === 'Read latest reply');
  assert.equal(read.disabled, true); h.$('dialog-close').click();
  h.doc.querySelector('.st-branch-submenu button').click(); await settle();
  assert.equal(api.threads.at(-1).model, model.id);
  await h.send('Public task.');
  assert.equal(h.$('dialog-title').textContent, 'Use conversation context?');
  h.click('Use context'); await settle();
  const freeCalls = calls(api, 'run_start').slice(1).map(call => call.body);
  assert.deepEqual(freeCalls.map(body => body.mode), ['work', 'work']);
  for (const body of freeCalls) {
    assert.deepEqual(body.routing, { mode: 'fixed_free', model_id: model.id, free_context: true });
    assert.deepEqual(body.enabled_connection_ids, []); assert.equal(body.project_id, undefined);
  }
  assert.equal(calls(api, 'voice_speech').length, 0);
});

test('Free catalogue blocks attachments and unavailable selections without falling back', async t => {
  const { api, model } = freeCatalogFixture();
  api.providers.push({ id: 'openai', configured: true, connected: true });
  model.supported_parameters = [];
  const h = await harness(t, api);
  await h.upload(); h.$('dialog-close').click();
  h.openModels(); assert.match(catalogOption(h, model).textContent, /Text only/);
  catalogOption(h, model).click(); h.click('Use free model'); await settle();
  assert.equal(h.$('attach-open').disabled, true);
  await h.send('Preserve this draft.'); assert.match(h.$('input-help').textContent, /text only/);
  await h.openFiles(); h.click('Detach'); h.$('dialog-close').click();
  assert.equal(h.$('send').disabled, false);
  api.providers[0].connected = false; h.openModels(); h.click('Refresh'); await settle();
  assert.equal(catalogOption(h, model).disabled, true); h.$('dialog-close').click(); await h.send('Preserve this draft.');
  assert.match(h.$('input-help').textContent, /Free provider unavailable/);
  api.providers[0].connected = true; model.available = false; model.availability_label = 'Daily limit reached';
  h.openModels(); h.click('Refresh'); await settle(); h.$('dialog-close').click(); await h.send('Preserve this draft.');
  assert.match(h.$('input-help').textContent, /Daily limit reached/);
  assert.equal(h.$('input').value, 'Preserve this draft.');
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'chat').length, 0);
});

test('Free catalogue saves and removes one dedicated unfunded key per provider, never exposing the key in the UI', async t => {
  const { api, model } = freeCatalogFixture(), fetch = api.fetch, requests = [];
  Object.assign(model, { available: false, key_required: true, signup_url: 'https://provider.example.test/signup', availability_label: 'Key required' });
  api.providers[0].connected = false;
  api.models.push({ ...model, id: 'free/sample/second' });
  api.fetch = async (input, options) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio');
    if (!['free_provider_save', 'free_provider_delete'].includes(action)) return fetch(input, options);
    const body = JSON.parse(options.body); requests.push({ action, body });
    if (requests.length === 1) return Response.json({ error: 'Rejected ' + body.api_key }, { status: 400 });
    const enabled = action === 'free_provider_save';
    api.providers[0].connected = enabled;
    for (const row of api.models.filter(row => row.provider_id === model.provider_id)) Object.assign(row, { key_saved: enabled, available: enabled, availability_label: enabled ? 'Ready' : 'Key required' });
    return Response.json({ ok: true });
  };
  const h = await harness(t, api); h.openModels(); filterModels(h, 'free');
  assert.equal(catalogOption(h, model).disabled, true);
  await h.settings(); h.click('Connect model providers');
  assert.equal([...h.$('dialog-content').querySelectorAll('button')].filter(b => b.textContent === 'Connect Sample AI').length, 1);
  h.click('Connect Sample AI');
  const form = h.$('dialog-content').querySelector('form'), key = form.querySelector('input[type=password]'), agree = form.querySelector('input[type=checkbox]');
  assert.equal(form.querySelector('a').href, model.signup_url); assert.match(form.textContent, /unfunded account/);
  key.value = 'synthetic-key'; submit(h, form); await settle(); assert.equal(requests.length, 0);
  agree.checked = true; submit(h, form); assert.equal(key.value, ''); await settle();
  assert.doesNotMatch(h.doc.body.textContent, /synthetic-key/); assert.match(h.$('dialog-content').textContent, /Could not save/);
  key.value = 'synthetic-key'; submit(h, form); await settle();
  assert.deepEqual(requests[1], { action: 'free_provider_save', body: { provider_id: 'sample', api_key: 'synthetic-key', unfunded: true } });
  h.$('dialog-close').click(); h.openModels(); assert.equal(catalogOption(h, model).disabled, false);
  await h.settings(); h.click('Connect model providers'); h.click('Disconnect Sample AI'); h.click('Disconnect'); await settle();
  assert.deepEqual(requests[2], { action: 'free_provider_delete', body: { provider_id: 'sample' } });
  h.$('dialog-close').click(); h.openModels();
  assert.equal(catalogOption(h, model).disabled, true);
  assert.equal(calls(api, 'thread_save').length, 0); assert.equal(calls(api, 'run_start').length, 0);
});

test('Free catalogue selection cannot be inherited by schedules or silently replaced with another route', async t => {
  const { api, model } = freeCatalogFixture(), h = await harness(t, api);
  h.openModels(); catalogOption(h, model).click(); h.click('Use free model'); await settle();
  await h.panel('Tasks'); h.click('New task');
  const form = h.$('dialog-content').querySelector('form'), routes = form.elements.routing;
  assert.equal(routes.value, ''); assert.equal(routes.required, true);
  assert.equal([...routes.options].some(option => option.value.includes('free/') || option.textContent.includes(model.name)), false);
  form.elements.name.value = 'Review'; form.elements.prompt.value = 'Review changes.';
  form.elements.next_run_at.value = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  submit(h, form); await settle(); assert.equal(calls(api, 'schedule_save').length, 0);
  routes.value = 'auto_free'; submit(h, form); await settle();
  assert.deepEqual(calls(api, 'schedule_save')[0].body.routing, { mode: 'auto_free' });
});

test('Venice credit denial keeps free and paid models visible, and Refresh rechecks access without changing the route', async t => {
  const api = fixture(), fetch = api.fetch;
  const denied = { id: 'venice', configured: true, connected: false, error: { code: 'PROVIDER_ACCESS', message: 'Venice API credits or inference access are required.' } };
  const openai = { id: 'openai', configured: true, connected: true };
  api.providers = [denied, openai];
  let providers = api.providers;
  api.fetch = async (input, options) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'models')
      return Response.json({ models: api.models, configured: true, providers });
    return fetch(input, options);
  };
  const h = await harness(t, api);
  h.openModels();
  const option = id => h.doc.querySelector('[data-model="' + id + '"]');
  const refresh = async venice => { providers = [venice, openai]; h.click('Refresh'); await settle(); };
  for (const model of models) {
    assert.equal(option(model.id).disabled, true);
    assert.match(option(model.id).textContent, /API credits required/);
    option(model.id).click();
  }
  assert.equal(option(chatRouting.model_id).disabled, false);
  const filter = h.$('dialog-content').querySelector('select');
  filter.value = 'venice'; filter.dispatchEvent(new h.window.Event('change'));
  assert.equal(option(chatRouting.model_id), null);
  assert.equal(option(workRouting.model_id).disabled, true);
  await refresh({ id: 'venice', configured: true, connected: true });
  assert.equal(option(workRouting.model_id).disabled, false);
  assert.doesNotMatch(option(workRouting.model_id).textContent, /API credits required/);
  await refresh({ ...denied, error: { code: 'PROVIDER_TIMEOUT', retryable: true } });
  assert.equal(option(workRouting.model_id).disabled, true);
  assert.match(option(workRouting.model_id).textContent, /Temporarily unavailable/);
  assert.doesNotMatch(option(workRouting.model_id).textContent, /credits/);
  await refresh(denied);
  assert.equal(option('test/free').disabled, true);
  assert.match(option(workRouting.model_id).textContent, /API credits required/);
  assert.equal(calls(api, 'thread_save').length, 0);
  assert.equal(calls(api, 'run_start').length, 0);
  h.$('dialog-close').click();
  await h.send('Use the original Chat provider.');
  assert.deepEqual(calls(api, 'run_start')[0].body.routing, chatRouting);
});

test('a late Venice catalogue updates an open picker without approving credit use', async t => {
  const api = fixture(), fetch = api.fetch; api.models = [models[1]]; let release;
  api.fetch = async (input, options) => {
    const response = await fetch(input, options);
    return new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'models' ? new Promise(resolve => { release = () => resolve(response); }) : response;
  };
  const h = await harness(t, api); h.openModels(); assert.match(h.$('dialog-content').textContent, /catalogue is loading/);
  release(); await settle(); assert.equal(h.$('dialog-content').querySelector('select').value, 'all'); assert.ok(h.doc.querySelector('[data-model="test/paid"]'));
  assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'thread_save').length, 0);
});
test('voice cannot start inference when the requested model is unavailable', async t => {
  const api = fixture(); api.models = [models[1]]; const h = await harness(t, api, true);
  approveConversation(h.doc, h.api); await settle();
  assert.ok(h.$('voice-session').querySelector('.st-voice-orb[aria-label="Resume voice"]'), 'the orb itself can resume a recoverable pause');
  assert.equal(h.$('voice-conversation').getAttribute('aria-label'), 'End voice conversation');
  assert.match(h.$('notice').textContent, /DeepSeek V4.1 Flash Uncensored is unavailable/);
  assert.equal(api.recognitions.length, 0); assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'thread_save').length, 0);
});
test('voice stays active through model controls and other panels until X or a conversation change', async t => {
  const h = await harness(t, fixture(), true); approveConversation(h.doc, h.api); await settle();
  assert.equal(h.$('voice-session').hidden, false); assert.equal(h.$('dialog').open, false); assert.equal(h.$('app').inert, false);
  assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state, 'listening');
  const capture = h.api.recognitions[0]; assert.ok(capture.started); assert.equal(calls(h.api, 'run_start').length, 0);
  const listening = () => { assert.notEqual(capture.aborted, true); assert.equal(h.$('voice-session').hidden, false); assert.equal(h.$('voice-conversation').getAttribute('aria-label'), 'End voice conversation'); };
  h.$('model-open').click(); assert.equal(h.$('dialog').open, true); listening();
  h.doc.querySelector('[data-model="test/free"]').click(); await settle(); listening();
  assert.equal(h.$('dialog').open, false);
  h.$('summary-open').click(); assert.equal(h.$('summary').hidden, false); listening(); h.$('summary-close').click();
  h.$('history-open').click(); assert.equal(h.$('history').hidden, false); listening();
  h.$('workspace-open').click(); assert.equal(h.$('dialog-title').textContent, 'Studio settings'); listening(); h.$('dialog-close').click(); h.$('history-close').click();
  listening();
  assert.equal(calls(h.api, 'run_start').length, 0, 'opening controls does not submit a voice turn');
  h.$('voice-conversation').click(); assert.equal(capture.aborted, true); assert.equal(h.$('voice-session').hidden, true);
  approveConversation(h.doc, h.api); await settle(); const nextCapture = h.api.recognitions.at(-1); assert.notEqual(nextCapture, capture);
  h.$('new-top').click(); await settle(); assert.equal(nextCapture.aborted, true); assert.equal(h.$('voice-session').hidden, true, 'new conversations retain the voice boundary');
});
test('project and scoped memory forms persist records and supply the project identity to Work', async t => {
  const h = await harness(t); await h.panel('Projects'); h.click('New project'); let form = h.$('dialog-content').querySelector('form'); form.elements.name.value = 'Supplier launch'; form.elements.instructions.value = 'Compare quality and lead times.'; submit(h, form); await settle();
  assert.equal(h.api.projects[0].name, 'Supplier launch'); assert.equal(h.$('project-select').value, h.api.projects[0].id);
  await h.panel('Memory'); h.click('New memory'); form = h.$('dialog-content').querySelector('form'); form.elements.title.value = 'Delivery target'; form.elements.content.value = 'Ship within two weeks.'; submit(h, form); await settle(); assert.equal(h.api.memories[0].project_id, h.api.projects[0].id);
  h.$('dialog-close').click(); await h.send('Build the plan.'); const body = calls(h.api, 'run_start')[0].body; assert.equal(body.project_id, h.api.projects[0].id); assert.equal(body.project_version, 1); assert.equal(body.mode, 'work'); await new Promise(resolve => setTimeout(resolve, 85)); assert.match(h.$('run').textContent, /Read files/); assert.doesNotMatch(h.$('run').textContent, /read_file|Completed/);
  await h.panel('Projects'); h.click('Archive'); [...h.$('dialog-content').querySelectorAll('.st-notice button')].find(item => item.textContent === 'Archive').click(); await settle(); h.$('dialog-close').click(); await h.send('Continue this work.'); assert.equal(calls(h.api, 'run_start').length, 1); assert.match(h.$('notice').textContent, /project is archived/); await h.panel('Projects'); assert.equal(h.$('project-select').value, '');
});
test('uploads transfer raw bytes without session credentials and ready file IDs reach the run', async t => {
  const h = await harness(t), file = await h.upload(); assert.equal(h.api.uploads.length, 1); const upload = h.api.uploads[0]; assert.equal(upload.method, 'PUT'); assert.equal(upload.body, file); assert.equal(upload.credentials, 'omit'); assert.deepEqual(Object.keys(upload.headers), ['Content-Type']);
  assert.match(h.$('attachments').textContent, /quote.txt.*Ready/); h.$('dialog-close').click(); await h.send('Summarize this quote.'); assert.deepEqual(calls(h.api, 'run_start')[0].body.message.attachment_ids, [h.api.files[0].id]);
});
test('an attachment-only send supplies a readable review request accepted by the agent contract', async t => {
  const h = await harness(t); await h.upload(); h.$('dialog-close').click(); await h.send('');
  assert.equal(calls(h.api, 'run_start')[0].body.message.text, 'Please review the attached file.');
  assert.equal(calls(h.api, 'run_start')[0].body.message.attachment_ids.length, 1);
});
test('saved files can be reused in another conversation without uploading them again', async t => {
  const h = await harness(t); await h.upload(); const file = h.api.files[0]; h.$('dialog-close').click(); h.$('new').click(); await settle(); await h.openFiles();
  const scope = h.$('dialog-content').querySelector('[name=file_scope]'); scope.value = 'workspace'; scope.dispatchEvent(new h.window.Event('change')); await settle(); h.click('Attach'); h.$('dialog-close').click(); await h.send('Review the saved file.');
  assert.deepEqual(calls(h.api, 'run_start')[0].body.message.attachment_ids, [file.id]); assert.equal(h.api.uploads.length, 1);
});
test('unsupported files are stored honestly and cannot silently become readable attachments', async t => {
  const h = await harness(t); await h.upload('application/unknown'); assert.match(h.$('attachments').textContent, /cannot be read/); h.$('dialog-close').click(); await h.send('Read this file.'); assert.equal(calls(h.api, 'run_start').length, 0); assert.equal(h.$('send').disabled, true);
});
test('artifact ID events resolve saved metadata and image previews use a private credential-free fetch', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Make a figure.'); const run = api.runs[0];
  api.artifact(run, { id: id(93), name: 'figure.png', mime: 'image/png', size: 4, status: 'ready', kind: 'artifact', version: 1, thread_id: run.thread_id, extraction: { status: 'unsupported' } }); await settle();
  assert.match(h.$('artifacts').textContent, /figure.png/); h.$('artifacts').querySelector('button').click(); await settle();
  const image = h.$('dialog-content').querySelector('img'); assert.ok(image); assert.equal(image.getAttribute('src'), 'blob:fixture-image-1'); assert.equal(api.downloads[0].credentials, 'omit'); assert.equal(api.downloads[0].referrerPolicy, 'no-referrer');
  h.$('dialog-close').click(); assert.deepEqual(api.revokedUrls, ['blob:fixture-image-1']);
  api.downloadMime = 'text/html'; h.$('artifacts').querySelector('button').click(); await settle(); assert.equal(h.$('dialog-content').querySelector('img'), null); assert.match(h.$('dialog-content').textContent, /cannot be safely previewed/);
});
test('an artifact can be closed, found in saved Files, downloaded natively, and restored without deletion', async t => {
  const api = fixture(); api.mode = 'hold'; api.downloadBody = 'a,b\n'; api.downloadMime = 'text/csv';
  const h = await harness(t, api), saved = [];
  h.window.PureNativeFiles = { async save(payload) { saved.push(payload); return { presented: true }; } };
  await h.send('Create the export.'); const run = api.runs[0];
  api.artifact(run, { id: id(97), name: 'export.csv', mime: 'text/csv', size: 4, status: 'ready', kind: 'artifact', version: 1, thread_id: run.thread_id, extraction: { status: 'ready' } }); await settle();
  const dismiss = h.$('artifacts').querySelector('[aria-label="Hide export.csv from conversation"]'); assert.ok(dismiss); dismiss.click();
  assert.equal(h.$('artifacts').hidden, true); assert.equal(api.files.length, 1); assert.equal(calls(api, 'file_delete').length, 0);
  api.finish(run); await settle(); assert.equal(h.$('artifacts').hidden, true, 'terminal file refresh preserves the closed state');
  await h.openFiles(); assert.match(h.$('dialog-content').textContent, /export.csv/); h.click('Download'); await settle();
  assert.equal(saved.length, 1); assert.equal(saved[0].name, 'export.csv'); assert.equal(Buffer.from(saved[0].base64, 'base64').toString(), 'a,b\n');
  assert.equal(api.downloads[0].credentials, 'omit'); assert.equal(calls(api, 'file_delete').length, 0);
  h.click('Show in chat'); assert.equal(h.$('artifacts').hidden, false); assert.match(h.$('artifacts').textContent, /export.csv/);
});

test('the plus menu immediately opens the selected native picker without opening the saved-file dialog', async t => {
  const h = await harness(t), picked = [];
  h.window.PureNativeFiles = { pick(kind) { picked.push(kind); return Promise.resolve([]); } };
  for (const [control, kind] of [['camera-open', 'camera'], ['photos-open', 'photos'], ['attach-open', 'files']]) {
    h.$('add-open').click(); h.$(control).click(); assert.equal(picked.at(-1), kind);
    assert.equal(h.$('add-open').getAttribute('aria-expanded'), 'false'); assert.equal(h.$('dialog').open, false); await settle();
  }
  assert.deepEqual(picked, ['camera', 'photos', 'files']); assert.equal(calls(h.api, 'upload_init').length, 0); assert.equal(calls(h.api, 'run_start').length, 0);
});

test('interactive HTML previews remain in an opaque sandbox with a restrictive injected policy and byte cap', async t => {
  const api = fixture(); api.mode = 'hold'; api.downloadMime = 'text/html'; api.downloadBody = '<h1>Interactive report</h1><button onclick="this.textContent=\'Changed\'">Try</button><script>window.previewOnly=true</script>';
  const h = await harness(t, api); await h.send('Create a report.'); const run = api.runs[0]; api.artifact(run, { id: id(94), name: 'report.html', mime: 'text/html', size: api.downloadBody.length, status: 'ready', kind: 'artifact', version: 1, thread_id: run.thread_id, extraction: { status: 'ready' } }); await settle();
  h.$('artifacts').querySelector('button').click(); await settle(); const frame = h.$('dialog-content').querySelector('iframe'); assert.ok(frame); assert.equal(frame.getAttribute('sandbox'), 'allow-scripts'); assert.equal(frame.getAttribute('referrerpolicy'), 'no-referrer');
  assert.match(frame.srcdoc, /Content-Security-Policy/); assert.match(frame.srcdoc, /default-src 'none'/); assert.match(frame.srcdoc, /connect-src 'none'/); assert.match(frame.srcdoc, /form-action 'none'/); assert.match(frame.srcdoc, /script-src 'unsafe-inline'/); assert.equal(h.window.previewOnly, undefined); assert.equal(h.$('dialog-content').querySelector('script'), null); assert.equal(api.downloads[0].credentials, 'omit');
  h.$('dialog-close').click(); assert.equal(frame.isConnected, false); api.downloadBody = 'x'.repeat(1024 * 1024 + 1); h.$('artifacts').querySelector('button').click(); await settle(); assert.equal(h.$('dialog-content').querySelector('iframe'), null); assert.match(h.$('dialog-content').textContent, /preview size limit/); assert.equal(api.downloads.at(-1).signal.aborted, true);
});
test('logout aborts an upload and late completion cannot restore private file chips', async t => {
  const api = fixture(); api.holdUpload = true; const h = await harness(t, api); await h.upload(); assert.ok(api.releaseUpload); await h.window.PureAdminAuth.logout(); api.releaseUpload(); await settle(); assert.equal(api.uploads[0].signal.aborted, true); assert.equal(h.$('attachments').textContent, ''); assert.equal(calls(api, 'upload_complete').length, 0);
});
test('browser speech capture is editable before sending and readback stops on logout', async t => {
  const h = await harness(t, fixture(), true); h.$('voice-open').click(); h.click('Start listening'); const recognition = h.api.recognitions[0]; assert.equal(recognition.started, true); const result = [{ transcript: 'Compare the supplier quotes.' }]; result.isFinal = true; recognition.onresult({ resultIndex: 0, results: [result] }); h.click('Use transcript'); assert.equal(h.$('input').value, 'Compare the supplier quotes.'); assert.equal(calls(h.api, 'run_start').length, 0); assert.equal(recognition.aborted, true);
  h.$('voice-open').click(); const readback = h.$('dialog-content').querySelector('input[type=checkbox]'); readback.checked = true; readback.dispatchEvent(new h.window.Event('change')); h.click('Approve voice'); h.$('dialog-close').click(); await h.send('Speak this answer.'); assert.equal(h.api.spoken.length, 1); await h.window.PureAdminAuth.logout(); assert.ok(h.api.speechCancelled > 0);
});
test('MCP setup probes real endpoints, hides tokens, and pairing never invents an online device', async t => {
  const h = await harness(t); await h.panel('Plugins'); h.click('Add MCP connection'); let form = h.$('dialog-content').querySelector('form'); form.elements.name.value = 'Research'; form.elements.endpoint.value = 'https://tools.example.test/mcp'; form.elements.auth_type.value = 'bearer'; form.elements.auth_type.dispatchEvent(new h.window.Event('change')); form.elements.bearer_token.value = 'fixture-secret-token'; form.elements.cost_kind.value = 'free'; submit(h, form); assert.equal(form.elements.bearer_token.value, ''); await settle(); assert.equal(calls(h.api, 'connection_save')[0].body.bearer_token, 'fixture-secret-token'); assert.doesNotMatch(h.$('dialog-content').textContent, /fixture-secret-token/);
  h.click('Computer'); await settle(); assert.match(h.$('dialog-content').textContent, /No paired computer/); assert.equal(h.$('dialog-content').querySelector('a').href,'https://www.moleculedept.com/studio-chrome-setup.html'); assert.equal(h.$('dialog-content').querySelector('a[href$="/downloads/pure-studio-companion.zip"]').href,'https://www.moleculedept.com/downloads/pure-studio-companion.zip'); form = h.$('dialog-content').querySelector('form'); submit(h, form); await settle(); assert.match(h.$('dialog-content').textContent, /FIXTURE-CODE/); assert.equal(h.api.devices.length, 0); assert.equal(calls(h.api, 'device_pair_start')[0].body.allow_shell, false);
});
test('OAuth return opens the real connection panel and unverified service costs stay disabled', async t => {
  const api = fixture(); api.initialHash = '#connections'; api.connections.push({ id: id(89), version: 1, name: 'Account service', endpoint: 'https://tools.example.test/mcp', auth_type: 'oauth', state: 'needs_authorization', cost_kind: 'unknown' });
  const h = await harness(t, api); assert.equal(h.$('dialog').open, true); assert.equal(h.window.location.hash, ''); h.click('Authorize'); await settle();
  assert.equal(h.$('dialog-content').querySelector('a').href, 'https://accounts.example.test/authorize'); assert.equal(calls(api, 'connection_authorize')[0].body.id, id(89));
  api.connections[0].state = 'connected'; h.click('Plugins'); await settle(); assert.equal(h.$('dialog-content').querySelector('input[type=checkbox]').disabled, true); assert.match(h.$('dialog-content').textContent, /Tool execution is paused/);
});
test('Stop calls durable cancellation while leaving the page only detaches the stream', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Do some work.'); const run = api.runs[0]; api.delta(run, 'Partial work.'); await settle(); h.$('stop').click(); await settle(); assert.equal(calls(api, 'run_cancel').length, 1); assert.equal(run.status, 'cancelled'); assert.match(h.$('messages').textContent, /Partial work/);
  await h.send('Another task.'); const second = api.runs.at(-1); h.window.dispatchEvent(new h.window.Event('pagehide')); await settle(); assert.equal(calls(api, 'run_cancel').length, 1); assert.equal(second.status, 'running');
});
test('Stop finishes a saved waiting run even when cancellation initially only sets a durable flag', async t => {
  const api = fixture(); api.mode = 'hold'; api.deferCancel = true; const h = await harness(t, api); await h.send('Wait for a device.'); const run = api.runs[0]; api.wait(run, { step_key: 'tool:0:0', name: 'read_file', args: {} }); await settle();
  h.$('stop').click(); await settle(); assert.equal(calls(api, 'run_cancel').length, 1); assert.equal(calls(api, 'run_continue').length, 1); assert.equal(run.status, 'cancelled'); assert.equal(h.$('stop').hidden, true);
});
test('quota waits show the local retry time through live updates and saved replay without automatic retries', async t => {
  const previousTimezone = process.env.TZ; process.env.TZ = 'America/Toronto';
  t.after(() => { if (previousTimezone === undefined) delete process.env.TZ; else process.env.TZ = previousTimezone; });
  const api = fixture(); api.mode = 'hold'; api.pageSize = 2; const h = await harness(t, api); await h.send('Review this file.'); const run = api.runs[0];
  const waiting = { run_id: run.id, seq: ++run.last_seq, type: 'waiting', payload: { reason: 'FREE_DAILY_LIMIT', message: 'The free daily allowance is exhausted.', retryable: true, retry_at: '2026-11-30T00:00:00.000Z', limit_source: 'openrouter_free_tier_daily' } };
  run.status = 'waiting'; run.events.push(waiting); run.emit(waiting); run.controller.close(); run.emit = null; run.controller = null;
  await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.match(h.$('run').textContent, /free daily allowance is exhausted/); assert.match(h.$('run').textContent, /Retry after Nov 29, 2026, 7:00 (?:PM|p\.m\.) EST/);
  assert.equal(calls(api, 'run_continue').length, 0);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.equal((h.$('run').textContent.match(/Retry after/g) || []).length, 1); assert.match(h.$('run').textContent, /Nov 29, 2026, 7:00 (?:PM|p\.m\.) EST/);
  assert.equal(calls(api, 'run_continue').length, 0);
  [...h.$('run').querySelectorAll('button')].find(item => item.textContent === 'Continue').click(); await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.equal(calls(api, 'run_continue').length, 1); assert.equal(run.status, 'completed'); assert.doesNotMatch(h.$('run').textContent, /Retry after|free daily allowance is exhausted/);
});
test('an invalid retry timestamp is never rendered as a date or restored as executable markup', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Wait for free capacity.'); const run = api.runs[0];
  const waiting = { run_id: run.id, seq: ++run.last_seq, type: 'waiting', payload: { reason: 'PROVIDER_RATE_LIMITED', message: 'Wait before continuing.', retryable: true, retry_at: '<img src=x onerror=alert(1)>' } };
  run.status = 'waiting'; run.events.push(waiting); run.emit(waiting); run.controller.close(); run.emit = null; run.controller = null;
  await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.match(h.$('run').textContent, /Wait before continuing/); assert.doesNotMatch(h.$('run').textContent, /Retry after|Invalid Date|onerror/); assert.equal(h.$('run').querySelector('img'), null);
  assert.equal(calls(api, 'run_continue').length, 0);
});
test('legacy route labels reflect the saved routing policy during live updates and after hydration', async t => {
  const h = await harness(t), runId = id(91), threadId = id(92);
  for (const mode of ['auto_free', 'fixed_free', 'fixed_paid']) {
    const routing = mode === 'auto_free' ? { mode } : { mode, model_id: mode === 'fixed_free' ? 'test/free' : 'test/paid' };
    const model = routing.model_id || 'openrouter/free', cost = mode === 'fixed_paid' ? 'paid' : 'free';
    const route = { run_id: runId, seq: 2, type: 'route_selected', payload: { model_id: model, reason: 'Selected by you.', cost_kind: cost } };
    const expected = mode === 'auto_free' ? 'Selected automatically from verified free models for the task.' : 'Selected by you.';
    const runs = h.window.PureStudioModules.runs({ allowed: () => true, api: async action => {
      if (action === 'run_start') {
        const events = [{ run_id: runId, seq: 1, type: 'run_started', payload: { run: { id: runId, thread_id: threadId, routing } } }, route,
          { run_id: runId, seq: 3, type: 'waiting', payload: { reason: 'PROVIDER_RATE_LIMITED', retryable: true } }];
        return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      // Older event history may lack the original routing policy until the saved run is accepted.
      return { run: { id: runId, thread_id: threadId, status: 'completed', last_seq: 2, routing }, events: [route] };
    } });
    await runs.start({ thread_id: threadId, routing }); assert.equal(runs.snapshot().route.reason, expected);
    assert.equal(runs.snapshot().route.model, model); assert.equal(runs.snapshot().route.cost_kind, cost);
    await runs.load(runId); assert.equal(runs.snapshot().route.reason, expected);
    assert.deepEqual(clone(runs.snapshot().routing), routing); runs.reset();
  }
});
test('missing model setup leaves projects/files/connections available while generation stays disabled', async t => {
  const api = fixture(); api.configured = false; const h = await harness(t, api); assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored'); assert.equal(h.$('attach-open').hidden, false); assert.equal(h.$('workspace-open').hidden, false); await h.send('Draft for later.'); assert.equal(calls(api, 'run_start').length, 0); await h.panel('Plugins'); assert.match(h.$('dialog-content').textContent, /Add MCP connection/);
});
test('an unconfigured timestamped empty catalogue shows an empty picker and cannot approve credits or lose the draft', async t => {
  const api = fixture(), fetch = api.fetch; api.configured = false; api.models = [];
  api.fetch = async (input, options) => {
    const response = await fetch(input, options);
    return new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'models' ? new Response(JSON.stringify({ models: [], configured: false, updated_at: '2026-11-29T12:00:00Z' }), { headers: { 'content-type': 'application/json' } }) : response;
  };
  const h = await harness(t, api); await h.send('Keep this draft while I connect Venice.'); h.openModels();
  assert.match(h.$('dialog-content').textContent, /No models in this category/);
  assert.doesNotMatch(h.$('dialog-content').textContent, /no verified zero-price|approve|credit-funded route/i);
  assert.equal(h.$('dialog-content').querySelector('[data-routing], [data-model]'), null);
  assert.equal(h.$('dialog-content').querySelector('form'), null); assert.equal(h.$('model-label').textContent, 'DeepSeek V4.1 Flash Uncensored');
  h.$('dialog-close').click(); assert.equal(h.$('input').value, 'Keep this draft while I connect Venice.'); assert.equal(h.$('send').disabled, true);
  assert.equal(calls(api, 'run_start').length, 0); assert.equal(calls(api, 'thread_save').length, 0);
});

test('a tool action presents its exact arguments and only the chosen decision resumes the run', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Prepare the file.');
  api.wait(api.runs[0], { step_key: 'tool:0:0', name: 'write_file', args: { path: 'plan.md', content: '<script>untrusted text</script>' } }); await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.match(h.$('run').textContent, /plan.md/); assert.equal(h.$('run').querySelector('script'), null); assert.equal(calls(api, 'run_approve').length, 0);
  [...h.$('run').querySelectorAll('button')].find(item => item.textContent === 'Skip action').click(); await settle();
  assert.equal(calls(api, 'run_approve')[0].body.step_key, 'tool:0:0'); assert.equal(calls(api, 'run_approve')[0].body.decision, 'deny'); assert.equal(calls(api, 'run_continue').length, 1); assert.match(h.$('messages').textContent, /reviewed work is complete/);
});

test('saved event replay deduplicates sequence numbers and does not speak old replies again', async t => {
  const h = await harness(t, fixture(), true); await h.send('Save a response.'); const run = h.api.runs[0]; run.events.splice(3, 0, clone(run.events[2]));
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await settle(); await new Promise(resolve => setTimeout(resolve, 85));
  assert.equal(h.$('messages').querySelectorAll('.is-assistant').length, 1); assert.equal(h.api.spoken.length, 0); assert.equal(calls(h.api, 'run_start').length, 1);
});

test('paginated saved runs restore every step without appending old deltas to the current snapshot', async t => {
  const api = fixture(); api.mode = 'hold'; api.pageSize = 2; const h = await harness(t, api);
  await h.send('Keep working.'); const run = api.runs[0]; api.delta(run, 'First '); api.delta(run, 'second '); api.delta(run, 'third.'); await settle();
  api.threads[0].messages.push({ role: 'assistant', content: 'I will check the source.', status: 'completed', request_id: run.request_id });
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await settle();
  const messages = h.$('messages').querySelectorAll('.is-assistant .st-message-content'); assert.equal(messages[0].textContent, 'I will check the source.'); assert.equal(messages[1].textContent, 'First second third.'); assert.ok(calls(api, 'run_events').length >= 2);
  assert.equal(messages.length, 2); assert.equal(calls(api, 'run_start').length, 1);
});

test('late saved-run responses cannot restore an owner’s work after logout', async t => {
  const api = fixture(); const h = await harness(t, api); await h.send('Private work.'); const run = api.runs[0]; h.$('new').click(); await settle();
  api.holdRunRead = true; h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await settle(); assert.ok(api.releaseRunRead);
  await h.window.PureAdminAuth.logout(); api.releaseRunRead(); await settle();
  assert.equal(h.$('messages').textContent, ''); assert.equal(h.$('run').textContent, ''); assert.equal(h.$('app').hidden, true);
});
test('a saved active run blocks duplicate sends while its activity list is still loading', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Start the work.'); const run = api.runs[0]; h.$('new').click(); await settle();
  api.holdRunsList = true; h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await settle(); assert.ok(api.releaseRunsList);
  await h.send('Do not duplicate this work.'); assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('input').value, 'Do not duplicate this work.'); assert.equal(h.$('send').disabled, true);
  api.releaseRunsList(); await settle();
  const row = h.$('thread-list').querySelector('[data-thread-id="' + run.thread_id + '"]');
  assert.match(row.title, /Active task/);
  assert.equal(row.closest('.st-chat-entry').querySelector('.st-chat-more').disabled, true);
});

test('scheduled tasks retain free routing when selected, remain scoped and report background readiness', async t => {
  const api = fixture(); api.projects.push({ id: id(80), name: 'Operations', version: 2 }); api.connections.push({ id: id(81), name: 'Free research', state: 'connected', cost_kind: 'free' }, { id: id(82), name: 'Paid tools', state: 'connected', cost_kind: 'paid' });
  api.settings = { value: { default_project_id: id(80), enabled_connection_ids: [id(81), id(82)] }, version: 1 };
  const h = await harness(t, api); await h.panel('Tasks'); assert.match(h.$('dialog-content').textContent, /Background execution needs setup/); h.click('New task');
  let form = h.$('dialog-content').querySelector('form'); form.elements.name.value = 'Supplier review'; form.elements.prompt.value = 'Review changes and prepare a summary.'; form.elements.next_run_at.value = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  form.elements.routing.value = 'auto_free';
  form.elements.repeat.value = 'interval'; form.elements.repeat.dispatchEvent(new h.window.Event('change')); form.elements.interval_hours.value = '6'; assert.equal(form.elements.project_id.value, id(80)); submit(h, form); await settle();
  const body = calls(api, 'schedule_save')[0].body; assert.equal(body.interval_minutes, 360); assert.equal(body.project_id, id(80)); assert.deepEqual(body.enabled_connection_ids, [id(81)]); assert.equal(body.enabled, true); assert.deepEqual(body.routing,{mode:'auto_free'}); assert.equal(Object.hasOwn(body, 'allow_paid'), false);
  assert.match(h.$('dialog-content').textContent, /Every 6 hours/); h.click('Edit'); form = h.$('dialog-content').querySelector('form'); form.elements.name.value = 'Updated review'; submit(h, form); await settle(); assert.equal(calls(api, 'schedule_save')[1].body.version, 1); assert.equal(api.schedules[0].name, 'Updated review');
  api.backgroundReady = true; h.click('Refresh tasks'); await settle(); assert.match(h.$('dialog-content').textContent, /Enabled tasks can run while Studio is closed/);
  h.click('Delete'); const confirm = [...h.$('dialog-content').querySelectorAll('.st-notice button')].find(item => item.textContent === 'Delete'); confirm.click(); await settle(); assert.equal(api.schedules.length, 0);
});

test('new schedules inherit the selected paid model and edits preserve their saved route', async t => {
  const api=fixture(),h=await harness(t,api);h.openModels();const filter=h.$('dialog-content').querySelector('select');filter.value='all';filter.dispatchEvent(new h.window.Event('change'));h.doc.querySelector('[data-model="test/paid"]').click();await settle();
  await h.panel('Tasks');h.click('New task');let form=h.$('dialog-content').querySelector('form');form.elements.name.value='Paid review';form.elements.prompt.value='Review the synthetic inputs.';form.elements.next_run_at.value=new Date(Date.now()+86400000).toISOString().slice(0,16);assert.match(form.elements.routing.selectedOptions[0].textContent,/Paid model.*credits/);submit(h,form);await settle();
  const paid={mode:'fixed_paid',model_id:'test/paid',allow_paid:true};assert.deepEqual(calls(api,'schedule_save')[0].body.routing,paid);
  h.$('dialog-close').click();h.$('new').click();await settle();await h.panel('Tasks');h.click('Edit');form=h.$('dialog-content').querySelector('form');form.elements.name.value='Renamed paid review';submit(h,form);await settle();assert.deepEqual(calls(api,'schedule_save')[1].body.routing,paid);
  h.click('Edit');form=h.$('dialog-content').querySelector('form');form.elements.routing.value='auto_free';submit(h,form);await settle();assert.deepEqual(calls(api,'schedule_save')[2].body.routing,{mode:'auto_free'});
});

test('a task whose model was removed says so and needs another model before it is saved', async t => {
  const api = fixture(); api.schedules.push({ id: id(90), version: 3, name: 'Old review', prompt: 'Review changes.', next_run_at: new Date(Date.now() + 86400000).toISOString(), interval_minutes: null, enabled: false, project_id: null, enabled_connection_ids: [], last_error: 'OpenAI models are no longer in Studio. Choose a Venice model.', routing: null });
  const h = await harness(t, api); h.$('rail-tasks').click(); await settle();
  assert.match(h.$('dialog-content').textContent, /No model\. Choose Edit to pick one\./); assert.match(h.$('dialog-content').textContent, /no longer in Studio/);
  h.click('Edit'); const form = h.$('dialog-content').querySelector('form'), routes = form.elements.routing;
  assert.equal(routes.value, ''); assert.equal(routes.required, true); assert.match(form.textContent, /The model this task was saved with is no longer in Studio/);
  submit(h, form); await settle(); assert.equal(calls(api, 'schedule_save').length, 0);
  routes.value = 'auto_free'; submit(h, form); await settle();
  assert.deepEqual([calls(api, 'schedule_save')[0].body.id, calls(api, 'schedule_save')[0].body.routing], [id(90), { mode: 'auto_free' }]);
});

test('workspace tabs support arrow/Home/End navigation and editor Cancel returns without saving', async t => {
  const h = await harness(t); await h.panel('Projects');
  const projects = h.doc.getElementById('st-workspace-tab-projects'); projects.focus(); projects.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await settle();
  assert.equal(h.doc.activeElement.id, 'st-workspace-tab-tasks'); assert.equal(h.doc.activeElement.getAttribute('aria-selected'), 'true'); assert.equal(h.$('dialog-content').querySelector('[role=tabpanel]').getAttribute('aria-labelledby'), 'st-workspace-tab-tasks');
  assert.equal(h.doc.getElementById('st-workspace-tab-memory'), null);
  h.doc.getElementById('st-workspace-tab-tasks').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'End', bubbles: true })); await settle(); assert.equal(h.doc.activeElement.id, 'st-workspace-tab-computer');
  h.doc.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true })); await settle(); assert.equal(h.doc.activeElement.id, 'st-workspace-tab-projects');
  await h.panel('Memory');
  assert.equal(h.$('dialog-title').textContent, 'Saved memory');
  assert.equal(h.$('dialog-content').querySelector('[role=tablist]'), null);
  h.click('New memory'); await settle(); assert.equal(h.doc.activeElement.name, 'title'); h.doc.activeElement.value = 'Unsaved note'; h.click('Cancel'); await settle(); assert.equal(calls(h.api, 'memory_save').length, 0); assert.match(h.$('dialog-content').textContent, /No saved memory/);
});
test('connection testing disables duplicate actions and exposes section errors with a working retry', async t => {
  const api = fixture(), fetch = api.fetch; api.connections.push({ id: id(81), name: 'Research', state: 'connected', cost_kind: 'free', tool_count: 2 }); let release, failList = false;
  api.fetch = async (input, options) => { const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio'); if (action === 'connections' && failList) return new Response('{"error":"Service unavailable"}', { status: 503 }); const response = await fetch(input, options); if (action === 'connection_test') return new Promise(resolve => { release = () => resolve(response); }); return response; };
  const h = await harness(t, api); await h.panel('Plugins'); h.click('Test'); h.click('Test'); await settle(); assert.equal(calls(api, 'connection_test').length, 1); assert.equal(h.$('dialog-content').querySelector('[role=tabpanel]').getAttribute('aria-busy'), 'true');
  release(); await settle(); failList = true; h.click('Plugins'); await settle(); assert.match(h.$('dialog-content').textContent, /could not be loaded/); failList = false; h.click('Try again'); await settle(); assert.match(h.$('dialog-content').textContent, /Research/);
});
test('files can be detached in the library and scope changes hide stale rows until their request finishes', async t => {
  const api = fixture(), h = await harness(t, api); await h.upload(); h.click('Detach'); assert.equal(h.$('attachments').hidden, true); h.click('Attach'); assert.equal(h.$('attachments').hidden, false);
  const fetch = api.fetch; let release;
  api.fetch = async (input, options) => { const response = await fetch(input, options); if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'files') return new Promise(resolve => { release = () => resolve(response); }); return response; }; h.window.fetch = api.fetch;
  const scope = h.$('dialog-content').querySelector('[name=file_scope]'); scope.value = 'workspace'; scope.dispatchEvent(new h.window.Event('change')); await settle();
  assert.match(h.$('dialog-content').querySelector('.st-resource-list').textContent, /Loading files/); assert.equal(h.$('dialog-content').querySelector('[aria-label="Detach quote.txt"]'), null);
  release(); await settle(); assert.ok(h.$('dialog-content').querySelector('[aria-label="Detach quote.txt"]'));
});
test('Gmail setup requires explicit OAuth client credentials and keeps them out of the connection listing', async t => {
  const h = await harness(t); await h.panel('Plugins'); await h.setupPlugin('gmail'); const form = h.$('dialog-content').querySelector('form');
  assert.equal(form.elements.endpoint.value, 'https://gmailmcp.googleapis.com/mcp/v1'); assert.equal(form.elements.auth_type.value, 'oauth'); assert.equal(form.elements.oauth_client_id.required, true); assert.equal(form.elements.oauth_client_secret.required, true); assert.equal(form.querySelector('details').open, true);
  submit(h, form); await settle(); assert.equal(calls(h.api, 'connection_save').length, 0);
  form.elements.oauth_client_id.value = 'synthetic-google-client'; form.elements.oauth_client_secret.value = 'synthetic-google-secret'; submit(h, form); assert.equal(form.elements.oauth_client_secret.value, ''); await settle();
  const body = calls(h.api, 'connection_save')[0].body; assert.equal(body.oauth_client_id, 'synthetic-google-client'); assert.equal(body.oauth_client_secret, 'synthetic-google-secret'); assert.equal(body.allow_writes, false); assert.doesNotMatch(h.$('dialog-content').textContent, /synthetic-google-secret/); assert.match(h.$('dialog-content').textContent, /Needs authorization/);
});
test('enabling Stripe changes opens provider consent while its existing Work grant stays read-only', async t => {
  const api = fixture(); api.connections = [{ id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com/', auth_type: 'oauth', state: 'connected', cost_kind: 'free', allow_writes: false, tool_count: 11, version: 4 }];
  api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 };
  const h = await harness(t, api); await h.panel('Plugins'); assert.match(h.$('dialog-content').textContent, /Read access/);
  h.click('Enable changes'); await settle();
  assert.equal(calls(api, 'connection_save').length, 1); assert.equal(calls(api, 'connection_save')[0].body.allow_writes, true);
  assert.equal(api.connections[0].allow_writes, false); assert.equal(api.connections[0].state, 'connected'); assert.equal(api.connections[0].authorization_pending, true);
  assert.equal(calls(api, 'connection_authorize').length, 1); assert.equal(calls(api, 'connection_authorize')[0].body.version, 5);
  assert.match(h.$('dialog-content').textContent, /Changes awaiting authorization/); assert.doesNotMatch(h.$('dialog-content').textContent, /Changes enabled/);
  const link = h.$('dialog-content').querySelector('[data-authorization-link]'); assert.equal(link.href, 'https://accounts.example.test/authorize'); assert.equal(h.doc.activeElement, link);
  assert.equal(h.$('dialog-content').querySelector('[data-stripe-work-selection]').checked, true);
  h.click('Edit'); const form = h.$('dialog-content').querySelector('form'); assert.equal(form.querySelector('.st-toggle-row input').checked, true); assert.match(form.textContent, /Read and write/);
  assert.equal(calls(api, 'run_start').length, 0);
});
test('existing OAuth accounts renew in place and new presets default to read-only', async t => {
  const api = fixture(); api.connections = [{ id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com/', auth_type: 'oauth', state: 'connected', cost_kind: 'free', allow_writes: true, tool_count: 11, version: 4 }];
  const h = await harness(t, api); await h.panel('Plugins'); h.click('Reconnect'); await settle(); assert.equal(calls(api, 'connection_authorize').length, 1); assert.equal(calls(api, 'connection_save').length, 0);
  h.click('Browse plugins');
  const search = h.doc.querySelector('[aria-label="Search plugins"]');
  search.value = 'Stripe'; search.dispatchEvent(new h.window.Event('input'));
  const stripe = h.doc.querySelector('.st-plugin-directory [data-plugin="stripe"]');
  assert.match(stripe.textContent,/Connected/);
  assert.equal(stripe.querySelector('[aria-label="Set up Stripe"]'),null);
  assert.ok(stripe.querySelector('[aria-label="Manage permissions for Stripe"]'));
  h.click('My plugins'); await h.setupPlugin('github');
  const form = h.$('dialog-content').querySelector('form'), writes = form.querySelector('.st-toggle-row input');
  assert.equal(writes.checked,false);
  writes.checked = true; writes.dispatchEvent(new h.window.Event('change'));
  const approval = [...form.querySelectorAll('.st-toggle-row')].find(row => /Require approval/.test(row.textContent));
  assert.equal(approval.hidden,false); assert.equal(approval.querySelector('input').checked,true);
});
test('configured Stripe read access is tested before the UI claims it is connected', async t => {
  const api = fixture(), fetch = api.fetch;
  api.fetch = async (input, options) => { const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio'); if (action === 'connections') return new Response(JSON.stringify({ connections: [], native_services: [{ id: 'stripe', name: 'Stripe', configured: true, access: 'read_only', tool_count: 4 }] }), { headers: { 'content-type': 'application/json' } }); if (action === 'native_service_test') { api.nativeProbe = JSON.parse(options.body); return new Response(JSON.stringify({ service: { id: 'stripe', name: 'Stripe', configured: true, connected: true, access: 'read_only', mode: 'live' } }), { headers: { 'content-type': 'application/json' } }); } return fetch(input, options); };
  const h = await harness(t, api); await h.panel('Plugins'); assert.match(h.$('dialog-content').textContent, /Server key configured/); assert.doesNotMatch(h.$('dialog-content').textContent, /Connected · read only/);
  h.click('Test access'); await settle(); assert.deepEqual(api.nativeProbe, { service: 'stripe' }); assert.match(h.$('dialog-content').textContent, /Connected · read only · live account/);
  h.$('dialog-close').click(); await h.send('Inspect the account.'); assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, []);
});

test('selected official Stripe OAuth hides the duplicate native card and follows explicit Work selection changes', async t => {
  const api = fixture(), fetch = api.fetch, connection = { id: id(81), name: 'Billing account', endpoint: 'https://mcp.stripe.com/', auth_type: 'oauth', state: 'connected', cost_kind: 'free', tool_count: 11, version: 1 };
  api.connections = [connection]; api.settings = { value: { enabled_connection_ids: [connection.id] }, version: 1 };
  api.fetch = async (input, options) => { if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'connections') return new Response(JSON.stringify({ connections: api.connections, native_services: [{ id: 'stripe', name: 'Stripe', configured: true, access: 'read_only', tool_count: 4 }] }), { headers: { 'content-type': 'application/json' } }); return fetch(input, options); };
  const h = await harness(t, api); await h.panel('Plugins');
  const fallback = h.$('dialog-content').querySelector('[data-native-service="stripe"]'), account = [...h.$('dialog-content').querySelectorAll('.st-connection-card')].find(row => row.querySelector('strong')?.textContent === 'Billing account'), use = account.querySelector('input[type=checkbox]');
  assert.equal(fallback.hidden, true); assert.equal(use.checked, true); assert.equal(use.disabled, false);
  assert.equal([...h.$('dialog-content').querySelectorAll('.st-connection-card')].filter(row => !row.hidden).length, 1);
  use.checked = false; use.dispatchEvent(new h.window.Event('change')); await settle(); assert.equal(fallback.hidden, false); assert.deepEqual(api.settings.value.enabled_connection_ids, []);
  use.checked = true; use.dispatchEvent(new h.window.Event('change')); await settle(); assert.equal(fallback.hidden, true); assert.deepEqual(api.settings.value.enabled_connection_ids, [connection.id]);
  h.$('dialog-close').click(); await h.send('Inspect Stripe through the connected account.');
  assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, [connection.id]); assert.equal(calls(api, 'native_service_test').length, 0);
});

test('an expired selected Stripe OAuth account blocks silent fallback but can be explicitly removed from Work', async t => {
  const api = fixture(), fetch = api.fetch, connection = { id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com', auth_type: 'oauth', state: 'needs_authorization', cost_kind: 'free', tool_count: 0, version: 1 };
  api.connections = [connection]; api.settings = { value: { enabled_connection_ids: [connection.id] }, version: 1 };
  api.fetch = async (input, options) => { if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'connections') return new Response(JSON.stringify({ connections: api.connections, native_services: [{ id: 'stripe', name: 'Stripe', configured: true, access: 'read_only', tool_count: 4 }] }), { headers: { 'content-type': 'application/json' } }); return fetch(input, options); };
  const h = await harness(t, api); await h.send('Compare 10 and 20.');
  assert.equal(calls(api, 'run_start').length, 1);
  assert.deepEqual(calls(api, 'run_start')[0].body.enabled_connection_ids, [connection.id]);
  await h.panel('Plugins');
  const fallback = h.$('dialog-content').querySelector('[data-native-service="stripe"]'), use = h.$('dialog-content').querySelector('.st-connection-card:not([data-native-service]) input[type=checkbox]');
  assert.equal(fallback.hidden, true); assert.equal(use.checked, true); assert.equal(use.disabled, false);
  use.checked = false; use.dispatchEvent(new h.window.Event('change')); await settle(); assert.equal(fallback.hidden, false); assert.equal(use.disabled, true); assert.deepEqual(api.settings.value.enabled_connection_ids, []);
  assert.equal(calls(api, 'native_service_test').length, 0);
});

test('OAuth return view reconciles the Stripe card and checkbox when saved preferences arrive after connections', async t => {
  const api = fixture(), fetch = api.fetch, releases = [];
  api.initialHash = '#connections'; api.connections = [{ id: id(81), name: 'Stripe', endpoint: 'https://mcp.stripe.com/', auth_type: 'oauth', state: 'connected', cost_kind: 'free', tool_count: 11, version: 1 }];
  api.settings = { value: { enabled_connection_ids: [id(81)] }, version: 1 };
  api.fetch = async (input, options) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio');
    if (action === 'connections') return new Response(JSON.stringify({ connections: api.connections, native_services: [{ id: 'stripe', name: 'Stripe', configured: true, access: 'read_only', tool_count: 4 }] }), { headers: { 'content-type': 'application/json' } });
    const response = await fetch(input, options);
    return action === 'settings' ? new Promise(resolve => releases.push(() => resolve(response))) : response;
  };
  const h = await harness(t, api), fallback = h.$('dialog-content').querySelector('[data-native-service="stripe"]'), use = h.$('dialog-content').querySelector('[data-stripe-work-selection]');
  assert.ok(fallback && use); assert.ok(releases.length); assert.equal(use.checked, false);
  releases.forEach(release => release()); await settle();
  assert.equal(use.checked, true); assert.equal(fallback.hidden, true); assert.equal(calls(api, 'settings_save').length, 0);
});
test('native Connections routes reopen the retained workspace without reloading or discarding a draft', async t => {
  const h = await harness(t); await h.send('A conversation to retain.');
  const threadsBefore = calls(h.api, 'threads').length, savedId = h.api.threads[0].id;
  h.$('input').value = 'Keep this unfinished message.';
  for (let attempt = 0; attempt < 2; attempt++) {
    h.window.history.replaceState(null, '', '/admin-studio.html#connections');
    h.window.dispatchEvent(new h.window.CustomEvent('pure-studio-route', { detail: { hash: '#connections' } })); await settle();
    assert.equal(h.$('dialog').open, true); assert.equal(h.$('dialog-title').textContent, 'Workspace'); assert.equal(h.doc.getElementById('st-workspace-tab-connections').getAttribute('aria-selected'), 'true');
    assert.match(h.$('dialog-content').textContent, /Add MCP connection/); assert.equal(h.window.location.hash, '');
    h.$('dialog-close').click(); assert.equal(h.$('input').value, 'Keep this unfinished message.');
    assert.match(h.$('messages').textContent, /A conversation to retain/);
  }
  assert.equal(calls(h.api, 'threads').length, threadsBefore); assert.equal(h.api.threads[0].id, savedId); assert.equal(calls(h.api, 'run_start').length, 1);
});
test('Connections opens after authentication status even when model and conversation loading are still pending', async t => {
  const api = fixture(), fetch = api.fetch, releases = new Map(); api.initialHash = '#connections';
  api.fetch = async (input, options) => {
    const response = await fetch(input, options), action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio');
    return ['models', 'threads'].includes(action) ? new Promise(resolve => releases.set(action, () => resolve(response))) : response;
  };
  const h = await harness(t, api); assert.equal(releases.size, 2);
  assert.equal(h.$('dialog').open, true); assert.equal(h.$('dialog-title').textContent, 'Workspace'); assert.equal(h.doc.getElementById('st-workspace-tab-connections').getAttribute('aria-selected'), 'true');
  assert.match(h.$('dialog-content').textContent, /Add MCP connection/); assert.equal(calls(api, 'run_start').length, 0);
  for (const release of releases.values()) release(); await settle();
  assert.equal(h.$('dialog').open, true); assert.equal(h.$('dialog-title').textContent, 'Workspace'); assert.equal(h.doc.getElementById('st-workspace-tab-connections').getAttribute('aria-selected'), 'true');
});

test('workspace editor and tab transitions reset modal scroll without changing it after asynchronous data arrives', async t => {
  const api = fixture(), h = await harness(t, api); await h.panel('Plugins');
  const dialog = h.$('dialog'), content = h.$('dialog-content'); dialog.scrollTop = 600; content.scrollTop = 300; content.querySelector('[role=tabpanel]').scrollTop = 200;
  await h.setupPlugin('gmail'); await settle(); assert.equal(dialog.scrollTop, 0); assert.equal(content.scrollTop, 0); assert.equal(content.querySelector('[role=tabpanel]').scrollTop, 0); assert.equal(h.doc.activeElement.name, 'name');
  dialog.scrollTop = 500; content.scrollTop = 200; h.click('Cancel'); await settle(); assert.equal(dialog.scrollTop, 0); assert.equal(content.scrollTop, 0);
  const fetch = api.fetch; let release;
  api.fetch = async (input, options) => { const response = await fetch(input, options); if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'devices') return new Promise(resolve => { release = () => resolve(response); }); return response; }; h.window.fetch = api.fetch;
  h.click('Computer'); await settle(); dialog.scrollTop = 80; content.scrollTop = 120; release(); await settle(); assert.equal(dialog.scrollTop, 80); assert.equal(content.scrollTop, 120);
});
test('saved file rows never render NaN when their size metadata is absent or invalid', async t => {
  const api = fixture(); api.files = [{ id: id(91), name: 'unknown-size.txt', mime: 'text/plain', status: 'ready', kind: 'upload', version: 1, extraction: { status: 'ready' } }, { id: id(92), name: 'invalid-size.txt', mime: 'text/plain', status: 'ready', kind: 'upload', version: 1, size: 'invalid', extraction: { status: 'ready' } }];
  const h = await harness(t, api); await h.openFiles(); const text = h.$('dialog-content').querySelector('.st-resource-list').textContent; assert.doesNotMatch(text, /NaN/); assert.equal((text.match(/Size unavailable/g) || []).length, 2);
});

const activityEvent = (run, type, payload) => { const value = { run_id: run.id, seq: ++run.last_seq, type, payload }; run.events.push(value); run.emit?.(value); return value; };
const paintActivity = async () => { await settle(); await new Promise(resolve => setTimeout(resolve, 90)); await settle(); };

function visualClock(h, frames = true) {
  const set = h.window.setTimeout.bind(h.window), clear = h.window.clearTimeout.bind(h.window), pending = new Map(); let id = 2000000;
  h.window.setTimeout = (callback, delay, ...args) => { if (delay === 70 || delay === 16) { const key = ++id; pending.set(key, () => callback(...args)); return key; } return set(callback, delay, ...args); };
  h.window.clearTimeout = key => { if (!pending.delete(key)) clear(key); };
  h.window.requestAnimationFrame = frames ? callback => { const key = ++id; pending.set(key, callback); return key; } : undefined;
  h.window.cancelAnimationFrame = key => pending.delete(key);
  return { flush() { const callbacks = [...pending.values()]; pending.clear(); for (const callback of callbacks) callback(); } };
}

for (const frames of [true, false]) test('modern text streaming paints its first token immediately and batches a burst with ' + (frames ? 'animation frames' : 'a timer fallback'), async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Write the analysis.'); const run = api.runs[0]; await paintActivity();
  const clock = visualClock(h, frames), replace = h.window.Element.prototype.replaceChildren; let paints = 0;
  h.window.Element.prototype.replaceChildren = function (...args) { if (this.matches('.st-message-content') && this.closest('.is-assistant')) paints++; return replace.apply(this, args); };
  const user = h.$('messages').querySelector('.is-user'); api.delta(run, 'First'); await settle();
  assert.equal(h.$('messages').querySelector('.is-assistant .st-message-content').textContent, 'First'); assert.equal(paints, 1);
  for (let i = 0; i < 200; i++) api.delta(run, ' fragment'); await settle();
  assert.equal(paints, 1, '200 additional fragments wait for one visual paint instead of rebuilding the reply 200 times');
  clock.flush(); assert.equal(paints, 2); assert.equal(h.$('messages').querySelector('.is-assistant .st-message-content').textContent, run.output_text);
  assert.equal(h.$('messages').querySelector('.is-user'), user, 'streaming keeps the existing conversation DOM');
  api.delta(run, '\n\n**Final result**'); await settle(); api.finish(run); await settle(); clock.flush();
  assert.equal(h.$('messages').querySelectorAll('.is-assistant').length, 1); assert.equal(h.$('messages').querySelector('.is-assistant strong').textContent, 'Final result');
  assert.equal(h.$('stop').hidden, true); assert.equal(calls(api, 'run_start').length, 1);
});

test('queued text paints cannot append an old response after changing conversations', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Earlier task.'); const run = api.runs[0]; await paintActivity();
  const clock = visualClock(h); api.delta(run, 'First'); await settle(); api.delta(run, ' pending old text'); await settle();
  h.$('new').click(); await settle(); clock.flush();
  assert.doesNotMatch(h.$('messages').textContent, /First|pending old text/); assert.equal(h.$('messages').querySelector('.is-assistant'), null);
  assert.equal(calls(api, 'run_cancel').length, 0, 'changing conversations does not cancel durable work');
});

test('quiet progress updates do not repeatedly measure an unchanged composer', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Review the task.'); const run = api.runs[0]; await paintActivity();
  const computed = h.window.getComputedStyle; let measurements = 0;
  h.window.getComputedStyle = function (element, ...args) { if (element === h.$('input')) measurements++; return computed.call(this, element, ...args); };
  for (let i = 1; i <= 20; i++) activityEvent(run, 'progress', { phase: 'model', message: 'Reviewing the request.', elapsed_ms: i * 15000 });
  await paintActivity(); assert.equal(measurements, 0, 'unchanged activity does not force textarea style/layout measurements');
  assert.doesNotMatch(h.$('run').textContent, /Reviewing the request/); assert.equal(h.$('run').querySelector('.st-activity-label').textContent, 'Thinking'); assert.equal(h.$('stop').disabled, false);
  h.$('input').value = 'Use the latest figures.'; h.$('input').dispatchEvent(new h.window.Event('input'));
  assert.equal(measurements, 1); assert.equal(h.$('send').disabled, false); assert.equal(h.$('composer').classList.contains('st-steering'), true);
  h.window.dispatchEvent(new h.window.Event('resize')); assert.equal(measurements, 2, 'viewport changes still remeasure the draft');
});

test('a terminal Stop receipt reconciles the conversation and files once', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('A long task.'); const run = api.runs[0];
  api.delta(run, 'Saved partial response.'); await settle(); const before = calls(api, 'files').length;
  h.$('stop').click(); await settle();
  assert.equal(calls(api, 'files').length - before, 1, 'the same terminal state from SSE and Stop response is reconciled once');
  assert.equal(h.$('messages').querySelectorAll('.is-assistant').length, 1); assert.match(h.$('messages').textContent, /Saved partial response/); assert.equal(h.$('stop').hidden, true);
});

test('selecting a saved conversation requests its scoped file list once', async t => {
  const h = await harness(t); await h.send('A saved answer.'); const thread = h.api.threads[0]; h.$('new').click(); await settle();
  const before = calls(h.api, 'files').length; h.doc.querySelector('[data-thread-id="' + thread.id + '"]').click(); await settle();
  assert.equal(calls(h.api, 'files').length - before, 1); assert.match(h.$('messages').textContent, /A useful result/);
});

test('fresh Work settings do not reload an unchanged default project or its files', async t => {
  const api = fixture(); api.mode = 'hold'; api.projects = [{ id: id(80), name: 'Operations', version: 1 }]; api.settings = { value: { default_project_id: id(80) }, version: 1 };
  const h = await harness(t, api), before = calls(api, 'files').length, settingsBefore = calls(api, 'settings').length;
  await h.send('Use the current Operations project.');
  assert.equal(calls(api, 'settings').length, settingsBefore + 1, 'Work still checks current saved preferences');
  assert.equal(calls(api, 'files').length, before, 'the unchanged project does not cause an extra file-list request');
  assert.equal(calls(api, 'run_start')[0].body.project_id, id(80));
});

test('plain activity preserves expanded details and keyboard focus during tokens and replays completed work', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Inspect the page and update the file.'); const run = api.runs[0]; await paintActivity();
  const row = key => h.$('run').querySelector('[data-step-id="' + key + '"]');
  assert.equal(row(id(90)).dataset.status, 'completed'); assert.equal(row(id(90)).querySelector('.st-step-label').textContent, 'Read files');
  activityEvent(run, 'tool_started', { step_id: id(91), name: 'computer_action', activity: 'run_commands', summary: 'Run the requested shell command.' }); await paintActivity();
  const active = row(id(91)); assert.equal(active.dataset.status, 'running'); assert.equal(active.querySelector('.st-step-label').textContent, 'Running commands'); assert.equal(active.open, false); assert.equal(active.querySelector('svg,img,.st-step-meta'), null);
  assert.equal(h.$('run').querySelector('.st-activity-status').dataset.hasActiveStep, 'true'); const group = h.$('run').querySelector('.st-activity-disclosure'); assert.equal(group.open, false); group.open = true; active.open = true; active.querySelector('summary').focus(); const activity = h.$('run').firstChild;
  api.delta(run, 'The page inspection is underway.'); await paintActivity(); assert.equal(h.$('run').firstChild, activity); assert.equal(row(id(91)), active); assert.equal(h.doc.activeElement, active.querySelector('summary'));
  activityEvent(run, 'tool_result', { step_id: id(91), name: 'computer_action', content: '<script>window.insecure=true</script>Command completed.' }); await paintActivity();
  assert.equal(row(id(91)).dataset.status, 'completed'); assert.equal(row(id(91)).querySelector('.st-step-label').textContent, 'Ran commands'); assert.equal(row(id(91)).open, true); assert.equal(h.doc.activeElement, row(id(91)).querySelector('summary')); assert.equal(row(id(91)).querySelector('script,pre,code,img,svg'), null); assert.doesNotMatch(row(id(91)).textContent, /window.insecure|computer_action/);
  activityEvent(run, 'tool_started', { step_id: id(92), name: 'computer_action', activity: 'inspect_page', app: 'chromium' }); await paintActivity();
  assert.equal(row(id(92)).querySelector('summary').getAttribute('aria-label'), 'Checking a page'); assert.match(row(id(92)).querySelector('img').src,/studio-apps\/chromium\.svg$/);
  activityEvent(run, 'tool_result', { step_id: id(92), name: 'computer_action', content: 'Observed the rendered page.' }); api.finish(run); await paintActivity();
  assert.equal(row(id(92)).querySelector('.st-step-label').textContent, 'Checked a page'); assert.equal(h.$('run').querySelector('[data-status=running]'), null); assert.equal(h.$('run').querySelector('.st-activity-disclosure').open, true); assert.match(h.$('run').querySelector('.st-activity-toggle').textContent, /^Worked/);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(h.$('run').querySelector('.st-activity-disclosure').open, false); assert.equal(h.$('run').querySelectorAll('.st-step').length, 3); assert.equal(row(id(91)).querySelector('.st-step-label').textContent, 'Ran commands'); assert.equal(row(id(92)).querySelector('.st-step-label').textContent, 'Checked a page'); assert.match(row(id(92)).querySelector('img').src,/studio-apps\/chromium\.svg$/); assert.equal(calls(api, 'run_start').length, 1);
});

test('saved connection JSON becomes one short human summary without payloads or completion badges', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Check the connections.'); const run = api.runs[0];
  const records = ['GitHub', 'Vercel', 'Supabase', 'Tavily', 'Gmail', 'Stripe'].map((name, index) => ({ id: id(101 + index), name, state: 'connected', allow_writes: index < 4, cost_kind: 'free', tool_count: 25 }));
  activityEvent(run, 'tool_started', { step_id: id(99), name: 'list_connections', activity: 'connections', summary: 'Check the account connections enabled for this task.' });
  activityEvent(run, 'tool_result', { step_id: id(99), name: 'list_connections', activity: 'connections', content: JSON.stringify(records) }); api.finish(run); await paintActivity();
  const check = () => { const row = h.$('run').querySelector('[data-step-id="' + id(99) + '"]'); assert.ok(row); row.open = true; assert.equal(row.querySelector('summary').textContent, 'Checked connections'); assert.equal(row.querySelector('.st-step-details').textContent, 'Checked the six connected apps. Two currently allow viewing only.'); assert.equal(row.querySelector('pre,code,strong,img,svg,.st-step-meta'), null); assert.doesNotMatch(row.textContent, /list_connections|allow_writes|tool_count|11111111|GitHub|Stripe|Completed|\{\s*"/); assert.ok(row.textContent.length < 120); };
  check(); h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity(); check(); assert.equal(calls(api, 'run_start').length, 1);
});

for (const reason of ['awaiting_tool', 'approval_required', 'PROVIDER_RATE_LIMITED']) test('activity pauses honestly for ' + reason + ' and cancellation never completes an unfinished tool', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Run the task.'); const run = api.runs[0];
  activityEvent(run, 'tool_started', { step_id: id(91), name: 'computer_action', activity: 'run_commands' }); run.status = 'waiting'; activityEvent(run, 'waiting', { reason, message: 'Waiting for the next step.', retryable: reason !== 'approval_required', ...(reason === 'approval_required' ? { approval: { step_key: 'tool:1:0', name: 'computer_action', args: { operation: 'shell' } } } : {}) }); await paintActivity();
  const row = h.$('run').querySelector('[data-step-id="' + id(91) + '"]'); assert.equal(row.dataset.status, reason === 'awaiting_tool' ? 'running' : 'waiting'); assert.equal(row.querySelector('.st-step-label').textContent, reason === 'awaiting_tool' ? 'Running commands' : 'Paused while running commands'); assert.equal(row.querySelector('.st-step-meta'), null); assert.doesNotMatch(row.querySelector('.st-step-label').textContent, /Ran commands/);
  if (reason === 'approval_required') assert.match(h.$('run').textContent, /Approve action/); else if(reason==='awaiting_tool'){assert.match(h.$('run').textContent,/Running commands/);assert.doesNotMatch(h.$('run').textContent,/Continue|Waiting for the connected/);}else assert.ok([...h.$('run').querySelectorAll('button')].some(button => button.textContent === 'Continue'));
  api.finish(run, 'cancelled'); await paintActivity(); const stopped = h.$('run').querySelector('[data-step-id="' + id(91) + '"]'); assert.equal(stopped.dataset.status, 'cancelled'); assert.equal(stopped.querySelector('.st-step-label').textContent, 'Stopped this step'); assert.equal(stopped.querySelector('.st-step-meta'), null); assert.equal(h.$('run').querySelector('[data-status=running]'), null);
});

test('tool errors and interrupted runs stay static with clear failure text and no successful completion claims', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Inspect the deployment.'); const run = api.runs[0];
  activityEvent(run, 'tool_started', { step_id: id(91), name: 'call_connection_tool', activity: 'read_records', app: 'vercel' });
  activityEvent(run, 'tool_result', { step_id: id(91), name: 'call_connection_tool', content: 'The service rejected the request.', error: { code: 'TOOL_REPORTED_ERROR' } });
  activityEvent(run, 'tool_started', { step_id: id(92), name: 'unknown_tool', activity: '<svg onload=alert(1)>', app: 'https://unknown.example/logo.svg' }); await paintActivity();
  const failed = h.$('run').querySelector('[data-step-id="' + id(91) + '"]'), unknown = h.$('run').querySelector('[data-step-id="' + id(92) + '"]'); assert.equal(failed.dataset.status, 'failed'); assert.equal(failed.querySelector('.st-step-label').textContent, 'Could not check the records'); assert.match(failed.querySelector('img').src,/studio-apps\/vercel\.svg$/); assert.equal(unknown.dataset.activity, 'tool'); assert.equal(unknown.querySelector('img'), null);
  run.status = 'failed'; api.threads[0].active_run_id = null; activityEvent(run, 'run_failed', { run: { id: run.id, thread_id: run.thread_id, status: 'failed' }, message: 'Execution was interrupted.' }); run.controller.close(); run.controller = null; run.emit = null; await paintActivity();
  const interrupted = h.$('run').querySelector('[data-step-id="' + id(92) + '"]'); assert.equal(interrupted.dataset.status, 'waiting'); assert.equal(interrupted.querySelector('.st-step-label').textContent, 'Step interrupted'); assert.equal(interrupted.querySelector('.st-step-meta'), null); assert.equal(h.$('run').querySelector('[data-status=running]'), null); assert.equal(h.$('run').querySelector('.st-activity-status').dataset.state, 'failed'); assert.equal(h.$('run').querySelector('[onload]'), null);
});

test('one primary composer slot switches voice, send, and stop across drafts, attachments, and running tasks', async t => {
  const api = fixture(), h = await harness(t, api, true);
  const primary = expected => { assert.equal(h.$('composer').dataset.primaryAction, expected); assert.deepEqual(['voice-conversation', 'send', 'stop'].filter(id => !h.$(id).hidden), [expected === 'voice' ? 'voice-conversation' : expected]); };
  const draft = value => { h.$('input').value = value; h.$('input').dispatchEvent(new h.window.Event('input')); };
  primary('voice'); assert.ok(h.$('model-open').closest('.st-composer-actions'));
  draft('Please review this.'); primary('send'); assert.equal(h.$('send').disabled, false); draft(''); primary('voice');
  api.holdUpload = true; await h.upload(); primary('send'); assert.equal(h.$('send').disabled, true); api.releaseUpload(); await settle(); primary('send'); assert.equal(h.$('send').disabled, false);
  h.click('Detach'); primary('voice'); h.$('dialog-close').click(); api.mode = 'hold'; await h.send('Start the work.'); primary('stop');
  draft('Keep my next question.');
  assert.equal(h.$('composer').dataset.primaryAction, 'stop');
  assert.ok(h.$('composer').classList.contains('st-steering'));
  assert.deepEqual(['voice-conversation','send','stop'].filter(id => !h.$(id).hidden), ['send','stop']);
  h.$('stop').click(); await settle(); primary('send'); assert.equal(h.$('input').value, 'Keep my next question.');
  draft(''); primary('voice'); api.mode = 'complete'; await h.send('A quick follow-up.'); primary('voice'); assert.equal(calls(api, 'run_start').length, 2);
});
test('compact model rows hide raw IDs while preserving exact selections and detailed Summary', async t => {
  const api = fixture(), fullName = 'Venice: Qwen3 235B A22B Thinking Preview (free)', modelId = 'provider/qwen3-235b-a22b-thinking-preview'; api.models = [{ ...models[0], id: modelId, name: fullName }];
  const h = await harness(t, api); h.openModels(); const option = h.$('dialog-content').querySelector('[data-model="' + modelId + '"]'); assert.match(option.textContent, /Qwen3 235B A22B Thinking Preview/); assert.equal(option.dataset.model, modelId); assert.equal(option.textContent.includes(modelId), false); assert.equal(option.querySelector('.st-model-meta'), null); option.click(); await settle();
  assert.ok(h.$('model-label').textContent.length <= 28); assert.doesNotMatch(h.$('model-label').textContent, /Venice:|\(free\)|credits/); assert.ok(h.$('model-open').title.includes(modelId)); assert.ok(h.$('model-open').title.includes(fullName)); assert.ok(h.$('model-open').getAttribute('aria-label').includes(fullName)); assert.equal(h.$('model-open').getAttribute('aria-label').includes(modelId), false);
  h.$('summary-open').click(); assert.ok(h.$('summary-content').textContent.includes(fullName)); assert.ok(h.$('summary-content').textContent.includes(modelId)); assert.equal(calls(api, 'run_start').length, 0);
});
test('composer expands from the compact text width and collapses again when cleared without oscillating', async t => {
  const h = await harness(t), input = h.$('input'), composer = h.$('composer');
  Object.defineProperty(input, 'scrollHeight', { configurable: true, get() { return !input.value || input.value === 'Short' ? 36 : composer.classList.contains('is-expanded') ? 72 : 120; } });
  Object.defineProperty(input, 'clientHeight', { configurable: true, get() { return Number.parseFloat(input.style.height) || 36; } });
  const draft = value => { input.value = value; input.dispatchEvent(new h.window.Event('input')); };
  draft('Short'); assert.equal(composer.classList.contains('is-expanded'), false); assert.equal(input.style.height, '36px');
  draft('This longer message wraps in the compact available width.'); assert.equal(composer.classList.contains('is-expanded'), true); assert.equal(input.style.height, '72px');
  input.dispatchEvent(new h.window.Event('input')); assert.equal(composer.classList.contains('is-expanded'), true);
  draft(''); assert.equal(composer.classList.contains('is-expanded'), false); assert.equal(input.style.height, '36px'); assert.equal(composer.dataset.primaryAction, 'voice');
});
test('empty Enter never starts voice or inference and dictation remains reachable from Settings', async t => {
  const h = await harness(t, fixture(), true); h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await settle(); assert.equal(h.api.recognitions.length, 0); assert.equal(calls(h.api, 'run_start').length, 0);
  await h.settings(); h.click('Voice and dictation'); assert.equal(h.$('dialog-title').textContent, 'Dictation'); h.click('Start listening'); const capture = h.api.recognitions[0]; capture.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'My editable draft.' }, isFinal: true }] }); h.click('Use transcript'); assert.equal(h.$('input').value, 'My editable draft.'); assert.equal(h.$('composer').dataset.primaryAction, 'send'); assert.equal(h.$('voice-conversation').hidden, true); assert.equal(calls(h.api, 'run_start').length, 0);
});

function pause(run, payload) {
  const value = { run_id: run.id, seq: ++run.last_seq, type: 'waiting', payload };
  run.status = 'waiting'; run.events.push(value); run.emit(value); run.controller.close(); run.controller = null; run.emit = null;
}
const painted = async () => { await settle(); await new Promise(resolve => setTimeout(resolve, 90)); await settle(); };
const action = (h, label) => [...h.$('run').querySelectorAll('button')].find(item => item.textContent === label);
async function until(check) { for (let i = 0; i < 80 && !check(); i++) { await new Promise(resolve => setTimeout(resolve, 25)); await settle(); } assert.ok(check()); }

test('typing on a paused task gives the instruction and continues the same task', async t => {
  const api = fixture(); api.mode = 'hold'; const base = api.fetch;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return base(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body }); return new Response(JSON.stringify({ received: true, applied: false }), { headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api); await h.send('Submit the listing.');
  pause(api.runs[0], { reason: 'TOOL_INTERRUPTED', retryable: false, message: 'The browser connection ended.' }); await painted();
  assert.match(h.$('run').textContent, /The browser connection ended/); assert.ok(action(h, 'Continue')); assert.ok(action(h, 'End task'));
  assert.equal(h.$('stop').hidden, true, 'A paused task is not still responding');
  await h.send('continue'); await until(() => calls(api, 'run_continue').length === 1);
  assert.equal(calls(api, 'run_steer')[0].body.text, 'continue'); assert.equal(calls(api, 'run_start').length, 1); assert.equal(calls(api, 'run_cancel').length, 0);
});

test('a task the server can no longer lease carries on in a new task, and keeps the draft', async t => {
  const api = fixture(); api.mode = 'hold'; const base = api.fetch;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_continue') return base(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_continue', body });
    return new Response('event: resume_unavailable\ndata: ' + JSON.stringify({ run_id: body.run_id, type: 'resume_unavailable' }) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const h = await harness(t, api); await h.send('Submit the listing.');
  pause(api.runs[0], { reason: 'RECONCILIATION_REQUIRED', message: 'The last step was not recorded.' }); await painted();
  h.$('input').value = 'My next idea'; action(h, 'Continue').click(); await until(() => calls(api, 'run_start').length === 2);
  assert.equal(calls(api, 'run_continue').length, 1); assert.equal(calls(api, 'run_cancel').length, 1);
  assert.match(calls(api, 'run_start')[1].body.message.text, /may or may not have finished, so check/); assert.equal(h.$('input').value, 'My next idea');
});

test('queued work continues at once while its owner is present, once per saved position', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('A long task.');
  pause(api.runs[0], { reason: 'SLICE_LIMIT', retryable: true, message: 'Continuing.' }); api.runs[0].status = 'queued';
  await until(() => calls(api, 'run_continue').length === 1); assert.equal(calls(api, 'run_start').length, 1);
  await h.send('Another task.'); pause(api.runs[1], { reason: 'PROVIDER_UNAVAILABLE', retryable: true, message: 'The provider is unavailable.' }); api.runs[1].status = 'queued';
  await painted(); assert.equal(calls(api, 'run_continue').length, 1, 'A provider outage keeps the queue delay');
});

test('a stopped task shows one note', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Stop me.');
  const run = api.runs[0]; api.threads[0].messages.at(-1).status = 'stopped'; h.$('stop').click(); await painted();
  assert.equal(run.status, 'cancelled'); assert.equal(h.$('messages').querySelectorAll('.st-message-note').length, 1);
});

test('ordinary composer steering wakes an objective pause and continues it immediately', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold';
  api.fetch = async (input, options = {}) => {
    const action = new URL(input, 'https://www.moleculedept.com').searchParams.get('studio');
    if (action !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body), run = api.runs.find(item => item.id === body.run_id);
    api.calls.push({ action, body }); run.status = 'queued';
    return new Response(JSON.stringify({ received: true, applied: false, run: { id: run.id, status: run.status, mode: run.mode, thread_id: run.thread_id } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api); await h.send('Verify the saved task.');
  const run = api.runs[0]; run.status = 'waiting';
  const waiting = { run_id: run.id, seq: ++run.last_seq, type: 'waiting', payload: { reason: 'OBJECTIVES_UNRESOLVED', retryable: true, message: 'Review or steer the task.' } };
  run.events.push(waiting); run.emit(waiting); run.controller.close(); run.controller = null; run.emit = null; await settle();
  const before = api.calls.filter(call => call.action?.startsWith('run_events')).length;
  await h.send('Use the retained evidence.');
  assert.equal(calls(api, 'run_steer').length, 1); assert.equal(calls(api, 'run_steer')[0].body.run_id, run.id);
  assert.equal(calls(api, 'run_start').length, 1);
  assert.ok(api.calls.filter(call => call.action?.startsWith('run_events')).length > before);
  assert.equal(h.$('input').value, ''); await until(() => calls(api, 'run_continue').length === 1);
});

test('typed steering is a normal user bubble and an uncertain receipt retries the same instruction once', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let fail = true, release;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body });
    if (fail) return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ error: 'Receipt connection interrupted.' }), { status: 503 })); });
    return new Response(JSON.stringify({ received: true, applied: false }), { headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api); await h.send('Compare the supplier dates.');
  const run = api.runs[0], original = clone(calls(api, 'run_start')[0].body);
  await h.send('Keep the original objective and include delivery time.');
  const users = () => [...h.$('messages').querySelectorAll('article.is-user')];
  assert.equal(users().length, 2); assert.equal(users()[1].querySelector('.st-message-content').textContent, 'Keep the original objective and include delivery time.');
  assert.equal(users()[1].dataset.requestId, run.request_id); assert.ok(users()[1].querySelector('[aria-label="Copy your message"]'));
  assert.equal(h.$('messages').querySelector('.st-user'), null); assert.equal(h.$('send').disabled, true);
  h.$('composer').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true })); await settle(); assert.equal(calls(api, 'run_steer').length, 1);
  release(); await settle(); assert.match(users()[1].querySelector('.st-message-note').textContent, /not been confirmed/);
  assert.equal(h.$('input').value, 'Keep the original objective and include delivery time.');
  fail = false; await h.send(h.$('input').value); await paintActivity();
  assert.equal(calls(api, 'run_steer').length, 2); assert.equal(calls(api, 'run_steer')[0].body.request_id, calls(api, 'run_steer')[1].body.request_id);
  assert.equal(users().length, 2); assert.equal(users()[1].querySelector('.st-message-note'), null); assert.equal(h.$('input').value, '');
  assert.equal(h.$('notice').hidden, true); assert.doesNotMatch(h.$('run').textContent, /Instruction received|Instruction applied|Keep the original objective/);
  assert.equal(calls(api, 'run_start').length, 1); assert.deepEqual(calls(api, 'run_start')[0].body, original); assert.equal(calls(api, 'run_cancel').length, 0);
});

for (const inputMode of ['typed', 'voice']) test(inputMode + ' steering preserves old response text and places the next model response after its user message through replay', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let release;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body });
    return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ received: true, applied: true }), { headers: { 'Content-Type': 'application/json' } })); });
  };
  const h = await harness(t, api, inputMode === 'voice' ? 'native' : false);
  const initial = 'Compare supplier delivery dates.', followup = 'Keep that comparison and add domestic shipping.';
  if (inputMode === 'voice') { approveConversation(h.doc, h.api); api.spokenTurn(1, initial); await settle(); }
  else await h.send(initial);
  const run = api.runs[0], thread = api.threads[0]; api.delta(run, 'The first supplier ships on Monday.'); await paintActivity();
  if (inputMode === 'voice') { api.spokenTurn(2, followup); await settle(); }
  else await h.send(followup);
  assert.ok(release); api.delta(run, ' The second ships on Tuesday.'); await paintActivity();
  const firstAnswer = run.output_text;
  const transcript = () => [...h.$('messages').querySelectorAll('article:not([hidden])')].map(row => ({ role: row.classList.contains('is-user') ? 'user' : 'assistant', text: row.querySelector('.st-message-content').textContent }));
  assert.deepEqual(transcript(), [{ role: 'user', text: initial }, { role: 'assistant', text: firstAnswer }, { role: 'user', text: followup }]);
  // The real saved transcript projects all of these rows to the original run
  // request ID. The steering UUID exists separately in the receipt table.
  thread.messages.push({ id: id(301), role: 'assistant', content: firstAnswer, request_id: run.request_id, status: 'completed' },
    { id: id(302), role: 'user', content: followup, request_id: run.request_id, status: 'completed' });
  thread.version++;
  activityEvent(run, 'steer_applied', { request_ids: [calls(api, 'run_steer')[0].body.request_id] });
  activityEvent(run, 'route_selected', { model_id: run.selected_model }); run.output_text = '';
  api.delta(run, 'Domestic shipping is now included in the comparison.'); await paintActivity();
  const expected = [{ role: 'user', text: initial }, { role: 'assistant', text: firstAnswer }, { role: 'user', text: followup }, { role: 'assistant', text: run.output_text }];
  assert.deepEqual(transcript(), expected, 'A fresh model turn must not overwrite or move the response that preceded the follow-up.');
  release(); await settle(); await paintActivity(); assert.deepEqual(transcript(), expected);
  assert.equal(h.$('notice').hidden, true); assert.doesNotMatch(h.$('run').textContent, /Instruction received|Instruction applied/);
  api.finish(run); await paintActivity(); assert.deepEqual(transcript(), expected);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + thread.id + '"]').click(); await paintActivity();
  assert.deepEqual(transcript(), expected); assert.equal(calls(api, 'run_start').length, 1); assert.equal(calls(api, 'run_cancel').length, 0);
});

test('repeated identical steering stays distinct without duplicating a late acknowledgement after saved reconciliation', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let release;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body });
    if (calls(api, 'run_steer').length === 1) return new Response(JSON.stringify({ received: true, applied: true }), { headers: { 'Content-Type': 'application/json' } });
    return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ received: true, applied: true }), { headers: { 'Content-Type': 'application/json' } })); });
  };
  const h = await harness(t, api);
  const text = 'Verify delivery time.'; await h.send(text); const run = api.runs[0], thread = api.threads[0];
  await h.send(text); thread.messages.push({ id: id(303), role: 'user', content: text, status: 'completed', request_id: run.request_id });
  await h.send(text); thread.messages.push({ id: id(304), role: 'user', content: text, status: 'completed', request_id: run.request_id });
  assert.notEqual(calls(api, 'run_steer')[0].body.request_id, calls(api, 'run_steer')[1].body.request_id, 'Separate submissions remain separate instructions even when the text is identical.');
  api.delta(run, 'The delivery time has been verified.'); api.finish(run); await paintActivity();
  assert.equal(h.$('messages').querySelectorAll('article.is-user').length, 3);
  release(); await settle(); assert.equal(h.$('messages').querySelectorAll('article.is-user').length, 3);
  assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('notice').hidden, true);
});

for (const change of ['thread', 'account']) test('a delayed steering acknowledgement cannot affect a different ' + change, async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let release;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body });
    return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ received: true, applied: false }), { headers: { 'Content-Type': 'application/json' } })); });
  };
  const h = await harness(t, api); await h.send('Review the original objective.'); await h.send('Keep this direction on the original task.');
  if (change === 'account') { await h.window.PureAdminAuth.logout(); await settle(); }
  else { h.$('new').click(); await settle(); h.$('input').value = 'A new conversation draft.'; h.$('input').dispatchEvent(new h.window.Event('input')); }
  release(); await settle();
  assert.equal(h.$('messages').querySelectorAll('article').length, 0); assert.equal(h.$('notice').hidden, true);
  assert.equal(h.$('input').value, change === 'account' ? '' : 'A new conversation draft.');
  assert.equal(calls(api, 'run_cancel').length, 0); assert.equal(calls(api, 'run_start').length, 1);
});

for (const completed of [false, true]) test('an uncertain steering receipt survives returning to its ' + (completed ? 'completed' : 'running') + ' task without a second instruction', async t => {
  const api = fixture(), fetch = api.fetch, receipts = new Set(); api.mode = 'hold';
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body), run = api.runs.find(item => item.id === body.run_id), thread = api.threads.find(item => item.id === run.thread_id);
    api.calls.push({ action: 'run_steer', body });
    if (!receipts.has(body.request_id)) { receipts.add(body.request_id); thread.messages.push({ role: 'user', content: body.text, request_id: run.request_id, status: 'completed' }); thread.version++; }
    const first = calls(api, 'run_steer').length === 1;
    return new Response(JSON.stringify(first ? { error: 'Receipt connection interrupted.' } : { received: true, applied: true }), { status: first ? 503 : 200, headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api); await h.send('Review the original task.');
  const run = api.runs[0], text = 'Include the delivery date.'; await h.send(text);
  assert.match(h.$('messages').textContent, /has not been confirmed/);
  if (completed) { api.delta(run, 'The original review is complete.'); api.finish(run); await paintActivity(); }
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(h.$('input').value, text); assert.equal(calls(api, 'run_steer').length, 1, 'Navigation never replays an instruction.');
  await h.send(h.$('input').value); await paintActivity();
  const posted = calls(api, 'run_steer'); assert.equal(posted.length, 2); assert.equal(posted[0].body.request_id, posted[1].body.request_id);
  assert.equal(receipts.size, 1); assert.equal(calls(api, 'run_start').length, 1); assert.equal(calls(api, 'run_cancel').length, 0);
  const matches = [...h.$('messages').querySelectorAll('article.is-user')].filter(row => row.querySelector('.st-message-content').textContent === text);
  assert.equal(matches.length, 1); assert.equal(matches[0].querySelector('.st-message-note'), null); assert.equal(h.$('input').value, '');
});

for (const mode of ['typed', 'voice']) test('unconfirmed ' + mode + ' steering survives saved reconciliation and return until explicitly dismissed', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold';
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    api.calls.push({ action: 'run_steer', body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ error: 'The instruction receipt failed.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api, mode === 'voice' ? 'native' : false);
  if (mode === 'voice') { approveConversation(h.doc, h.api); api.spokenTurn(1, 'Review the supplier dates.'); await settle(); }
  else await h.send('Review the supplier dates.');
  const run = api.runs[0], text = 'Also include the warehouse cutoff time.';
  if (mode === 'voice') { api.spokenTurn(2, text); await settle(); }
  else await h.send(text);
  assert.match(h.$('messages').textContent, /has not been confirmed/);
  api.delta(run, 'The original review is complete.'); api.finish(run); await paintActivity();
  const message = () => [...h.$('messages').querySelectorAll('article.is-user')].find(row => row.querySelector('.st-message-content').textContent === text);
  assert.ok(message()); assert.match(message().querySelector('.st-message-note').textContent, /has not been confirmed/);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.ok(message()); assert.ok(message().querySelector('[aria-label="Copy your message"]')); assert.equal(calls(api, 'run_steer').length, 1);
  [...message().querySelectorAll('button')].find(button => button.textContent === 'Dismiss unconfirmed message').click(); await settle();
  assert.equal(message(), undefined); assert.equal(h.$('input').value, ''); assert.equal(calls(api, 'run_cancel').length, 0);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(message(), undefined); assert.equal(calls(api, 'run_start').length, 1); assert.equal(calls(api, 'run_steer').length, 1);
});

test('late steering acknowledgement retains its bubble and clears only that conversation draft while away', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let release;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    api.calls.push({ action: 'run_steer', body: JSON.parse(options.body) });
    return new Promise(resolve => { release = () => resolve(new Response(JSON.stringify({ received: true, applied: false }), { headers: { 'Content-Type': 'application/json' } })); });
  };
  const h = await harness(t, api); await h.send('Review this task.');
  const run = api.runs[0], text = 'Keep the existing objective.'; await h.send(text);
  h.$('new').click(); await settle(); h.$('input').value = 'A different conversation draft.'; h.$('input').dispatchEvent(new h.window.Event('input'));
  release(); await settle(); assert.equal(h.$('input').value, 'A different conversation draft.'); assert.equal(h.$('messages').querySelectorAll('article').length, 0);
  h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(h.$('input').value, '');
  const messages = [...h.$('messages').querySelectorAll('article.is-user')].filter(row => row.querySelector('.st-message-content').textContent === text);
  assert.equal(messages.length, 1); assert.equal(messages[0].querySelector('.st-message-note'), null); assert.equal(calls(api, 'run_steer').length, 1);
});

test('account reset clears unresolved steering text and receipt identity', async t => {
  const api = fixture(), fetch = api.fetch, owner = clone(api.session); api.mode = 'hold';
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    api.calls.push({ action: 'run_steer', body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ error: 'Receipt unavailable.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  };
  const h = await harness(t, api); await h.send('Review the task.');
  const run = api.runs[0], text = 'Private unconfirmed instruction.'; await h.send(text); const receipt = calls(api, 'run_steer')[0].body.request_id;
  await h.window.PureAdminAuth.logout(); await settle(); api.session = owner; await h.window.PureAdminAuth.refresh(); await settle();
  h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(h.$('input').value, ''); assert.equal(h.$('messages').textContent.includes(text), false); assert.equal(calls(api, 'run_steer').length, 1);
  await h.send(text); assert.notEqual(calls(api, 'run_steer').at(-1).body.request_id, receipt);
});

test('phone foreground refresh reads missing events without replaying history or restarting execution', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Verify the saved task.');
  const run = api.runs[0]; run.status = 'waiting';
  const waiting = { run_id: run.id, seq: ++run.last_seq, type: 'waiting', payload: { reason: 'OBJECTIVES_UNRESOLVED', retryable: true, message: 'Review or steer the task.' } };
  run.events.push(waiting); run.emit(waiting); run.controller.close(); run.controller = null; run.emit = null; await settle();
  run.output_text = 'Completed while the phone was away.'; api.finish(run);
  const before = calls(api, 'run_events').length, fullReads = calls(api, 'run').length;
  h.window.dispatchEvent(new h.window.Event('pure-studio-foreground')); await settle();
  assert.ok(calls(api, 'run_events').length > before); assert.equal(calls(api, 'run').length, fullReads); assert.equal(calls(api, 'run_continue').length, 0); assert.equal(calls(api, 'run_start').length, 1);
  assert.match(h.$('messages').textContent, /Completed while the phone was away/); assert.equal(h.$('stop').hidden, true);
});

test('preflight is visible immediately and Stop prevents a delayed preparation from submitting', async t => {
  const api = fixture(), fetch = api.fetch; let hold = false, release;
  api.fetch = async (input, options) => {
    const response = await fetch(input, options);
    if (hold && new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') === 'settings') return new Promise(resolve => { release = () => resolve(response); });
    return response;
  };
  const h = await harness(t, api); hold = true;
  await h.send('Keep my request while preparing.');
  assert.equal(h.$('run').querySelector('.st-activity-label').textContent, 'Preparing'); assert.equal(h.$('run').querySelector('.st-progress-updates'), null);
  assert.equal(h.$('stop').hidden, false); assert.equal(h.$('stop').disabled, false);
  assert.equal(calls(api, 'run_start').length, 0);
  h.$('stop').click(); await settle();
  assert.equal(h.$('input').value, 'Keep my request while preparing.'); assert.equal(h.$('input').disabled, false);
  release(); await settle(); assert.equal(calls(api, 'run_start').length, 0); assert.equal(h.$('stop').hidden, true);
});

test('one live line names the active tool and keeps receipts in expandable activity', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Read current orders.'); const run = api.runs[0];
  activityEvent(run, 'progress', { phase: 'model', message: 'Reviewing the results and planning the next step.', elapsed_ms: 15000 });
  activityEvent(run, 'tool_started', { step_id: id(97), name: 'list_orders', activity: 'read_records', app: 'supabase' });
  await paintActivity();
  const disclosure = h.$('run').querySelector('.st-activity-disclosure'), progress = () => h.$('run').querySelector('.st-progress-updates');
  assert.equal(disclosure.open, false); assert.ok(progress()); assert.equal(progress().closest('details'), disclosure);
  const label = () => h.$('run').querySelector('.st-activity-toggle .st-activity-label').textContent;
  assert.equal(label(), 'Checking orders in Supabase');
  assert.equal(h.$('run').querySelectorAll('[aria-live]').length, 1);
  assert.equal(h.$('run').querySelector('.st-activity').childElementCount, 1);
  assert.match(progress().textContent, /Checking orders in Supabase/); assert.match(progress().querySelector('img').src, /supabase\.svg$/);
  assert.match(h.$('run').querySelector('.st-activity-status img').src, /supabase\.svg$/);
  activityEvent(run, 'tool_result', { step_id: id(97), name: 'list_orders', content: JSON.stringify({ orders: [{ id: 'private-1' }, { id: 'private-2' }], pagination: { total: 7 } }) });
  activityEvent(run, 'progress', { phase: 'model', message: 'Reviewing the results and planning the next step.', elapsed_ms: 0 });
  await paintActivity();
  assert.equal(label(), 'Thinking');
  assert.equal(h.$('run').querySelector('.st-activity-status img'), null);
  assert.match(progress().textContent, /Retrieved two orders from seven matching orders/);
  assert.doesNotMatch(progress().textContent, /Reviewing the results|private-1|pagination|list_orders/);
  assert.equal(h.$('messages').querySelector('.is-assistant').hidden, true, 'The active task has one thinking indicator, not a duplicate blank reply.');
});

test('hosted chat switches from Thinking to Writing and shows saved duration with a disclosure', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Review this plan.'); const run = api.runs[0]; await paintActivity();
  const label = () => h.$('run').querySelector('.st-activity-label').textContent;
  assert.equal(label(), 'Thinking');
  api.delta(run, 'Here is the review.'); await paintActivity();
  assert.equal(label(), 'Writing');
  run.created_at = '2026-12-13T10:00:00Z'; run.finished_at = '2026-12-13T10:01:12Z';
  api.finish(run); await paintActivity();
  assert.equal(label(), 'Worked for 1m 12s');
  const disclosure = h.$('run').querySelector('.st-activity-disclosure');
  assert.equal(disclosure.open, false);
  disclosure.querySelector('summary').click(); assert.equal(disclosure.open, true);
  assert.match(disclosure.querySelector('.st-run-status').textContent, /Started .+ · Finished .+/);
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(label(), 'Worked for 1m 12s');
  assert.equal(h.$('run').querySelector('.st-activity-disclosure').open, false);
});

test('quiet and legacy heartbeats keep the compact status without synthetic progress paragraphs', async t => {
  const api = fixture(); api.mode = 'hold'; api.withoutTools = true; const h = await harness(t, api); await h.send('Think through this request.'); const run = api.runs[0];
  for (const elapsed_ms of [0, 15000, 30000]) activityEvent(run, 'progress', { phase: 'model', message: 'Thinking through your request.', elapsed_ms });
  activityEvent(run, 'progress', { phase: 'private_reasoning', message: 'Should never be displayed.' });
  await paintActivity();
  assert.equal(h.$('run').querySelectorAll('.st-progress-update').length, 0); assert.doesNotMatch(h.$('run').textContent, /Should never|Thinking through your request/);
  assert.equal(h.$('run').querySelector('.st-activity-label').textContent, 'Thinking');
  activityEvent(run, 'progress', { phase: 'model', message: '<img src=x onerror=alert(1)> is plain text.' }); await paintActivity();
  assert.equal(h.$('run').querySelector('[onerror]'), null); assert.equal(h.$('run').querySelector('.st-progress-updates'), null);
  api.finish(run); await paintActivity(); assert.equal(h.$('run').querySelector('.st-progress-updates'), null);
});

test('a scheduled provider retry is observed without a Continue button or a new execution request', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Continue after provider capacity returns.'); const run = api.runs[0];
  run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'PROVIDER_RATE_LIMITED', retryable: true, message: 'The provider asked Studio to retry later.', retry_at: '2099-01-01T01:00:00.000Z' });
  run.controller.close(); run.controller = null; run.emit = null; await paintActivity();
  assert.match(h.$('run').querySelector('.st-activity-label').textContent, /Waiting for the provider/);
  assert.equal(h.$('run').querySelector('[data-run-action=continue]'), null);
  assert.ok(calls(api, 'run_events').length); assert.equal(calls(api, 'run_continue').length, 0); assert.equal(calls(api, 'run_start').length, 1);
});

test('offline device work names the reconnect wait without Thinking or a routine Continue button', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Read browser tabs.'); const run = api.runs[0];
  activityEvent(run, 'tool_started', { step_id: id(96), name: 'computer_action', activity: 'browser_action', app: 'chrome' });
  run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'awaiting_tool', message: 'Chrome is offline. This step will resume when it reconnects.', device_name: 'Office Mac', connection_state: 'offline', status: 'queued', app: 'chrome', retryable: true });
  await paintActivity();
  assert.equal(h.$('run').querySelector('.st-activity-label').textContent, 'Waiting for Office Mac to reconnect');
  assert.match(h.$('run').querySelector('.st-progress-updates').textContent, /Chrome is offline/);
  assert.equal(h.$('run').querySelector('.st-progress-updates [data-progress-key="tool:' + id(96) + '"]'), null, 'The specific offline update replaces the generic tool summary.');
  assert.doesNotMatch(h.$('run').textContent, /This step is waiting to continue/);
  assert.match(h.$('run').querySelector('[data-step-id="' + id(96) + '"]').textContent, /computer is offline/);
  assert.equal(h.$('run').querySelector('[data-run-action=continue]'), null);
  assert.equal(h.$('run').querySelector('[data-step-id="' + id(96) + '"]').dataset.status, 'waiting');
  assert.match(h.$('run').querySelector('.st-activity-status img').src, /chrome\.svg$/);
});

test('online queued Chrome work uses factual queue copy and removes its stale wait after a receipt', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Read browser tabs.'); const run = api.runs[0];
  activityEvent(run, 'tool_started', { step_id: id(96), name: 'computer_action', activity: 'browser_action', app: 'chrome' });
  run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'awaiting_tool', message: 'Chrome will start the queued browser step automatically.', device_name: 'Office Mac', connection_state: 'online', status: 'queued', app: 'chrome', retryable: true });
  await paintActivity();
  assert.equal(h.$('run').querySelector('.st-activity-label').textContent, 'Waiting for Google Chrome');
  assert.match(h.$('run').querySelector('[data-step-id="' + id(96) + '"]').textContent, /queued on the connected computer/);
  assert.doesNotMatch(h.$('run').textContent, /This step is waiting to continue/);
  assert.equal(h.$('run').querySelector('.st-progress-updates [data-progress-key="tool:' + id(96) + '"]'), null);
  assert.equal(h.$('run').querySelector('[data-run-action=continue]'), null);
  run.status = 'running'; activityEvent(run, 'run_started', { run: { id: run.id, status: 'running' } });
  activityEvent(run, 'tool_result', { step_id: id(96), name: 'computer_action', activity: 'browser_action', app: 'chrome', content: JSON.stringify({ tabs: [] }) });
  activityEvent(run, 'progress', { phase: 'model', message: 'Reviewing the completed browser result.' }); await paintActivity();
  assert.doesNotMatch(h.$('run').querySelector('.st-progress-updates').textContent, /queued browser step/);
  assert.doesNotMatch(h.$('run').querySelector('.st-progress-updates').textContent, /Reviewing the completed browser result/);
});

test('model-authored progress stays in normal conversation through the next response and saved replay', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api);
  await h.send('Compare the supplier dates.'); const run = api.runs[0];
  const thread = api.threads.find(value => value.id === run.thread_id);
  const note = 'The first source lists **seven days**. I will check the second supplier before ranking them.';
  api.delta(run, note); await paintActivity();
  thread.messages.push({ role: 'assistant', content: note, status: 'completed', request_id: run.request_id });
  activityEvent(run, 'assistant_commentary', { key: 'model:0', text: note }); run.output_text = '';
  activityEvent(run, 'tool_started', { step_id: id(98), name: 'read_file', activity: 'read_files' }); await paintActivity();
  const paragraphs = () => [...h.$('messages').querySelectorAll('.is-assistant:not([hidden]) .st-message-content')].map(node => node.textContent);
  assert.equal(paragraphs().length, 1); assert.match(paragraphs()[0], /first source lists seven days/);
  assert.equal(h.$('messages').querySelector('.is-assistant').closest('.st-activity'), null);
  assert.equal(h.$('messages').querySelector('.is-assistant strong').textContent, 'seven days');
  activityEvent(run, 'route_selected', { model_id: run.selected_model }); api.delta(run, 'The final comparison is taking shape.'); await paintActivity();
  assert.equal(paragraphs().length, 2); assert.match(paragraphs()[0], /first source lists seven days/); assert.equal(paragraphs()[1], 'The final comparison is taking shape.');
  activityEvent(run, 'assistant_commentary', { key: 'model:0', text: note }); await paintActivity();
  assert.equal(paragraphs().length, 2, 'A replayed commentary receipt does not duplicate or overwrite a newer response.');
  h.$('new').click(); await settle(); h.doc.querySelector('[data-thread-id="' + run.thread_id + '"]').click(); await paintActivity();
  assert.equal(paragraphs().length, 2, 'The saved paragraph and restored current response remain separate without duplication.');
  assert.match(paragraphs()[0], /first source lists seven days/); assert.equal(paragraphs()[1], 'The final comparison is taking shape.');
  run.controller = null; api.finish(run); h.window.dispatchEvent(new h.window.Event('pageshow')); await paintActivity();
  assert.equal(paragraphs().length, 2); assert.equal(calls(api, 'run_start').length, 1);
});

test('public commentary uses the normal safe markdown renderer and reasoning-only events stay hidden', async t => {
  const api = fixture(); api.mode = 'hold'; api.withoutTools = true; const h = await harness(t, api); await h.send('Inspect this example.'); const run = api.runs[0];
  const note = '<img src=x onerror=alert(1)> is source text, not a control.';
  activityEvent(run, 'assistant_commentary', { key: 'model:0', text: note, reasoning_content: 'private chain of thought' });
  activityEvent(run, 'reasoning_delta', { text: 'private chain of thought' }); await paintActivity();
  assert.equal(h.$('messages').querySelector('[onerror]'), null); assert.equal(h.$('messages').querySelector('img'), null);
  assert.match(h.$('messages').textContent, /is source text, not a control/); assert.doesNotMatch(h.$('messages').textContent, /private chain of thought/);
  assert.equal(h.$('run').querySelector('.st-progress-updates'), null);
});

test('voice uses one centered orb and the primary X remains available while a task runs', async t => {
  const api = fixture(); api.mode = 'hold';
  const h = await harness(t, api, true);
  approveConversation(h.doc, h.api); await settle();
  assert.equal(h.$('composer').dataset.primaryAction, 'voice-end');
  assert.equal(h.$('voice-conversation').getAttribute('aria-label'), 'End voice conversation');
  assert.deepEqual(['voice-open','voice-stop','send','stop'].filter(name => !h.$(name).hidden), []);
  assert.equal(h.$('voice-session').querySelectorAll('button').length, 1, 'only the orb is in the voice canvas');
  const capture = api.recognitions[0];
  capture.onresult({resultIndex:0,results:[{0:{transcript:'Review this operation.'},isFinal:true}]});
  capture.onend(); h.doc.querySelector('.st-voice-orb[aria-label="Send voice message now"]').click(); await settle();
  assert.equal(calls(api,'run_start').length, 1);
  assert.equal(h.$('voice-conversation').hidden, false);
  assert.equal(h.$('voice-conversation').disabled, false);
  assert.equal(h.$('composer').dataset.primaryAction, 'voice-end');
  h.$('voice-conversation').click(); await settle();
  assert.equal(h.$('voice-session').hidden, true);
  assert.equal(calls(api,'run_cancel').length, 0, 'ending voice leaves the requested task running');
  assert.equal(h.$('stop').hidden, false);
});

test('continuous voice paints interim user text in chat then the matching spoken assistant reply', async t => {
  const api = fixture(), h = await harness(t, api, 'native'); approveConversation(h.doc, h.api);
  api.nativeEvent('speechstart'); api.nativeEvent('result', { utterance: 1, text: '<img src=x onerror=alert(1)> Compare the orders', final: false });
  const live = h.$('messages').querySelector('.st-message.is-user.st-voice-transcript');
  assert.ok(live); assert.match(live.textContent, /Compare the orders/); assert.equal(live.querySelector('img'), null);
  assert.equal(h.$('input').value, ''); assert.equal(calls(api, 'run_start').length, 0);
  api.spokenTurn(1, 'Compare the orders.'); await settle();
  assert.equal(calls(api, 'run_start').length, 1); assert.equal(h.$('messages').querySelector('.st-voice-transcript'), null);
  assert.equal(h.$('messages').querySelectorAll('.is-user').length, 1); assert.equal(h.$('messages').querySelector('.is-user').textContent, 'Compare the orders.');
  const speech = calls(api, 'voice_speech'); assert.equal(speech.length, 1); assert.equal(speech[0].body.text, 'A useful result.');
  assert.match(h.$('messages').querySelector('.is-assistant').textContent, /A useful result/); assert.equal(api.spoken.length, 1);
  assert.equal(api.nativeCommands.filter(item => item.type === 'start').length, 1); assert.equal(api.nativeCommands.some(item => item.type === 'abort'), false);
  api.playbackEvent('ended'); await settle(); assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state, 'listening');
});

test('each new spoken turn reveals its live bubble and later partials respect scrolling away', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api, 'native'), timeline = h.$('timeline');
  let top = 100;
  Object.defineProperties(timeline, { scrollHeight: { get: () => 2400 }, clientHeight: { get: () => 400 }, scrollTop: { get: () => top, set: value => { top = Math.max(0, Math.min(2000, value)); } } });
  timeline.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 });
  const bounds = h.window.HTMLElement.prototype.getBoundingClientRect;
  h.window.HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains('st-voice-transcript') ? { top: 1500 - top, bottom: 1540 + this.textContent.length - top } : bounds.call(this); };
  approveConversation(h.doc, h.api);
  api.nativeEvent('result', { utterance: 1, text: 'Compare the dates', final: false });
  const live = () => h.$('messages').querySelector('.st-voice-transcript');
  assert.equal(live().getBoundingClientRect().bottom, 400, 'The first partial reveals the bubble, even from older history.');
  assert.ok(top < 2000, 'Saved files after the messages must not scroll the live bubble out of view.');
  api.nativeEvent('result', { utterance: 1, text: 'Compare the delivery dates for these orders', final: false });
  assert.equal(live().getBoundingClientRect().bottom, 400, 'Partial growth follows while the user remains at the live bubble.');
  timeline.scrollTop = 100;
  api.nativeEvent('result', { utterance: 1, text: 'Compare the delivery dates for these orders and locations', final: false });
  assert.equal(top, 100, 'Later partials must not pull the user away from older messages.');
  api.spokenTurn(1, 'Compare the delivery dates.'); await settle(); timeline.scrollTop = 100;
  api.nativeEvent('result', { utterance: 2, text: 'Also check the warehouse', final: false });
  assert.equal(live().getBoundingClientRect().bottom, 400, 'A new spoken turn gets its own initial reveal.');
  assert.equal(calls(api, 'run_start').length, 1, 'Rendering an interim utterance never submits it.');
});

test('continuous voice steers the existing Work task and keeps tool approval explicit', async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold';
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body });
    return new Response(JSON.stringify({ applied: true, run: clone(api.runs[0]) }), { headers: { 'content-type': 'application/json' } });
  };
  const h = await harness(t, api, 'native'); approveConversation(h.doc, h.api);
  api.spokenTurn(1, 'Compare the fulfillment options.'); await settle();
  const run = api.runs[0]; assert.ok(run); assert.equal(run.mode, 'work');
  api.nativeEvent('speechstart'); api.nativeEvent('result', { utterance: 2, text: 'Only include domestic options.', final: false });
  assert.match(h.$('messages').querySelector('.st-voice-transcript').textContent, /domestic/);
  api.spokenTurn(2, 'Only include domestic options.'); await settle();
  assert.equal(calls(api, 'run_start').length, 1); assert.equal(calls(api, 'run_steer').length, 1); assert.equal(calls(api, 'run_steer')[0].body.run_id, run.id);
  assert.equal(calls(api, 'run_approve').length, 0); assert.equal(calls(api, 'run_cancel').length, 0);
  assert.match(h.$('messages').querySelectorAll('.is-user')[1].textContent, /Only include domestic options/);
  assert.equal(api.nativeCommands.filter(item => item.type === 'start').length, 1); assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state, 'thinking');
  h.$('voice-conversation').click(); assert.equal(calls(api, 'run_cancel').length, 0, 'X ends capture, not the authorized task');
});

test('a second voice question reconciles a legacy Chat run before submitting its replacement in Work', async t => {
  const api = fixture(); api.mode = 'hold'; api.legacyRun = true; const h = await harness(t, api, 'native'); approveConversation(h.doc, h.api);
  api.spokenTurn(1, 'Explain the first option.'); await settle(); const first = api.runs[0];
  api.mode = 'complete'; api.legacyRun = false; api.nativeEvent('speechstart'); api.spokenTurn(2, 'Actually, explain the second option.');
  await new Promise(resolve => setTimeout(resolve, 160)); await settle();
  assert.equal(calls(api, 'run_cancel').length, 1); assert.equal(calls(api, 'run_cancel')[0].body.run_id, first.id);
  assert.equal(calls(api, 'run_start').length, 2); assert.equal(calls(api, 'run_steer').length, 0);
  assert.equal(calls(api, 'run_start').at(-1).body.mode, 'work');
  assert.equal(calls(api, 'run_start').at(-1).body.message.text, 'Actually, explain the second option.');
  assert.equal(api.nativeCommands.filter(item => item.type === 'start').length, 1); assert.equal(api.spoken.length, 1);
  assert.equal(h.$('voice-session').hidden, false); assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state, 'speaking');
});

for (const resumeBeforeRelease of [false, true]) test('paused voice invalidates queued steering without aborting issued Work, resume=' + resumeBeforeRelease, async t => {
  const api = fixture(), fetch = api.fetch; api.mode = 'hold'; let releaseSteer;
  api.fetch = async (input, options = {}) => {
    if (new URL(input, 'https://www.moleculedept.com').searchParams.get('studio') !== 'run_steer') return fetch(input, options);
    const body = JSON.parse(options.body); api.calls.push({ action: 'run_steer', body, signal: options.signal });
    if (calls(api, 'run_steer').length === 1) return new Promise(resolve => { releaseSteer = () => resolve(new Response(JSON.stringify({ applied:true }), { headers:{ 'content-type':'application/json' } })); });
    return new Response(JSON.stringify({ applied:true }), { headers:{ 'content-type':'application/json' } });
  };
  const h = await harness(t, api, 'native'); approveConversation(h.doc, h.api);
  api.spokenTurn(1, 'Review the orders.'); await settle();
  api.spokenTurn(2, 'Only domestic orders.'); await settle(); assert.ok(releaseSteer);
  api.spokenTurn(3, 'Send the selected reports.'); await settle(); assert.equal(calls(api,'run_steer').length,1);
  api.nativeEvent('error', { error:'interrupted' }); assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state,'paused');
  if (resumeBeforeRelease) h.$('voice-session').querySelector('.st-voice-orb').click();
  releaseSteer(); await settle();
  assert.deepEqual(calls(api,'run_steer').map(item=>item.body.text), ['Only domestic orders.']);
  assert.equal(calls(api,'run_steer')[0].signal.aborted,false,'Pausing capture does not abort a POST that may already have applied.');
  assert.equal(calls(api,'run_start').length,1); assert.equal(calls(api,'run_cancel').length,0);
  if (!resumeBeforeRelease) h.$('voice-session').querySelector('.st-voice-orb').click();
  api.spokenTurn(1, 'Compare dates without sending anything.'); await settle();
  assert.deepEqual(calls(api,'run_steer').map(item=>item.body.text),['Only domestic orders.','Compare dates without sending anything.']);
  assert.notEqual(h.$('voice-session').querySelector('.st-voice-orb').dataset.state,'paused');
});

test('new spoken turn awaits production-shaped terminal thread reconciliation before using its version', async t => {
  const api=fixture(), fetch=api.fetch; api.mode='hold'; let holdThread=false, releaseThread;
  api.fetch=async(input,options={})=>{
    const response=await fetch(input,options);
    if(holdThread&&new URL(input,'https://www.moleculedept.com').searchParams.get('studio')==='thread') return new Promise(resolve=>{releaseThread=()=>resolve(response);});
    return response;
  };
  const h=await harness(t,api,'native'); approveConversation(h.doc, h.api);
  api.spokenTurn(1, 'Explain the first option.'); await settle();
  const run=api.runs[0], emit=run.emit;
  run.emit=event=>{const copy=clone(event);if(copy.type==='run_completed')delete copy.payload.thread;emit(copy);};
  holdThread=true; api.delta(run,'The first option is ready.'); api.finish(run); await settle(); assert.ok(releaseThread);
  const latestVersion=api.threads[0].version;
  api.spokenTurn(2, 'Now explain the second option.'); await settle();
  await new Promise(resolve=>setTimeout(resolve,140)); assert.equal(calls(api,'run_start').length,1,'No request leaves with the previous thread version.');
  holdThread=false; api.mode='complete'; releaseThread(); await new Promise(resolve=>setTimeout(resolve,140)); await settle();
  assert.equal(calls(api,'run_start').length,2); assert.equal(calls(api,'run_start')[1].body.thread_version,latestVersion);
  assert.equal(calls(api,'run_start')[1].body.message.text,'Now explain the second option.'); assert.equal(calls(api,'run_cancel').length,0);
  assert.equal(calls(api,'voice_speech').length,1,'The superseded response is not spoken after the next question.');
});

test('opening voice dismisses the composer keyboard once while ordinary listening does not steal later focus', async t => {
  const h=await harness(t,fixture(),'native'), input=h.$('input'); input.focus(); assert.equal(h.doc.activeElement,input);
  approveConversation(h.doc, h.api); assert.notEqual(h.doc.activeElement,input); assert.equal(h.api.nativeCommands.filter(item=>item.type==='start').length,1);
  input.focus(); h.api.nativeEvent('level',{level:.5}); assert.equal(h.doc.activeElement,input);
});

test('pause during voice Work preparation prevents both a late thread save and task submission', async t => {
  const api=fixture(), fetch=api.fetch; let holdSettings=false, releaseSettings;
  api.fetch=async(input,options={})=>{const response=await fetch(input,options);if(holdSettings&&new URL(input,'https://www.moleculedept.com').searchParams.get('studio')==='settings')return new Promise(resolve=>{releaseSettings=()=>resolve(response);});return response;};
  const h=await harness(t,api,'native'); holdSettings=true; approveConversation(h.doc, h.api);
  api.spokenTurn(1, 'A task that is still preparing.'); await settle(); assert.ok(releaseSettings);
  api.nativeEvent('error',{error:'interrupted'}); h.$('voice-session').querySelector('.st-voice-orb').click(); releaseSettings(); await settle();
  assert.equal(calls(api,'thread_save').length,0); assert.equal(calls(api,'run_start').length,0); assert.equal(api.threads.length,0);
  assert.equal(h.$('voice-session').querySelector('.st-voice-orb').dataset.state,'listening');
});

test('the entire catalogue can be saved separately from authorization, access and tool execution', async t => {
  const api = fixture();
  api.initialHash = '#plugins';
  api.settings = {version:3,value:{enabled_connection_ids:[id(99)],other:'keep'}};
  const h = await harness(t,api);
  const catalog = h.window.PureStudioModules.plugins.catalog;
  assert.ok(catalog.length >= 175);
  assert.equal(new Set(catalog.map(plugin=>plugin.id)).size,catalog.length);
  assert.equal(new Set(catalog.map(plugin=>plugin.category)).size,14);
  h.click('Browse plugins');
  const body = h.$('dialog-content'), el = selector => body.querySelector(selector);
  const category = el('[aria-label="Plugin category"]');
  assert.equal(category.options.length,15);
  for (const title of new Set(catalog.map(plugin=>plugin.category))) {
    category.value = title; category.dispatchEvent(new h.window.Event('change'));
    const more = [...body.querySelectorAll('.st-plugin-directory button')].find(button => button.textContent === 'Show more');
    while (!more.hidden) more.click();
    for (const p of catalog.filter(plugin=>plugin.category===title)) {
      assert.equal(new URL(p.guide).protocol,'https:');
      if (p.endpoint) {
        const u = new URL(p.endpoint);
        assert.equal(u.protocol,'https:'); assert.equal(u.username+u.password+u.search+u.hash,'');
      }
      const row = () => el('.st-plugin-directory [data-plugin="' + p.id + '"]');
      assert.ok(row(),p.name); assert.equal(row().querySelector('button').textContent,'Add');
      row().querySelector('button').click(); await settle();
      assert.equal(row().querySelector('button').textContent,'Set up');
    }
  }
  assert.equal(api.settings.value.plugin_ids.length,catalog.length);
  assert.deepEqual(api.settings.value.enabled_connection_ids,[id(99)]);
  assert.equal(api.settings.value.other,'keep');
  h.$('dialog-close').click(); await h.panel('Plugins');
  assert.equal(body.querySelectorAll('.st-plugin-saved [data-plugin]').length,20);
  while ([...body.querySelectorAll('.st-plugin-saved button')].some(button => button.textContent === 'Show more saved plugins')) {
    h.click('Show more saved plugins');
  }
  assert.equal(body.querySelectorAll('.st-plugin-saved [data-plugin]').length,catalog.length);
  el('.st-plugin-saved [aria-label="Remove n8n"]').click(); await settle();
  assert.equal(api.settings.value.plugin_ids.length,catalog.length-1);
  el('.st-plugin-saved [aria-label="Set up Canada Post"]').click();
  assert.equal(el('form').elements.endpoint.value,'');
  assert.equal(el('form').elements.name.value,'Canada Post');
  assert.equal(el('form').elements.endpoint.required,true);
  assert.equal(api.calls.filter(c => c.action?.startsWith('connection_') || c.action==='run_start').length,0);
});

test('plugin filters use real account states and adding visible plugins does not authorize an account', async t => {
  const api = fixture();
  api.settings = { version:1, value:{ plugin_ids:['canada-post'] } };
  api.connections = [
    { id:id(91), name:'Business repos', endpoint:'https://api.githubcopilot.com/mcp/', auth_type:'bearer', state:'connected', cost_kind:'free', version:1 },
    { id:id(92), name:'Gmail', endpoint:'https://gmailmcp.googleapis.com/mcp/v1', auth_type:'oauth', state:'needs_authorization', cost_kind:'free', version:1 },
    { id:id(93), name:'Warehouse', endpoint:'https://ship.stallion.ca/api/v5/', auth_type:'bearer', provider_id:'stallion-express', transport:'rest', state:'connected', cost_kind:'free', version:1 }
  ];
  const h = await harness(t,api); await h.panel('Plugins'); h.click('Browse plugins');
  const dir = h.doc.querySelector('.st-plugin-directory'), filter = dir.querySelector('[aria-label="Plugin status"]');
  const status = value => { filter.value = value; filter.dispatchEvent(new h.window.Event('change')); };
  const get = slug => dir.querySelector(`[data-plugin="${slug}"]`);
  status('connected');
  assert.ok(get('github')); assert.equal(get('gmail'),null); assert.ok(get('stallion-express'));
  assert.ok(get('stallion-express').querySelector('[aria-label="Test Warehouse connection"]'));
  assert.ok(get('stallion-express').querySelector('[aria-label="Disconnect Warehouse"]'));
  assert.doesNotMatch(get('stallion-express').textContent,/Enable changes/);
  status('attention'); assert.ok(get('gmail')); assert.equal(get('github'),null);
  status('installed'); assert.ok(get('canada-post')); assert.ok(get('gmail')); assert.ok(get('github'));
  status('disconnected');
  const search = dir.querySelector('[aria-label="Search plugins"]');
  search.value = 'Chit Chats'; search.dispatchEvent(new h.window.Event('input'));
  assert.match(get('chit-chats').textContent,/Available.*Not connected/);
  h.click('Add matching plugins'); await settle();
  assert.deepEqual(api.settings.value.plugin_ids,['canada-post','chit-chats']);
  get('chit-chats').querySelector('[aria-label="Set up Chit Chats"]').click();
  const form = h.$('dialog-content').querySelector('form');
  form.elements.client_id.value = '123456'; form.elements.bearer_token.value = 'fixture-carrier-token';
  assert.equal(form.elements.endpoint,undefined);
  submit(h,form); assert.equal(form.elements.bearer_token.value,''); await settle();
  const payload = calls(api,'connection_save').at(-1).body;
  assert.equal(payload.endpoint,'https://chitchats.com/api/v1/clients/123456/');
  assert.equal(payload.allow_writes,false); assert.equal(payload.cost_kind,'free');
  assert.equal(calls(api,'connection_authorize').length,0);
});

test('an existing account can restrict tools and retain its credential while requiring approvals', async t => {
  const api = fixture(), fetch = api.fetch;
  api.connections = [{ id:id(96), name:'Engineering', endpoint:'https://api.githubcopilot.com/mcp/', auth_type:'bearer', state:'connected', cost_kind:'free', allow_writes:true, version:7 }];
  api.fetch = async (input,options) => {
    const response = await fetch(input,options);
    if (new URL(input,'https://www.moleculedept.com').searchParams.get('studio') !== 'connection_tools') return response;
    return Response.json({ tools:[{ name:'list_issues', read_only:true },{ name:'create_issue', read_only:false }] });
  };
  const h = await harness(t,api); await h.panel('Plugins'); h.click('Edit');
  const form = h.$('dialog-content').querySelector('form'), actionSettings = [...form.querySelectorAll('details')].at(-1);
  actionSettings.open = true; h.click('Look up tool IDs'); await settle();
  assert.match(actionSettings.textContent,/list_issues · Read only/);
  assert.match(actionSettings.textContent,/create_issue · Can change data/);
  const [restrict, approval] = actionSettings.querySelectorAll('input[type=checkbox]');
  restrict.checked = true; restrict.dispatchEvent(new h.window.Event('change'));
  approval.checked = true;
  form.elements.allowed_tools.value = 'list_issues\ncreate_issue\nlist_issues';
  submit(h,form); await settle();
  const payload = calls(api,'connection_save').at(-1).body;
  assert.equal(payload.id,id(96)); assert.equal(payload.version,7);
  assert.deepEqual(payload.allowed_tools,['list_issues','create_issue']);
  assert.equal(payload.confirm_writes,true); assert.equal(payload.bearer_token,undefined);
});

test('Infrastructure verifies worker availability, holds and policy changes before a direct Work submission',async t=>{
  const api=fixture();
  const config=require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  const h=await harness(t,api);
  assert.ok(!api.calls.some(c=>c.action==='compute_overview'));
  const original=h.$('model-label').textContent;
  await h.settings();h.click('Compute and RunPod');await settle();
  const panel=h.$('dialog-content');
  assert.match(panel.textContent,/1 worker online/);
  assert.match(panel.textContent,/Reserved \$0.25/);
  assert.match(panel.textContent,/example-reconciliation-id/);
  assert.doesNotMatch(panel.querySelector('select').textContent,/Video generation/);
  panel.querySelector('[name="concurrency"]').value='2';
  h.click('Review limits');
  assert.equal(config.billing.policy.version,4);
  h.click('Confirm and save');await settle();
  assert.equal(config.billing.policy.version,5);
  assert.equal(config.billing.policy.concurrency,2);
  assert.equal(config.billing.policy.gpu_enabled,false);
  const task=panel.querySelector('textarea'),worker=panel.querySelector('select');
  worker.value='profile/python';
  task.value='print(42)';task.dispatchEvent(new h.window.Event('input'));
  h.click('Review in Work');await settle();
  const request=api.calls.find(c=>c.action==='run_start').body;
  assert.equal(request.mode,'work');
  assert.equal(request.message.text,'print(42)');
  assert.deepEqual(request.routing,{mode:'fixed_free',model_id:'studio-compute/profile/python',allow_paid:false,budget_usd:0});
  assert.deepEqual(request.enabled_connection_ids,[]);
  assert.equal(h.$('model-label').textContent,original);
});

test('route comparison cannot send a draft or enable provider credits before the explicit bounded model choice',async t=>{
  const api=fixture();
  require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  const delegate=api.fetch;
  api.fetch=async(input,opts={})=>{
    if(new URL(input,'https://www.moleculedept.com').searchParams.get('studio')!=='compute_advice')return delegate(input,opts);
    const body=JSON.parse(opts.body);
    assert.equal(body.privacy,'connected');assert.equal(body.ceiling_usd,0.25);
    return Response.json({task:'text-generation',blocked:[],install:[],choices:[{kind:'hosted',location:'hosted',provider:'venice',
      model:'Paid model',id:'test/paid',estimate_usd:0.01,maximum_usd:0.25,reason:'Fits.'}]});
  };
  const h=await harness(t,api);
  await h.settings();h.click('Compute and RunPod');await settle();
  const draft='Answer in a sentence.';
  const panel=h.$('dialog-content'),task=panel.querySelector('textarea');
  task.value=draft;task.dispatchEvent(new h.window.Event('input'));
  const scope=panel.querySelector('.st-route-review');
  scope.open=true;
  scope.querySelector('select').value='connected';scope.querySelector('input').value='0.25';
  h.click('Compare options');await settle();
  h.click('Review model');await settle();
  assert.match(panel.textContent,/Use credits up to \$0.25/);
  assert.equal(calls(api,'run_start').length,0);
  h.click('Use up to $0.25');await settle();
  assert.equal(calls(api,'run_start').length,0);
  assert.equal(h.$('input').value,draft);
  await h.send(draft);
  const action=calls(api,'run_start').at(-1).body;
  assert.equal(action.mode,'work');
  assert.deepEqual(action.routing,{mode:'fixed_paid',model_id:'test/paid',allow_paid:true,budget_usd:0.25});
});

test('worker privacy choice persists without a provider, refuses unavailable routes and never uses hosted speech',async t=>{
  const api=fixture();
  api.configured=false;api.models=[];
  const config=require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  let ready=true,checks=0;
  const original=api.fetch;
  api.fetch=async(input,options={})=>{
    if(new URL(input,'https://www.moleculedept.com').searchParams.get('studio')!=='compute_advice')return original(input,options);
    checks++;
    const body=JSON.parse(options.body);
    assert.equal(body.privacy,'local');assert.equal(body.ceiling_usd,0);
    return Response.json({task:'python',choices:ready?[{kind:'worker',location:'local',maximum_usd:0}]:[],
      blocked:[],issue:ready?null:'no_match',install:[]});
  };
  const h=await harness(t,api,true);
  h.window.localStorage.setItem('pure-studio-read-aloud','true');
  const choose=async()=>{
    await h.settings(); h.click('Choose workers'); await settle();
  };
  await choose();
  assert.doesNotMatch(h.$('dialog-content').textContent,/Allow all zero-charge/);
  h.click('Use local workers only');await settle();
  assert.equal(h.$('model-label').textContent,'Local workers');
  assert.equal(h.$('connection').hidden,true);
  assert.equal(h.$('voice-conversation').hidden,true);
  assert.equal(calls(api,'run_start').length,0);
  assert.equal(checks,0);

  await h.send('print(1)');
  assert.equal(calls(api,'run_start').length,1);
  const start=calls(api,'run_start')[0].body;
  assert.equal(start.mode,'work');
  assert.deepEqual(start.routing,{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0});
  assert.deepEqual(start.enabled_connection_ids,[]);
  assert.equal(calls(api,'voice_speech').length,0);
  assert.equal(h.$('model-label').textContent,'Local workers');
  ready=false;config.profiles[0].state='offline';
  await h.send('print(2)');
  assert.equal(checks,2);
  assert.equal(calls(api,'run_start').length,1);
  assert.equal(h.$('input').value,'print(2)');
  assert.match(h.$('dialog-content').textContent,/No compatible route is ready/);
  assert.equal(h.$('dialog-content').querySelector('.st-route-review select').value,'local');
});

test('one-off Work requests keep private results away from the previously selected paid speech provider',async t=>{
  const api=fixture();
  require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  const h=await harness(t,api,true);
  h.window.localStorage.setItem('pure-studio-read-aloud','true');
  await h.settings();h.click('Compute and RunPod');await settle();
  const panel=h.$('dialog-content');
  panel.querySelector('select').value='profile/python';
  const task=panel.querySelector('textarea');
  task.value='print(42)';task.dispatchEvent(new h.window.Event('input'));
  h.click('Review in Work');await settle();
  assert.equal(calls(api,'run_start').length,1);
  assert.equal(calls(api,'voice_speech').length,0);
  assert.match(h.$('model-label').textContent,/GPT/);
});

test('a saved worker scope excludes connected plugins from scheduled job reviews',async t=>{
  const api=fixture();
  require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  api.connections=[{id:id(81),name:'Free research',state:'connected',cost_kind:'free'}];
  api.settings={value:{enabled_connection_ids:[id(81)]},version:1};
  const h=await harness(t,api);
  await h.settings();h.click('Choose workers');
  await settle();h.click('Use local workers only');await settle();
  await h.panel('Tasks');h.click('New task');
  const form=h.$('dialog-content').querySelector('form');
  const select=form.elements.routing;
  assert.match(select.selectedOptions[0].textContent,/Local workers/);
  const options=form.querySelector('.st-task-connections');
  assert.equal(options.hidden,true);
  assert.match(form.textContent,/waits for your approval/);
  for(const value of ['auto_free','selected']){
    select.value=value;select.dispatchEvent(new h.window.Event('change'));
    assert.equal(options.hidden,value==='selected');
  }
  form.elements.name.value='Synthetic review';form.elements.prompt.value='Review a task.';
  submit(h,form);await settle();
  const request=calls(api,'schedule_save').at(-1).body;
  assert.deepEqual(request.enabled_connection_ids,[]);
  assert.deepEqual(request.routing,{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0});
});

test('worker media never falls through to a hosted model, even on keyboard submission',async t=>{
  const h=await harness(t);
  await h.upload('audio/wav');
  h.$('dialog-close').click();
  assert.match(h.$('attachments').textContent,/Ready for workers/);
  await h.send('Enhance this audio.');
  assert.equal(h.$('send').disabled,true);
  assert.match(h.$('input-help').textContent,/Choose a worker/);
  submit(h,h.$('composer'));await settle();
  assert.equal(calls(h.api,'run_start').length,0);
  assert.equal(calls(h.api,'chat').length,0);
  assert.equal(calls(h.api,'file_download').length,0);
  assert.equal(h.$('input').value,'Enhance this audio.');
  h.$('attachments').querySelector('button').click();await settle();
  assert.equal(h.$('send').disabled,false);
});

for(const requirements of [['training_rights'],['voice_consent'],['training_rights','voice_consent']])
test('Work approval independently confirms '+requirements.join(' and '),async t=>{
  const api=fixture();api.mode='hold';
  const h=await harness(t,api);

  await h.send('Review my workflow.');
  const flags=Object.fromEntries(requirements.map(key=>['requires_'+key,true]));
  const route={operation:'specialists',location:'local',engine:'local',nodes:[],max_usd:0,seconds:60,...flags};
  api.wait(api.runs[0],{kind:'compute',step_key:'tool:0:0',name:'delegate_work',args:{steps:[]},route});
  await paintActivity();
  const root=h.$('run'),approve=root.querySelector('[data-run-action=approve]');
  const checks=[...root.querySelectorAll('input[type=checkbox]')];
  assert.equal(checks.length,requirements.length);
  assert.equal(approve.disabled,true);
  for(const check of checks){
    assert.equal(approve.disabled,true);
    approve.click();
    assert.equal(calls(api,'run_approve').length,0);
    check.click();
  }
  assert.equal(approve.disabled,false);
  checks[0].click();
  assert.equal(approve.disabled,true);
  checks[0].click();
  approve.click();await settle();
  const [{body}]=calls(api,'run_approve');
  assert.equal(body.decision,'approve');
  for(const key of ['training_rights','voice_consent'])
    assert.equal(body[key],requirements.includes(key)?true:undefined);
  assert.ok(!Object.hasOwn(body,'consent'));
});

test('hosted vision review keeps the exact image in the composer until Send and rejects a changed attachment',async t=>{
  const api=fixture();
  api.models=api.models.map(m=>({...m,provider:'Venice AI',
    architecture:{input_modalities:['text','image'],output_modalities:['text']}}));
  require('./helpers/studio-infrastructure-fixture.cjs').infrastructureFixture(api);
  const delegate=api.fetch;
  const draft='What color is this swatch?';
  let reply={input_mime:'image/png',provider:'venice'};
  let checked=0;
  api.fetch=async(input,opts={})=>{
    if(new URL(input,'https://www.moleculedept.com').searchParams.get('studio')!=='compute_advice')return delegate(input,opts);
    assert.deepEqual(JSON.parse(opts.body),{text:draft,mime:'image/png',privacy:'connected',ceiling_usd:0.25});
    checked++;
    return Response.json({task:'vision',blocked:[],install:[],choices:[{kind:'hosted',location:'hosted',
      model:'Paid model',id:'test/paid',estimate_usd:0.02,maximum_usd:0.25,reason:'Image review.',...reply}]});
  };
  const h=await harness(t,api);
  await h.upload('image/png');h.$('dialog-close').click();
  const panel=h.$('dialog-content');
  async function compare(){
    await h.settings();h.click('Compute and RunPod');await settle();
    const task=panel.querySelector('textarea');
    task.value=draft;task.dispatchEvent(new h.window.Event('input'));
    const choices=panel.querySelector('.st-route-review');
    choices.open=true;
    choices.querySelector('select').value='connected';choices.querySelector('input').value='0.25';
    h.click('Compare options');await settle();
  }
  reply.provider='another';
  await compare();
  h.click('Review model');await settle();
  assert.match(panel.textContent,/Refresh Models/);
  reply.provider='venice';
  h.click('Compare options');await settle();
  h.click('Review model');await settle();
  assert.match(panel.textContent,/Venice AI can read the attached image using a temporary link/);
  assert.match(panel.textContent,/quote\.txt/);
  h.$('attachments').querySelector('button').click();await settle();
  h.click('Use up to $0.25');await settle();
  assert.equal(calls(api,'run_start').length,0);
  assert.doesNotMatch(h.$('model-label').textContent,/Paid model/);
  assert.match(panel.textContent,/attachment changed/);
  h.$('dialog-close').click();
  await h.upload('image/png');h.$('dialog-close').click();
  await compare();
  assert.match(panel.textContent,/share the attached image/);
  h.click('Review model');await settle();
  h.click('Use up to $0.25');await settle();
  assert.equal(checked,3);
  assert.equal(calls(api,'run_start').length,0);
  assert.equal(h.$('input').value,draft);
  assert.equal(h.$('attachments').hidden,false);
  await h.send(draft);
  const run=calls(api,'run_start').at(-1).body;
  assert.deepEqual(run.message.attachment_ids,[api.files.at(-1).id]);
  assert.equal(run.mode,'work');
  assert.deepEqual(run.routing,{mode:'fixed_paid',model_id:'test/paid',allow_paid:true,budget_usd:0.25});
});

function reviewedPrices(){
  const api=fixture();api.reviewPrice=true;
  api.price={estimate_usd:0.025,remaining_usd:0.9,price_lock:'a'.repeat(64)};
  api.hostedQuote=async body=>({
    model_id:body.model_id,mode:body.mode,provider:'venice',
    context_usd:api.price.estimate_usd,...api.price,full_window:body.attachments.length>0,output_tokens:1024
  });
  return api;
}
test('a chosen paid model sends at once and the price review is an owner option kept in this browser',async t=>{
  const api=reviewedPrices();api.reviewPrice=false;const h=await harness(t,api);
  await h.send('Send this now.');
  assert.equal(h.$('dialog').open,false);assert.equal(calls(api,'hosted_quote').length,0);
  assert.deepEqual(calls(api,'run_start')[0].body.routing,workRouting);
  if(h.$('summary').hidden)h.$('summary-open').click();
  const option=text=>[...h.$('summary-content').querySelectorAll('button')].find(item=>item.textContent===text);
  option('Review price and limit before sending').click();
  assert.equal(h.window.localStorage.getItem('pure-studio-price-review-v1'),'on');
  await h.send('Review this one.');
  assert.equal(calls(api,'hosted_quote').length,1);assert.equal(calls(api,'run_start').length,1);
  h.$('dialog-close').click();await settle();
  option('Stop reviewing the price before sending').click();
  await h.send('Send this too.');assert.equal(calls(api,'run_start').length,2);
});
test('an optional price review needs an owner decision before starting, an edit keeps the message and a one-use cap does not persist',async t=>{
  const api=reviewedPrices(),h=await harness(t,api);
  const text='Private draft in Chat!';
  await h.send(text);
  assert.equal(h.$('dialog-title').textContent,'Review Venice credits');
  const request=calls(api,'hosted_quote')[0].body;
  assert.deepEqual(request,{mode:'work',model_id:workRouting.model_id,draft_bytes:Buffer.byteLength(JSON.stringify(text)),attachments:[]});
  assert.equal(calls(api,'thread_save').length,0);
  assert.equal(calls(api,'run_start').length,0);
  assert.ok(!JSON.stringify(request).includes(text));
  assert.match(h.$('dialog-content').textContent,/Estimated model call \$0.025/);
  h.click('Cancel');await settle();
  assert.equal(h.$('input').value,text);
  assert.equal(calls(api,'run_start').length,0);
  await h.send(text);
  const field=h.$('dialog-content').querySelector('input[type=number]');
  const change=value=>{field.value=value;field.dispatchEvent(new h.window.Event('input'));};
  const button=h.$('dialog-content').querySelector('.st-primary');
  for(const value of ['',0,0.024999,0.91,0.1234567]){change(value);assert.equal(button.disabled,true);}
  change(0.11);assert.equal(button.disabled,false);
  h.click('Send up to $0.11');await settle();
  assert.deepEqual(calls(api,'run_start')[0].body.routing,{...workRouting,budget_usd:0.11,price_lock:api.price.price_lock});
  await h.send('A new draft.');
  assert.equal(h.$('dialog').open,true);
  assert.equal(calls(api,'run_start').length,1);
  h.$('dialog-close').click();await settle();
  assert.equal(h.$('input').value,'A new draft.');
});
test('a voluntary per-message cap is scoped to this conversation, mode, account, rates and model',async t=>{
  const api=reviewedPrices(),h=await harness(t,api);
  await h.send('First message.');
  h.$('dialog-content').querySelector('input[type=checkbox]').click();
  h.click('Send up to $0.08');await settle();
  await h.send('Second message.');
  assert.equal(calls(api,'hosted_quote').length,2);
  assert.equal(calls(api,'run_start').length,2);
  assert.ok(calls(api,'run_start').every(c=>c.body.routing.budget_usd===0.08));
  api.price.price_lock='b'.repeat(64);
  await h.send('After a different rate.');
  assert.equal(calls(api,'run_start').length,2);
  assert.match(h.$('dialog-content').textContent,/previous approval/);
  h.click('Cancel');await settle();
  h.openModels(); catalogOption(h, { id: workRouting.model_id }).click(); await settle();
  await h.send('New work.');
  assert.equal(h.$('dialog-title').textContent,'Review Venice credits');
  h.click('Send up to $0.08');await settle();
  assert.deepEqual(calls(api,'run_start').at(-1).body.routing,{...workRouting,budget_usd:0.08,price_lock:api.price.price_lock});
  assert.ok(!JSON.stringify(h.window.localStorage).includes(api.price.price_lock));
});
test('changed drafts, malformed quotes and exhausted limits leave the hosted request unsent',async t=>{
  const api=reviewedPrices(),h=await harness(t,api);
  for(const bad of [{provider:'venice'},{estimate_usd:-1},{remaining_usd:0},{remaining_usd:0.01},{price_lock:'bad'}]){
    const saved=api.price;api.price={...saved,...bad};
    await h.send('Do not send.');
    if(h.$('dialog').open){h.click('Back to draft');await settle();}
    assert.equal(calls(api,'run_start').length,0);
    assert.equal(h.$('input').value,'Do not send.');
    api.price=saved;
  }
  await h.send('Original.');
  h.$('input').value='Changed.';
  h.click('Send up to $0.08');await settle();
  assert.equal(calls(api,'run_start').length,0);
  h.$('dialog-close').click();await settle();
  assert.equal(h.$('input').value,'Changed.');
  h.openModels();h.doc.querySelector('[data-model="test/free"]').click();await settle();
  const count=calls(api,'hosted_quote').length;
  await h.send('A free question.');
  assert.equal(calls(api,'hosted_quote').length,count);
  assert.equal(calls(api,'run_start')[0].body.routing.mode,'fixed_free');
});

test('voice price review stays separate from speech playback and a stopped conversation cannot submit a stale turn',async t=>{
  const api=reviewedPrices(),h=await harness(t,api,'native');
  approveConversation(h.doc,api);await settle();
  api.spokenTurn(1,'Give a short reply.');await settle();
  assert.equal(calls(api,'hosted_quote').length,1);
  assert.equal(calls(api,'run_start').length,0);
  assert.equal(h.$('dialog-title').textContent,'Review OpenAI credits');
  const previous=h.$('dialog-content').querySelector('.st-primary');
  h.$('voice-conversation').click();await settle();
  previous.click();await settle();
  assert.equal(calls(api,'run_start').length,0);
  assert.equal(h.$('dialog').open,false);
  approveConversation(h.doc,api);await settle();
  api.spokenTurn(1,'Give another reply.');await settle();
  h.click('Send up to $0.08');await settle();
  assert.equal(calls(api,'run_start').length,1);
  assert.equal(calls(api,'run_start')[0].body.message.text,'Give another reply.');
  assert.equal(calls(api,'run_start')[0].body.routing.price_lock,api.price.price_lock);
});

async function newPricedTask(t,api){
  const h=await harness(t,api);
  await h.panel('Tasks');h.click('New task');
  const current=()=>h.$('dialog-content').querySelector('form');
  const form=current();
  form.elements.name.value='Check a sample';
  form.elements.prompt.value='Review private task context.';
  form.elements.next_run_at.value=new Date(Date.now()+86400000).toISOString().slice(0,16);
  const change=(field,value,event='change')=>{
    field.value=value;field.dispatchEvent(new h.window.Event(event,{bubbles:true}));
  };
  const save=async()=>{submit(h,current());await settle();};
  return {h,form,current,change,save};
}
test('a paid schedule requires a separate per-run price, limit and consent and can be paused without access',async t=>{
  const api=reviewedPrices(),{h,form,current,change,save}=await newPricedTask(t,api);
  const agreed=()=>form.querySelector('.st-schedule-review input[type=checkbox]');
  const use=async()=>{h.click('Check per-run price');await settle();};
  await save();
  assert.equal(calls(api,'schedule_save').length,0);
  await use();
  assert.deepEqual(calls(api,'hosted_quote')[0].body,{mode:'work',model_id:chatRouting.model_id,
    draft_bytes:Buffer.byteLength(JSON.stringify(form.elements.prompt.value)),attachments:[]});
  assert.match(form.textContent,/Estimated model call on OpenAI/);
  assert.equal(agreed().checked,false);
  await save();
  assert.equal(calls(api,'schedule_save').length,0);
  agreed().click();
  change(form.elements.budget_usd,'1.25','input');assert.equal(agreed().checked,false);
  agreed().click();
  await save();
  assert.equal(calls(api,'schedule_save').length,0);
  change(form.elements.prompt,'Review updated context.','input');
  assert.equal(agreed(),null);
  await use();
  change(form.elements.budget_usd,'0.123456','input');
  agreed().click();await save();
  const saved={...chatRouting,budget_usd:0.123456,price_lock:api.price.price_lock};
  assert.deepEqual(calls(api,'schedule_save')[0].body.routing,saved);
  h.click('Edit');
  const toggle=current().querySelector('.st-toggle-row input');
  assert.equal(toggle.checked,true);toggle.click();
  assert.equal(current().querySelector('.st-schedule-review').hidden,true);
  await save();
  const paused=calls(api,'schedule_save')[1].body;
  assert.equal(paused.enabled,false);
  assert.deepEqual(paused.routing,saved);
  h.click('Edit');
  current().querySelector('.st-toggle-row input').click();
  await save();
  assert.equal(calls(api,'schedule_save').length,2);
  assert.equal(calls(api,'hosted_quote').length,2);
  assert.equal(calls(api,'run_start').length,0);
});
test('an automatic paid schedule rejects stale offers, incomplete scopes and unchecked price changes',async t=>{
  const api=reviewedPrices();
  api.providers=[{id:'venice',connected:true,configured:true}];
  const groups=[{provider:'venice',count:2,min_usd:0.04,max_usd:0.11,draft:0.025}];
  let finish;
  const quote={mode:'work',provider_scope:'venice',estimate_usd:0.025,context_usd:0.04,remaining_usd:null,groups,
    scope_lock:'d'.repeat(64)};
  api.hostedQuote=async()=>new Promise(resolve=>{finish=resolve;});
  const {h,form,change,save}=await newPricedTask(t,api);
  const agree=()=>form.querySelector('.st-schedule-review input[type=checkbox]');
  const choose=value=>change(form.elements.routing,value);
  choose('auto_paid:venice');
  h.click('Check per-run price');await settle();
  assert.deepEqual(calls(api,'hosted_quote')[0].body,{mode:'work',provider_scope:'venice',
    draft_bytes:Buffer.byteLength(JSON.stringify(form.elements.prompt.value)),attachments:[]});
  choose('auto_free');finish(quote);await settle();
  assert.equal(agree(),null);
  assert.equal(form.querySelector('.st-schedule-review').hidden,true);
  choose('auto_paid:venice');
  for(const bad of [{groups:[]},{provider_scope:'another'},{scope_lock:'broken'},{context_usd:0.03},
    {groups:[groups[0],groups[0]]},{remaining_usd:0}]){
    api.hostedQuote=async()=>({...quote,...bad});
    const button=form.querySelector('.st-schedule-review button');
    button.click();await settle();await save();
    assert.equal(agree(),null);assert.equal(calls(api,'schedule_save').length,0);
  }
  api.hostedQuote=async()=>quote;
  form.querySelector('.st-schedule-review button').click();await settle();
  assert.match(form.textContent,/Venice · 2 models · \$0.04 to \$0.11/);
  assert.match(form.textContent,/Allow Venice/);
  agree().click();change(form.elements.budget_usd,'1.000001','input');
  await save();assert.equal(calls(api,'schedule_save').length,0);
  agree().click();await save();
  assert.deepEqual(calls(api,'schedule_save')[0].body.routing,{mode:'auto_paid',allow_paid:true,provider_scope:'venice',
    budget_usd:1.000001,scope_lock:quote.scope_lock});
  assert.equal(calls(api,'run_start').length,0);
});

for(const [kind,name,args,review,label,details] of [
  ['image','generate_image_paid',{prompt:'<script>blue</script>'},{model_id:'test-image',maximum_usd:0.025,options:{width:512}},'Generate up to $0.025',/test-image.*<script>blue/],
  ['schedule','schedule_task',{prompt:'<script>private</script>',name:'Sample'},
    {scope:'venice',maximum_usd:0.35,start:'2030-01-02T10:00:00Z',interval_minutes:60,plugins:['Sample plugin'],
      groups:[{provider:'venice',min_usd:0.03,max_usd:0.04}]},
    'Schedule up to $0.35 per run',/Every 60 minutes.*Venice.*\$0.35.*Sample plugin/],
  ['schedule_delete','cancel_scheduled_task',{id:id(12),version:1},{name:'<script>old task</script>'},'Delete scheduled task',/old task.*future runs/]
])test('model action review shows the actual '+kind+' terms with an explicit owner choice',async t=>{
  const api=fixture();api.mode='hold';
  const h=await harness(t,api);

  await h.send('Review a synthetic request.');
  const key='tool:0:0:'+'a'.repeat(32);
  api.wait(api.runs[0],{kind,step_key:key,name,args,review});
  await paintActivity();
  const root=h.$('run');
  assert.equal(root.querySelector('script'),null);
  assert.match(root.textContent,details);
  assert.equal(calls(api,'run_approve').length,0);
  const approve=root.querySelector('[data-run-action=approve]');
  assert.equal(approve.textContent,label);
  approve.click();await settle();
  const [{body}]=calls(api,'run_approve');
  assert.equal(body.decision,'approve');
  assert.equal(body.step_key,key);
  assert.ok(!Object.hasOwn(body,'args')&&!Object.hasOwn(body,'review'));
});

// A step that reaches the owner's computer only after a yes: a command, or a
// write outside the work folders. The page shows what the server sent, as text.
const computerStep = 'tool:0:0:' + 'c'.repeat(32), autoLink = 'Approve everything in this conversation';
const computerApproval = (review, extra = {}) => ({ kind: 'computer', step_key: computerStep, name: 'computer_action',
  args: { device_id: id(70), operation: review?.operation, args: {} }, expires_at: new Date(Date.now() + 600000).toISOString(), review, ...extra });
const commandReview = (operation, commands, extra = {}) => ({ operation, gate: operation, device: 'MacBook Air', commands, ...extra });
// The removed line "-- old dashes" and the added line "++ new pluses" look like file names once the diff marks them.
const writeDiff = '--- a/notes/todo.md\n+++ b/notes/todo.md\n@@ -1,4 +1,4 @@\n # Todo\n--- old dashes\n-<script>alert(1)</script>\n+++ new pluses\n+<img src=x onerror=alert(2)>\n\tindented\n';
const writeReview = (extra = {}) => ({ operation: 'edit_file', gate: 'write_outside', device: 'MacBook Air', path: '/Users/owner/notes/todo.md',
  folder: '/Users/owner/notes', new_file: false, bytes: 1234, diff: writeDiff, ...extra });
async function computerCard(t, approval, prepare) {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await prepare?.(h, api);
  await h.send('Work on my computer.'); api.wait(api.runs[0], approval); await paintActivity();
  const root = h.$('run'); return { api, h, root, run: api.runs[0], card: root.querySelector('.st-run-confirmation') };
}
const cardButtons = root => [...root.querySelectorAll('.st-run-confirmation button')].map(item => [item.dataset.runAction || '', item.textContent]);
const answerTime = approval => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(approval.expires_at));

for (const [operation, commands, lines, heading, approve, grant] of [
  ['ssh_exec', [{ argv: ['ssh', 'studio', 'uptime'] }], ['ssh studio uptime'], 'Run this command on the Studio server from MacBook Air?', 'Approve this command', 'Approve every server command for the rest of this task'],
  ['ssh_exec', [{ argv: ['ssh', 'studio', 'uptime'] }, { argv: ['ssh', 'studio', 'df', '-h'] }], ['ssh studio uptime', 'ssh studio df -h'], 'Run these commands on the Studio server from MacBook Air?', 'Approve these commands', 'Approve every server command for the rest of this task'],
  ['git_commit', [{ argv: ['git', 'commit', '-m', 'Fix the total'], cwd: '/Users/owner/site' }], ["git commit -m 'Fix the total'"], 'Commit in /Users/owner/site on MacBook Air?', 'Approve this commit', 'Approve every commit for the rest of this task'],
  ['git_push', [{ argv: ['git', 'push', 'origin', 'main'], cwd: '/Users/owner/site' }], ['git push origin main'], 'Push from MacBook Air?', 'Approve this push', 'Approve every push for the rest of this task']
]) test('a computer card asks “' + heading + '” and offers three answers in a fixed order', async t => {
  const approval = computerApproval(commandReview(operation, commands)), { api, root, card } = await computerCard(t, approval);
  assert.ok(card.classList.contains('st-computer-approval'));
  assert.equal(card.querySelector('strong').textContent, heading);
  assert.deepEqual([...card.querySelectorAll('pre')].map(item => item.textContent), lines);
  assert.deepEqual(cardButtons(root), [['deny', 'Skip action'], ['approve', approve], ['approve-run', grant]]);
  assert.deepEqual([...card.querySelectorAll('.st-primary')].map(item => item.dataset.runAction), ['approve']);
  // Auto approval never answers this card, so the card does not offer it and says nothing about it while it is off.
  assert.doesNotMatch(card.textContent, /Approve everything|Auto approval/);
  const limit = [...card.querySelectorAll('p')].find(item => item.textContent.startsWith('Studio skips this step'));
  assert.ok(limit.textContent.startsWith('Studio skips this step if there is no answer by ') && limit.textContent.includes(answerTime(approval)) && limit.textContent.endsWith('. The task goes on without it.'), limit.textContent);
  // A time written as 8:47 a.m. brings its own full stop.
  assert.doesNotMatch(limit.textContent, /\.\./);
  assert.equal(calls(api, 'run_approve').length, 0); assert.equal(calls(api, 'run_continue').length, 0);
});

test('a computer command card shows each command as one exact shell line with its folder and the details, as text only', async t => {
  const argv = ['git', 'commit', '-m', 'it\'s a "fix"\nsecond line', 'two words', '', '<script>alert(1)</script>', '$(rm -rf ~)', 'plain_@%+=:,./-word'];
  const details = 'Commits 2 files.\n<img src=x onerror=alert(3)>';
  const { root, card } = await computerCard(t, computerApproval(commandReview('git_commit', [{ argv, cwd: '/Users/owner/my site' }, { argv: ['git', 'status'] }], { details })));
  const [first, second] = card.querySelectorAll('pre');
  assert.equal(first.textContent, 'git commit -m \'it\'\\\'\'s a "fix"\nsecond line\' \'two words\' \'\' \'<script>alert(1)</script>\' \'$(rm -rf ~)\' plain_@%+=:,./-word');
  assert.equal(first.previousElementSibling.textContent, 'In /Users/owner/my site');
  // The second command names no folder, so none is claimed for it or for the heading.
  assert.equal(second.textContent, 'git status'); assert.equal(second.previousElementSibling, first);
  assert.equal(card.querySelector('strong').textContent, 'Commit on MacBook Air?');
  assert.equal(card.querySelector('.st-approval-details').textContent, details);
  assert.equal(root.querySelector('script, img, b'), null);
});

test('a computer write card shows the path, whether the file is new and the diff with a class on every changed line', async t => {
  const { root, card } = await computerCard(t, computerApproval(writeReview()));
  assert.equal(card.querySelector('strong').textContent, 'Change a file outside the work folders on MacBook Air?');
  const [file, diff] = card.querySelectorAll('pre');
  assert.equal(file.textContent, '/Users/owner/notes/todo.md'); assert.equal(file.nextElementSibling.textContent, 'Existing file · 1,234 bytes');
  // The diff reads exactly as it was sent, line feeds and tab included, and the keyboard can reach the block to scroll it.
  assert.equal(diff.textContent, writeDiff); assert.ok(diff.classList.contains('st-approval-diff')); assert.equal(diff.tabIndex, 0); assert.equal(diff.getAttribute('aria-label'), 'Changes to the file');
  const kinds = [...diff.querySelectorAll('.st-approval-line')].map(line => [[...line.classList].filter(name => name !== 'st-approval-line').join(' '), line.textContent]);
  assert.deepEqual(kinds, [['st-approval-file', '--- a/notes/todo.md'], ['st-approval-file', '+++ b/notes/todo.md'], ['st-approval-hunk', '@@ -1,4 +1,4 @@'], ['', ' # Todo'],
    ['st-approval-remove', '--- old dashes'], ['st-approval-remove', '-<script>alert(1)</script>'], ['st-approval-add', '+++ new pluses'], ['st-approval-add', '+<img src=x onerror=alert(2)>'], ['', '\tindented']]);
  assert.equal(root.querySelector('script, img'), null);
  assert.deepEqual(cardButtons(root), [['deny', 'Skip action'], ['approve', 'Approve this change'], ['approve-run', 'Approve writes in /Users/owner/notes for the rest of this task']]);
  assert.doesNotMatch(card.textContent, /Approve everything/);
});

test('a new file is named as new, and a write whose folder is unknown offers no answer for the rest of the task', async t => {
  const diff = '--- /dev/null\n+++ b/notes/new.md\n@@ -0,0 +1 @@\n+first line';
  const { root, card } = await computerCard(t, computerApproval(writeReview({ operation: 'write_file', new_file: true, bytes: 1, folder: undefined, path: '/Users/owner/notes/new.md', diff })));
  assert.equal(card.querySelector('strong').textContent, 'Write a file outside the work folders on MacBook Air?');
  assert.equal(card.querySelector('pre').nextElementSibling.textContent, 'New file · 1 byte');
  assert.equal(card.querySelector('.st-approval-diff').textContent, diff, 'a diff without a final line feed gains none');
  assert.deepEqual(cardButtons(root), [['deny', 'Skip action'], ['approve', 'Approve this write']]);
});

test('control and direction-changing characters on a computer card are spelled out instead of hiding or reordering text', async t => {
  const hidden = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|\udb40[\udc00-\udc7f]/;
  const commands = [{ argv: ['echo', 'safe\u202egnp.exe', 'bell\u0007', 'tab\there', 'zero\u200bwidth', '\u001b[31mred', 'tag\u{e0041}'], cwd: '/Users/owner/\u202esite' }];
  const first = await computerCard(t, computerApproval(commandReview('ssh_exec', commands, { device: 'Mac\u202eBook', details: 'Line one\r\nLine\u2066 two' })));
  assert.equal(first.card.querySelector('pre').textContent, "echo 'safe\\u202egnp.exe' 'bell\\u0007' 'tab\there' 'zero\\u200bwidth' '\\u001b[31mred' 'tag\\u{e0041}'");
  assert.equal(first.card.querySelector('pre').previousElementSibling.textContent, 'In /Users/owner/\\u202esite');
  assert.equal(first.card.querySelector('strong').textContent, 'Run this command on the Studio server from Mac\\u202eBook?');
  assert.equal(first.card.querySelector('.st-approval-details').textContent, 'Line one\\u000d\nLine\\u2066 two');
  assert.doesNotMatch(first.card.textContent, hidden);
  const second = await computerCard(t, computerApproval(writeReview({ path: '/Users/owner/notes/\u202etxt.exe', folder: '/Users/owner/\u200fnotes', diff: '@@ -1 +1 @@\n-plain\r\n+\u202ereversed\u0000\n' })));
  assert.equal(second.card.querySelector('pre').textContent, '/Users/owner/notes/\\u202etxt.exe');
  assert.equal(second.card.querySelector('.st-approval-diff').textContent, '@@ -1 +1 @@\n-plain\\u000d\n+\\u202ereversed\\u0000\n');
  assert.equal(cardButtons(second.root)[2][1], 'Approve writes in /Users/owner/\\u200fnotes for the rest of this task');
  assert.doesNotMatch(second.card.textContent, hidden);
});

for (const [choice, sent] of [['deny', { decision: 'deny' }], ['approve', { decision: 'approve' }], ['approve-run', { decision: 'approve', grant: 'run' }]])
test('the ' + choice + ' button of a computer card sends exactly its answer and the task goes on', async t => {
  const { api, h, root, run } = await computerCard(t, computerApproval(commandReview('git_push', [{ argv: ['git', 'push'], cwd: '/Users/owner/site' }])));
  root.querySelector('[data-run-action="' + choice + '"]').click(); await settle();
  const [{ body }] = calls(api, 'run_approve');
  assert.match(body.request_id, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
  assert.deepEqual(body, { run_id: run.id, request_id: body.request_id, step_key: computerStep, ...sent });
  assert.equal(calls(api, 'run_approve').length, 1); assert.equal(calls(api, 'run_continue').length, 1);
  assert.equal(h.$('run').querySelector('.st-run-confirmation'), null); assert.match(h.$('messages').textContent, /reviewed work is complete/);
});

test('cards of the other kinds keep two buttons, the auto approval link and an answer without a grant', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Prepare the file.');
  api.wait(api.runs[0], { step_key: 'tool:0:0', name: 'write_file', args: { path: 'plan.md', content: 'Plan' }, expires_at: new Date(Date.now() - 60000).toISOString() }); await paintActivity();
  assert.deepEqual(cardButtons(h.$('run')), [['deny', 'Skip action'], ['approve', 'Approve action'], ['', autoLink]]);
  assert.equal(h.$('run').querySelector('.st-computer-approval, .st-approval-diff'), null);
  // Only a computer step has a time limit: nothing is asked for this card although its date has passed.
  await painted(); assert.equal(calls(api, 'run_continue').length, 0);
  h.$('run').querySelector('[data-run-action=approve]').click(); await settle();
  const [{ body }] = calls(api, 'run_approve');
  assert.deepEqual(Object.keys(body).sort(), ['decision', 'request_id', 'run_id', 'step_key']); assert.equal(body.decision, 'approve');
});

test('a computer card says that auto approval does not answer it, only while auto approval is on', async t => {
  const { root, card } = await computerCard(t, computerApproval(commandReview('git_push', [{ argv: ['git', 'push'] }])), async h => { h.$('auto').click(); h.click('Turn on'); await settle(); });
  assert.equal(card.querySelector('.st-dialog-actions').previousElementSibling.textContent, 'Auto approval does not answer this step. Studio waits for you.');
  assert.deepEqual(cardButtons(root).map(([name]) => name), ['deny', 'approve', 'approve-run']);
});

test('a step the server refused when its time ran out clears the computer card without an answer from the page', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Push my work.'); const run = api.runs[0];
  // The connection stays open here, as when another tab or the scheduler made the server look at the time.
  run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'approval_required', retryable: false, approval: computerApproval(commandReview('git_push', [{ argv: ['git', 'push'] }])) }); await paintActivity();
  assert.ok(h.$('run').querySelector('.st-computer-approval [data-run-action=approve]'));
  activityEvent(run, 'tool_approval', { step_key: computerStep, decision: 'timeout', name: 'computer_action' });
  activityEvent(run, 'tool_result', { step_id: id(92), name: 'computer_action', activity: 'run_commands', error: { code: 'APPROVAL_TIMEOUT' }, content: 'Nobody answered in time.' }); await paintActivity();
  assert.equal(h.$('run').querySelector('.st-run-confirmation, [data-run-action=approve], [data-run-action=approve-run]'), null);
  assert.equal(calls(api, 'run_approve').length, 0); assert.equal(calls(api, 'run_continue').length, 0);
});

test('once the time to answer a computer card is over the page asks the server to go on exactly once', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Push my work.'); const run = api.runs[0];
  const approval = computerApproval(commandReview('git_push', [{ argv: ['git', 'push'] }]), { expires_at: new Date(Date.now() - 5000).toISOString() });
  run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'approval_required', retryable: false, approval }); await paintActivity();
  assert.match(h.$('run').querySelector('.st-computer-approval').textContent, /The time to answer ended at [^.]+(?:\.[^.]+)*\. Studio skips this step and the task goes on\./);
  // The request that brought the card is still open and is the one asking: the page adds none until it has closed.
  await painted(); assert.equal(calls(api, 'run_continue').length, 0);
  run.controller.close(); run.emit = null; run.controller = null;
  await until(() => calls(api, 'run_continue').length === 1); await painted();
  assert.equal(calls(api, 'run_continue').length, 1); assert.equal(calls(api, 'run_continue')[0].body.run_id, api.runs[0].id);
  assert.equal(calls(api, 'run_approve').length, 0);
  assert.equal(h.$('run').querySelector('.st-run-confirmation'), null); assert.match(h.$('messages').textContent, /reviewed work is complete/);
});

test('a yes that reaches the server after the time limit clears the computer card, says so and lets the task go on', async t => {
  const { api, h, root } = await computerCard(t, computerApproval(commandReview('git_push', [{ argv: ['git', 'push'] }])), (h, api) => { api.approvalExpired = true; });
  root.querySelector('[data-run-action=approve]').click(); await settle();
  assert.equal(calls(api, 'run_approve').length, 1); assert.equal(calls(api, 'run_continue').length, 1);
  assert.equal(h.$('run').querySelector('.st-run-confirmation'), null);
  assert.equal(h.$('notice').textContent, 'That answer came after the time to answer had ended. Studio skipped the step and the task goes on.');
  assert.match(h.$('messages').textContent, /reviewed work is complete/);
});

test('a computer approval the page cannot read falls back to the generic card instead of failing', async t => {
  const api = fixture(); api.mode = 'hold'; const h = await harness(t, api); await h.send('Work on my computer.'); const run = api.runs[0];
  const good = commandReview('ssh_exec', [{ argv: ['ssh', 'studio', 'uptime'] }]);
  for (const [why, review] of [
    ['no review', undefined], ['a review that is not an object', 'ssh studio uptime'], ['no commands and no diff', { operation: 'ssh_exec', gate: 'ssh_exec', device: 'MacBook Air' }],
    ['no command in the list', { ...good, commands: [] }], ['argv as one string', { ...good, commands: [{ argv: 'ssh studio uptime' }] }],
    ['a number in argv', { ...good, commands: [{ argv: ['ssh', 5] }] }], ['an empty argv', { ...good, commands: [{ argv: [] }] }], ['a missing command', { ...good, commands: [null] }],
    ['a folder that is not text', { ...good, commands: [{ argv: ['ssh', 'studio'], cwd: { path: '/' } }] }], ['an operation the page does not know', { ...good, operation: 'format_disk', gate: 'format_disk' }],
    ['a gate for another operation', { ...good, gate: 'git_push' }], ['a write without a diff', writeReview({ diff: undefined })], ['a write with a diff that is not text', writeReview({ diff: ['+a'] })],
    ['a write without a path', writeReview({ path: '' })], ['a write behind a command gate', writeReview({ gate: 'git_push' })]
  ]) {
    run.status = 'waiting'; activityEvent(run, 'waiting', { reason: 'approval_required', retryable: false, approval: computerApproval(review, { args: { device_id: id(70), operation: 'ssh_exec', args: { command: 'uptime' } } }) }); await paintActivity();
    const card = h.$('run').querySelector('.st-run-confirmation');
    assert.ok(card, why); assert.equal(card.classList.contains('st-computer-approval'), false, why);
    assert.equal(card.querySelector('strong').textContent, 'Review action: computer_action', why); assert.match(card.querySelector('pre').textContent, /"command": "uptime"/, why);
    // Auto approval does not answer this kind even when its card is the generic one.
    assert.deepEqual(cardButtons(h.$('run')), [['deny', 'Skip action'], ['approve', 'Approve action']], why);
  }
  h.$('run').querySelector('[data-run-action=approve]').click(); await settle();
  assert.deepEqual(Object.keys(calls(api, 'run_approve')[0].body).sort(), ['decision', 'request_id', 'run_id', 'step_key']);
});

test('structured browser choice pauses and resumes the same run without opening another task', async t => {
  const api = fixture(); api.mode = 'hold'; const fetch = api.fetch;
  api.fetch = async (input,options) => {
    if (new URL(input,'https://www.moleculedept.com').searchParams.get('studio')!=='run_steer') return fetch(input,options);
    api.calls.push({action:'run_steer',body:JSON.parse(options.body)});
    return Response.json({received:true,applied:true});
  };
  const h = await harness(t,api); await h.send('Complete this browser form.');
  const run=api.runs[0];
  run.status='waiting'; activityEvent(run,'waiting',{reason:'chrome_input',retryable:true,message:'STUDIO_INPUT:'+JSON.stringify({kind:'choice',question:'Select the region.',options:['Canada','Other']})});
  await paintActivity();
  const dialog=h.doc.querySelector('.st-input-request');
  assert.equal(dialog.open,true); assert.match(dialog.textContent,/Select the region/);
  dialog.querySelector('input[value="Canada"]').checked=true;
  dialog.querySelector('form').dispatchEvent(new h.window.Event('submit',{bubbles:true,cancelable:true}));
  await settle();
  assert.equal(calls(api,'run_start').length,1);
  assert.equal(calls(api,'run_steer').length,1);
  assert.equal(calls(api,'run_steer')[0].body.run_id,run.id);
  assert.match(calls(api,'run_steer')[0].body.text,/Canada/);
  assert.equal(calls(api,'run_continue').length,0,'Do not overlap the previous execution stream');
  run.controller.close(); run.emit=null; run.controller=null; await settle();
  assert.equal(calls(api,'run_continue').length,1);
  assert.equal(calls(api,'run_continue')[0].body.run_id,run.id);
});

test('auto approval is off for a new conversation, asks once, applies to the first task and can be switched off at once', async t => {
  const h = await harness(t), auto = h.$('auto'); assert.equal(auto.hidden, false); assert.equal(auto.getAttribute('aria-pressed'), 'false');
  auto.click(); assert.equal(h.$('dialog-title').textContent, 'Auto approval'); assert.equal(auto.getAttribute('aria-pressed'), 'false', 'opening the dialog changes nothing');
  const limit = h.$('dialog-content').querySelector('select'); limit.value = '25'; limit.dispatchEvent(new h.window.Event('change')); h.click('Turn on'); await settle();
  assert.equal(auto.getAttribute('aria-pressed'), 'true'); assert.equal(calls(h.api, 'run_auto').length, 0, 'a draft has nothing to save yet');
  h.api.mode = 'hold'; await h.send('Do the whole project'); const body = calls(h.api, 'run_start')[0].body;
  assert.deepEqual(body.auto, { on: true, limit_usd: 25 }); assert.equal(body.routing.budget_usd, 25); assert.equal(auto.getAttribute('aria-pressed'), 'true');
  auto.click(); await settle(); assert.equal(auto.getAttribute('aria-pressed'), 'false'); assert.deepEqual(calls(h.api, 'run_auto').filter(call => call.body).map(call => call.body.on), [false]);
});

test('without a limit an unattended task sends no budget and skips the price review; without the switch nothing changes', async t => {
  const api = fixture(); api.reviewPrice = true; const h = await harness(t, api); h.api.mode = 'hold';
  h.$('auto').click(); h.click('Turn on'); await settle(); await h.send('Long job'); const body = calls(api, 'run_start')[0].body;
  assert.deepEqual(body.auto, { on: true, limit_usd: null }); assert.equal(body.routing.budget_usd, undefined); assert.equal(body.routing.price_lock, undefined);
  const other = await harness(t); other.api.mode = 'hold'; await other.send('Plain'); assert.equal(Object.hasOwn(calls(other.api, 'run_start')[0].body, 'auto'), false);
});

test('Semrush keys are managed in one place and never shown again', async t => {
  const h = await harness(t); h.$('rail-connections').click(); await settle(); const row = h.$('dialog-content').querySelector('[data-plugin="semrush"]');
  [...row.querySelectorAll('button')].find(item => item.textContent === 'Connect').click(); await settle();
  const form = h.$('dialog-content').querySelector('form'), add = async (token, label, activate) => { form.elements.token.value = token; form.elements.label.value = label; const use = form.querySelector('input[type=checkbox]'); use.checked = activate; submit(h, form); await settle(); };
  await add('semrush-fixture-key-1111', 'Trial 1', true); assert.equal(form.elements.token.value, ''); await add('semrush-fixture-key-2222', 'Trial 2', false);
  const list = h.$('dialog-content').querySelector('.st-key-list'), press = name => list.querySelector('button[aria-label="' + name + '"]').click();
  assert.equal(list.children.length, 2); assert.match(list.children[0].textContent, /Trial 1.*1111.*In use/); assert.doesNotMatch(h.$('dialog-content').innerHTML, /semrush-fixture-key/);
  press('Use Trial 2'); await settle(); assert.match(list.children[1].textContent, /In use/);
  press('Remove Trial 1'); await settle(); assert.equal(list.children.length, 2, 'the first press only asks');
  [...list.querySelectorAll('button')].find(item => item.textContent === 'Remove key').click(); await settle(); assert.equal(list.children.length, 1);
  assert.deepEqual(calls(h.api, 'connection_keys').map(call => call.body.operation), ['add', 'add', 'activate', 'remove']);
});
