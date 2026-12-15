'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '..', 'admin-studio-voice.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };

test('native capture meters one stream and rejects stale volume or transcripts', async t => {
  const h = harness(t, { native: true }); h.start();
  const orb = h.host.querySelector('.st-voice-orb'), id = h.state.nativeID;
  assert.equal(h.state.recognitions.length, 0, 'Web Speech must not open a second microphone');
  assert.equal(h.state.nativeCommands.length, 1); assert.equal(h.state.nativeCommands[0].type, 'start');
  h.nativeEvent('level', { level: .8 }); assert.ok(Number(orb.style.getPropertyValue('--st-voice-level')) > .4);
  assert.ok(Number(orb.style.getPropertyValue('--st-voice-scale')) > 1);
  h.nativeEvent('level', { level: NaN }); assert.equal(orb.style.getPropertyValue('--st-voice-level'), '0.000');
  h.nativeEvent('level', { level: 90 }); assert.ok(Number(orb.style.getPropertyValue('--st-voice-level')) <= 1);
  h.nativeEvent('result', { text: 'Use the real Work tools.', final: true }); h.advance(3000); await settle();
  assert.deepEqual(h.state.sent, ['Use the real Work tools.']); assert.equal(orb.style.getPropertyValue('--st-voice-level'), '0.000');
  h.nativeEvent('level', { level: 1 }, id); assert.equal(orb.style.getPropertyValue('--st-voice-level'), '0.000');
  h.voice.stop(); h.start(); const current = h.state.nativeID; assert.notEqual(current, id);
  h.nativeEvent('result', { text: 'A stale command.', final: true }, id); h.nativeEvent('end', {}, id); await settle();
  assert.equal(h.state.sent.length, 1); assert.equal(h.state.current.phase, 'listening');
  h.voice.stop(); assert.deepEqual(h.state.nativeCommands.at(-1), { type: 'abort', id: current }); assert.equal(h.timers.size, 0);
});

test('ending during native permission prevents late capture and late commands', async t => {
  const h = harness(t, { native: true }); h.state.emitStart = false; h.start(); const id = h.state.nativeID;
  h.advance(10000); assert.equal(h.state.nativeCommands.length, 1, 'permission prompt is not a failed startup');
  h.voice.toggleConversation(h.trigger); h.nativeEvent('start', {}, id); h.nativeEvent('result', { text: 'Late speech.', final: true }, id); h.nativeEvent('end', {}, id); await settle();
  assert.equal(h.state.current.conversation, false); assert.equal(h.state.sent.length, 0); assert.equal(h.state.recognitions.length, 0); assert.equal(h.timers.size, 0);
  assert.deepEqual(h.state.nativeCommands.at(-1), { type: 'abort', id });
});

test('native audio interruption pauses safely and cannot submit its unfinished transcript', async t => {
  const h = harness(t, { native: true }); h.start(); const id = h.state.nativeID;
  h.nativeEvent('speechstart'); h.nativeEvent('result', { text: 'An unfinished instruction', final: false });
  h.nativeEvent('error', { error: 'interrupted' });
  h.nativeEvent('result', { text: 'A late final after the interruption', final: true }, id); h.nativeEvent('end', {}, id); await settle();
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.current.listening, false);
  assert.equal(h.state.sent.length, 0); assert.match(h.state.notice, /interrupted/); assert.deepEqual(h.state.nativeCommands.at(-1), { type: 'abort', id });
  h.button('Resume voice').click(); assert.notEqual(h.state.nativeID, id); assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.recognitions.length, 0);
});

test('bottom voice styling keeps ordinary chat and browser handoff reachable', t => {
  const h = harness(t), style = h.document.createElement('style');
  style.textContent = fs.readFileSync(path.join(__dirname, '..', 'admin-studio-voice.css'), 'utf8'); h.document.head.append(style);
  h.document.body.className = 'st-body'; h.content.className = 'st-conversation'; h.host.id = 'st-voice-session';
  const timeline = h.document.createElement('div'); timeline.id = 'st-timeline'; timeline.textContent = 'Messages';
  const browser = h.document.createElement('div'); browser.className = 'st-browser-activity';
  const takeover = h.document.createElement('button'); takeover.textContent = 'Take over browser'; let clicked = 0; takeover.onclick = () => clicked++; browser.append(takeover);
  const composer = h.document.createElement('div'); composer.className = 'st-composer-dock'; h.content.append(timeline, browser, composer);
  h.start(); const css = element => h.window.getComputedStyle(element);
  assert.notEqual(css(timeline).display, 'none'); assert.notEqual(css(browser).display, 'none'); assert.equal(css(browser).order, '1'); assert.equal(css(h.host).order, '2'); assert.equal(css(composer).order, '3'); assert.equal(css(h.host).flex, '0 0 auto');
  takeover.click(); assert.equal(clicked, 1); assert.equal(h.voice.isOpen(), true);
  browser.hidden = true; assert.equal(css(browser).display, 'none', 'an ended session does not leave an empty chip');
  h.voice.stop(); assert.notEqual(css(timeline).display, 'none');
});

test('active speech suspends idle closure and interim words renew its deadline', async t => {
  const h = harness(t, { idleTimeout: 10000 }), capture = h.start(); h.advance(9000); capture.onspeechstart(); h.advance(120000);
  assert.equal(h.voice.isOpen(), true); assert.equal(capture.aborted, undefined);
  capture.onspeechend(); h.advance(9000); h.result(capture, 'Still finishing the request', false); h.advance(9999);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.sent.length, 0);
  h.advance(1); await settle(); assert.equal(h.voice.isOpen(), false); assert.equal(h.state.sent.length, 0);
});

test('synthesis wait is excluded from idle time and its error remains recoverable', async t => {
  const h = harness(t, { idleTimeout: 10000 }), capture = h.start(); h.result(capture, 'Speak after working.'); h.advance(3000); await settle();
  h.state.pendingSpeech = true; h.voice.completed('A result.'); await settle(); h.advance(11000);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.current.phase, 'preparing');
  h.advance(34000); await settle(); assert.equal(h.state.current.phase, 'paused'); assert.equal(h.voice.isOpen(), true);
  h.advance(9999); assert.equal(h.voice.isOpen(), true); h.advance(1); assert.equal(h.voice.isOpen(), false);
  assert.equal(h.state.requests[0].signal.aborted, true);
});

test('idle closes healthy silence retries without an empty command', async t => {
  const h = harness(t, { idleTimeout: 10000 }); h.start();
  h.advance(5000); h.state.recognitions[0].onerror({ error: 'no-speech' }); h.advance(4999);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.recognitions.length, 2);
  h.advance(1); await settle();
  assert.equal(h.voice.isOpen(), false); assert.equal(h.host.hidden, true); assert.equal(h.state.current.listening, false);
  assert.match(h.state.notice, /inactivity/); assert.equal(h.state.sent.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(h.state.recognitions[1].aborted, true);
});

test('long Work execution and playback do not consume the listening idle allowance', async t => {
  const h = harness(t, { idleTimeout: 10000 }), capture = h.start(); h.advance(9000);
  h.result(capture, 'Run this task with the existing tools.'); h.advance(3000); await settle(); h.advance(20 * 60 * 1000);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.current.phase, 'thinking'); assert.deepEqual(h.state.sent, ['Run this task with the existing tools.']);
  h.voice.completed('The task is complete.'); await settle(); h.advance(11000);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.current.phase, 'speaking'); assert.equal(h.state.recognitions.length, 1);
  h.state.utterances[0].onend(); await settle(); h.advance(9999);
  assert.equal(h.voice.isOpen(), true); assert.equal(h.state.current.phase, 'listening');
  h.advance(1); assert.equal(h.voice.isOpen(), false); assert.equal(h.timers.size, 0);
});

