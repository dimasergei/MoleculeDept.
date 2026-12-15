#!/usr/bin/env node
'use strict';

// Isolated rendering review of the built app. Synthetic records, loopback HTTP(S),
// fake speech/pickers, no production session, model calls, or device access.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { checkAssets, serve } = require('./studio-performance-review.cjs');
const { id, voiceCapability } = require('../tests/helpers/admin-studio-work-fixture.cjs');
const { browserFixture } = require('../tests/helpers/admin-studio-browser-fixture.cjs');
const output = path.resolve(process.env.PURE_UI_OUTPUT || 'build/studio-mobile-polish');
const engine = process.env.PURE_UI_BROWSER || 'chromium';
const content = `## Launch overview

The research and calculations are ready.

| Competitor | Rating | Reviews | Notes |
|---|---:|---:|---|
| Example Company | 3.3 | 164 | Clear product details and customer support information. |
| Alpha Omega | 2.6 | 13 | Short names and numbers stay readable on the phone. |
| Northline | 3.8 | 72 | Longer notes wrap at natural word boundaries. |

### Margin math

| Line | Amount |
|---|---:|
| Landed cost including packaging, delivery and testing | $5.50 |
| Sell price | $32.00 |
| Gross | $26.50 |
| Affiliate 25% | − $8.00 |
| **Contribution** | **$18.50** |

\\* A note with a literal asterisk.

Files can be hidden and reopened from Files & library.`;

async function browserImages(browser) {
  // Render a fictional supplier page locally. This is image-fixture generation,
  // not a connection to Browser Use, Browserless, or a real supplier account.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage(), frames = {};
  try {
    for (const verified of [false, true]) {
      await page.setContent(`<!doctype html><html><head><style>
        *{box-sizing:border-box}body{margin:0;font:17px -apple-system,BlinkMacSystemFont,Arial,sans-serif;color:#152237;background:#f5f7fa}header{height:86px;padding:26px 36px;border-bottom:1px solid #dde3eb;background:white;display:flex;align-items:center;justify-content:space-between}.logo{font-size:25px;font-weight:750;letter-spacing:-1px}.tag{font-size:13px;color:#617086}aside{position:absolute;top:86px;bottom:0;width:215px;background:white;padding:35px 24px;border-right:1px solid #dde3eb}aside div{padding:14px 18px;margin-bottom:9px;border-radius:9px;color:#617086}aside .selected{background:#eaf0f9;color:#194b95;font-weight:650}main{margin-left:215px;padding:43px 48px}.eyebrow{font-size:13px;font-weight:650;letter-spacing:1.2px;color:#617086}h1{font-size:32px;letter-spacing:-1px;margin:12px 0}p{color:#617086;line-height:1.6}.summary{display:flex;gap:16px;margin-top:30px}.card{flex:1;border:1px solid #dde3eb;border-radius:14px;padding:24px;background:white}.card strong{display:block;margin:10px 0 0;font-size:25px}.pill{display:inline-block;background:#e5f4ec;color:#287348;border-radius:18px;padding:7px 13px;font-size:13px}table{margin-top:28px;border-collapse:collapse;width:100%;background:white}th,td{text-align:left;padding:19px 22px;border-bottom:1px solid #e3e7ee}th{font-size:13px;color:#617086}section{margin-top:32px;padding:30px;background:white;border:1px solid #d5dde8;border-radius:14px;display:flex;align-items:center;gap:28px}.shield{font-size:31px;display:grid;place-items:center;width:65px;height:65px;border-radius:18px;color:#285690;background:#edf3fb}h2{font-size:20px;margin:0 0 7px}.code{display:inline-block;margin-top:12px;padding:13px 20px;width:210px;border:1px solid #bac7d9;border-radius:8px;letter-spacing:8px;color:#7d8b9f}.verify{display:inline-block;margin-left:10px;border-radius:8px;background:#184b93;color:white;padding:15px 22px;font-size:14px}.foot{margin-top:24px;font-size:12px;color:#8995a6}
        </style></head><body><header><span class="logo">Northline</span><span class="tag">Supplier portal · Synthetic review fixture</span></header><aside><div class="selected">Orders</div><div>Shipments</div><div>Documents</div><div>Account</div></aside><main><div class="eyebrow">PURCHASE ORDER</div><h1>Order #4821</h1><p>Packaging supplies · Prepared for PURE</p><div class="summary"><div class="card">Order total<strong>$428.00</strong></div><div class="card">Expected delivery<strong>December 6</strong></div><div class="card">Status<strong><span class="pill">${verified ? 'Account verified' : 'Ready to ship'}</span></strong></div></div><table><thead><tr><th>ITEM</th><th>QUANTITY</th><th>AMOUNT</th></tr></thead><tbody><tr><td>Recycled shipping cartons</td><td>200</td><td>$284.00</td></tr><tr><td>Protective inserts</td><td>200</td><td>$144.00</td></tr></tbody></table><section><div class="shield">${verified ? '✓' : '⌑'}</div><div><h2>${verified ? 'Verification complete' : 'Confirm it’s you'}</h2><p style="margin:0">${verified ? 'Studio can continue reviewing the shipping details.' : 'Enter the security code to view shipping details.'}</p>${verified ? '<span class="pill" style="margin-top:12px">Ready to continue</span>' : '<div class="code">••••••</div><span class="verify">Verify code</span>'}</div></section><p class="foot">Local test image. No account, order, or verification action is real.</p></main></body></html>`);
      frames[verified ? 'verified' : 'challenge'] = { mime: 'image/png', base64: (await page.screenshot({ type: 'png' })).toString('base64'), width: 1280, height: 800 };
    }
    return frames;
  } finally { await context.close(); }
}

