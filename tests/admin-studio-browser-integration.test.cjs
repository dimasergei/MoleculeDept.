'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { fixture, voiceCapability, approveConversation } = require('./helpers/admin-studio-work-fixture.cjs');
const { browserFixture } = require('./helpers/admin-studio-browser-fixture.cjs');
const root = path.join(__dirname, '..');
const sources = ['admin-auth.js', 'admin-experience.js', 'admin-studio-apps.js', 'admin-studio-voice.js', 'admin-studio-runs.js', 'admin-studio-files.js', 'admin-studio-plugins.js', 'admin-studio-workspace.js', 'admin-studio-activity.js', 'admin-studio-confirmation.js', 'admin-studio-browser.js', 'admin-studio.js'].map(name => fs.readFileSync(path.join(root, name), 'utf8'));
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let n = 0; n < 12; n++) await tick(); };
const paint = async () => { await settle(); await new Promise(resolve => setTimeout(resolve, 85)); await settle(); };
const calls = (api, action) => api.calls.filter(call => call.action === action);
async function harness(t) {
  const api = fixture(); api.mode = 'hold'; api.voice = voiceCapability;
  const browser = browserFixture(api); browser.enabled = true;
  const errors = [], console = new VirtualConsole(); console.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'admin-studio.html'), 'utf8'), { url: 'https://getpurelabs.com/admin-studio.html', runScripts: 'outside-only', virtualConsole: console }), { window } = dom;
  window.Headers = Headers; window.TextDecoder = TextDecoder; window.AbortController = AbortController; window.Blob = Blob; window.fetch = api.fetch;
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; };
  const captures = [], playback = [], revoked = [];
  window.URL.createObjectURL = () => 'blob:synthetic-speech-' + playback.length; window.URL.revokeObjectURL = url => revoked.push(url);
  window.SpeechRecognition = class { constructor() { captures.push(this); } start() { this.onstart?.(); } abort() { this.aborted = true; } stop() { this.onend?.(); } };
  window.Audio = class { play() { if (this.src?.startsWith('blob:')) playback.push(this); this.onplaying?.(); return Promise.resolve(); } pause() { this.paused = true; } load() {} removeAttribute(name) { delete this[name]; } };
  for (let i = 0; i < sources.length; i++) { window.eval(sources[i]); if (!i) await window.PureAdminAuth.ready(); if (i === 1) window.document.dispatchEvent(new window.Event('DOMContentLoaded')); }
  await settle(); const doc = window.document, $ = key => doc.getElementById('st-' + key);
  t.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); assert.deepEqual(errors, []); });
  const click = text => { const node = [...doc.querySelectorAll('.st-browser-viewer button')].find(node => node.textContent === text || node.getAttribute('aria-label') === text); assert.ok(node, text); assert.equal(node.disabled, false, text); node.click(); };
  return { api, browser, window, doc, $, captures, playback, revoked, click,
    async start(voice = false) {
      assert.equal(doc.querySelector('#st-mode, [data-mode]'), null);
      const text = 'Check the supplier order in the browser.';
      if (voice) { approveConversation(doc, api); const capture = captures.at(-1); capture.onresult({ resultIndex: 0, results: [{ 0: { transcript: text }, isFinal: true }] }); capture.onend(); doc.querySelector('.st-voice-orb[aria-label="Send voice message now"]').click(); }
      else { $('input').value = text; $('input').dispatchEvent(new window.Event('input')); $('composer').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); }
      await paint();
      assert.equal(calls(api, 'run_start').at(-1).body.mode, 'work');
      return doc.querySelector('.st-browser-activity');
    },
    async verify() {
      click('Take control'); await paint();
      const field = doc.querySelector('.st-browser-field'); field.value = 'field-security-code';
      const input = doc.querySelector('.st-browser-text'); assert.equal(input.type, 'password'); input.value = '246810';
      click('Type'); await settle(); assert.equal(input.value, ''); click('Enter'); await settle(); assert.equal(browser.verified, true);
    }
  };
}

test('browser viewer exposes open tabs and allows tab selection only after manual takeover', async t => {
  const h = await harness(t), chip = await h.start();
  chip.click(); await settle();
  const tabs = () => [...h.doc.querySelectorAll('.st-browser-tab')];
  assert.equal(tabs().length, 2);
  assert.equal(tabs()[0].getAttribute('aria-current'), 'page');
  assert.equal(tabs()[1].disabled, true, 'Watch mode cannot control the browser.');
  h.click('Take control'); await paint();
  assert.equal(tabs()[1].disabled, false);
  tabs()[1].click(); await paint();
  assert.equal(h.browser.inputs.at(-1).operation, 'tab');
  assert.equal(tabs()[1].getAttribute('aria-current'), 'page');
  assert.match(h.doc.querySelector('.st-browser-address').value, /invoice/);
});

