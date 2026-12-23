#!/usr/bin/env node
'use strict';

// Actual built Studio + real loopback SSE. All business/auth/model data comes
// from the existing integration fixture. Every other origin is blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const http2 = require('node:http2');
const os = require('node:os');
const { Readable } = require('node:stream');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { execFileSync } = require('node:child_process');
const { fixture, id } = require('../tests/helpers/admin-studio-work-fixture.cjs');
const root = path.resolve(__dirname, '..');
const servedRoot = path.resolve(root, process.env.PURE_UI_ROOT || 'public-build');
const engine = process.env.PURE_UI_BROWSER || 'chromium';
const useHTTP2 = process.env.PURE_UI_HTTP2 === '1';
const output = path.resolve(process.env.PURE_UI_OUTPUT || path.join(root, 'build', 'studio-performance', engine));
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.json': 'application/json' };
const isolationPolicy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; worker-src 'none'";
const sseHeaders = { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'private, no-store, no-transform', 'x-accel-buffering': 'no' };
const reads = new Set(['run_auto','schedules','workflow_catalog','research_list', 'knowledge_library', 'memories', 'compute_overview', 'compute_models', 'model_discovery', 'compute_usage', 'status', 'settings', 'models', 'threads', 'thread', 'projects', 'connections', 'files', 'runs', 'run', 'run_events', 'browser_status', 'browser_frame']);
const writes = new Set(['run_auto','connection_keys','schedule_save','upload_init','upload_complete','file_download','workflow_preview','workflow_open','workflow_save','workflow_delete','model_plan','model_stage','model_change','capability_change','openapi_discover', 'openapi_authorize', 'openapi_test', 'openapi_enable', 'connection_delete', 'compute_advice', 'hosted_quote', 'research_find', 'research_manage', 'research_refresh', 'research_snapshot','research_table', 'research_register', 'knowledge_preview', 'knowledge_save', 'knowledge_history', 'knowledge_search', 'knowledge_delete', 'capability_search', 'capability_inspect', 'capability_plan', 'capability_stage', 'resource_limits', 'local_work', 'local_work_close', 'local_save', 'local_context', 'thread_save', 'run_start', 'run_cancel', 'run_steer', 'run_continue', 'run_approve', 'voice_speech', 'browser_takeover', 'browser_input', 'browser_resume', 'browser_close']);
const clock = () => performance.timeOrigin + performance.now();
const round = value => Math.round(value * 10) / 10;
const counts = calls => calls.reduce((out, call) => { const key = call.action || 'session'; out[key] = (out[key] || 0) + 1; return out; }, {});
async function until(test, label, timeout = 10000) {
  const start = performance.now();
  while (!test()) { if (performance.now() - start > timeout) throw Error('Timed out: ' + label); await new Promise(resolve => setTimeout(resolve, 10)); }
}
async function checkAssets() {
  const html = await fs.readFile(path.join(servedRoot, 'admin-studio.html'), 'utf8');
  const manifest = JSON.parse(await fs.readFile(path.join(servedRoot, 'studio-assets-manifest.json'), 'utf8'));
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^\"]+)"/g)].map(match => new URL(match[1], 'http://fixture.test'));
  for (const extension of ['css', 'js']) {
    const asset = manifest.assets[extension];
    assert.match(asset.file, new RegExp('^admin-studio-core\\.[a-f0-9]{16}\\.' + extension + '$'));
    assert.equal(urls.filter(url => url.pathname === '/' + asset.file).length, 1, 'Exactly one built bundle is required.');
    const content = await fs.readFile(path.join(servedRoot, asset.file));
    assert.equal(createHash('sha256').update(content).digest('hex'), asset.sha256, 'Bundle must match its manifest.');
    assert.equal(content.length, asset.bytes);
    assert.equal(urls.some(url => asset.sources.includes(url.pathname.slice(1))), false, 'Source modules must not load twice.');
  }
  for (const url of urls) {
    assert.equal(url.origin, 'http://fixture.test', 'Built assets must be local.');
    await fs.access(path.join(servedRoot, url.pathname));
  }
  return manifest;
}
function emit(run, type, payload) {
  const event = { run_id: run.id, seq: ++run.last_seq, type, payload: JSON.parse(JSON.stringify(payload)) };
  run.events.push(event); run.emit?.(event);
}
function terminalStreamAbort(request, api, origin) {
  const url = new URL(request.url()), error = request.failure()?.errorText || '';
  if (url.origin !== origin || url.pathname !== '/api/customer-config' || url.searchParams.get('studio') !== 'run_start' || request.method() !== 'POST' || !/abort|cancel/i.test(error)) return null;
  let body; try { body = request.postDataJSON(); } catch { return null; }
  const run = api.runs.find(item => item.request_id === body?.request_id && item.thread_id === body?.thread_id);
  if (!run || !['completed', 'cancelled'].includes(run.status)) return null;
  const type = run.status === 'completed' ? 'run_completed' : 'run_cancelled';
  if (!run.events.some(event => event.run_id === run.id && event.type === type)) return null;
  return { run_id: run.id, request_id: run.request_id, status: run.status, error };
}
async function serve(baselineBundle = null) {
  const api = fixture(); api.mode = 'hold';
  const failures = [], requests = [], sockets = new Set(), original = api.fetch;
  api.fetch = async (url, options) => {
    if (new URL(url).searchParams.get('studio') !== 'run_steer') return original(url, options);
    assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'), 'fixture');
    const body = JSON.parse(options.body), run = api.runs.find(item => item.id === body.run_id);
    assert.ok(run && run.mode === 'work' && run.status === 'running'); assert.ok(body.request_id && body.text);
    api.calls.push({ action: 'run_steer', body });
    // Same receipt contract as the existing client test. This proves receipt,
    // not application of the instruction by a model.
    const thread = api.threads.find(item => item.id === run.thread_id);
    thread.messages.push({ role: 'user', content: body.text, request_id: run.request_id, status: 'completed' }); thread.version++;
    emit(run, 'steer_received', { request_id: body.request_id });
    return new Response(JSON.stringify({ received: true, applied: false, run: { id: run.id, status: run.status, mode: run.mode, thread_id: run.thread_id } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const handler = async (request, response) => {
    const item = { method: request.method, path: request.url, http_version: request.httpVersion, alpn: request.socket.alpnProtocol || null, started_at: clock(), status: null, bytes: 0 }; requests.push(item);
    try {
      if (useHTTP2) { assert.equal(request.httpVersion, '2.0', 'The HTTPS fixture must negotiate HTTP/2.'); assert.equal(request.socket.alpnProtocol, 'h2'); }
      const url = new URL(request.url, 'http://fixture.test');
      if (api.testStorage && url.pathname.startsWith('/test-storage/')) {
        // WebKit doesn't expose native File uploads to Playwright routing.
        // Read the actual bytes received on the test server for every browser.
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const reply = await api.testStorage(url, request, Buffer.concat(chunks));
        item.bytes = reply.body.length;
        item.status = reply.status;
        response.writeHead(reply.status, { 'Content-Type': reply.type, 'Cache-Control': 'no-store' });
        response.end(reply.body);
      } else if (url.pathname === '/__studio_smoke__/stream') {
        assert.equal(request.method, 'GET'); item.status = 200; item.stream_frames = [];
        response.writeHead(200, sseHeaders); response.flushHeaders();
        const timers = [0, 100, 250].map((delay, index) => setTimeout(() => {
          if (response.destroyed) return;
          const frame = 'data: ' + JSON.stringify({ seq: index + 1 }) + '\n\n';
          response.write(frame); item.bytes += Buffer.byteLength(frame); item.stream_frames.push({ seq: index + 1, written_at: round(clock() - item.started_at) });
        }, delay)); response.on('close', () => timers.forEach(clearTimeout));
        return; // Quiet/open after three frames; failure diagnostic only.
      } else if (baselineBundle && url.pathname === '/__studio_smoke__/baseline.js') {
        item.status = 200; item.bytes = Buffer.byteLength(baselineBundle);
        response.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' }); response.end(baselineBundle);
      } else if (url.pathname === '/api/customer-config') {
        const action = url.searchParams.get('studio'), session = !action && url.searchParams.get('admin_auth') === 'session';
        assert.ok(request.method === 'GET' && (session || reads.has(action)) || request.method === 'POST' && writes.has(action), 'Unexpected fixture API request: ' + request.method + ' ' + request.url);
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const controller = new AbortController(); response.on('close', () => { if (!response.writableEnded) controller.abort(); });
        const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith(':')));
        const reply = await api.fetch(url.href, { method: request.method, headers, body: chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined, signal: controller.signal });
        item.status = reply.status;
        // Match the deployed agent transport's explicit encoding and
        // intermediary-buffering policy (lib/studio-agent.js).
        const streamHeaders = reply.headers.get('content-type')?.startsWith('text/event-stream')
          ? sseHeaders
          : { 'cache-control': 'no-store' };
        response.writeHead(reply.status, { ...Object.fromEntries(reply.headers), ...streamHeaders, 'x-content-type-options': 'nosniff' }); response.flushHeaders();
        if (reply.body) {
          const reader = reply.body.getReader();
          // Match lib/studio-agent.js's quiet-stream keepalive as well as its
          // headers. A held fixture otherwise omits production traffic that
          // releases a coalesced HTTP/1 byte tail in WebKit.
          const heartbeat = streamHeaders === sseHeaders ? setInterval(() => {
            if (response.destroyed || response.writableEnded) return;
            const frame = ': keepalive\n\n'; response.write(frame);
            item.bytes += Buffer.byteLength(frame); item.keepalives = (item.keepalives || 0) + 1;
          }, 10000) : null;
          heartbeat?.unref();
          try { while (!response.destroyed) { const { value, done } = await reader.read(); if (done) break; item.bytes += value.byteLength; const chunk = Buffer.from(value), writable = response.write(chunk);
            if (reply.headers.get('content-type')?.startsWith('text/event-stream')) { item.stream_frames ||= []; const text = chunk.toString('utf8'); item.stream_frames.push({ seq: Number(/^id: (\d+)/m.exec(text)?.[1]) || null, type: /^event: (.+)/m.exec(text)?.[1] || null, bytes: chunk.length, written_at: round(clock() - item.started_at) }); }
            if (!writable) await once(response, 'drain'); } }
          catch (error) { if (!controller.signal.aborted) throw error; }
          finally { clearInterval(heartbeat); reader.releaseLock(); }
        }
        response.end(); assert.ok(reply.ok, 'Synthetic API returned ' + reply.status + ' for ' + request.url);
      } else {
        assert.equal(request.method, 'GET');
        const file = path.resolve(servedRoot, '.' + decodeURIComponent(url.pathname)); assert.ok(file.startsWith(servedRoot + path.sep), 'Path escaped built output.');
        let content = await fs.readFile(file);
        if (baselineBundle && url.pathname === '/admin-studio.html') content = Buffer.from(content.toString('utf8').replace(/\/admin-studio-core\.[a-f0-9]{16}\.js/g, '/__studio_smoke__/baseline.js'));
        item.status = 200; item.bytes = content.length;
        response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Length': content.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(path.extname(file) === '.html' ? { 'Content-Security-Policy': isolationPolicy } : {}) }); response.end(content);
      }
    } catch (error) {
      failures.push({ path: request.url, message: error.message });
      if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'application/json' });
      if (!response.destroyed) response.end(JSON.stringify({ error: error.message }));
    } finally { item.finished_at = clock(); }
  };
  let certificateDirectory = null, server;
  if (useHTTP2) {
    certificateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'pure-studio-fixture-tls-'));
    const key = path.join(certificateDirectory, 'key.pem'), cert = path.join(certificateDirectory, 'cert.pem'), config = path.join(certificateDirectory, 'openssl.cnf');
    try {
      await fs.writeFile(config, '[req]\nprompt = no\ndistinguished_name = dn\nx509_extensions = server\n[dn]\nCN = 127.0.0.1\n[server]\nsubjectAltName = IP:127.0.0.1\n');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-config', config], { stdio: ['ignore', 'pipe', 'pipe'] });
      server = http2.createSecureServer({ key: await fs.readFile(key), cert: await fs.readFile(cert), allowHTTP1: false }, handler);
    } catch (error) { await fs.rm(certificateDirectory, { recursive: true, force: true }); throw error; }
  } else server = http.createServer(handler);
  const sessions = new Set(); server.on('session', session => { sessions.add(session); session.once('close', () => sessions.delete(session)); });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { api, failures, requests, origin: (useHTTP2 ? 'https' : 'http') + '://127.0.0.1:' + server.address().port,
    close: async () => { const closed = new Promise(resolve => server.close(resolve)); for (const session of sessions) session.destroy(); for (const socket of sockets) socket.destroy(); await closed; if (certificateDirectory) await fs.rm(certificateDirectory, { recursive: true, force: true }); } };
}
async function geometry(page, theme, stage) {
  const metrics = await page.evaluate(() => {
    const rect = selector => { const value = document.querySelector(selector).getBoundingClientRect(); return { x: value.x, y: value.y, width: value.width, height: value.height, right: value.right, bottom: value.bottom }; };
    return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, theme: document.documentElement.dataset.adminTheme,
      colorScheme: getComputedStyle(document.documentElement).colorScheme, app: rect('#st-app'), composer: rect('#st-composer'), input: rect('#st-input'), timeline: rect('#st-timeline') };
  });
  assert.equal(metrics.theme, theme, stage + ': appearance is retained.'); assert.ok(metrics.colorScheme.includes(theme));
  assert.ok(Math.max(metrics.documentWidth, metrics.bodyWidth) <= metrics.width + 1, stage + ': page must not overflow horizontally.');
  for (const name of ['app', 'composer', 'input', 'timeline']) { const r = metrics[name]; assert.ok(r.width > 0 && r.height > 0 && r.x >= -1 && r.right <= metrics.width + 1, stage + ': ' + name + ' must fit.'); }
  assert.ok(metrics.composer.y >= 0 && metrics.composer.bottom <= metrics.height + 1, stage + ': composer must remain onscreen.');
  return metrics;
}
async function capture(page, name) {
  const filename = name + '.png'; await page.screenshot({ path: path.join(output, filename), fullPage: false });
  if (process.env.PURE_UI_INLINE_IMAGES === '1') { const preview = await page.screenshot({ type: 'jpeg', quality: 72 }); console.log('PURE_UI_IMAGE:' + engine + '-' + name + ':' + preview.toString('base64')); }
  return filename;
}