function hostedModels() {
  const base = {
    free_catalog: true, free_eligible: true, auto_eligible: true, cost_kind: 'free', standard: false,
    available: true, availability_label: 'Ready', supported_parameters: ['max_tokens'],
    privacy_notice: 'Public service. Use non-sensitive text only. The service can see your message.'
  };
  return [
    { ...base, id: 'free/groq/openai/gpt-oss-120b', name: 'GPT-OSS 120B', provider: 'Groq', provider_id: 'groq',
      standard: true, supported_parameters: ['max_tokens', 'tools', 'tool_choice'], context_length: 8000,
      free_limit: '30/min · 1,000/day · 8K tokens/min · 200K tokens/day',
      privacy_notice: 'Groq processes your requests. Use only a dedicated Free Plan account without billing or a payment method.' },
    { ...base, id: 'free/kilo/nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning',
      provider: 'Kilo', provider_id: 'kilo', standard: true, free_limit: '200/hour per IP · shared' },
    { ...base, id: 'free/malibu/qwen3-8b', name: 'Qwen 3 8B', provider: 'Malibu', provider_id: 'malibu',
      standard: true, available: false, availability_label: 'No active workers', free_limit: '1M tokens/day · Mac pool' },
    { ...base, id: 'free/apisfreellm/free-ai', name: 'Free-AI 35B Uncensored', provider: 'APIsFreeLLM',
      provider_id: 'apisfreellm', free_limit: '10k requests or 10M tokens/day per IP' },
    { ...base, id: 'free/crowllm/gemma-4-31b-uncensored:free', name: 'Gemma 4 31B Uncensored',
      provider: 'CrowLLM', provider_id: 'crowllm', auto_eligible: false, available: false, availability_label: 'Needs key',
      key_required: true, free_limit: 'Free group · shared capacity' }
  ];
}