test('external work and browser handoff suspend idle and restore a full idle window', t => {
  const h = harness(t, { idleTimeout: 10000 }); h.start(); h.advance(9000);
  h.state.externalWork = true; h.voice.activityChanged(); h.advance(20000);
  assert.equal(h.voice.isOpen(), true);
  h.state.externalWork = false; h.voice.activityChanged(); h.advance(9999); assert.equal(h.voice.isOpen(), true);
  h.advance(1); assert.equal(h.voice.isOpen(), false);
});
function harness(t, options = {}) {
  const errors = [], virtualConsole = new VirtualConsole(); virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM('<button id="trigger">Voice</button><section id="content"><section id="dialog"></section><section id="voice" hidden></section></section>', { url: 'https://getpurelabs.com/admin-studio.html', runScripts: 'outside-only', virtualConsole });
  const { window } = dom, document = window.document;
  let clock = 0, timerID = 0; const timers = new Map();
  window.setTimeout = (callback, delay = 0) => { const id = ++timerID; timers.set(id, { at: clock + delay, callback }); return id; };
  window.clearTimeout = id => timers.delete(id);
  window.Date.now = () => clock;
  const advance = ms => { const target = clock + ms; let count = 0; for (;;) { const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; assert.ok(++count < 200, 'no unbounded timer loop'); clock = next[1].at; timers.delete(next[0]); next[1].callback(); } clock = target; };
  const state = { allowed: true, epoch: 1, canSend: true, blockReason: '', recognitions: [], utterances: [], transcripts: [], sent: [], updates: [], mediaEvents: [], cancelCount: 0, cleanup: null, latest: 'A saved **reply**.', open: false, playbackUnlocked: !options.requireSpeechGesture, gesture: false, requests: [], players: [], blobs: new Map(), revoked: [], notice: '' };
  if (options.preference !== undefined) window.localStorage.setItem('pure-studio-read-aloud', options.preference);
  if (options.capture !== false) window.SpeechRecognition = class { constructor() { state.recognitions.push(this); } start() { this.started = true; state.mediaEvents.push('listen'); if (state.startError) throw Error('Capture unavailable'); if (state.emitStart !== false) this.onstart?.(); } stop() { this.stopped = true; this.onend?.(); } abort() { this.aborted = true; this.onend?.(); } };
  state.nativeCommands = [];
  const nativeEvent = (type, values = {}, id = state.nativeID) => window.dispatchEvent(new window.CustomEvent('pure-studio-speech', { detail: { id, type, ...values } }));
  const playbackEvent = (type, id = state.nativePlaybackID) => window.dispatchEvent(new window.CustomEvent('pure-studio-playback', { detail: { id, type } }));
  if (options.native || options.nativeV2) {
    window.PureNativeLifecycle = {};
    window.PureNative = { speech: {
      version: options.nativeV2 ? 2 : 1, continuous: Boolean(options.nativeV2), playback: Boolean(options.nativeV2),
      start(id, language) { state.nativeID = id; state.nativeCommands.push({ type: 'start', id, language }); nativeEvent('permission'); if (state.emitStart !== false) nativeEvent('start', { echoCancellation: options.echoCancellation !== false }); },
      stop(id) { state.nativeCommands.push({ type: 'stop', id }); },
      abort(id) { state.nativeCommands.push({ type: 'abort', id }); },
      play(id, data) { state.nativePlaybackID = id; state.nativeCommands.push({ type: 'play', id, bytes: data.length }); if (state.playbackStart !== false) playbackEvent('playing'); },
      cancelPlayback(id) { state.nativeCommands.push({ type: 'cancelPlayback', id }); }
    } };
  }
  let blobID = 0;
  window.URL.createObjectURL = blob => { const url = 'blob:voice-' + ++blobID; state.blobs.set(url, blob); return url; };
  window.URL.revokeObjectURL = url => { state.revoked.push(url); state.blobs.delete(url); };
  if (options.playback !== false) window.Audio = class {
    constructor() { this.src = ''; state.players.push(this); }
    setAttribute() {}
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    load() {}
    pause() { state.cancelCount++; state.mediaEvents.push('cancel'); }
    play() {
      if (this.src.startsWith('data:audio/wav;')) { state.warmups = (state.warmups || 0) + 1; state.mediaEvents.push('warm'); if (state.gesture) state.playbackUnlocked = true; return Promise.resolve(); }
      const onstart = this.onplaying, onend = this.onended, onerror = this.onerror;
      state.utterances.push({ text: state.blobs.get(this.src)?.text, onstart: () => onstart?.(), onend: () => onend?.(), onerror: () => onerror?.() }); state.mediaEvents.push('speak');
      if (!state.playbackUnlocked && !window.PureNativeLifecycle || state.playbackReject) return Promise.reject(new Error('NotAllowedError'));
      if (state.playbackStart !== false) this.onplaying?.();
      return Promise.resolve();
    }
  }; else window.Audio = undefined;
  const content = document.getElementById('content'), dialog = document.getElementById('dialog'), host = document.getElementById('voice'), trigger = document.getElementById('trigger');
  const ctx = {
    allowed: () => state.allowed, epoch: () => state.epoch, alive: epoch => state.allowed && epoch === state.epoch,
    node(tag, className, text) { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; },
    button(text, className, click) { const element = ctx.node('button', className, text); element.type = 'button'; if (click) element.onclick = click; return element; },
    openDialog(title) { const cleanup = state.cleanup; state.cleanup = null; cleanup?.(); state.title = title; state.open = true; dialog.replaceChildren(); return dialog; },
    closeDialog() { const cleanup = state.cleanup; state.cleanup = null; cleanup?.(); state.open = false; dialog.replaceChildren(); trigger.focus(); },
    setDialogCleanup(cleanup) { state.cleanup = cleanup; }, onTranscript(text) { state.transcripts.push(text); }, onLiveTranscript(text, details) { (state.liveTranscripts ||= []).push({ text, ...details }); }, latestReply: () => state.latest,
    canSendVoice: () => state.canSend, voiceBlockReason: () => state.blockReason, isVoiceWorkActive: () => state.externalWork === true,
    voiceHost: host, status: () => state.serverStatus, voiceIdleTimeoutMs: options.idleTimeout, voicePauseTimeoutMs: options.pauseTimeout,
    async fetchVoice(body, signal) {
      state.requests.push({ body, signal });
      if (state.pendingSpeech) return await new Promise(resolve => { state.resolveSpeech = resolve; });
      if (state.fetchError) return { ok: false, status: 503, json: async () => ({ error: state.fetchError, code: 'VOICE_UNAVAILABLE' }) };
      return { ok: true, headers: { get: () => 'audio/wav' }, blob: async () => ({ size: 128, text: body.text, arrayBuffer: async () => new ArrayBuffer(128) }) };
    },
    notice: text => { state.notice = text; },
    async sendVoice(text, details) { state.sent.push(text); (state.sendOptions ||= []).push(details); if (state.sendError) throw Error('Fixture send failure'); if (state.holdSend) return new Promise(resolve => { state.resolveSend = resolve; }); return state.sendResult !== false; },
    onState(value) { state.updates.push(value); state.current = value; }
  };
  window.eval(source); const voice = window.PureStudioModules.voice(ctx);
  const button = text => { const element = [...content.querySelectorAll('button')].find(item => item.textContent === text || item.getAttribute('aria-label') === text); assert.ok(element, 'Expected button: ' + text); return element; };
  const result = (capture, text, final = true, resultIndex = 0) => { const results = []; results[resultIndex] = { 0: { transcript: text }, isFinal: final }; capture.onresult?.({ resultIndex, results }); };
  const start = () => { voice.openConversation(trigger); return state.recognitions.at(-1); };
  t.after(() => { voice.stop(); window.close(); assert.deepEqual(errors, []); });
  return { window, document, state, ctx, voice, content, host, trigger, button, result, start, advance, timers, nativeEvent, playbackEvent };
}