function observeStreamReads() {
  const fetch = window.fetch; window.__studioWire = [];
  window.fetch = async function (...args) {
    const response = await fetch.apply(this, args), url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
    if (url.searchParams.get('studio') !== 'run_start' || !response.body) return response;
    const entry = { headers_at: performance.now(), content_type: response.headers.get('content-type'), reads: [] }; window.__studioWire.push(entry);
    const body = response.body, getReader = body.getReader.bind(body), decoder = new TextDecoder(); let tail = '';
    body.getReader = function (...options) {
      const reader = getReader(...options), read = reader.read.bind(reader);
      reader.read = function (...input) {
        const observation = { requested_at: performance.now() }; entry.reads.push(observation);
        const pending = read(...input);
        // Observe the same promise and original byte view. Do not replace,
        // clone, tee, buffer, or inject data into the application's stream.
        void pending.then(chunk => { observation.received_at = performance.now(); observation.bytes = chunk.value?.byteLength || 0; observation.done = chunk.done;
          tail += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
          const frames = tail.split(/\r?\n\r?\n/); tail = frames.pop(); observation.seq = frames.map(frame => Number(/^id: (\d+)/m.exec(frame)?.[1])).filter(Number.isFinite);
        }, error => { observation.error = error?.name || String(error); }).catch(error => { observation.observer_error = error?.message || String(error); });
        return pending;
      }; return reader;
    }; return response;
  };
}
async function checkChatActions(page, spec, screenshots) {
  const active = page.locator('.st-chat-entry:has([aria-current="true"])');
  const other = page.locator('.st-chat-entry:has([data-thread-id="' + id(900) + '"])');
  const row = other.locator('.st-thread-row'), more = other.locator('.st-chat-more');
  const visibleActions = entry => entry.locator('.st-chat-pin,.st-chat-more').evaluateAll(buttons => Promise.all(buttons.map(async button => {
    await Promise.allSettled(button.getAnimations().map(animation => animation.finished));
    const style = getComputedStyle(button);
    return style.opacity === '1' && style.pointerEvents !== 'none' && button.getClientRects().length > 0;
  })));
  await page.locator('#st-history').evaluate(drawer => Promise.allSettled(drawer.getAnimations().map(animation => animation.finished)));
  const search = await page.locator('#st-search-toggle').boundingBox();
  const close = await page.locator(spec.mobile ? '#st-history-close' : '#st-rail-toggle').boundingBox();
  assert.ok(search.x + search.width <= close.x || close.x + close.width <= search.x ||
    search.y + search.height <= close.y || close.y + close.height <= search.y, 'Search and collapse must not overlap.');
  assert.deepEqual(await visibleActions(active), [true, true], 'Active chat actions must be visible.');
  if (!spec.mobile) {
    assert.deepEqual(await visibleActions(other), [false, false], 'Hide inactive controls until hover or focus.');
    await row.hover();
    assert.deepEqual(await visibleActions(other), [true, true], 'Hover must reveal both actions.');
    await page.locator('#st-input').hover();
    await row.focus();
    assert.deepEqual(await visibleActions(other), [true, true], 'Keyboard focus must reveal both actions.');
  } else assert.deepEqual(await visibleActions(other), [true, true], 'Touch controls must be accessible without hover.');
  const pin = await other.locator('.st-chat-pin').boundingBox(), options = await more.boundingBox();
  assert.ok(pin.width >= (spec.mobile ? 44 : 32) && options.width >= (spec.mobile ? 44 : 32));
  assert.ok(Math.abs(pin.x + pin.width - options.x) < 1 && Math.abs(pin.y - options.y) < 1, 'Place Pin immediately beside Options.');
  if (spec.mobile) await more.tap();
  else await more.press('Enter');
  const menu = page.locator('.st-chat-menu[role="menu"]');
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Pin', 'Rename', 'Move to project', 'Archive', 'Delete']);
  screenshots.push(await capture(page, spec.name + '-chat-options'));
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await more.evaluate(button => button === document.activeElement), 'Escape must restore the menu trigger.');
}
async function scenario(browser, spec, manifest, baselineBundle = null) {
  const host = await serve(baselineBundle), errors = [], blocked = [], failedRequests = [], terminalAborts = [], diagnosticAborts = [], screenshots = [];
  if (!spec.baseline) host.api.threads.push({ id: id(900), title: 'Earlier conversation', model: 'test/free', version: 1, messages: [] });
  const context = await browser.newContext({ viewport: spec.viewport, colorScheme: spec.theme, deviceScaleFactor: 1, hasTouch: spec.mobile, isMobile: spec.mobile, serviceWorkers: 'block', ignoreHTTPSErrors: useHTTP2 });
  const result = { name: spec.name, viewport: spec.viewport, theme: spec.theme, screenshots }; let page;
  try {
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    // No route() calls: Playwright enables WebKit interception globally even
    // when a route predicate excludes loopback. The fixture's CSP blocks
    // external resources/connections; an unexpected request also fails closed.
    context.on('request', request => { if (new URL(request.url()).origin !== host.origin) { blocked.push(request.url()); void context.close().catch(() => {}); } });
    await context.addInitScript(theme => {
      localStorage.setItem('pure-admin-theme', theme);
      // Simulate an offline Mac without letting auto-discovery contact a real server.
      const fetchFixture = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.hostname === '127.0.0.1' && ['11435','11436'].includes(url.port))
          return Promise.reject(new TypeError('Synthetic offline Mac'));
        return fetchFixture(input, init);
      };
    }, spec.theme);
    await context.addInitScript(observeStreamReads);
    // The held HTTP/1 stream includes the live service's 10-second heartbeat.
    // Leave time for that real transport boundary; first text retains its
    // independent, stricter 2-second assertion below.
    page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push({ type: 'page', message: error.message }));
    page.on('console', message => { if (message.type() === 'error') errors.push({ type: 'console', message: message.text() }); });
    page.on('requestfailed', request => { const expected = terminalStreamAbort(request, host.api, host.origin), error = request.failure()?.errorText || '';
      if (expected) terminalAborts.push(expected);
      else if (new URL(request.url()).pathname === '/__studio_smoke__/stream' && /abort|cancel/i.test(error)) diagnosticAborts.push({ url: request.url(), error });
      else failedRequests.push({ url: request.url(), error }); });
    const begun = clock(); await page.goto(host.origin + '/admin-studio.html', { waitUntil: 'load' });
    await page.waitForFunction(() => window.PureAdminAuth?.authenticated && !document.getElementById('st-app').hidden && document.getElementById('st-login').hidden && document.getElementById('st-connection').hidden && !document.getElementById('st-input').disabled);
    result.ready_ms = round(clock() - begun); await page.evaluate(() => document.fonts.ready);
    result.initial_requests = counts(host.api.calls); assert.equal(result.initial_requests.session, 1, 'Cold startup must coalesce initial session requests.');
    result.initial_geometry = await geometry(page, spec.theme, 'initial'); screenshots.push(await capture(page, spec.name + '-initial'));
    assert.equal(await page.locator('#st-mode').count(), 0); await page.locator('#st-input').fill('Review the synthetic fixture and summarize every result.');
    const submitted = clock(); await page.locator('#st-send').click(); await until(() => host.api.runs.length === 1, 'first synthetic run');
    const run = host.api.runs[0]; assert.equal(run.mode, 'work');
    // Stop is already visible during submission. Wait for the actual run
    // receipt before asserting its enabled state or injecting later events.
    await page.waitForFunction(runId => document.getElementById('st-run').dataset.runId === runId && !document.getElementById('st-stop').hidden && !document.getElementById('st-stop').disabled, run.id);
    result.submit_to_stop_visible_ms = round(clock() - submitted); assert.equal(await page.locator('#st-stop').isEnabled(), true);
    const progress = 'Reviewing the synthetic results and checking their totals.';
    emit(run, 'progress', { phase: 'model', message: progress, elapsed_ms: 0 });
    if (spec.baseline) {
      await page.locator('#st-run .st-progress-updates').filter({ hasText: progress }).waitFor({ state: 'visible' });
      result.status = 'passed'; result.progress_delivered = true; return result;
    }
    emit(run, 'tool_started', { step_id: id(98), name: 'list_orders', activity: 'read_records', app: 'supabase' });
    const activity = page.locator('#st-run .st-activity-toggle');
    await activity.locator('img[src*="supabase.svg"]').waitFor({ state: 'visible' });
    assert.equal(await activity.textContent(), 'Checking orders in Supabase');
    screenshots.push(await capture(page, spec.name + '-active-tool'));
    const progressLog = page.locator('#st-run .st-progress-updates');
    assert.equal(await progressLog.isVisible(), false, 'Only the current action is visible by default.');
    await activity.click(); await progressLog.waitFor({ state: 'visible' });
    assert.match(await progressLog.textContent(), /Checking orders in Supabase/);
    await activity.click(); await progressLog.waitFor({ state: 'hidden' });
    emit(run, 'tool_result', { step_id: id(98), name: 'list_orders', activity: 'read_records', app: 'supabase', content: JSON.stringify({ orders: [{ id: 'synthetic-order' }], pagination: { total: 1 } }) });
    emit(run, 'progress', { phase: 'model', message: progress, elapsed_ms: 0 });
    const commentary = 'The synthetic order was retrieved. I can now check its quantities and total.';
    const thread = host.api.threads.find(item => item.id === run.thread_id);
    thread.messages.push({ role: 'assistant', content: commentary, request_id: run.request_id, status: 'completed' }); thread.version++;
    emit(run, 'assistant_commentary', { key: 'model:0', text: commentary });
    await page.locator('#st-messages .is-assistant .st-message-content').filter({ hasText: commentary }).waitFor({ state: 'visible' });
    await activity.filter({ hasText: /^Thinking$/ }).waitFor({ state: 'visible' });
    assert.equal(await page.locator('#st-run').textContent().then(text => text.includes(progress)), false, 'Generic model-phase prose is not a public progress update.');
    assert.equal(await page.locator('#st-run').textContent().then(text => text.includes(commentary)), false, 'Public commentary belongs in the conversation.');
    result.verified_activity_and_conversation_commentary = true; screenshots.push(await capture(page, spec.name + '-progress'));
    const prefix = 'The first streamed fragment is visible.';
    await page.evaluate(prefix => {
      const probe = window.__studioSmoke = { firstDOM: null, firstFrame: null, batches: 0, longTasks: [] };
      const observer = new MutationObserver(() => { probe.batches++; const article = [...document.querySelectorAll('#st-messages .is-assistant:not([hidden]) .st-message-content')].find(element => element.textContent.includes(prefix));
        if (probe.firstDOM !== null || !article?.textContent.includes(prefix) || !article.getClientRects().length) return;
        probe.firstDOM = performance.timeOrigin + performance.now(); requestAnimationFrame(() => { probe.firstFrame = performance.timeOrigin + performance.now(); });
      }); observer.observe(document.getElementById('st-messages'), { childList: true, subtree: true, characterData: true }); probe.disconnect = () => observer.disconnect();
      if (typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes.includes('longtask')) { const tasks = new PerformanceObserver(list => { for (const entry of list.getEntries()) probe.longTasks.push({ start_ms: entry.startTime, duration_ms: entry.duration }); }); tasks.observe({ type: 'longtask' }); const disconnect = probe.disconnect; probe.disconnect = () => { disconnect(); tasks.disconnect(); }; }
    }, prefix);
    const firstEmitted = clock(); host.api.delta(run, prefix);
    await page.waitForFunction(() => window.__studioSmoke.firstFrame !== null, null, { timeout: 2000 });
    const first = await page.evaluate(() => ({ dom: window.__studioSmoke.firstDOM, frame: window.__studioSmoke.firstFrame }));
    assert.equal(run.status, 'running'); assert.ok(run.emit, 'First text must appear while SSE remains open.');
    result.first_text_from_server_emit_ms = round(first.dom - firstEmitted); result.first_frame_from_server_emit_ms = round(first.frame - firstEmitted); result.first_text_before_completion = true;
    await activity.filter({ hasText: /^Writing$/ }).waitFor({ state: 'visible' });
    screenshots.push(await capture(page, spec.name + '-first-text'));
    const instruction = 'Keep all quantities unchanged in this synthetic review.';
    await page.locator('#st-input').fill(instruction); assert.equal(await page.locator('#st-send').isEnabled(), true, 'Ordinary composer must accept steering.');
    await page.locator('#st-input').press('Enter'); await until(() => host.api.calls.some(call => call.action === 'run_steer'), 'steering receipt');
    await page.waitForFunction(() => !document.getElementById('st-input').value);
    assert.equal(host.api.runs.length, 1); assert.equal(host.api.calls.find(call => call.action === 'run_steer').body.run_id, run.id); assert.equal(await page.locator('#st-stop').isVisible(), true); result.steering_received_on_same_run = true;
    const steeringBubble = page.locator('#st-messages .is-user .st-message-content').filter({ hasText: instruction });
    await steeringBubble.waitFor({ state: 'visible' }); assert.equal(await steeringBubble.count(), 1, 'The follow-up must be one normal user message.');
    assert.equal(await page.locator('#st-notice').isVisible(), false, 'Steering must not leave a success banner.');
    assert.equal(await page.locator('#st-run').textContent().then(text => text.includes(instruction) || /Instruction received|Instruction applied/.test(text)), false, 'Steering prose must not be duplicated in activity.');
    result.steering_in_conversation = true; screenshots.push(await capture(page, spec.name + '-steering'));
    const paragraphs = Array.from({ length: 28 }, (_, i) => 'Result ' + String(i + 1).padStart(2, '0') + ': the synthetic record retains its quantities, status and reference. This is isolated test data with no business effect.');
    const tail = '\n\n## Synthetic review\n\n' + paragraphs.join('\n\n') + '\n\n**All synthetic details are present.**\n\nCompleted fixture response.';
    const fragments = tail.match(/[\s\S]{1,31}/g), burst = clock(); for (const fragment of fragments) host.api.delta(run, fragment);
    // Finish immediately after the burst, exercising the final pending paint.
    run.created_at = new Date(submitted).toISOString(); run.finished_at = new Date(clock()).toISOString();
    host.api.finish(run); await page.locator('#st-stop').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => [...document.querySelectorAll('#st-messages .is-assistant .st-message-content')].some(element => element.textContent.endsWith('Completed fixture response.')));
    result.burst_to_complete_ms = round(clock() - burst);
    await activity.filter({ hasText: /^Worked for \d+[ms]/ }).waitFor({ state: 'visible' });
    const reply = page.locator('#st-messages .is-assistant .st-message-content').filter({ hasText: prefix });
    assert.deepEqual(await reply.locator('p').allTextContents(), [prefix, ...paragraphs, 'All synthetic details are present.', 'Completed fixture response.'], 'All streamed paragraphs must remain in order.');
    assert.equal(await reply.locator('h3').textContent(), 'Synthetic review'); assert.equal(await reply.locator('strong').textContent(), 'All synthetic details are present.');
    assert.equal(thread.messages.filter(item => item.role === 'assistant').length, 2);
    assert.equal(await page.locator('#st-messages .is-assistant .st-message-content').filter({ hasText: commentary }).count(), 1, 'Reconciliation must preserve commentary once.');
    assert.equal(await steeringBubble.count(), 1, 'Reconciliation must preserve the follow-up once.');
    const probe = await page.evaluate(() => { const probe = window.__studioSmoke; probe.disconnect(); return { batches: probe.batches, longTasks: probe.longTasks }; });
    result.stream = { characters: run.output_text.length, text_events: fragments.length + 1, mutation_batches: probe.batches, long_tasks: probe.longTasks.map(item => ({ start_ms: round(item.start_ms), duration_ms: round(item.duration_ms) })) };
    result.completed_geometry = await geometry(page, spec.theme, 'completed'); screenshots.push(await capture(page, spec.name + '-complete'));
    // Exercise the composer's width cache through real sidebar layout changes.
    if (!spec.mobile) { await page.locator('#st-input').fill('A retained draft whose wrapping must respond to the conversations sidebar changing the available width. '.repeat(3));
      assert.ok(await page.locator('#st-app').evaluate(el => el.classList.contains('st-history-pinned')));
      await page.locator('#st-rail-toggle').click(); await page.waitForFunction(() => !document.getElementById('st-app').classList.contains('st-history-pinned'));
      await page.locator('#st-rail-toggle').click(); await page.waitForFunction(() => document.getElementById('st-app').classList.contains('st-history-pinned'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      result.sidebar_geometry = await geometry(page, spec.theme, 'sidebar resize'); screenshots.push(await capture(page, spec.name + '-sidebar'));
      await checkChatActions(page, spec, screenshots);
      await page.locator('#st-rail-toggle').click(); await page.waitForFunction(() => !document.getElementById('st-app').classList.contains('st-history-pinned'));
    } else {
      await page.locator('#st-history-open').tap();
      await checkChatActions(page, spec, screenshots);
      await page.locator('#st-history-close').tap();
    }
    result.sidebar_actions_verified = true;
    await page.locator('#st-input').fill('Start another isolated review so Stop can be checked.'); await page.locator('#st-send').click(); await until(() => host.api.runs.length === 2, 'cancellable run');
    const cancelled = host.api.runs[1], partial = 'Keep this partial synthetic response after stopping.';
    await page.waitForFunction(runId => document.getElementById('st-run').dataset.runId === runId && !document.getElementById('st-stop').disabled, cancelled.id);
    host.api.delta(cancelled, partial);
    await page.locator('#st-messages .is-assistant .st-message-content').filter({ hasText: partial }).waitFor({ state: 'visible' });
    const stopped = clock(); await page.locator('#st-stop').click(); await page.locator('#st-stop').waitFor({ state: 'hidden' });
    await page.locator('#st-messages .st-message-note').filter({ hasText: 'Response stopped' }).waitFor({ state: 'visible' });
    result.stop_to_terminal_ui_ms = round(clock() - stopped);
    assert.equal(cancelled.status, 'cancelled'); assert.equal(host.api.calls.filter(call => call.action === 'run_cancel').length, 1); assert.equal(host.api.calls.filter(call => call.action === 'run_start').length, 2); assert.equal(host.api.calls.filter(call => call.action === 'run_continue').length, 0);
    assert.equal(await page.locator('#st-messages .is-assistant .st-message-content').last().textContent(), partial); assert.equal(await page.locator('#st-input').isEnabled(), true); result.stop_preserved_partial_response = true;
    result.stopped_geometry = await geometry(page, spec.theme, 'stopped'); screenshots.push(await capture(page, spec.name + '-stopped'));
    result.requests = counts(host.api.calls);
    result.assets = host.requests.filter(item => !item.path.startsWith('/api/')).map(item => ({ path: item.path, status: item.status, bytes: item.bytes, duration_ms: round(item.finished_at - item.started_at) }));
    for (const asset of Object.values(manifest.assets)) assert.equal(result.assets.filter(item => item.path === '/' + asset.file).length, 1, 'Bundle must load once.');
    assert.deepEqual(blocked, []); assert.deepEqual(errors, [], 'No browser console/page errors.'); assert.deepEqual(failedRequests, [], 'No unexpected request failures.'); assert.deepEqual(host.failures, [], 'No fixture failures.'); result.status = 'passed';
  } catch (error) { result.status = 'failed'; result.error = error.stack; if (page) { try { screenshots.push(await capture(page, spec.name + '-failure')); result.failure_ui = await page.evaluate(() => ({ visibility: document.visibilityState, activity: document.getElementById('st-run').textContent, run_id: document.getElementById('st-run').dataset.runId, stop_disabled: document.getElementById('st-stop').disabled }));
        // Separate bare reader after the product gate already failed. This
        // never feeds Studio, repairs the failed run, or changes its outcome.
        result.direct_stream_probe = await page.evaluate(async () => {
          const controller = new AbortController(), start = performance.now(), received = []; let text = '', error = null;
          const timeout = setTimeout(() => controller.abort(), 1500);
          try { const response = await fetch('/__studio_smoke__/stream', { signal: controller.signal }), reader = response.body.getReader(), decoder = new TextDecoder();
            while (true) { const chunk = await reader.read(); if (chunk.done) break; text += decoder.decode(chunk.value, { stream: true }); received.push({ elapsed_ms: performance.now() - start, bytes: chunk.value.length, seq: [...text.matchAll(/"seq":(\d+)/g)].map(match => Number(match[1])) }); if (text.includes('"seq":3')) break; }
          } catch (caught) { error = caught.name + ': ' + caught.message; } finally { clearTimeout(timeout); controller.abort(); }
          return { received, complete: text.includes('"seq":3'), error };
        });
      } catch {} } }
  finally { result.errors = errors; result.blocked_requests = blocked; result.failed_requests = failedRequests; result.terminal_stream_aborts = terminalAborts; result.diagnostic_stream_aborts = diagnosticAborts; result.fixture_failures = host.failures;
    result.run_receipts = host.api.runs.map(run => ({ id: run.id, status: run.status, events: run.events.map(event => ({ seq: event.seq, type: event.type })) }));
    result.stream_transport = host.requests.filter(item => item.stream_frames).map(item => ({ path: item.path, status: item.status, frames: item.stream_frames }));
    result.negotiated_protocols = [...new Set(host.requests.map(item => item.http_version + (item.alpn ? '/' + item.alpn : '')))];
    if (page) { try { result.browser_reads = await page.evaluate(() => window.__studioWire || []); } catch {} }
    try { result.trace = spec.name + '-trace.zip'; await context.tracing.stop({ path: path.join(output, result.trace) }); } catch (error) { result.trace_error = error.message; }
    await fs.writeFile(path.join(output, spec.name + '.json'), JSON.stringify(result, null, 2) + '\n'); await context.close(); await host.close(); }
  return result;
}