async function review(browser, width, frames) {
  const host = await serve(), errors = [];
  const cloud = browserFixture(host.api, frames);
  host.api.mode = 'complete';
  host.api.voice = voiceCapability;
  host.api.providers = ['venice', 'openai', 'free'].map(id => ({ id, configured: true, connected: true }));
  const hosted = hostedModels();
  host.api.models.push(...hosted);
  host.api.models[1].supported_parameters = ['tools', 'reasoning'];
  host.api.models[1].reasoning_effort_options = ['low', 'medium', 'high', 'xhigh', 'max'];
  host.api.threads.push({ id: id(1), title: 'Mobile design review', focus: 'general', model: 'test/paid', context: '', version: 1, messages: [{ role: 'user', content: 'Show me the launch overview.', status: 'completed', request_id: id(2) }, { role: 'assistant', content, status: 'completed', request_id: id(2), model: 'test/paid' }], active_run_id: null, active_request: null, created_at: '2026-12-01T00:00:00Z' });
  for (let n = 0; n < 3; n++) host.api.files.push({ id: id(20 + n), thread_id: id(1), name: ['pure-launch-overview.csv', 'pure-fulfillment-options.csv', 'pure-creator-outreach.csv'][n], mime: 'text/csv', size: 4096, status: 'ready', kind: 'artifact', extraction: { status: 'ready' } });
  // The HTTP/2 fixture uses a temporary certificate for 127.0.0.1, matching the
  // performance runner. All requests remain restricted to this loopback origin.
  const context = await browser.newContext({ viewport: { width, height: 690 }, colorScheme: 'dark', isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block', ignoreHTTPSErrors: process.env.PURE_UI_HTTP2 === '1' });
  context.on('request', request => { if (new URL(request.url()).origin !== host.origin) { errors.push('Unexpected external request'); void context.close(); } });
  await context.addInitScript(() => {
    localStorage.setItem('pure-admin-theme', 'light');
    if (document.documentElement) document.documentElement.dataset.pureNative = 'ios';
    // Record attempts before CSP can block them without a browser request event.
    window.__ollamaAttempts = 0;
    const browserFetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.port === '11434' || url.port === '11435' || url.port === '11436') {
        window.__ollamaAttempts++;
        return Promise.reject(new Error('Phone must not contact Ollama'));
      }
      return browserFetch(input, options);
    };
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.pureNative = 'ios';
      const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = '/admin-mobile-app.css'; document.head.append(style);
    }, { once: true });
    window.__studioCloseCount = 0;
    window.PureNativeApp = { closeStudio() { window.__studioCloseCount++; } };
    window.__pickerCalls = [];
    window.PureNativeFiles = { pick(source) { window.__pickerCalls.push(source); return Promise.resolve([]); } };
    window.__voiceCaptures = []; window.__voicePlayback = 0;
    window.SpeechRecognition = class { constructor() { window.__voiceCaptures.push(this); } start() { this.started = true; this.onstart?.(); } abort() { this.aborted = true; } stop() { this.onend?.(); } };
    window.Audio = class { play() { this.onplaying?.(); if (this.src?.startsWith('blob:')) { window.__voicePlayback++; this.timer = setTimeout(() => this.onended?.(), 100); } return Promise.resolve(); } pause() { clearTimeout(this.timer); } load() {} removeAttribute(name) { delete this[name]; } };
    window.PureNativeLifecycle = {};
    let playbackTimer;
    window.PureNative = { speech: { version:2, continuous:true, playback:true,
      start(id) {
        const emit = (type, values = {}) => dispatchEvent(new CustomEvent('pure-studio-speech', { detail:{ id, type, ...values } }));
        let utterance = 1;
        const capture = { id, started:true, onspeechstart:() => emit('speechstart'), onspeechend:() => emit('speechend'), onend() {},
          onresult(event) { const result = event.results[0]; emit('result', { utterance, text:result[0].transcript, final:result.isFinal }); if (result.isFinal) utterance++; }
        };
        window.__voiceCaptures.push(capture); emit('start', { echoCancellation:true });
      },
      abort(id) { const capture = window.__voiceCaptures.find(item => item.id === id); if (capture) capture.aborted = true; },
      stop(id) { this.abort(id); },
      play(id) { window.__voicePlayback++; dispatchEvent(new CustomEvent('pure-studio-playback', { detail:{ id, type:'playing' } })); playbackTimer = setTimeout(() => dispatchEvent(new CustomEvent('pure-studio-playback', { detail:{ id, type:'ended' } })), 100); },
      cancelPlayback() { clearTimeout(playbackTimer); }
    } };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const shot = async name => {
    // Capture settled surfaces, while keeping continuous voice/activity motion live.
    await page.evaluate(async () => { await Promise.allSettled(document.getAnimations().filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished)); });
    return page.screenshot({ path: path.join(output, width + '-' + name + '.png') });
  };
  const openThread = async () => { await page.locator('#st-history-open').click(); await page.locator('#st-thread-list button').filter({ hasText: 'Mobile design review' }).click(); await page.locator('.st-table-wrap').first().waitFor(); };
  try {
    await page.goto(host.origin + '/admin-studio.html');
    await page.waitForFunction(() => window.PureAdminAuth?.authenticated && !document.getElementById('st-input').disabled && [...document.styleSheets].some(sheet => sheet.href?.endsWith('/admin-mobile-app.css')));
    assert.equal(await page.locator('#st-model-label').textContent(), 'GPT-6.2 Astra');
    const layout = await page.evaluate(() => {
      const rect = id => document.getElementById('st-' + id).getBoundingClientRect();
      const controls = ['close-studio', 'history-open', 'model-open', 'summary-open', 'header-settings'].map(rect);
      return { singleRow: controls.every((r,i) => r.width > 0 && r.top < 18 && r.right <= innerWidth &&
          (!i || controls[i - 1].right <= r.left + 1)),
        compact: rect('composer').height <= 56 && rect('input').width > 60,
        ordered: ['add-open','input','voice-open','voice-conversation'].map(rect)
          .every((r, i, all) => r.width > 0 && r.height > 0 && (!i || (r.left >= all[i-1].right - 1 && Math.abs(r.y + r.height/2 - all[0].y - all[0].height/2) < 2))),
        modelNamed: !!document.getElementById('st-model-open').getAttribute('aria-label'),
        noGlobalMenu: !document.getElementById('st-thread-options') };
    });
    assert.deepEqual(layout, { singleRow:true, compact:true, ordered:true, modelNamed:true, noGlobalMenu:true });
    const height = async () => page.locator('#st-composer').evaluate(el => el.getBoundingClientRect().height);
    const empty = await height();
    await page.locator('#st-input').fill('Hi');
    assert.equal(await height(),empty);
    await page.locator('#st-input').fill('First line\nSecond line');
    assert.ok(await height() > empty);
    await page.locator('#st-input').fill('');
    assert.equal(await height(), empty);
    await page.locator('#st-close-studio').click();
    assert.equal(await page.evaluate(() => window.__studioCloseCount), 1);
    await shot('single-header');
    assert.equal(await page.locator('#st-mode').count(), 0);
    assert.equal(await page.locator('#st-input').getAttribute('placeholder'), 'Ask Studio anything');
    assert.equal(await page.locator('#st-empty h2').textContent(), 'What are we working on?');
    await openThread();
    await page.locator('.st-artifact').last().waitFor();
    const tables = await page.locator('.st-table-wrap').evaluateAll(elements => elements.map(element => ({ viewport: element.clientWidth, content: element.scrollWidth, bodyWidth: document.body.scrollWidth, screen: innerWidth, words: [...element.querySelectorAll('th,td')].map(cell => ({ text: cell.textContent, break: getComputedStyle(cell).wordBreak })), numeric: [...element.querySelectorAll('.st-cell-numeric')].map(cell => { const range = document.createRange(); range.selectNodeContents(cell); return { text: cell.textContent, lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.y))).size }; }) })));
    assert.ok(tables[0].content > tables[0].viewport, 'Wide tables must scroll within their own region.');
    for (const table of tables) {
      assert.ok(table.bodyWidth <= table.screen + 1, 'Tables must not widen the whole page.');
      assert.ok(table.words.every(cell => cell.break !== 'break-all'), 'Words must retain natural wrapping.');
      assert.ok(table.numeric.every(cell => cell.lines === 1), 'Numbers and currency must stay on one line.');
    }
    await page.locator('.st-table-wrap').first().scrollIntoViewIfNeeded();
    await shot('table');
    await page.locator('.st-table-wrap').first().evaluate(element => { element.scrollLeft = 160; });
    assert.ok(await page.locator('.st-table-wrap').first().evaluate(element => element.scrollLeft > 0));
    await shot('table-scrolled');
    await page.locator('#st-artifacts').scrollIntoViewIfNeeded();
    const cardHeights = await page.locator('.st-artifact').evaluateAll(elements => elements.map(element => Math.round(element.getBoundingClientRect().height)));
    assert.ok(cardHeights.every(height => height <= 120), 'File cards should remain compact.');
    await shot('files');
    const hiddenName = host.api.files[0].name;
    await page.getByRole('button', { name: 'Hide ' + hiddenName + ' from conversation', exact: true }).click();
    assert.equal(await page.locator('.st-artifact').count(), 2);
    assert.equal(host.api.files.length, 3, 'Closing a card must not delete a stored file.');
    await page.reload(); await page.waitForFunction(() => window.PureAdminAuth?.authenticated && !document.getElementById('st-input').disabled); await openThread();
    await page.locator('.st-artifact').last().waitFor(); assert.equal(await page.locator('.st-artifact').count(), 2);
    await page.locator('#st-history-open').click(); await page.locator('#st-mobile-files').click();
    const savedRow = page.locator('.st-resource-row').filter({ hasText: hiddenName });
    await savedRow.getByRole('button', { name: 'Show ' + hiddenName + ' in conversation', exact: true }).click();
    await page.locator('#st-dialog-close').click(); assert.equal(await page.locator('.st-artifact').count(), 3);
    await page.locator('#st-model-open').click();
    assert.deepEqual(await page.getByLabel('Filter models').locator('option').allTextContents(), ['All', 'OpenAI', 'Venice', 'Free', 'Local']);
    const modelRows = await page.locator('.st-model-option').evaluateAll(elements => elements.map(element => ({ height: element.getBoundingClientRect().height, hosted: element.dataset.model.startsWith('free/'), columns: element.children.length, rawIdVisible: element.textContent.includes(element.dataset.model) })));
    // Hosted entries include a rate limit and can wrap onto one extra line.
    assert.ok(modelRows.every(row => row.height <= (row.hosted ? 104 : 84) && row.columns === 2 && !row.rawIdVisible), 'Model rows show a compact name and capability line.');
    assert.equal(await page.locator('.st-model-id,.st-model-meta').count(), 0);
    await shot('models');
    const freeCatalog = await reviewFreeCatalog(page, host.api, hosted, shot);
    await page.locator('#st-add-open').click(); await page.locator('#st-think-harder').waitFor();
    await page.locator('#st-add-menu').evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished)); });
    const menu = await page.locator('#st-add-menu').evaluate(element => ({ labels: [...element.querySelectorAll('button:not([hidden])')].map(button => button.textContent.trim()), weights: [...element.querySelectorAll('button:not([hidden])')].map(button => getComputedStyle(button).fontWeight), rect: { left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right }, blur: getComputedStyle(element).backdropFilter, screen: innerWidth }));
    assert.deepEqual(menu.labels, ['Camera', 'Photos', 'Files', 'Think harder']);
    assert.ok(menu.weights.every(weight => weight === '450'), 'The attachment menu keeps its lighter reference typography.');
    assert.ok(menu.rect.left >= 0 && menu.rect.right <= menu.screen);
    assert.match(menu.blur, /blur/); await shot('plus-menu');
    for (const [source, selector] of [['camera', '#st-camera-open'], ['photos', '#st-photos-open'], ['files', '#st-attach-open']]) {
      if (await page.locator('#st-add-open').getAttribute('aria-expanded') !== 'true') await page.locator('#st-add-open').click();
      await page.locator(selector).click(); await page.locator('#st-add-menu').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.__pickerCalls.at(-1)), source);
    }
    await page.locator('#st-add-open').click(); await page.locator('#st-think-harder').click();
    assert.equal(await page.locator('#st-model-gauge').isVisible(), true); assert.equal(await page.locator('#st-model-label').isVisible(), true);
    await page.locator('#st-header-settings').click(); await page.locator('#st-reasoning-slider').focus(); await page.locator('#st-reasoning-slider').press('End');
    assert.equal(await page.locator('#st-reasoning-slider').getAttribute('aria-valuetext'), 'Maximum');
    await page.locator('#st-reasoning-control').scrollIntoViewIfNeeded();
    const reasoning = await page.locator('#st-reasoning-control').evaluate(element => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, screen: innerWidth, viewport: innerHeight,
        stops: element.querySelectorAll('.st-reasoning-stops span').length,
        angle: document.getElementById('st-model-gauge').style.getPropertyValue('--st-gauge-angle') };
    });
    assert.ok(reasoning.left >= 0 && reasoning.right <= reasoning.screen && reasoning.top >= 0 && reasoning.bottom <= reasoning.viewport, 'The reasoning controls fit in Settings.');
    assert.equal(reasoning.stops, 5); assert.equal(reasoning.angle, '120deg');
    await shot('reasoning'); await page.locator('#st-dialog-close').click();
    await page.locator('#st-dialog').waitFor({ state: 'hidden' });
    await page.locator('#st-add-open').click(); await page.locator('#st-think-harder').click();
    await startVoice(page, host);
    const inlineVoice = await page.locator('#st-voice-session').evaluate(element => { const canvas=element.getBoundingClientRect(), orb=element.querySelector('.st-voice-orb').getBoundingClientRect(), composer=document.getElementById('st-composer').getBoundingClientRect(), timeline=document.getElementById('st-timeline'); return { visible: !element.hidden, modal: document.getElementById('st-dialog').open, inert: document.getElementById('st-app').inert, centerX:Math.abs(orb.x+orb.width/2-canvas.x-canvas.width/2), orbWidth:orb.width, orbBottom:orb.bottom, hostHeight:canvas.height, controls:element.querySelectorAll('button').length, composerTop:composer.top, composerBottom:composer.bottom, viewport: innerHeight, timelineVisible:getComputedStyle(timeline).display !== 'none', timelineHeight:timeline.getBoundingClientRect().height, background:getComputedStyle(document.getElementById('st-conversation')).backgroundColor, bodyBackground:getComputedStyle(document.body).backgroundColor, composerBackground:getComputedStyle(document.getElementById('st-composer')).backgroundColor, orbBorder: getComputedStyle(element.querySelector('.st-voice-orb')).borderWidth }; });
    assert.equal(inlineVoice.visible, true); assert.equal(inlineVoice.modal, false); assert.equal(inlineVoice.inert, false); assert.ok(inlineVoice.centerX < 2, 'The bottom bubble stays horizontally centered.'); assert.ok(inlineVoice.orbWidth <= 68 && inlineVoice.hostHeight < 110); assert.ok(inlineVoice.orbBottom < inlineVoice.composerTop && inlineVoice.composerTop-inlineVoice.orbBottom < 35, 'The bubble stays immediately above typing, leaving chat visible.'); assert.equal(inlineVoice.timelineVisible, true); assert.ok(inlineVoice.timelineHeight > 250); assert.equal(inlineVoice.background,'rgb(245, 246, 252)'); assert.equal(inlineVoice.bodyBackground,'rgb(245, 246, 252)'); assert.notEqual(inlineVoice.composerBackground, inlineVoice.background); assert.equal(inlineVoice.controls,1); assert.ok(inlineVoice.composerBottom <= inlineVoice.viewport); assert.equal(inlineVoice.orbBorder, '0px');
    await shot('voice');
    const scrollToHistory = async () => {
      await page.locator('#st-timeline').evaluate(element => { element.scrollTop = 0; });
      // The timeline animates programmatic scrolling. Establish the user's
      // history position before delivering another recognition callback.
      await page.waitForFunction(() => document.getElementById('st-timeline').scrollTop <= 1, null, { timeout: 5000 });
    };
    await scrollToHistory();
    await page.evaluate(() => { const capture=window.__voiceCaptures.at(-1); capture.onspeechstart(); capture.onresult({ results:[{ 0:{transcript:'Compare the delivery dates for these orders'}, isFinal:false }] }); });
    const liveTranscript=page.locator('#st-messages .st-message.is-user.st-voice-transcript'); await liveTranscript.waitFor(); assert.equal(await liveTranscript.textContent(),'Compare the delivery dates for these orders'); assert.equal(await page.locator('#st-input').inputValue(),'');
    await page.waitForFunction(() => {
      const bubble = document.querySelector('.st-voice-transcript')?.getBoundingClientRect(), timeline = document.getElementById('st-timeline').getBoundingClientRect();
      return bubble && bubble.top >= Math.max(0, timeline.top) - 1 && bubble.bottom <= Math.min(innerHeight, timeline.bottom) + 1;
    }, null, { timeout: 5000 });
    const liveTranscriptGeometry = await liveTranscript.evaluate(element => { const bubble=element.getBoundingClientRect(), timeline=document.getElementById('st-timeline').getBoundingClientRect(); return { top:bubble.top, bottom:bubble.bottom, timelineTop:timeline.top, timelineBottom:timeline.bottom }; });
    assert.ok(liveTranscriptGeometry.top >= liveTranscriptGeometry.timelineTop - 1 && liveTranscriptGeometry.bottom <= liveTranscriptGeometry.timelineBottom + 1, 'The first live transcript must be visible inside the conversation viewport, without test-driven scrolling.');
    await page.evaluate(() => dispatchEvent(new CustomEvent('pure-studio-speech',{detail:{id:window.__voiceCaptures.at(-1).id,type:'level',level:.7}})));
    const reactiveOrb = await page.locator('.st-voice-orb').evaluate(element => ({ level:Number(element.style.getPropertyValue('--st-voice-level')), animation:getComputedStyle(element).animationName, smoke:getComputedStyle(element.querySelector('span:nth-child(5)')).display }));
    assert.ok(reactiveOrb.level > 0); assert.equal(reactiveOrb.animation,'none','Input volume controls the bubble scale without an unrelated breathing animation overriding it.'); assert.notEqual(reactiveOrb.smoke,'none'); await shot('voice-live-transcript');
    await scrollToHistory();
    assert.ok(await liveTranscript.evaluate(element => element.getBoundingClientRect().bottom > document.getElementById('st-timeline').getBoundingClientRect().bottom), 'Reading history must move the live bubble below the viewport before another partial arrives.');
    await page.evaluate(async () => { window.__voiceCaptures.at(-1).onresult({ results:[{ 0:{transcript:'Compare the delivery dates for these orders and warehouses'}, isFinal:false }] }); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    assert.ok(await page.locator('#st-timeline').evaluate(element => element.scrollTop <= 1), 'Later partials respect the user scrolling back to earlier messages.');
    await page.getByRole('button', { name: 'End voice conversation', exact: true }).click(); await page.locator('#st-voice-session').waitFor({ state: 'hidden' }); await liveTranscript.waitFor({ state:'detached' });
    await page.evaluate(() => { history.replaceState(null, '', '/admin-studio.html#connections'); dispatchEvent(new CustomEvent('pure-studio-route', { detail: { hash: '#connections' } })); });
    await page.locator('#st-workspace-tab-connections[aria-selected="true"]').waitFor(); await shot('connections');
    await page.locator('#st-dialog-close').click();
    const browserChecks = [];
    for (const voice of [false, true]) browserChecks.push(await browserScenario(page, host, cloud, shot, voice));
    const browserApproval = await browserApprovalScenario(page, host, cloud, shot);
    assert.deepEqual(errors, []); assert.deepEqual(host.failures, []);
    return { width, status: 'passed', tables, cardHeights, modelRows, freeCatalog, reasoning, menu, inlineVoice, liveTranscriptGeometry, browser: browserChecks, browserApproval, limitations: 'Synthetic speech, picker, model, and browser adapters. Local page images only; no real accounts, provider session, hardware keyboard, microphone, or model calls.' };
  } catch (error) {
    // Preserve a readable failure even if screenshots or long CI logs fail.
    const pageState = await page.evaluate(() => ({ url: location.href, viewport: { width: innerWidth, height: innerHeight }, bodyWidth: document.body.scrollWidth, thinkHarder: document.getElementById('st-think-harder')?.getAttribute('aria-checked'), gaugeHidden: document.getElementById('st-model-gauge')?.hasAttribute('hidden'), voicePhase: document.querySelector('.st-voice-orb')?.dataset.state, browserState: document.querySelector('.st-browser-activity')?.dataset.state })).catch(() => null);
    await fs.writeFile(path.join(output, width + '-failure.json'), JSON.stringify({ width, engine, status: 'failed', error: { name: error.name, message: error.message, stack: error.stack }, page: pageState, pageErrors: errors, fixtureFailures: host.failures }, null, 2) + '\n').catch(() => {});
    await shot('failure').catch(() => {}); throw error;
  }
  finally { await context.close(); await host.close(); }
}
async function reviewFreeCatalog(page, api, hosted, shot) {
  const filter = page.getByLabel('Filter models'), search = page.getByLabel('Search models', { exact: true });
  const types = page.getByRole('group', { name: 'Free model type' });
  const auto = page.locator('.st-free-auto');
  const button = name => page.getByRole('button', { name, exact: true });
  const option = model => page.locator('[data-model="' + model.id + '"]');
  const groq = hosted.find(model => model.provider_id === 'groq');
  const start = api.calls.length, counts = {};
  const changes = () => api.calls.slice(start).filter(call => call.action === 'thread_save').map(call => call.body.model);

  async function checkContextChoice() {
    const row = page.locator('.st-free-context');
    const input = row.getByRole('checkbox', { name: 'Keep conversation context', exact: true });
    assert.ok(await input.isVisible() && await input.isEnabled() && await input.isChecked());
    assert.ok(await row.evaluate(el => el.getBoundingClientRect().height >= 44 && el.scrollWidth <= el.clientWidth + 1),
      'Free context should have a readable, phone-sized tap target.');
    await row.click();
    assert.equal(await input.isChecked(), false);
    await row.click();
    assert.equal(await input.isChecked(), true);
  }

  async function checkPanel() {
    // Vertical scrolling is intentional. Each control and its text must fit horizontally.
    const clipped = await page.locator('#st-dialog').evaluate(async dialog => {
      await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
      const nodes = [dialog, ...dialog.querySelectorAll('#st-dialog-content,.st-free-kinds,.st-free-summary,.st-model-list,button,strong,.st-model-capabilities,.st-setup-code,details,summary')];
      return nodes.filter(element => {
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        return rect.left < -1 || rect.right > innerWidth + 1 ||
          (element.clientWidth && element.scrollWidth > element.clientWidth + 1) ||
          (element.matches('button') && element.scrollHeight > element.clientHeight + 1);
      }).map(element => ({
        label: element.className + ' ' + element.textContent.slice(0, 48),
        viewport: innerWidth, width: [element.clientWidth, element.scrollWidth],
        height: [element.clientHeight, element.scrollHeight]
      }));
    });
    assert.deepEqual(clipped, [], 'Model panel content must fit the phone viewport.');
  }

  async function checkHosted(type, expected, builds) {
    assert.deepEqual(await types.locator('[aria-pressed=true]').allTextContents(), [type]);
    assert.ok(await auto.isVisible() && await auto.isEnabled());
    assert.ok(await auto.evaluate(el => el.getBoundingClientRect().height >= 44), 'Free Auto needs a phone-sized tap target.');
    assert.equal(await page.locator('.st-local-open').count(), 0);
    assert.equal(await page.evaluate(kind => window.PureStudioLocalModels.filter(model =>
      kind === 'All free' || (model.standard === true) === (kind === 'Standard')).length, type), builds);
    const ready = expected.filter(model => model.available).length;
    counts[type] = await page.locator('.st-free-summary [role=status]').textContent();
    assert.equal(counts[type], ready + ' of ' + expected.length + ' hosted routes selectable');
    assert.equal(await page.locator('.st-model-option').count(), expected.length);
    for (const model of expected) {
      const row = option(model);
      assert.equal(await row.isEnabled(), model.available, model.name);
      assert.equal(await row.locator('strong').innerText(), model.name);
      const text = await row.innerText();
      assert.ok(text.includes(model.provider));
      assert.ok(!text.includes(model.id) && !text.includes(model.id.split('/').slice(2).join('/')), 'No raw hosted model IDs');
      if (!model.available) assert.ok(text.includes(model.availability_label));
    }
    await checkPanel();
  }

  async function openSetting(name) {
    await page.locator('#st-dialog-close').click();
    await page.locator('#st-header-settings').click();
    await button(name).click();
  }

  async function reopenFree(type) {
    await page.locator('#st-dialog-close').click();
    await page.locator('#st-model-open').click();
    await filter.selectOption('free');
    await button(type).click();
  }

  async function openMac() {
    await openSetting('Local models');
    assert.equal(await page.locator('#st-dialog-title').textContent(), 'Mac models');
    assert.ok(await button('Pair Mac').isVisible());
    assert.equal(await button('Connect Ollama').count(), 0);
    await checkPanel();
  }

  assert.equal(await auto.isVisible(), true, 'Free Auto is available from All and Free.');
  assert.equal(await button('Connect CrowLLM').count(), 0);
  await filter.selectOption('free');
  assert.deepEqual(await types.locator('button').allTextContents(), ['All free', 'Standard', 'Modified']);
  await checkHosted('All free', hosted, 845);
  await shot('free-models');
  await button('Modified').click();
  await checkHosted('Modified', hosted.filter(model => !model.standard), 815);
  await shot('free-modified');
  await auto.click();
  const consent = page.locator('#st-dialog-content');
  const modifiedNotice = await consent.textContent();
  assert.match(modifiedNotice, /APIsFreeLLM/);
  assert.doesNotMatch(modifiedNotice, /Groq|Kilo|CrowLLM/);
  await checkContextChoice();
  await checkPanel();
  await button('Cancel').click();
  assert.deepEqual(await types.locator('[aria-pressed=true]').allTextContents(), ['Modified']);
  assert.deepEqual(changes(), [], 'Cancelling Free Auto must leave the current model alone.');
  await openSetting('API keys');
  await button('Connect CrowLLM').click();
  assert.equal(await page.locator('#st-dialog input[type=password]').isVisible(), true);
  await shot('free-connect');
  await button('Cancel').click();
  assert.equal(await page.locator('#st-dialog-title').textContent(), 'API keys');
  await reopenFree('All free');
  await openMac();
  const localSearch = page.getByLabel('Search local models');
  const qwenId = 'huihui_ai/qwen3.5-abliterated:4B';
  await localSearch.fill('qwen3.5-abliterated:4B');
  const localQwen = page.locator('.st-local .st-model-option').filter({ has: page.getByText(qwenId, { exact: true }) });
  assert.equal(await localQwen.count(), 1);
  await shot('local-models');
  await localQwen.click();
  const setup = await page.locator('.st-local').textContent();
  assert.ok(setup.includes(qwenId) && setup.includes('Share with iPhone') && !setup.includes('ollama pull '));
  assert.equal(await button('Connect Ollama').count(), 0);
  await checkPanel();
  await shot('local-setup');
  await button('‹ Models').click();
  await button('‹ Back').click();
  await reopenFree('All free');
  await checkHosted('All free', hosted, 845);

  await button('Standard').click();
  const standard = hosted.filter(model => model.standard);
  await checkHosted('Standard', standard, 30);
  await shot('free-standard');
  await openMac();
  await localSearch.fill('standard abliterated');
  assert.equal(await page.locator('.st-local .st-model-option').count(), 0);
  await localSearch.fill('qwen3:4b-instruct');
  assert.ok(await page.getByText('qwen3:4b-instruct', { exact: true }).isVisible());
  await button('‹ Back').click();
  await reopenFree('Standard');
  await checkHosted('Standard', standard, 30);
  assert.equal(await page.evaluate(() => window.__ollamaAttempts), 0);

  await search.fill('gRoQ');
  assert.equal(await auto.isVisible(), false);
  assert.equal(await page.locator('.st-model-option').count(), 1);
  assert.ok(await option(groq).isEnabled());
  await search.fill('GPT-OSS 120B');
  assert.equal(await page.locator('.st-free-summary [role=status]').textContent(), '1 of 1 hosted routes selectable');
  await shot('free-search');
  await option(groq).click();
  assert.equal(await page.locator('#st-dialog-title').textContent(), 'Use Groq?');
  const privacy = await page.locator('#st-dialog-content').textContent();
  assert.ok(privacy.includes(groq.name) && privacy.includes(groq.privacy_notice));
  assert.match(privacy, /current message.*recent Free messages and final replies.*across Free models.*paid chats.*no paid fallback/i);
  await checkContextChoice();
  await checkPanel();
  await shot('free-privacy');
  await button('Cancel').click();
  assert.equal(await filter.inputValue(), 'free');
  assert.equal(await search.inputValue(), 'GPT-OSS 120B');
  assert.deepEqual(await types.locator('[aria-pressed=true]').allTextContents(), ['Standard']);
  assert.deepEqual(changes(), [], 'Opening or cancelling consent must not save a new selection.');
  await option(groq).click();
  await button('Use free model').click();
  await page.locator('#st-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(changes(), [groq.id]);
  assert.equal(await page.locator('#st-model-label').textContent(), 'Free · GPT-OSS 120B');

  await page.locator('#st-model-open').click();
  assert.equal(await option(groq).getAttribute('aria-pressed'), 'true');
  await filter.selectOption('free');
  await button('Standard').click();
  await auto.click();
  const standardNotice = await consent.textContent();
  assert.ok(standardNotice.includes('Groq') && standardNotice.includes('Kilo'));
  assert.doesNotMatch(standardNotice, /APIsFreeLLM|CrowLLM/);
  assert.match(standardNotice, /another free provider.*current message.*recent Free messages and final replies.*across Free models.*no paid fallback/i);
  await checkContextChoice();
  await checkPanel();
  await shot('free-auto-consent');
  await consent.locator('.st-auto-hosts summary').click();
  assert.ok((await consent.locator('.st-auto-hosts').innerText()).includes(groq.privacy_notice));
  await checkPanel();
  await button('Use Free Auto').click();
  await page.locator('#st-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(changes(), [groq.id, 'free/auto/standard']);
  assert.equal(await page.locator('#st-model-label').textContent(), 'Free · Auto · Standard');
  await page.locator('#st-model-open').click();
  assert.equal(await filter.inputValue(), 'free');
  assert.deepEqual(await types.locator('[aria-pressed=true]').allTextContents(), ['Standard']);
  assert.equal(await auto.getAttribute('aria-pressed'), 'true');
  await checkPanel();
  await shot('free-auto-selected');
  await filter.selectOption('all');
  assert.equal(await types.isVisible(), false);
  assert.equal(await auto.isVisible(), true);
  await page.locator('[data-model="test/paid"]').click();
  await page.locator('#st-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(changes(), [groq.id, 'free/auto/standard', 'test/paid']);
  assert.equal(await page.locator('#st-model-label').textContent(), 'Paid model');
  assert.equal(api.calls.slice(start).some(call => /^(run_|free_provider_)/.test(call.action)), false);
  assert.equal(await page.evaluate(() => window.__ollamaAttempts), 0);
  return { counts, privacyConfirmed: groq.name, autoConfirmed: 'standard', restoredOriginalModel: true, ollamaRequests: 0 };
}

async function startVoice(page, host) {
  const requests = () => host.api.calls.filter(call => call.action === 'voice_speech').length;
  const before = requests();
  await page.locator('#st-voice-conversation').click();
  const review = page.getByRole('dialog', { name: 'Review natural voice' });
  await review.waitFor();
  assert.match(await review.innerText(), /OpenAI receives the text/);
  assert.ok((await review.innerText()).includes(voiceCapability.pricing.model));
  assert.equal(await review.getByRole('spinbutton').inputValue(), '0.80');
  assert.equal(requests(), before);
  await review.getByRole('button', { name: 'Approve voice' }).click();
  await page.locator('.st-voice-orb[data-state="listening"]').waitFor();
  assert.equal(requests(), before);
}

async function browserScenario(page, host, cloud, shot, voice) {
  const prefix = voice ? 'voice-browser-' : 'browser-', calls = action => host.api.calls.filter(call => call.action === action);
  await page.locator('#st-history-open').click();
  await page.locator('#st-new').click();
  await page.waitForFunction(() => !document.getElementById('st-input').disabled);
  host.api.mode = 'hold'; cloud.enabled = true;
  const beforeRuns = host.api.runs.length, beforeSpeech = calls('voice_speech').length;
  const prompt = 'Check the supplier order in the browser and tell me when it will ship.';
  if (voice) {
    await startVoice(page, host);
    // Feed the synthetic speech adapter, never an application/network method.
    await page.evaluate(text => { const capture = window.__voiceCaptures.at(-1); capture.onspeechstart?.(); capture.onresult({ resultIndex: 0, results: [{ 0: { transcript: text }, isFinal: true }] }); capture.onspeechend?.(); capture.onend(); }, prompt);
  } else { await page.locator('#st-input').fill(prompt); await page.locator('#st-send').click(); }
  const chip = page.locator('.st-browser-activity'); await chip.waitFor();
  await page.waitForFunction(() => document.querySelector('.st-browser-activity')?.dataset.state === 'active');
  assert.equal(host.api.runs.length, beforeRuns + 1);
  assert.equal(calls('run_start').at(-1).body.mode, 'work', 'Voice uses the same tool-enabled Work path.');
  const placement = await chip.evaluate(element => ({ parent: element.parentElement.id, inActivity: Boolean(element.closest('.st-activity')), width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, bodyWidth: document.body.scrollWidth, screen: innerWidth, orbState: document.querySelector('.st-voice-orb')?.dataset.state }));
  assert.ok(placement.height >= 36 && placement.height <= 64, 'The browser activity stays compact but tappable.');
  assert.ok(placement.bodyWidth <= placement.screen + 1);
  if (voice) { assert.equal(placement.parent, 'st-conversation'); assert.equal(placement.orbState, 'thinking'); assert.equal(await page.getByRole('button', { name: 'End voice conversation', exact: true }).isVisible(), true); assert.equal(await page.locator('.st-voice-orb span:nth-child(5)').evaluate(element => getComputedStyle(element).animationName), 'st-voice-drift', 'Real task activity keeps the internal smoke moving.'); }
  else assert.equal(placement.inActivity, true, 'Browser access belongs to ordinary task activity.');
  await shot(prefix + 'activity');
  const inputsBefore = calls('browser_input').length;
  await chip.click(); const viewer = page.getByRole('dialog', { name: 'Cloud browser', exact: true }); await viewer.waitFor();
  await page.waitForFunction(() => document.querySelector('.st-browser-image')?.naturalWidth === 1280);
  assert.equal(await viewer.getByLabel('Website address').isDisabled(), true);
  assert.equal(await viewer.getByLabel('Private browser input').isVisible(), false);
  assert.equal(await viewer.locator('iframe').count(), 0, 'Watch mode must not expose a live provider bearer URL.');
  await viewer.locator('.st-browser-image').click(); assert.equal(calls('browser_input').length, inputsBefore, 'Watching is read-only.');
  const bounds = await viewer.evaluate(element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: innerWidth, height: innerHeight, bodyWidth: document.body.scrollWidth }; });
  assert.ok(bounds.left >= 0 && bounds.right <= bounds.width + 1 && bounds.top >= 0 && bounds.bottom <= bounds.height + 1, 'The viewer fits the phone viewport.');
  assert.ok(bounds.bodyWidth <= bounds.width + 1); await shot(prefix + 'watch');
  await viewer.getByRole('button', { name: 'Close browser view', exact: true }).click();
  assert.equal(calls('browser_close').length, 0, 'Closing the viewer keeps the task and session open.');
  await chip.click(); await viewer.getByRole('button', { name: 'Take control', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.st-browser-state')?.textContent === 'You are in control');
  assert.equal(cloud.run.status, 'waiting'); assert.equal(cloud.run.wait_reason, 'browser_handoff');
  if (voice) assert.equal(await page.locator('.st-voice-orb').getAttribute('data-state'), 'thinking', 'A human browser handoff must retain the pending voice turn.');
  await shot(prefix + 'takeover');
  await viewer.getByLabel('Website field').selectOption('field-security-code');
  const privateInput = viewer.getByLabel('Private browser input'); await privateInput.fill('246810');
  assert.equal(await privateInput.getAttribute('type'), 'password');
  const inputUsability = await viewer.evaluate(element => {
    const luminance = color => { const values = color.match(/[\d.]+/g).slice(0, 3).map(value => { const channel = Number(value) / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }); return values[0] * .2126 + values[1] * .7152 + values[2] * .0722; };
    const fields = [...element.querySelectorAll('input,select')].map(field => { const style = getComputedStyle(field), fill = style.webkitTextFillColor && style.webkitTextFillColor !== 'currentcolor' ? style.webkitTextFillColor : style.color, foreground = luminance(fill), background = luminance(style.backgroundColor); return { label: field.getAttribute('aria-label'), contrast: (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05), height: field.getBoundingClientRect().height }; });
    const keys = [...element.querySelectorAll('.st-browser-keys button')].map(button => { const box = button.getBoundingClientRect(), style = getComputedStyle(button), range = document.createRange(); range.selectNodeContents(button); return { label: button.textContent, width: box.width, height: box.height, textWidth: range.getBoundingClientRect().width, contentWidth: box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth), textTransform: style.textTransform }; });
    return { fields, keys };
  });
  assert.ok(inputUsability.fields.every(field => field.contrast >= 4.5 && field.height >= 44), 'Private browser fields remain readable and tappable on the light phone surface.');
  assert.ok(inputUsability.keys.every(key => key.width >= 44 && key.height >= 44 && key.textWidth <= key.contentWidth + 1 && key.textTransform === 'none'), 'Every browser key has a full touch target and an unclipped label.');
  await shot(prefix + 'private-input');
  await viewer.getByRole('button', { name: 'Type', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.st-browser-text')?.disabled);
  assert.equal(await privateInput.inputValue(), '');
  await viewer.getByRole('button', { name: 'Enter', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.st-browser-text')?.disabled);
  assert.equal(cloud.verified, true); await shot(prefix + 'verified');
  assert.ok(!JSON.stringify(host.api.threads).includes('246810'), 'Private browser input stays out of conversation history.');
  const continues = calls('run_continue').length;
  await viewer.getByRole('button', { name: 'Return to Studio', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.st-browser-state')?.textContent === 'Studio is in control');
  await viewer.getByRole('button', { name: 'Close browser view', exact: true }).click();
  if (voice) {
    await page.locator('.st-voice-orb[data-state="listening"]').waitFor();
    assert.equal(calls('voice_speech').length, beforeSpeech + 1, 'The completed Work reply is spoken once.');
    assert.equal(await page.getByRole('button', { name: 'End voice conversation', exact: true }).isVisible(), true);
  } else await page.locator('#st-messages').filter({ hasText: 'The reviewed work is complete.' }).waitFor();
  assert.equal(cloud.run.status, 'completed'); assert.equal(calls('run_continue').length, continues + 1);
  assert.equal(host.api.runs.length, beforeRuns + 1, 'Returning control resumes the same run.');
  await shot(prefix + 'resumed');
  if (voice) { await page.getByRole('button', { name: 'End voice conversation', exact: true }).click(); await page.locator('#st-voice-session').waitFor({ state: 'hidden' }); }
  return { voice, placement, viewer: bounds, inputUsability, privateInput: 'masked and absent from chat', resumedSameRun: true, voiceResumedListening: voice };
}
async function browserApprovalScenario(page, host, cloud, shot) {
  await page.locator('#st-history-open').click();
  await page.locator('#st-new').click();
  await page.waitForFunction(() => !document.getElementById('st-input').disabled);
  const speechBefore = host.api.calls.filter(call => call.action === 'voice_speech').length;
  await startVoice(page, host);
  await page.evaluate(() => { const capture = window.__voiceCaptures.at(-1); capture.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'Review the supplier confirmation before submitting it.' }, isFinal: true }] }); capture.onend(); });
  await page.locator('.st-browser-activity[data-state="active"]').waitFor(); cloud.approval();
  const review = page.locator('.st-browser-confirmation'); await review.waitFor();
  const position = await review.evaluate(element => { const box = element.getBoundingClientRect(); return { parent: element.parentElement.id, top: box.top, bottom: box.bottom, width: box.width, screen: innerWidth, composerTop: document.getElementById('st-composer').getBoundingClientRect().top }; });
  assert.equal(position.parent, 'st-conversation'); assert.ok(position.top >= 0 && position.width <= position.screen && position.bottom <= position.composerTop + 1);
  assert.equal(await page.locator('.st-voice-orb').getAttribute('data-state'), 'thinking');
  assert.equal(await review.locator('pre').count(), 0); await shot('voice-browser-approval');
  await review.getByRole('button', { name: 'Approve action', exact: true }).click();
  await page.locator('.st-voice-orb[data-state="listening"]').waitFor(); await review.waitFor({ state: 'hidden' });
  assert.equal(host.api.calls.filter(call => call.action === 'voice_speech').length, speechBefore + 1);
  assert.equal(host.api.calls.filter(call => call.action === 'run_approve').at(-1).body.decision, 'approve');
  await shot('voice-browser-approved');
  await page.getByRole('button', { name: 'End voice conversation', exact: true }).click();
  return { position, approvalVisibleInVoice: true, voiceResumedListening: true };
}
async function main() {
  await checkAssets(); await fs.mkdir(output, { recursive: true });
  const browser = await require('playwright')[engine].launch({ headless: true, ...(engine === 'chromium' && process.env.PURE_CHROME_PATH ? { executablePath: process.env.PURE_CHROME_PATH } : {}) });
  const report = { engine, synthetic: true, cases: [] };
  try { const frames = await browserImages(browser); for (const width of [390, 320]) report.cases.push(await review(browser, width, frames)); report.status = 'passed'; }
  catch (error) { report.status = 'failed'; report.error = { name: error.name, message: error.message, stack: error.stack }; throw error; }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n'); }
  console.log(JSON.stringify(report));
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