test('dictation stays editable and Use transcript creates only a draft', async t => {
  const h = harness(t); h.voice.open(h.trigger); assert.equal(h.state.recognitions.length, 0);
  h.button('Start listening').click(); const capture = h.state.recognitions[0];
  h.result(capture, 'Check the next delivery.', false); h.result(capture, 'Check the next delivery.'); capture.onend();
  const draft = h.content.querySelector('textarea'); assert.equal(draft.value, 'Check the next delivery.');
  draft.value = 'Check the next delivery and confirm tracking.'; draft.dispatchEvent(new h.window.Event('input')); h.button('Use transcript').click(); await settle();
  assert.deepEqual(h.state.transcripts, ['Check the next delivery and confirm tracking.']); assert.equal(h.state.sent.length, 0); assert.equal(h.state.open, false);
  assert.equal(h.window.localStorage.length, 0, 'dictated contents never enter browser storage');
});
test('readback persists only a boolean preference and survives a new voice module', t => {
  const h = harness(t); h.voice.open(h.trigger); const input = h.content.querySelector('input[type=checkbox]'); input.checked = true; input.dispatchEvent(new h.window.Event('change'));
  assert.equal(h.window.localStorage.length, 1); assert.equal(h.window.localStorage.key(0), 'pure-studio-read-aloud'); assert.equal(h.window.localStorage.getItem('pure-studio-read-aloud'), 'true');
  h.ctx.closeDialog(); const restored = h.window.PureStudioModules.voice(h.ctx); restored.open(h.trigger); assert.equal(h.content.querySelector('input[type=checkbox]').checked, true);
  restored.completed('Do not persist this private reply.'); assert.equal(h.window.localStorage.length, 1); assert.equal(h.window.localStorage.getItem('pure-studio-read-aloud'), 'true'); restored.stop();
});
test('turning readback off during dictation preserves microphone results and completion', t => {
  const h = harness(t, { preference: 'true' }); h.voice.open(h.trigger); h.button('Start listening').click(); const capture = h.state.recognitions[0], input = h.content.querySelector('input[type=checkbox]');
  input.checked = false; input.dispatchEvent(new h.window.Event('change')); h.result(capture, 'The microphone still captures my message.'); capture.onend?.();
  assert.equal(h.content.querySelector('textarea').value, 'The microphone still captures my message.'); assert.equal(h.button('Start listening').disabled, false); assert.equal(h.state.current.listening, false);
  assert.equal(h.window.localStorage.getItem('pure-studio-read-aloud'), 'false');
});
test('one voice tap starts capture, sends a final turn once, then resumes after playback', async t => {
  const h = harness(t); h.voice.openConversation(h.trigger); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 0);
  const capture = h.state.recognitions[0]; assert.equal(capture.started, true); assert.equal(h.state.current.phase, 'listening');
  h.result(capture, 'Review the orders', false); h.result(capture, 'Review the orders.'); h.result(capture, 'Review the orders.'); const ended = capture.onend; h.advance(3000); ended(); ended(); await settle();
  assert.deepEqual(h.state.sent, ['Review the orders.']); assert.equal(h.state.current.phase, 'thinking'); assert.equal(h.state.recognitions.length, 1);
  h.voice.completed('## Review\n\nThe **orders** are ready. [Open orders](https://example.test/orders)'); await settle(); assert.equal(h.state.utterances.length, 1); assert.equal(h.state.current.phase, 'speaking');
  assert.doesNotMatch(h.state.utterances[0].text, /\*\*|https:\/\/|##/); assert.equal(h.state.recognitions.length, 1, 'recognition is off during playback');
  h.state.utterances[0].onend(); await settle(); assert.equal(h.state.recognitions.length, 1); h.advance(180); assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.sent.length, 1);
});
test('a provider wait retains the voice session without another execution request', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Review this task.'); h.advance(3000); await settle(); h.state.canSend = false; h.state.blockReason = 'Venice API rate limit was reached.';
  h.voice.settle({ status: 'waiting', message: 'Venice API rate limit was reached. Retry after 7:00 PM EST.' }); await settle();
  assert.equal(h.state.current.conversation, true); assert.equal(h.state.current.phase, 'thinking');
  assert.equal(h.state.sent.length, 1); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.utterances.length, 0);
  h.button('Interrupt reply and listen').click(); h.advance(180); await settle(); assert.equal(h.state.sent.length, 1); assert.equal(h.state.recognitions.length, 1); assert.match(h.content.textContent, /API rate limit was reached/);
});
test('microphone permission failure pauses once and ignores late browser callbacks', async t => {
  const h = harness(t), capture = h.start(), lateResult = capture.onresult, lateEnd = capture.onend; capture.onerror({ error: 'not-allowed' });
  lateResult({ resultIndex: 0, results: [{ 0: { transcript: 'Late unwanted text' }, isFinal: true }] }); lateEnd(); await settle();
  assert.equal(capture.aborted, true); assert.match(h.content.textContent, /permission was denied/); assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 0);
});
test('an existing draft blocks voice start until the user clears it', async t => {
  const h = harness(t); h.state.canSend = false; h.state.blockReason = 'Send or clear the existing message draft before starting a voice conversation.'; h.start(); await settle();
  assert.match(h.content.textContent, /existing message draft/); assert.equal(h.state.recognitions.length, 0); assert.equal(h.state.sent.length, 0);
  h.state.canSend = true; h.state.blockReason = ''; h.button('Resume voice').click(); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.recognitions[0].started, true);
});
test('closing voice after the final recognition event but before its microtask prevents sending', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'This turn was closed before sending.'); capture.onend(); h.voice.toggleConversation(h.trigger); await settle();
  assert.equal(h.state.sent.length, 0); assert.equal(h.state.open, false); assert.equal(h.state.current.conversation, false);
});
test('logout stops playback and late completion cannot speak or reopen the microphone', async t => {
  const h = harness(t, { preference: 'true' }), capture = h.start(); h.result(capture, 'A private request.'); h.advance(3000); await settle(); h.voice.completed('A private answer.'); await settle(); const lateEnd = h.state.utterances[0].onend;
  h.state.allowed = false; h.state.epoch++; h.voice.reset(); lateEnd(); h.voice.completed('A late saved reply.'); await settle();
  assert.equal(h.state.current.conversation, false); assert.equal(h.state.current.listening, false); assert.equal(h.state.current.speaking, false); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.utterances.length, 1); assert.equal(h.state.sent.length, 1);
  assert.equal(h.window.localStorage.getItem('pure-studio-read-aloud'), 'true', 'only a nonprivate display preference remains');
});
test('playback failure pauses voice instead of recording over an inaudible reply', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Please answer.'); h.advance(3000); await settle(); h.voice.completed('An answer.'); await settle(); h.state.utterances[0].onerror(); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.match(h.content.textContent, /Audio could not play/); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 1);
});
test('unsupported browser capabilities disable voice conversation without starting work', t => {
  for (const options of [{ capture: false }, { playback: false }]) { const h = harness(t, options); h.voice.openConversation(h.trigger); assert.equal(h.button('Voice unavailable').disabled, true); assert.match(h.content.textContent, /unavailable in this browser/); assert.equal(h.state.recognitions.length, 0); assert.equal(h.state.sent.length, 0); }
});

test('repeated browser final results do not duplicate dictated words', t => {
  const h = harness(t); h.voice.open(h.trigger); h.button('Start listening').click(); const capture = h.state.recognitions[0];
  h.result(capture, 'Review the delivery schedule.'); h.result(capture, 'Review the delivery schedule.'); capture.onend();
  assert.equal(h.content.querySelector('textarea').value, 'Review the delivery schedule.');
});
test('reading a saved reply stops capture, updates microphone controls, and can be stopped explicitly', t => {
  const h = harness(t); h.voice.open(h.trigger); h.button('Start listening').click(); const capture = h.state.recognitions[0];
  h.button('Read latest reply').click(); assert.equal(capture.aborted, true); assert.equal(h.button('Start listening').disabled, false); assert.equal(h.state.current.listening, false);
  assert.equal(h.button('Stop reading').getAttribute('aria-pressed'), 'true'); assert.equal(h.state.current.speaking, true);
  h.button('Stop reading').click(); assert.equal(h.state.current.speaking, false); assert.equal(h.button('Read latest reply').getAttribute('aria-pressed'), 'false');
});

test('normal silence keeps voice active with delayed retries and never submits empty text', async t => {
  const h = harness(t), first = h.start(), lateEnd = first.onend;
  first.onerror({ error: 'no-speech' }); lateEnd();
  assert.equal(first.aborted, true); assert.equal(h.state.current.conversation, true); assert.equal(h.state.current.phase, 'connecting');
  h.advance(249); assert.equal(h.state.recognitions.length, 1); h.advance(1); assert.equal(h.state.recognitions.length, 2);
  h.state.recognitions[1].onend(); h.advance(499); assert.equal(h.state.recognitions.length, 2); h.advance(1); assert.equal(h.state.recognitions.length, 3);
  await settle(); assert.equal(h.state.sent.length, 0); assert.equal(h.state.current.phase, 'listening');
  h.voice.pause(); h.advance(10000); assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.recognitions.length, 3); assert.equal(h.state.recognitions[2].aborted, true);
});