test('Work browser stays read-only until takeover, keeps private typing out of chat, and resumes the same run', async t => {
  const h = await harness(t), chip = await h.start();
  assert.equal(chip.hidden, false); assert.ok(chip.closest('.st-activity')); assert.equal(chip.dataset.state, 'active');
  chip.click(); await settle();
  assert.equal(h.doc.querySelector('.st-browser-viewer iframe'), null);
  assert.equal(h.doc.querySelector('.st-browser-input').hidden, true); assert.equal(h.doc.querySelector('.st-browser-address').disabled, true);
  h.doc.querySelector('.st-browser-image').click(); assert.equal(calls(h.api, 'browser_input').length, 0);
  h.click('Close browser view'); assert.equal(h.doc.querySelector('.st-browser-viewer'), null); assert.equal(calls(h.api, 'browser_close').length, 0);
  chip.click(); await settle(); await h.verify();
  assert.equal(h.browser.run.status, 'waiting'); assert.equal(h.browser.run.wait_reason, 'browser_handoff');
  assert.equal(calls(h.api, 'run_continue').length, 0, 'Takeover does not silently resume agent work.');
  assert.ok(!JSON.stringify(h.api.threads).includes('246810')); assert.ok(!h.$('messages').textContent.includes('246810'));
  h.click('Return to Studio'); await paint();
  assert.equal(h.api.runs.length, 1); assert.equal(h.api.runs[0].status, 'completed'); assert.equal(calls(h.api, 'run_continue').length, 1);
  assert.match(h.$('messages').textContent, /The reviewed work is complete/);
});

test('voice Work retains its pending turn through browser handoff, speaks the result once, and resumes listening', async t => {
  const h = await harness(t), chip = await h.start(true);
  const orb = () => h.doc.querySelector('.st-voice-orb');
  assert.equal(chip.parentElement, h.$('conversation')); assert.equal(orb().dataset.state, 'thinking');
  assert.equal(h.$('voice-conversation').getAttribute('aria-label'), 'End voice conversation');
  assert.equal(calls(h.api, 'run_start')[0].body.mode, 'work');
  chip.click(); await settle(); await h.verify();
  assert.equal(orb().dataset.state, 'thinking', 'Browser handoff must not settle or abandon the voice turn.');
  assert.equal(h.captures.length, 1, 'The microphone stays closed while the browser needs input.');
  assert.equal(h.playback.length, 0);
  h.click('Return to Studio'); await paint();
  assert.equal(h.api.runs.length, 1); assert.equal(h.api.runs[0].status, 'completed');
  assert.equal(calls(h.api, 'voice_speech').length, 1); assert.equal(h.playback.length, 1); assert.equal(orb().dataset.state, 'speaking');
  h.click('Close browser view'); h.playback[0].onended(); await new Promise(resolve => setTimeout(resolve, 300)); await settle();
  assert.equal(orb().dataset.state, 'listening'); assert.equal(h.captures.length, 2); assert.equal(h.revoked.length, 1);
  h.$('voice-conversation').click(); assert.equal(h.$('voice-session').hidden, true); assert.equal(h.captures[1].aborted, true);
});

test('switching conversation closes the browser viewer and voice capture without terminating the remote task', async t => {
  const h = await harness(t), chip = await h.start(true);
  chip.click(); await settle(); h.click('Take control'); await paint();
  assert.equal(h.$('voice-session').hidden, false); assert.ok(h.doc.querySelector('.st-browser-viewer'));
  h.$('new-top').click(); await settle();
  assert.equal(h.doc.querySelector('.st-browser-viewer'), null); assert.equal(h.$('voice-session').hidden, true);
  assert.equal(calls(h.api, 'browser_close').length, 0); assert.equal(h.api.runs[0].status, 'waiting');
  assert.equal(h.$('voice-conversation').getAttribute('aria-label'), 'Start voice conversation');
});

test('a browser action approval stays reachable below the voice orb and preserves spoken completion', async t => {
  const h = await harness(t); await h.start(true); h.browser.approval(); await paint();
  const review = h.doc.querySelector('.st-browser-confirmation');
  assert.ok(review); assert.equal(review.parentElement, h.$('conversation'));
  assert.equal(h.doc.querySelector('.st-voice-orb').dataset.state, 'thinking');
  assert.match(review.textContent, /Submit the supplier confirmation\?/); assert.match(review.textContent, /supplier\.example\.test/);
  assert.equal(review.querySelector('pre'), null, 'The review shows the meaningful website action, not raw tool fields.');
  assert.equal(calls(h.api, 'run_approve').length, 0);
  review.querySelector('[data-run-action="approve"]').click(); await paint();
  assert.equal(calls(h.api, 'run_approve').length, 1); assert.equal(calls(h.api, 'run_approve')[0].body.decision, 'approve');
  assert.equal(calls(h.api, 'voice_speech').length, 1); assert.equal(h.doc.querySelector('.st-voice-orb').dataset.state, 'speaking');
  assert.equal(h.doc.querySelector('.st-run-confirmation'), null, 'Completed approval controls must be removed.');
  h.playback[0].onended(); await new Promise(resolve => setTimeout(resolve, 300)); await settle();
  assert.equal(h.doc.querySelector('.st-voice-orb').dataset.state, 'listening');
});
