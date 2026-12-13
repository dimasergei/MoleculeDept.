#!/usr/bin/env node
'use strict';

// Isolated rendering review of the built app. Synthetic records, loopback HTTP(S),
// fake speech/pickers, no production session, model calls, or device access.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { checkAssets, serve } = require('./studio-performance-review.cjs');
const { id } = require('../tests/helpers/admin-studio-work-fixture.cjs');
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

async function review(browser, width, frames) {
  const host = await serve(), errors = [];
  const cloud = browserFixture(host.api, frames);
  host.api.mode = 'complete';
  host.api.providers = ['venice', 'openai', 'free'].map(id => ({ id, configured: true, connected: true }));
  const free = { id: 'free/sample/ready', name: 'Open Chat', provider: 'Sample', provider_id: 'sample', cost_kind: 'free', free_eligible: true, free_catalog: true, available: true, availability_label: 'Ready', free_limit: '20 per day', privacy_notice: 'A public provider may log your messages.', supported_parameters: [] };
  host.api.models.push(free, { ...free, id: 'free/demo/locked', name: 'Demo Chat', provider: 'Demo', provider_id: 'demo', available: false, availability_label: 'Key required', key_required: true });
  host.api.models[1].supported_parameters = ['tools', 'reasoning'];
  host.api.models[1].reasoning_effort_options = ['low', 'medium', 'high', 'xhigh', 'max'];
  host.api.threads.push({ id: id(1), title: 'Mobile design review', focus: 'general', model: 'test/paid', context: '', version: 1, messages: [{ role: 'user', content: 'Show me the launch overview.', status: 'completed', request_id: id(2) }, { role: 'assistant', content, status: 'completed', request_id: id(2), model: 'test/paid' }], active_run_id: null, active_request: null, created_at: '2026-12-01T00:00:00Z' });
  for (let n = 0; n < 3; n++) host.api.files.push({ id: id(20 + n), thread_id: id(1), name: ['pure-launch-overview.csv', 'pure-fulfillment-options.csv', 'pure-creator-outreach.csv'][n], mime: 'text/csv', size: 4096, status: 'ready', kind: 'artifact', extraction: { status: 'ready' } });
  // The HTTP/2 fixture uses a temporary certificate for 127.0.0.1, matching the
  // performance runner. All requests remain restricted to this loopback origin.
  const context = await browser.newContext({ viewport: { width, height: 690 }, colorScheme: 'dark', isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block', ignoreHTTPSErrors: process.env.PURE_UI_HTTP2 === '1' });
  context.on('request', request => { if (new URL(request.url()).origin !== host.origin) { errors.push('Unexpected external request'); void context.close(); } });
  await context.addInitScript(() => {
    localStorage.setItem('pure-admin-theme', 'dark');
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.dataset.pureNative = 'ios';
      const style = document.createElement('link'); style.rel = 'stylesheet'; style.href = '/admin-mobile-app.css'; document.head.append(style);
    }, { once: true });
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
    await page.locator('[data-mode="work"]').click(); assert.match(await page.locator('#st-model-open').getAttribute('title'), /DeepSeek V4.1 Flash Uncensored/);
    await page.locator('[data-mode="chat"]').click();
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
    await page.locator('#st-history-open').click(); await page.locator('[data-st-files]').click();
    const savedRow = page.locator('.st-resource-row').filter({ hasText: hiddenName });
    await savedRow.getByRole('button', { name: 'Show ' + hiddenName + ' in conversation', exact: true }).click();
    await page.locator('#st-dialog-close').click(); assert.equal(await page.locator('.st-artifact').count(), 3);
    await page.locator('#st-model-open').click(); await page.locator('#st-model-picker-open').click();
    assert.deepEqual(await page.getByLabel('Filter models').locator('option').allTextContents(), ['All', 'OpenAI', 'Venice', 'Free']);
    const modelRows = await page.locator('.st-model-option').evaluateAll(elements => elements.map(element => ({ height: element.getBoundingClientRect().height, columns: element.children.length, rawIdVisible: element.textContent.includes(element.dataset.model) })));
    assert.ok(modelRows.every(row => row.height <= 84 && row.columns === 2 && !row.rawIdVisible), 'Model rows show a compact name and capability line.');
    assert.equal(await page.locator('.st-model-id,.st-model-meta').count(), 0);
    await shot('models');
    await page.getByLabel('Filter models').selectOption('free');
    assert.equal(await page.locator('.st-model-option').count(), 2);
    assert.equal(await page.locator('[data-model="free/demo/locked"]').isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Connect Demo' }).isVisible(), true);
    await shot('free-models');
    // Browsing installation options must never contact the local server.
    await page.getByRole('button', { name: /^On this Mac/ }).click();
    await page.getByLabel('Search local models').fill('qwen3.5-abliterated:4B');
    const localQwen = page.locator('.st-local .st-model-option').filter({has:page.getByText('huihui_ai/qwen3.5-abliterated:4B', {exact:true})});
    assert.equal(await localQwen.count(), 1);
    await shot('local-models');
    await localQwen.click();
    assert.ok((await page.locator('.st-local').textContent()).includes('OLLAMA_NO_CLOUD=1'));
    await shot('local-setup');
    await page.getByRole('button', {name:'‹ Models'}).click();
    await page.getByRole('button', {name:'‹ Free'}).click();
    await page.getByRole('button', { name: 'Connect Demo' }).click();
    assert.equal(await page.locator('#st-dialog input[type=password]').isVisible(), true);
    await shot('free-connect');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('[data-model="free/sample/ready"]').click();
    assert.ok((await page.locator('#st-dialog-content').textContent()).includes(free.privacy_notice));
    await shot('free-privacy');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByLabel('Filter models').selectOption('all'); await page.locator('[data-model="test/paid"]').click();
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
    assert.equal(await page.locator('#st-model-gauge').isVisible(), true); assert.equal(await page.locator('#st-model-label').isVisible(), false);
    await page.locator('#st-model-open').click(); await page.locator('#st-reasoning-slider').focus(); await page.locator('#st-reasoning-slider').press('End');
    assert.equal(await page.locator('#st-reasoning-slider').getAttribute('aria-valuetext'), 'Maximum');
    await page.locator('#st-model-popover').evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)); });
    const reasoning = await page.locator('#st-model-popover').evaluate(element => { const rect = element.getBoundingClientRect(), composer = document.getElementById('st-composer').getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, screen: innerWidth, viewport: innerHeight, composerTop: composer.top, blur: getComputedStyle(element).backdropFilter, stops: element.querySelectorAll('.st-reasoning-stops span').length, angle: document.getElementById('st-model-gauge').style.getPropertyValue('--st-gauge-angle') }; });
    assert.ok(reasoning.left >= 0 && reasoning.right <= reasoning.screen && reasoning.top >= 0 && reasoning.bottom <= reasoning.viewport, 'The entire reasoning popover stays within the phone viewport.');
    assert.ok(reasoning.bottom <= reasoning.composerTop && reasoning.composerTop - reasoning.bottom <= 14, 'The reasoning popover stays anchored just above the composer.');
    assert.match(reasoning.blur, /blur/); assert.equal(reasoning.stops, 5); assert.equal(reasoning.angle, '120deg');
    await shot('reasoning'); await page.locator('#st-reasoning-slider').press('Escape');
    await page.locator('#st-model-popover').waitFor({ state: 'hidden' });
    await page.locator('#st-add-open').click(); await page.locator('#st-think-harder').click();
    await page.locator('#st-voice-conversation').click(); await page.locator('.st-voice-orb[data-state="listening"]').waitFor();
    const inlineVoice = await page.locator('#st-voice-session').evaluate(element => { const canvas=element.getBoundingClientRect(), orb=element.querySelector('.st-voice-orb').getBoundingClientRect(), composer=document.getElementById('st-composer').getBoundingClientRect(), timeline=document.getElementById('st-timeline'); return { visible: !element.hidden, modal: document.getElementById('st-dialog').open, inert: document.getElementById('st-app').inert, centerX:Math.abs(orb.x+orb.width/2-canvas.x-canvas.width/2), orbWidth:orb.width, orbBottom:orb.bottom, hostHeight:canvas.height, controls:element.querySelectorAll('button').length, composerTop:composer.top, composerBottom:composer.bottom, viewport: innerHeight, timelineVisible:getComputedStyle(timeline).display !== 'none', timelineHeight:timeline.getBoundingClientRect().height, background:getComputedStyle(document.getElementById('st-conversation')).backgroundColor, bodyBackground:getComputedStyle(document.body).backgroundColor, composerBackground:getComputedStyle(document.getElementById('st-composer')).backgroundColor, orbBorder: getComputedStyle(element.querySelector('.st-voice-orb')).borderWidth }; });
    assert.equal(inlineVoice.visible, true); assert.equal(inlineVoice.modal, false); assert.equal(inlineVoice.inert, false); assert.ok(inlineVoice.centerX < 2, 'The bottom bubble stays horizontally centered.'); assert.ok(inlineVoice.orbWidth <= 68 && inlineVoice.hostHeight < 110); assert.ok(inlineVoice.orbBottom < inlineVoice.composerTop && inlineVoice.composerTop-inlineVoice.orbBottom < 35, 'The bubble stays immediately above typing, leaving chat visible.'); assert.equal(inlineVoice.timelineVisible, true); assert.ok(inlineVoice.timelineHeight > 250); assert.equal(inlineVoice.background,'rgb(0, 0, 0)'); assert.equal(inlineVoice.bodyBackground,'rgb(0, 0, 0)'); assert.notEqual(inlineVoice.composerBackground, inlineVoice.background); assert.equal(inlineVoice.controls,1); assert.ok(inlineVoice.composerBottom <= inlineVoice.viewport); assert.equal(inlineVoice.orbBorder, '0px');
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
    return { width, status: 'passed', tables, cardHeights, modelRows, reasoning, menu, inlineVoice, liveTranscriptGeometry, browser: browserChecks, browserApproval, limitations: 'Synthetic speech, picker, model, and browser adapters. Local page images only; no real accounts, provider session, hardware keyboard, microphone, or model calls.' };
  } catch (error) {
    // Preserve a readable failure even if screenshots or long CI logs fail.
    const pageState = await page.evaluate(() => ({ url: location.href, viewport: { width: innerWidth, height: innerHeight }, bodyWidth: document.body.scrollWidth, thinkHarder: document.getElementById('st-think-harder')?.getAttribute('aria-checked'), gaugeHidden: document.getElementById('st-model-gauge')?.hasAttribute('hidden'), voicePhase: document.querySelector('.st-voice-orb')?.dataset.state, browserState: document.querySelector('.st-browser-activity')?.dataset.state })).catch(() => null);
    await fs.writeFile(path.join(output, width + '-failure.json'), JSON.stringify({ width, engine, status: 'failed', error: { name: error.name, message: error.message, stack: error.stack }, page: pageState, pageErrors: errors, fixtureFailures: host.failures }, null, 2) + '\n').catch(() => {});
    await shot('failure').catch(() => {}); throw error;
  }
  finally { await context.close(); await host.close(); }
}
async function browserScenario(page, host, cloud, shot, voice) {
  const prefix = voice ? 'voice-browser-' : 'browser-', calls = action => host.api.calls.filter(call => call.action === action);
  await page.locator('#st-new-top').click(); await page.locator('[data-mode="work"]').click();
  host.api.mode = 'hold'; cloud.enabled = true;
  const beforeRuns = host.api.runs.length, beforeSpeech = calls('voice_speech').length;
  const prompt = 'Check the supplier order in the browser and tell me when it will ship.';
  if (voice) {
    await page.locator('#st-voice-conversation').click(); await page.locator('.st-voice-orb[data-state="listening"]').waitFor();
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
  assert.ok(inputUsability.fields.every(field => field.contrast >= 4.5 && field.height >= 44), 'Private browser fields remain readable and tappable on the dark phone surface.');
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
  await page.locator('#st-new-top').click(); await page.locator('[data-mode="work"]').click();
  const speechBefore = host.api.calls.filter(call => call.action === 'voice_speech').length;
  await page.locator('#st-voice-conversation').click(); await page.locator('.st-voice-orb[data-state="listening"]').waitFor();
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