test('mute cancels an unsent final turn and resume starts cleanly', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Do not send this after I mute.'); capture.onend();
  h.voice.pause(); await settle(); assert.equal(h.state.sent.length, 0); assert.equal(h.state.current.phase, 'paused');
  h.button('Resume voice').click(); assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.phase, 'listening');
  const next = h.state.recognitions[1]; h.result(next, 'Send only this message.'); h.advance(3000); await settle(); assert.deepEqual(h.state.sent, ['Send only this message.']);
});

test('mute and resume during a running turn wait for that same reply', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Keep working while muted.'); h.advance(3000); await settle();
  h.voice.pause(); h.button('Resume voice').click(); assert.equal(h.state.current.phase, 'thinking'); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 1);
  h.voice.completed('Ready.'); h.voice.completed('Duplicate completed event.'); await settle(); assert.equal(h.state.utterances.length, 1);
  h.state.utterances[0].onend(); await settle(); h.advance(180); assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.recognitions.length, 2);
});

test('tapping the bubble interrupts playback and stale audio events cannot restart it', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Read me the result.'); h.advance(3000); await settle(); h.voice.completed('A longer response I want to interrupt.'); await settle();
  const utterance = h.state.utterances[0]; h.button('Interrupt reply and listen').click();
  assert.equal(h.state.current.speaking, false); assert.equal(h.state.current.phase, 'connecting'); assert.equal(h.state.recognitions.length, 1);
  utterance.onend(); utterance.onerror(); h.advance(180); assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.sent.length, 1);
});

test('long replies are spoken in bounded chunks and the microphone stays off until every chunk ends', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Read the full result.'); h.advance(3000); await settle();
  const reply = 'This is a complete sentence in a longer reply. '.repeat(50).trim(); h.voice.completed(reply); await settle();
  let index = 0;
  while (h.state.current.speaking) {
    const utterance = h.state.utterances[index++]; assert.ok([...utterance.text].length <= 700); assert.equal(h.state.recognitions.length, 1);
    const ended = utterance.onend; ended(); ended(); await settle();
  }
  assert.ok(index > 1); assert.equal(h.state.utterances.map(utterance => utterance.text).join(' '), reply);
  h.advance(180); assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.phase, 'listening');
});

test('network recognition failures retry a bounded number of times with backoff', async t => {
  const h = harness(t); h.start();
  for (const delay of [400, 800, 1600]) {
    const count = h.state.recognitions.length; h.state.recognitions.at(-1).onerror({ error: 'network' }); h.advance(delay - 1); assert.equal(h.state.recognitions.length, count); h.advance(1); assert.equal(h.state.recognitions.length, count + 1);
  }
  h.state.recognitions.at(-1).onerror({ error: 'network' }); h.advance(20000); await settle();
  assert.equal(h.state.recognitions.length, 4); assert.equal(h.state.sent.length, 0); assert.equal(h.state.current.phase, 'paused'); assert.match(h.content.textContent, /could not reconnect/);
  h.button('Resume voice').click(); assert.equal(h.state.recognitions.length, 5); assert.equal(h.state.current.phase, 'listening');
});

test('a silent microphone startup eventually gives a recoverable state without duplicate recorders', t => {
  const h = harness(t); h.state.emitStart = false; h.start();
  for (const delay of [400, 800, 1600]) { const capture = h.state.recognitions.at(-1); h.advance(8000); assert.equal(capture.aborted, true); h.advance(delay); }
  h.advance(8000); assert.equal(h.state.current.phase, 'paused'); assert.match(h.content.textContent, /microphone did not start/); assert.equal(h.state.recognitions.length, 4);
});

test('playback which never starts pauses safely instead of reopening the microphone', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Wait for the answer.'); h.advance(3000); await settle(); h.state.playbackStart = false;
  h.voice.completed('This playback never starts.'); await settle(); const stale = h.state.utterances[0]; h.advance(12000);
  assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.current.speaking, false); assert.equal(h.state.recognitions.length, 1);
  stale.onstart(); stale.onend(); h.advance(20000); assert.equal(h.state.recognitions.length, 1); assert.match(h.content.textContent, /Audio could not start/);
});

test('closing or resetting voice cancels pending microphone retries', t => {
  const h = harness(t); h.start().onerror({ error: 'no-speech' }); h.voice.toggleConversation(h.trigger); h.advance(10000);
  assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.current.listening, false); assert.equal(h.timers.size, 0);
  h.start().onend(); h.state.epoch++; h.voice.reset(); h.advance(10000); assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.listening, false); assert.equal(h.timers.size, 0);
});

test('Safari media playback is warmed only from an explicit start gesture, and native playback skips it', t => {
  const h = harness(t); h.start(); assert.equal(h.state.warmups, 1); assert.equal(h.state.utterances.length, 0);
  h.state.recognitions[0].onerror({ error: 'no-speech' }); h.advance(250); assert.equal(h.state.warmups, 1);
  h.voice.stop(); h.window.PureNativeLifecycle = {}; h.start(); assert.equal(h.state.warmups, 1);
});

test('an apparently started but stalled microphone rotates and cannot submit late results', async t => {
  const h = harness(t), capture = h.start(), lateResult = capture.onresult;
  h.advance(30000); assert.equal(capture.aborted, true); assert.equal(h.state.current.phase, 'connecting');
  h.advance(399); assert.equal(h.state.recognitions.length, 1); h.advance(1); assert.equal(h.state.recognitions.length, 2);
  lateResult({ resultIndex: 0, results: [{ 0: { transcript: 'Stale speech.' }, isFinal: true }] }); await settle(); assert.equal(h.state.sent.length, 0);
  const current = h.state.recognitions[1]; h.result(current, 'A long spoken turn', false); h.advance(20000); h.result(current, 'A long spoken turn is still active', false); h.advance(20000);
  assert.equal(h.state.recognitions.length, 2, 'incoming speech renews the inactivity watchdog');
});

test('Safari gesture priming unlocks later natural audio without browser speech synthesis', async t => {
  const h = harness(t, { requireSpeechGesture: true });
  h.state.gesture = true; const capture = h.start(); h.state.gesture = false;
  assert.equal(h.state.players.length, 1); assert.equal(h.state.playbackUnlocked, true);
  assert.ok(h.state.mediaEvents.indexOf('warm') < h.state.mediaEvents.indexOf('listen'));
  assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.current.speaking, false);
  h.result(capture, 'Read this answer aloud.'); h.advance(3000); await settle();
  h.voice.completed('The reply arrives after the original gesture expired.'); await settle();
  assert.equal(h.state.utterances.length, 1); assert.equal(h.state.current.phase, 'speaking');
  h.state.utterances[0].onend(); await settle(); h.advance(180); assert.equal(h.state.recognitions.length, 2);
  h.voice.pause(); h.state.gesture = true; h.button('Resume voice').click(); h.state.gesture = false;
  assert.equal(h.state.warmups, 1, 'do not repeatedly disturb the audio session after it is unlocked');
  assert.deepEqual(h.state.sent, ['Read this answer aloud.']);
});

test('eventless recognition restarts are bounded and become recoverable without sending empty turns', async t => {
  const h = harness(t); h.start();
  for (const delay of [400, 800, 1600]) {
    const capture = h.state.recognitions.at(-1), count = h.state.recognitions.length;
    h.advance(29999); assert.equal(capture.aborted, undefined);
    h.advance(1); assert.equal(capture.aborted, true); h.advance(delay - 1); assert.equal(h.state.recognitions.length, count);
    h.advance(1); assert.equal(h.state.recognitions.length, count + 1);
  }
  h.advance(30000); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.match(h.content.textContent, /stopped responding/);
  assert.equal(h.state.recognitions.length, 4); assert.equal(h.state.sent.length, 0); assert.equal(h.timers.size, 1, 'only the session idle timer remains');
  h.button('Resume voice').click(); assert.equal(h.state.recognitions.length, 5); assert.equal(h.state.current.phase, 'listening');
});