async function selfCheck() {
  const manifest = await checkAssets(), host = await serve();
  let session;
  const fetchLocal = async (url, options = {}) => {
    if (!useHTTP2) return fetch(url, options);
    if (!session) { session = http2.connect(host.origin, { rejectUnauthorized: false }); await once(session, 'connect'); assert.equal(session.alpnProtocol, 'h2'); }
    const parsed = new URL(url); assert.equal(parsed.origin, host.origin);
    const stream = session.request({ ':path': parsed.pathname + parsed.search, ':method': options.method || 'GET', ...(options.headers || {}) }); stream.end(options.body);
    const [headers] = await once(stream, 'response');
    return new Response(Readable.toWeb(stream), { status: headers[':status'], headers: Object.fromEntries(Object.entries(headers).filter(([key]) => !key.startsWith(':'))) });
  };
  const post = (action, value) => fetchLocal(host.origin + '/api/customer-config?studio=' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-pure-admin-csrf': 'fixture' }, body: JSON.stringify(value) });
  try {
    const page = await fetchLocal(host.origin + '/admin-studio.html'); assert.equal(page.status, 200); assert.equal(page.headers.get('content-security-policy'), isolationPolicy); assert.match(await page.text(), /admin-studio-core\.[a-f0-9]{16}\.js/);
    const auth = await fetchLocal(host.origin + '/api/customer-config?admin_auth=session'); assert.equal((await auth.json()).authenticated, true);
    const saved = await (await post('thread_save', { title: 'Synthetic transport check', messages: [] })).json();
    const response = await post('run_start', { thread_id: saved.thread.id, thread_version: saved.thread.version, request_id: id(80), message: { text: 'Synthetic transport check' }, mode: 'work', routing: { mode: 'auto_free' } });
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'private, no-store, no-transform'); assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const reader = response.body.getReader(), decoder = new TextDecoder(); let received = '';
    const readThrough = async pattern => { let timer; try { await Promise.race([
      (async () => { while (!pattern.test(received)) { const chunk = await reader.read(); assert.equal(chunk.done, false); received += decoder.decode(chunk.value, { stream: true }); } })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timed out reading the self-check SSE frame.')), 2000); })
    ]); } finally { clearTimeout(timer); } };
    await readThrough(/event: run_started\ndata: [^\n]+\n\n/);
    const run = host.api.runs[0]; host.api.delta(run, 'The first fragment arrives before completion.'); await readThrough(/event: text_delta\ndata: [^\n]+\n\n/); assert.equal(run.status, 'running');
    const failed = { url: () => host.origin + '/api/customer-config?studio=run_start', method: () => 'POST', failure: () => ({ errorText: 'net::ERR_ABORTED' }), postDataJSON: () => ({ request_id: run.request_id, thread_id: run.thread_id }) };
    assert.equal(terminalStreamAbort(failed, host.api, host.origin), null, 'An active stream abort must fail the gate.');
    const receipt = await (await post('run_steer', { run_id: run.id, request_id: id(81), text: 'Retain the quantities.' })).json(); assert.equal(receipt.received, true);
    await (await post('run_cancel', { run_id: run.id, request_id: id(82) })).json(); while (!(await reader.read()).done) {} reader.releaseLock();
    assert.equal(run.status, 'cancelled'); assert.equal(host.api.runs.length, 1); assert.deepEqual(host.failures, []);
    assert.equal(terminalStreamAbort(failed, host.api, host.origin).run_id, run.id);
    assert.equal(terminalStreamAbort({ ...failed, postDataJSON: () => ({ request_id: id(999), thread_id: run.thread_id }) }, host.api, host.origin), null);
    assert.equal(terminalStreamAbort({ ...failed, failure: () => ({ errorText: 'net::ERR_CONNECTION_RESET' }) }, host.api, host.origin), null);
    assert.equal(host.requests.every(request => useHTTP2 ? request.http_version === '2.0' && request.alpn === 'h2' : request.http_version === '1.1'), true);
    console.log('Studio smoke self-check passed (' + (useHTTP2 ? 'HTTPS/HTTP2' : 'HTTP1') + '): bundle hashes, local SSE, first fragment before completion, steering and cancellation. Browser rendering was not exercised.'); return manifest;
  } finally { session?.close(); await host.close(); }
}
async function main() {
  assert.ok(['chromium', 'webkit'].includes(engine), 'PURE_UI_BROWSER must be chromium or webkit.');
  if (process.argv.includes('--check')) { await selfCheck(); return; }
  const manifest = await checkAssets(); await fs.mkdir(output, { recursive: true });
  const browser = await require('playwright')[engine].launch({ headless: true, ...(engine === 'chromium' && process.env.PURE_CHROME_PATH ? { executablePath: process.env.PURE_CHROME_PATH } : {}) });
  const report = { engine, browser_version: browser.version(), transport: useHTTP2 ? 'https-h2' : 'http1', synthetic: true, built_assets: manifest.assets, limitations: ['Loopback timings exclude real networks, models, databases and devices.', 'Steering verifies instruction receipt, not model application.', 'First frame means the first animation callback after DOM text appears, not hardware display latency.'], cases: [] };
  const specs = [{ name: 'mobile-dark', viewport: { width: 390, height: 844 }, mobile: true, theme: 'dark' }, { name: 'desktop-light', viewport: { width: 1440, height: 1000 }, mobile: false, theme: 'light' }];
  try {
    for (const spec of specs) report.cases.push(await scenario(browser, spec, manifest));
    if (report.cases.some(item => item.status !== 'passed')) {
      const baselineSHA = '31acb83b4ee897c0bfd0ca9f509e9d87ec22e098';
      report.baseline_diagnostic = { commit: baselineSHA, scope: 'Original eight Studio JS modules only; same current CSS/auth and synthetic transport. Tests initial progress delivery only.', cases: [] };
      try {
        const bundle = manifest.assets.js.sources.map(file => execFileSync('git', ['show', baselineSHA + ':' + file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).join('\n;\n');
        for (const spec of specs) report.baseline_diagnostic.cases.push(await scenario(browser, { ...spec, name: 'baseline-' + spec.name, baseline: true }, manifest, bundle));
      } catch (error) { report.baseline_diagnostic.error = error.message; }
    }
  }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n'); }
  console.log('PURE_STUDIO_PERF_RESULT:' + JSON.stringify(report)); if (report.cases.some(item => item.status !== 'passed')) process.exitCode = 1;
}
if (require.main === module) main().catch(error => { console.error(error.stack); process.exitCode = 1; });
module.exports = { checkAssets, serve, selfCheck, geometry, terminalStreamAbort, observeStreamReads };