test('active speech can last longer than the watchdog without being cut off', async t => {
  const h = harness(t), capture = h.start();
  h.advance(10000); capture.onspeechstart(); h.advance(180000);
  assert.equal(capture.aborted, undefined); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.current.phase, 'listening');
  capture.onspeechend(); h.advance(5000); h.result(capture, 'The complete long spoken request.'); h.advance(3000); await settle();
  assert.deepEqual(h.state.sent, ['The complete long spoken request.']); assert.equal(h.state.current.phase, 'thinking');
});

test('normal silence events keep a healthy persistent session running beyond the failure retry limit', async t => {
  const h = harness(t); h.start();
  for (let index = 1; index <= 7; index++) {
    h.state.recognitions.at(-1).onerror({ error: 'no-speech' }); h.advance(Math.min(2000, index * 250));
  }
  await settle(); assert.equal(h.state.recognitions.length, 8); assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.sent.length, 0);
});

test('a complete final result is delivered once if the browser omits its end event', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'A complete final request.'); const lateEnd = capture.onend;
  h.advance(2999); await settle(); assert.equal(h.state.sent.length, 0); h.advance(1); await settle(); lateEnd(); await settle();
  assert.equal(capture.aborted, true); assert.deepEqual(h.state.sent, ['A complete final request.']);
  assert.equal(h.state.current.phase, 'thinking'); assert.equal(h.state.recognitions.length, 1);
});

test('a stalled partial transcript is not sent as a complete voice request', async t => {
  const h = harness(t), capture = h.start();
  capture.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'A confirmed phrase' }, isFinal: true }, { 0: { transcript: 'but unfinished instructions' }, isFinal: false }] });
  h.advance(30000); await settle(); assert.equal(capture.aborted, true); assert.equal(h.state.sent.length, 0); assert.equal(h.state.current.phase, 'connecting');
  h.advance(400); assert.equal(h.state.recognitions.length, 2);
});

test('closing an active voice session removes speech-event callbacks and its inactivity watchdog', t => {
  const h = harness(t), capture = h.start(), lateSpeechStart = capture.onspeechstart;
  h.voice.toggleConversation(h.trigger); lateSpeechStart(); h.advance(120000);
  assert.equal(h.timers.size, 0); assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 0);
  assert.equal(capture.onspeechstart, null); assert.equal(capture.onspeechend, null); assert.equal(capture.onsoundstart, null); assert.equal(capture.onsoundend, null);
});

test('voice lives inline with the conversation and end removes it without opening a modal', t => {
  const h = harness(t); h.start();
  assert.equal(h.state.open, false); assert.equal(h.state.title, undefined); assert.equal(h.host.hidden, false);
  assert.ok(h.host.querySelector('.st-voice-inline')); assert.equal(h.host.querySelectorAll('.st-voice-control').length, 0);
  assert.equal(h.host.querySelectorAll('button').length, 1); assert.equal(h.host.querySelector('.st-voice-copy'), null); assert.equal(h.host.querySelector('.st-voice-transcript'), null); assert.ok(h.host.querySelector('.st-voice-status.st-sr')); assert.equal(h.content.querySelector('[role=dialog]'), null);
  h.voice.toggleConversation(h.trigger); assert.equal(h.host.hidden, true); assert.equal(h.host.childElementCount, 0); assert.equal(h.document.activeElement, h.trigger);
});
test('natural audio failure is retryable without another model turn or robotic speech fallback', async t => {
  const h = harness(t); h.window.speechSynthesis = { speak() { assert.fail('browser speech must not be a fallback'); } };
  const capture = h.start(); h.result(capture, 'Give me a spoken reply.'); h.advance(3000); await settle();
  h.state.fetchError = 'Natural voice credits are unavailable. Your written reply is still available.';
  h.voice.completed('Your written reply is safe.'); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.utterances.length, 0); assert.equal(h.state.recognitions.length, 1);
  assert.match(h.host.textContent, /credits are unavailable/); assert.equal(h.button('Retry audio').disabled, false);
  h.state.fetchError = ''; h.button('Retry audio').click(); await settle();
  assert.equal(h.state.requests.length, 2); assert.equal(h.state.utterances.length, 1); assert.equal(h.state.sent.length, 1);
  assert.equal(h.state.requests[0].body.text, h.state.requests[1].body.text);
  h.state.utterances[0].onend(); await settle(); h.advance(180); assert.equal(h.state.current.phase, 'listening');
});
test('a known missing natural voice connection leaves the microphone off', t => {
  const h = harness(t); h.state.serverStatus = { capabilities: { voice: { state: 'needs_connection' } } }; h.voice.openConversation(h.trigger);
  assert.equal(h.state.recognitions.length, 0); assert.equal(h.state.requests.length, 0); assert.equal(h.state.current.phase, 'paused'); assert.match(h.host.textContent, /not connected/);
});
test('ending during synthesis aborts the request and late audio cannot reopen or play', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Speak.'); h.advance(3000); await settle(); h.state.pendingSpeech = true;
  h.voice.completed('A delayed private reply.'); await settle(); assert.equal(h.state.current.phase, 'preparing');
  const request = h.state.requests[0]; h.voice.toggleConversation(h.trigger); assert.equal(request.signal.aborted, true);
  h.state.resolveSpeech({ ok: true, headers: { get: () => 'audio/wav' }, blob: async () => ({ size: 10, text: 'late' }) }); await settle(); h.advance(60000);
  assert.equal(h.host.hidden, true); assert.equal(h.state.utterances.length, 0); assert.equal(h.state.recognitions.length, 1); assert.equal(h.timers.size, 0);
});
test('the bubble can interrupt pending synthesis and keep the next microphone turn independent', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Read the answer.'); h.advance(3000); await settle(); h.state.pendingSpeech = true;
  h.voice.completed('Pending audio.'); await settle(); h.button('Interrupt reply and listen').click();
  assert.equal(h.state.requests[0].signal.aborted, true); h.advance(180); assert.equal(h.state.recognitions.length, 2);
  h.state.resolveSpeech({ ok: true, headers: { get: () => 'audio/wav' }, blob: async () => ({ size: 10, text: 'late' }) }); await settle();
  assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.utterances.length, 0); assert.equal(h.state.sent.length, 1);
});
test('playback prefetch is bounded to one extra chunk and all resources are cleared on mute', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Read the full response.'); h.advance(3000); await settle();
  h.voice.completed('A long sentence with useful information about this task. '.repeat(90)); await settle();
  assert.equal(h.state.requests.length, 2); assert.equal(h.state.utterances.length, 1); assert.equal(h.state.blobs.size, 1);
  h.voice.pause(); await settle();
  assert.ok(h.state.requests.every(request => request.signal.aborted)); assert.equal(h.state.blobs.size, 0); assert.equal(h.state.revoked.length, 1);
  assert.equal(h.state.players[0].src, ''); assert.equal(h.state.current.speaking, false); assert.equal(h.state.current.phase, 'paused');
});
test('a stalled synthesis request times out and exposes retry without a microphone loop', async t => {
  const h = harness(t), capture = h.start(); h.result(capture, 'Please reply.'); h.advance(3000); await settle(); h.state.pendingSpeech = true;
  h.voice.completed('A reply awaiting audio.'); h.advance(45000); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.requests[0].signal.aborted, true); assert.equal(h.state.recognitions.length, 1); assert.match(h.host.textContent, /took too long/);
  assert.ok(h.button('Retry audio')); h.voice.toggleConversation(h.trigger);
});
test('invalid audio content is rejected rather than treated as a playable reply', async t => {
  const h = harness(t); h.ctx.fetchVoice = async () => ({ ok: true, headers: { get: () => 'text/html' }, blob: async () => ({ size: 100 }) });
  h.voice.stop(); const voice = h.window.PureStudioModules.voice(h.ctx); voice.openConversation(h.trigger);
  const capture = h.state.recognitions.at(-1); h.result(capture, 'Reply.'); h.advance(3000); await settle(); voice.completed('An answer.'); await settle();
  assert.equal(h.state.utterances.length, 0); assert.equal(h.state.current.phase, 'paused'); assert.match(h.host.textContent, /no playable audio/); voice.stop();
});
test('the audio download body is covered by the synthesis deadline too', async t => {
  const h = harness(t); h.ctx.fetchVoice = async () => ({ ok: true, headers: { get: () => 'audio/wav' }, blob: async () => new Promise(() => {}) });
  const voice = h.window.PureStudioModules.voice(h.ctx); voice.openConversation(h.trigger);
  const capture = h.state.recognitions.at(-1); h.result(capture, 'Reply.'); h.advance(3000); await settle(); voice.completed('An answer.'); await settle(); h.advance(45000); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.equal(h.state.utterances.length, 0); assert.match(h.host.textContent, /took too long/); voice.stop();
});

test('native v2 keeps one live microphone through multiple final turns and Work waits', async t => {
  const h = harness(t, { nativeV2: true, idleTimeout: 10000 }); h.start(); const id = h.state.nativeID;
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 1, text: 'Review the orders', final: false });
  assert.equal(h.state.liveTranscripts.at(-1).text, 'Review the orders'); assert.equal(h.state.sent.length, 0);
  h.nativeEvent('result', { utterance: 1, text: 'Review the orders.', final: true }); h.advance(3000); await settle();
  h.nativeEvent('result', { utterance: 1, text: 'Duplicate callback', final: true });
  h.state.externalWork = true; h.voice.settle({ status: 'waiting', message: 'Waiting for browser approval' });
  for (let index = 0; index < 4; index++) { h.advance(9000); h.nativeEvent('level', { level: 0 }); }
  assert.equal(h.state.current.listening, true); assert.equal(h.state.current.phase, 'thinking');
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 2, text: 'Only compare the paid orders.', final: true }); h.advance(3000); await settle();
  assert.deepEqual(h.state.sent, ['Review the orders.', 'Only compare the paid orders.']);
  assert.equal(h.state.nativeID, id); assert.equal(h.state.nativeCommands.filter(item => item.type === 'start').length, 1);
  assert.equal(h.state.current.listening, true); assert.equal(h.state.recognitions.length, 0); assert.equal(h.state.liveTranscripts.at(-1).committed, true);
  h.voice.stop(); assert.equal(h.state.sendOptions[0].signal.aborted, true); assert.equal(h.timers.size, 0);
});

test('native echo-cancelled playback permits spoken interruption without reopening capture', async t => {
  const h = harness(t, { nativeV2: true }); h.start(); const captureID = h.state.nativeID;
  h.nativeEvent('result', { utterance: 1, text: 'Read the result.', final: true }); h.advance(3000); await settle();
  h.voice.completed('Your written and spoken answer.'); await settle();
  const playing = h.state.nativePlaybackID;
  assert.ok(playing); assert.equal(h.state.current.phase, 'speaking'); assert.equal(h.state.current.listening, true);
  assert.equal(h.state.utterances.length, 0, 'native playback uses the echo-cancelled engine instead of HTMLAudio');
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 2, text: 'Actually, change the destination.', final: false });
  assert.equal(h.state.current.speaking, false); assert.equal(h.state.current.phase, 'listening');
  assert.ok(h.state.nativeCommands.some(item => item.type === 'cancelPlayback' && item.id === playing));
  h.playbackEvent('ended', playing); h.playbackEvent('error', playing); await settle();
  assert.equal(h.state.current.phase, 'listening'); assert.equal(h.state.nativeID, captureID);
  h.nativeEvent('result', { utterance: 2, text: 'Actually, change the destination.', final: true }); h.advance(3000); await settle();
  assert.deepEqual(h.state.sent, ['Read the result.', 'Actually, change the destination.']);
  assert.equal(h.state.nativeCommands.filter(item => item.type === 'start').length, 1);
});

test('native audio requires the explicit echo cancellation confirmation', async t => {
  const h = harness(t, { nativeV2: true, echoCancellation: false }); h.start(); const captureID = h.state.nativeID;
  h.nativeEvent('result', { utterance: 1, text: 'Reply safely.', final: true }); h.advance(3000); await settle(); h.voice.completed('Safe fallback.'); await settle();
  assert.equal(h.state.nativeCommands.some(item => item.type === 'play'), false); assert.equal(h.state.utterances.length, 1);
  assert.ok(h.state.nativeCommands.some(item => item.type === 'abort' && item.id === captureID));
  assert.equal(h.state.current.listening, false, 'unconfirmed audio never feeds speaker output into recognition');
});

test('native restart cancels old playback and discards unfinished preview callbacks', async t => {
  const h = harness(t, { nativeV2: true }); h.start(); const oldCapture = h.state.nativeID;
  h.nativeEvent('result', { utterance: 1, text: 'Read the result.', final: true }); h.advance(3000); await settle(); h.voice.completed('The complete saved reply.'); await settle();
  const oldPlayback = h.state.nativePlaybackID;
  h.nativeEvent('error', { error: 'network' });
  assert.ok(h.state.nativeCommands.some(item => item.type === 'cancelPlayback' && item.id === oldPlayback));
  h.advance(400); await settle(); assert.notEqual(h.state.nativeID, oldCapture); assert.notEqual(h.state.nativePlaybackID, oldPlayback);
  h.playbackEvent('error', oldPlayback); h.nativeEvent('result', { utterance: 2, text: 'Stale command.', final: true }, oldCapture); await settle();
  assert.equal(h.state.current.phase, 'speaking'); assert.deepEqual(h.state.sent, ['Read the result.']);
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 1, text: 'An unfinished new instruction', final: false }); h.nativeEvent('error', { error: 'network' });
  assert.equal(h.state.liveTranscripts.at(-1).cancelled, true); h.advance(400); await settle();
  assert.deepEqual(h.state.sent, ['Read the result.']); assert.equal(h.state.current.phase, 'listening');
});

test('a final response waits for acknowledgement and cannot speak over a new live utterance', async t => {
  const h = harness(t, { nativeV2: true }); h.start(); h.state.holdSend = true;
  h.nativeEvent('result', { utterance: 1, text: 'A quick question.', final: true }); h.advance(3000); await settle();
  h.voice.completed('A quick answer.', { requestId: 'request-1' }); await settle(); assert.equal(h.state.requests.length, 0);
  h.state.resolveSend({ accepted: true, requestId: 'request-1' }); await settle(); assert.equal(h.state.requests.length, 1);
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 2, text: 'Add another detail', final: false });
  h.voice.completed('An obsolete response.', { requestId: 'obsolete' }); await settle(); assert.equal(h.state.requests.length, 1);
  h.state.holdSend = false; h.nativeEvent('result', { utterance: 2, text: 'Add another detail.', final: true }); h.advance(3000); await settle();
  assert.equal(h.state.requests.length, 1); assert.equal(h.state.sent.length, 2);
});

test('native oversized speech is rejected without truncating or executing it', async t => {
  const h = harness(t, { nativeV2: true }); h.start();
  h.nativeEvent('result', { utterance: 1, text: 'x'.repeat(16001), final: true }); h.advance(3000); await settle();
  assert.equal(h.state.sent.length, 0); assert.equal(h.state.current.phase, 'paused'); assert.match(h.state.notice, /too long/);
  h.voice.resume(); h.nativeEvent('result', { utterance: 1, text: 'A partial instruction', final: false }); h.nativeEvent('error', { error: 'too-long' });
  assert.match(h.state.notice, /was not sent/); assert.equal(h.state.liveTranscripts.at(-1).cancelled, true); assert.equal(h.state.sent.length, 0);
});

test('continuous microphone heartbeat prevents false restart while real idle still closes voice', async t => {
  const h = harness(t, { nativeV2: true, idleTimeout: 10000 }); h.start(); h.state.externalWork = true; h.voice.activityChanged();
  for (let index = 0; index < 6; index++) { h.advance(9000); h.nativeEvent('level', { level: 0 }); }
  assert.equal(h.state.nativeCommands.filter(item => item.type === 'start').length, 1); assert.equal(h.voice.isOpen(), true);
  h.state.externalWork = false; h.voice.activityChanged(); h.advance(9999); assert.equal(h.voice.isOpen(), true);
  h.advance(1); assert.equal(h.voice.isOpen(), false); assert.equal(h.timers.size, 0);
});

test('native phrase finals wait three seconds and resumed speech extends the same turn', async t => {
  const h = harness(t, { nativeV2: true }); h.start();
  h.nativeEvent('speechstart'); h.nativeEvent('result', { utterance: 1, text: 'Check tomorrow', final: true });
  const turnId = h.state.liveTranscripts.at(-1).turnId;
  h.advance(2400); await settle(); assert.deepEqual(h.state.sent, []);
  h.nativeEvent('speechstart'); h.advance(5000); await settle(); assert.deepEqual(h.state.sent, [], 'speaking cancels the first silence deadline');
  h.nativeEvent('result', { utterance: 2, text: 'and compare Friday.', final: false });
  assert.equal(h.state.liveTranscripts.at(-1).text, 'Check tomorrow and compare Friday.');
  assert.equal(h.state.liveTranscripts.at(-1).turnId, turnId);
  h.nativeEvent('result', { utterance: 2, text: 'and compare Friday.', final: true });
  h.advance(2999); await settle(); assert.deepEqual(h.state.sent, []);
  h.advance(1); await settle(); assert.deepEqual(h.state.sent, ['Check tomorrow and compare Friday.']);
  h.nativeEvent('result', { utterance: 2, text: 'duplicate', final: true }); h.advance(3000); await settle();
  assert.equal(h.state.sent.length, 1); assert.equal(h.state.nativeCommands.filter(command => command.type === 'start').length, 1);
});

test('a browser phrase ending reopens listening and combines resumed speech before sending', async t => {
  const h = harness(t), first = h.start();
  assert.equal(first.continuous, true);
  h.result(first, 'I want to compare'); const lateEnd = first.onend; first.onend();
  const turnId = h.state.liveTranscripts.at(-1).turnId;
  h.advance(180); const next = h.state.recognitions.at(-1); assert.notEqual(next, first);
  h.advance(2000); next.onspeechstart(); h.result(next, 'the paid orders', false);
  h.advance(3000); await settle(); assert.deepEqual(h.state.sent, []);
  assert.equal(h.state.liveTranscripts.at(-1).text, 'I want to compare the paid orders');
  assert.equal(h.state.liveTranscripts.at(-1).turnId, turnId);
  h.result(next, 'the paid orders.'); next.onspeechend();
  h.advance(2999); await settle(); assert.deepEqual(h.state.sent, []);
  h.advance(1); await settle(); lateEnd(); await settle();
  assert.deepEqual(h.state.sent, ['I want to compare the paid orders.']); assert.equal(next.aborted, true);
});

test('browser silence after a phrase restart preserves the finished words and original deadline', async t => {
  const h = harness(t), first = h.start(); h.result(first, 'A complete question.'); first.onend();
  h.advance(180); h.state.recognitions.at(-1).onerror({ error: 'no-speech' });
  h.advance(2819); await settle(); assert.deepEqual(h.state.sent, []);
  h.advance(1); await settle(); assert.deepEqual(h.state.sent, ['A complete question.']);
});

test('an unfinished resumed browser phrase cannot send the earlier fragment on its own', async t => {
  const h = harness(t), first = h.start(); h.result(first, 'Please send the'); first.onend(); h.advance(180);
  const next = h.state.recognitions.at(-1); next.onspeechstart(); h.result(next, 'unfinished instructions', false); next.onend();
  h.advance(5000); await settle(); assert.deepEqual(h.state.sent, []);
  assert.ok(h.state.liveTranscripts.some(item => item.cancelled));
});

test('tapping the waiting bubble sends immediately once and cancels the silence timer', async t => {
  const h = harness(t, { nativeV2: true }); h.start();
  h.nativeEvent('result', { utterance: 1, text: 'Send this now.', final: true }); h.advance(200);
  h.button('Send voice message now').click(); await settle(); assert.deepEqual(h.state.sent, ['Send this now.']);
  h.advance(4000); await settle(); assert.equal(h.state.sent.length, 1);
});

test('mute and close discard held native phrases without a late automatic submission', async t => {
  const h = harness(t, { nativeV2: true }); h.start();
  h.nativeEvent('result', { utterance: 1, text: 'Do not send after mute.', final: true }); h.advance(2800); h.voice.pause();
  h.advance(4000); await settle(); assert.deepEqual(h.state.sent, []); assert.equal(h.state.current.phase, 'paused');
  h.voice.resume(); h.nativeEvent('result', { utterance: 1, text: 'Do not send after close.', final: true }); h.advance(2800); h.voice.stop();
  h.advance(4000); await settle(); assert.deepEqual(h.state.sent, []); assert.equal(h.timers.size, 0);
});

test('a configured listening pause is independent of the longer session idle timeout', async t => {
  const h = harness(t, { pauseTimeout: 5000, idleTimeout: 10000 }), capture = h.start();
  h.result(capture, 'Give me more time to think.'); h.advance(4999); await settle();
  assert.deepEqual(h.state.sent, []); assert.equal(h.voice.isOpen(), true);
  h.advance(1); await settle(); assert.deepEqual(h.state.sent, ['Give me more time to think.']);
});


test('a browser final starts the pause without speechend, then duplicate callbacks preserve the deadline', async t => {
  const h = harness(t), capture = h.start();
  capture.onspeechstart(); h.result(capture, 'Compare tomorrow.');
  assert.ok(h.button('Send voice message now').hasAttribute('data-send-now'));
  h.advance(2100); h.result(capture, 'Compare tomorrow.'); capture.onspeechend(); capture.onend();
  h.advance(899); await settle(); assert.deepEqual(h.state.sent, []);
  h.advance(1); await settle(); assert.deepEqual(h.state.sent, ['Compare tomorrow.']);
  h.advance(4000); await settle(); assert.equal(h.state.sent.length, 1);
});

test('resumed speech in a continuous browser recorder combines phrases without waiting for recorder end', async t => {
  const h = harness(t), capture = h.start();
  capture.onspeechstart(); h.result(capture, 'Compare tomorrow');
  const turn = h.state.liveTranscripts.at(-1).turnId;
  h.advance(2700); capture.onspeechstart();
  h.result(capture, ' and', false, 1); h.advance(3500); await settle(); assert.deepEqual(h.state.sent, []);
  h.result(capture, ' and Friday.', true, 1);
  assert.equal(h.state.liveTranscripts.at(-1).turnId, turn);
  h.advance(2999); await settle(); assert.deepEqual(h.state.sent, []);
  h.advance(1); await settle(); assert.deepEqual(h.state.sent, ['Compare tomorrow and Friday.']);
});

test('a retracted interim suffix cannot make a browser submit the stale prefix', async t => {
  const h = harness(t), capture = h.start();
  h.result(capture, 'Send the order'); h.advance(2000);
  capture.onspeechstart(); h.result(capture, ' except', false, 1);
  capture.onresult({ resultIndex: 1, results: [{ 0: { transcript: 'Send the order' }, isFinal: true }] });
  capture.onspeechend(); capture.onend(); h.advance(6000); await settle();
  assert.deepEqual(h.state.sent, []);
});

test('one continuous browser microphone steers Work, skips committed finals and closes before playback', async t => {
  const h = harness(t);
  h.window.SpeechRecognition.prototype.continuous = false;
  h.ctx.isVoiceWorkMode = () => true;
  const capture = h.start();
  h.result(capture, 'Check the orders.'); h.advance(3000); await settle();
  h.state.externalWork = true; h.voice.activityChanged();
  const firstId = h.state.sendOptions[0].turnId;
  h.advance(180000);
  assert.equal(h.state.current.listening, true); assert.equal(capture.aborted, undefined);
  h.result(capture, 'Check the orders.'); h.advance(4000); await settle();
  assert.deepEqual(h.state.sent, ['Check the orders.']);
  capture.onspeechstart(); h.result(capture, ' Only the paid ones.', true, 1);
  h.advance(3000); await settle();
  assert.equal(h.state.recognitions.length, 1); assert.deepEqual(h.state.sent, ['Check the orders.', 'Only the paid ones.']);
  assert.notEqual(h.state.sendOptions[1].turnId, firstId);
  assert.equal(h.state.sendOptions[1].interrupt, true);
  const late = capture.onresult;
  h.state.externalWork = false; h.voice.completed('Here are the paid orders.'); await settle();
  assert.equal(capture.aborted, true); assert.equal(h.state.current.listening, false); assert.equal(h.state.utterances.length, 1);
  late({ resultIndex: 2, results: [null, null, { 0: { transcript: 'Echo.' }, isFinal: true }] });
  h.advance(3500); await settle(); assert.equal(h.state.sent.length, 2);
  h.state.utterances[0].onend(); await settle(); h.advance(180);
  assert.equal(h.state.recognitions.length, 2); assert.equal(h.state.current.listening, true);
});

test('private Work handoff stops browser capture and discards speech awaiting the pause', async t => {
  const h = harness(t);
  h.window.SpeechRecognition.prototype.continuous = false;
  let handoff = false; h.ctx.isVoiceWorkMode = () => !handoff;
  const capture = h.start(); h.result(capture, 'Check status.'); h.advance(3000); await settle();
  h.state.externalWork = true; h.result(capture, 'Private speech.', true, 1);
  handoff = true; h.voice.activityChanged(); h.advance(5000); await settle();
  assert.equal(capture.aborted, true); assert.equal(h.state.recognitions.length, 1);
  assert.deepEqual(h.state.sent, ['Check status.']); assert.equal(h.state.current.listening, false);
});

function offlineSpeech(h) {
  h.ctx.localVoiceOnly = () => true; h.ctx.allowReadback = () => false;
  h.window.SpeechRecognition.prototype.processLocally = false;
  h.window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  const remote = { lang: 'en-US', localService: false }, local = { lang: 'en-US', localService: true };
  h.window.speechSynthesis = {
    getVoices: () => [remote, local],
    speak(utterance) { assert.equal(utterance.voice, local); h.state.utterances.push(utterance); },
    cancel() { h.state.cancelCount++; }
  };
  h.state.serverStatus = { capabilities: { voice: { state: 'needs_connection' } } };
}

test('local voice uses offline capture and an explicit on-device voice without calling hosted speech', async t => {
  const h = harness(t); offlineSpeech(h);
  const capture = h.start(); assert.equal(capture.processLocally, true);
  h.result(capture, 'Private question.'); h.advance(3000); await settle();
  assert.deepEqual(h.state.sent, ['Private question.']);
  h.voice.completed('Private answer.'); await settle();
  assert.equal(capture.aborted, true); assert.equal(h.state.current.speaking, true);
  assert.equal(h.state.utterances.length, 1); assert.equal(h.state.utterances[0].text, 'Private answer.');
  assert.equal(h.state.utterances[0].voice.localService, true); assert.equal(h.state.requests.length, 0);
  h.state.utterances[0].onend(); h.advance(180);
  assert.equal(h.state.recognitions[1].processLocally, true); assert.equal(h.state.current.listening, true);
});

test('local dictation never starts unsupported capture and cannot enable paid automatic readback', async t => {
  const h = harness(t); h.ctx.localVoiceOnly = () => true;
  h.start(); assert.equal(h.state.recognitions.length, 0); assert.match(h.state.notice, /On-device/);
  offlineSpeech(h); h.voice.open(h.trigger); h.button('Start listening').click();
  const current = h.state.recognitions.at(-1); assert.equal(current.processLocally, true);
  h.result(current, 'Review privately.'); current.onend();
  const read = h.content.querySelector('input[type=checkbox]'); read.checked = true; read.dispatchEvent(new h.window.Event('change'));
  h.button('Use transcript').click();
  assert.deepEqual(h.state.transcripts, ['Review privately.']); assert.deepEqual(h.state.sent, []);
  h.ctx.localVoiceOnly = () => false; h.ctx.allowReadback = () => true;
  h.voice.completed('A hosted reply.'); await settle(); assert.equal(h.state.requests.length, 0);
  assert.equal(h.window.localStorage.getItem('pure-studio-read-aloud'), null);
});

test('unavailable local speech packs and remote-only voices never cause an online retry', async t => {
  const h = harness(t); offlineSpeech(h); const capture = h.start();
  capture.onerror({ error: 'language-not-supported' }); h.advance(4000); await settle();
  assert.equal(h.state.current.phase, 'paused'); assert.match(h.state.notice, /speech pack/);
  assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.sent.length, 0);
  h.window.speechSynthesis.getVoices = () => [{ lang: 'en-US', localService: false }];
  h.start(); h.voice.speak('Keep this private.'); await settle();
  assert.equal(h.state.recognitions.length, 1); assert.equal(h.state.utterances.length, 0); assert.equal(h.state.requests.length, 0);
});

function withPrice(t,options={}){
  const h=harness(t,options);
  h.state.serverStatus={capabilities:{voice:{state:'ready',pricing:{model:'gpt-realtime-2.1-mini',maximum_usd:0.16,minutes:30}}}};
  return h;
}
test('priced conversation requires an explicit ceiling before starting the mic and gives each passage a distinct request',async t=>{
  const h=withPrice(t);
  h.start();
  assert.equal(h.state.title,'Review natural voice');
  assert.equal(h.state.recognitions.length,0);
  assert.match(h.content.textContent,/OpenAI receives/);
  assert.match(h.content.textContent,/\$0\.16/);
  h.button('Cancel').click();
  assert.equal(h.state.recognitions.length,0);
  h.start();
  const limit=h.content.querySelector('input[type=number]');
  limit.value='0.12';h.button('Approve voice').click();
  assert.equal(h.state.recognitions.length,0);
  limit.value='0.40';h.button('Approve voice').click();
  assert.equal(h.state.recognitions.length,1);
  h.result(h.state.recognitions[0],'Say the answer.');h.advance(3000);await settle();
  h.voice.completed('A long sentence. '.repeat(40));await settle();
  const [a,b]=h.state.requests.map(row=>row.body);
  assert.equal(a.allow_paid,true);
  assert.equal(a.model,'gpt-realtime-2.1-mini');
  assert.equal(a.maximum_usd,0.16);
  assert.equal(a.session_usd,0.40);
  assert.equal(b.session_id,a.session_id);
  assert.notEqual(a.request_id,b.request_id);
  assert.equal(h.window.localStorage.length,0);
  h.voice.stop();h.start();
  assert.equal(h.state.title,'Review natural voice');
  assert.equal(h.state.recognitions.length,1);
});

test('a stored read-aloud preference is never paid authorization and a single read cannot enable future playback',async t=>{
  const h=withPrice(t,{preference:'true'});
  h.voice.completed('No existing authorization.');await settle();
  assert.equal(h.state.requests.length,0);
  h.voice.open(h.trigger);
  assert.equal(h.content.querySelector('input[type=checkbox]').checked,false);
  h.button('Read latest reply').click();
  assert.equal(h.state.requests.length,0);
  h.button('Approve voice').click();await settle();
  assert.equal(h.state.requests.length,1);
  h.state.utterances[0].onend();await settle();
  h.voice.completed('A future reply.');await settle();
  assert.equal(h.state.requests.length,1);
});

test('automatic natural voice approval is limited to the current view and expires after thirty minutes',async t=>{
  const h=withPrice(t);
  const enable=()=>{
    h.voice.open(h.trigger);
    const input=h.content.querySelector('input[type=checkbox]');input.checked=true;input.dispatchEvent(new h.window.Event('change'));
    h.button('Approve voice').click();
    assert.equal(h.content.querySelector('input[type=checkbox]').checked,true);
    h.ctx.closeDialog();
  };
  enable();
  h.voice.completed('Approved answer.');await settle();
  assert.equal(h.state.requests.length,1);
  h.state.utterances[0].onend();
  h.advance(30*60*1000+1);
  h.voice.completed('Too late.');await settle();
  assert.equal(h.state.requests.length,1);
  enable();h.state.epoch++;
  h.voice.completed('Different conversation.');await settle();
  assert.equal(h.state.requests.length,1);
  assert.equal(h.window.localStorage.length,0);
});
