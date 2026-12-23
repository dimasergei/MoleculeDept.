'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto'), { EventEmitter } = require('node:events'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const cloud = require('../lib/studio-cloud-browser'), cf = require('../lib/studio-cloudflare-browser'), vault = require('../lib/studio-crypto');
const { createStudioFiles } = require('../lib/studio-files');
const ACCOUNT = '1234567890abcdef1234567890abcdef';
const ENV = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_BROWSER_API_TOKEN: 'synthetic-private-cloudflare-token', STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 21).toString('base64url') };
let f;
test.before(async () => { f = await fixture(); });
test.beforeEach(async () => { await f.reset(); });
test.after(async () => { await f?.pg.close(); });

// Actual encrypted PostgreSQL records and actual DOM observations. Only the
// remote HTTP/WebSocket boundary is synthetic; no app receipt is manufactured.
async function browser(t, { startFailure, connectionUrl, settings = {}, upload = false, uploadResponseLost = false } = {}) {
  const env = { ...ENV, ...settings }, sessionId = randomUUID(), base = 'https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + '/browser-run/devtools/browser';
  const thread = await f.thread(), { run } = await f.store.startRun({ threadId: thread.id, expectedThreadVersion: thread.version, requestId: randomUUID(), text: 'Inspect the synthetic public website.', routing: { mode: 'auto_free' } });
  const dom = new JSDOM(upload ? '<form><label for="attachment">Attachment</label><input id="attachment" type="file" accept=".csv"><button type="button">Send message</button></form>' : '<h1>Account</h1><input type="password" aria-label="Password"><button type="button">Send message</button>', { url: 'https://public.example.com/', runScripts: 'outside-only' }), w = dom.window;
  t.after(() => dom.window.close());
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 });
  w.HTMLElement.prototype.scrollIntoView = function () { w.__hit = this; };
  w.document.elementFromPoint = () => w.__hit || w.document.querySelector('button');
  const events = [];
  if (upload) {
    // The separate Chromium CI gate verifies native FileList assignment. This
    // fixture exercises the actual private file store, CDP expressions and ledger.
    const selected = new WeakMap();
    Object.defineProperty(w.HTMLInputElement.prototype, 'files', { configurable: true, get() { return selected.get(this) || []; }, set(value) { selected.set(this, value); } });
    w.DataTransfer = class { constructor() { this.files = []; this.items = { add: file => this.files.push(file) }; } };
    for (const type of ['input', 'change']) w.document.querySelector('form').addEventListener(type, event => events.push(event.type));
  }
  const requests = [], commands = [], connects = []; let clock = Date.now();
  const deps = { env, actor: f.actor, store: f.store, db: f.db, now: () => clock, lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async (url, options) => {
      requests.push({ url, options }); const parsed = new URL(url); let value;
      if (parsed.origin === 'https://storage.example.test') {
        assert.equal(upload, true); assert.equal(options.headers?.Authorization, undefined); assert.equal(options.maxBytes, cloud.MAX_UPLOAD);
        assert.match(parsed.pathname, /^\/private\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/); assert.equal(parsed.search, '?expires=60');
        const key = parsed.pathname.slice('/private/'.length); assert.ok(f.state.signed.some(row => row.key === key)); assert.ok(f.state.objects.has(key));
        return { status: 200, body: Buffer.from(f.state.objects.get(key)) };
      }
      assert.equal(parsed.origin, 'https://api.cloudflare.com', 'Cloudflare never falls back to a paid provider');
      assert.equal(options.headers.Authorization, 'Bearer ' + env.CLOUDFLARE_BROWSER_API_TOKEN);
      assert.equal(options.headers['X-BB-API-Key'], undefined);
      if (url.startsWith(base + '?') && options.method === 'POST') {
        if (['lost', 'server'].includes(startFailure)) clock += 15000;
        if (startFailure === 'lost') throw new Error('Response lost with private diagnostic ' + env.CLOUDFLARE_BROWSER_API_TOKEN);
        if (startFailure === 'server') return { status: 500, text: 'Internal failure after allocation', body: Buffer.alloc(0) };
        if (startFailure === 'daily') return { status: 429, text: 'Browser time limit exceeded for today', body: Buffer.alloc(0) };
        if (startFailure === 'capacity') return { status: 429, text: 'Too many requests', body: Buffer.alloc(0) };
        value = { sessionId, webSocketDebuggerUrl: connectionUrl || base.replace('https:', 'wss:') + '/' + sessionId };
      } else if (url === base + '/' + sessionId + '/json/list' && options.method === 'GET') value = [{ id: 'page', type: 'page', url: w.location.href, webSocketDebuggerUrl: 'wss://live.browser.run/private?jwt=must-not-leak' }];
      else if (url === base + '/' + sessionId && options.method === 'DELETE') value = { status: 'closing' };
      else throw new Error('Unexpected Cloudflare contract route');
      return { status: 200, text: JSON.stringify(value), body: Buffer.from(JSON.stringify(value)) };
    },
    connect: async (url, _deps, _signal, identity) => {
      connects.push({ url, identity });
      return { on() {}, close() {}, async send(method, params = {}) {
        commands.push({ method, params });
        if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', targetId: 'page', url: w.location.href }] };
        if (method === 'Target.attachToTarget') return { sessionId: 'attached' };
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame' } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
        if (method === 'Runtime.evaluate') { let result = vm.runInContext(params.expression, dom.getInternalVMContext()); if (params.awaitPromise) result = await result; if (uploadResponseLost && params.expression.includes('"commit":true')) throw new Error('Connection ended after private file selection'); return { result: params.returnByValue ? { value: JSON.parse(JSON.stringify(result)) } : { objectId: 'object' } }; }
        if (method === 'Page.captureScreenshot') return { data: Buffer.from('synthetic-image').toString('base64') };
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') w.__hit?.focus();
        if (method === 'Input.insertText') w.document.activeElement.value = params.text;
        return {};
      } };
    }
  };
  const service = cloud.createCloudBrowser(deps);
  return { env, service, deps, sessionId, thread, run, requests, commands, connects, dom, events, advance: ms => { clock += ms; },
    execute: (operation = 'browser_snapshot', args = {}, extra = {}) => service.execute({ operation, args, thread_id: thread.id, run_id: run.id, idempotency_key: randomUUID(), ...extra }) };
}
async function savedSession(env = ENV) { const row = await f.store.recordGet({ namespace: 'job', key: 'cloud-browser:active' }); return { row, value: vault.open(row.value.secret, 'cloud-browser:' + f.owner + ':' + row.key, env) }; }

test('Cloudflare is the default; Browserbase credentials alone never enable a paid provider', () => {
  const bb = { BROWSERBASE_API_KEY: 'synthetic-browserbase-key', BROWSERBASE_PROJECT_ID: randomUUID(), STUDIO_ENCRYPTION_KEY: ENV.STUDIO_ENCRYPTION_KEY };
  assert.equal(cloud.configured(bb), false); assert.equal(cloud.descriptor(bb).provider, 'Cloudflare Browser Run');
  assert.equal(cloud.configured({ ...bb, STUDIO_CLOUD_BROWSER_PROVIDER: 'browserbase' }), true);
  assert.equal(cloud.configured(ENV), true); assert.equal(cloud.configured({ ...ENV, STUDIO_CLOUD_BROWSER_PROVIDER: 'unknown' }), false);
  assert.equal(cloud.configured({ ...ENV, CLOUDFLARE_ACCOUNT_ID: 'not-an-account' }), false);
  assert.equal(cloud.configured({ ...ENV, CLOUDFLARE_BROWSER_API_TOKEN: 'bad\nheader' }), false);
  const descriptor = cloud.descriptor(ENV); assert.equal(descriptor.file_transfer, true); assert.equal(descriptor.file_upload, true); assert.equal(descriptor.file_download, false); assert.equal(descriptor.persistent_profile, false); assert.equal(descriptor.max_session_seconds, 600);
  assert.equal(descriptor.capabilities.includes('browser_upload'), true);
  for (const operation of ['browser_downloads', 'browser_download']) assert.equal(descriptor.capabilities.includes(operation), false);
});

test('Cloudflare creates a bounded session, binds account identity, and never persists its token or target bearer URL', async t => {
  const b = await browser(t, { settings: { STUDIO_CLOUD_BROWSER_TIMEOUT_SECONDS: '21600' } }), result = await b.execute();
  const create = b.requests.find(row => row.options.method === 'POST'), url = new URL(create.url);
  assert.equal(url.searchParams.get('keep_alive'), '600000'); assert.equal(url.searchParams.get('recording'), 'false');
  const saved = await savedSession(); assert.equal(saved.value.provider, 'cloudflare'); assert.equal(saved.value.provider_account, ACCOUNT);
  assert.equal(Date.parse(saved.value.expires_at) - Date.parse(saved.value.created_at), 600000);
  assert.deepEqual(b.connects[0].identity, { provider: 'cloudflare', sessionId: b.sessionId });
  assert.deepEqual(b.commands.find(row => row.method === 'Browser.setDownloadBehavior').params, { behavior: 'deny' });
  assert.deepEqual(b.commands.find(row => row.method === 'Emulation.setDeviceMetricsOverride').params, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  assert.equal((await b.service.status({ thread_id: b.thread.id })).session.provider, 'Cloudflare Browser Run');
  assert.equal(await f.store.recordGet({ namespace: 'job', key: 'cloud-browser:profile' }), null);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private|must-not-leak|Authorization/);
  for (const row of await f.store.recordList({ namespace: 'job', prefix: 'cloud-browser:', limit: 100 })) if (row.value.secret) assert.doesNotMatch(JSON.stringify(vault.open(row.value.secret, 'cloud-browser:' + f.owner + ':' + row.key, ENV)), /synthetic-private|must-not-leak/);
});

test('Cloudflare retains approval and handback receipts without replaying private input', async t => {
  const b = await browser(t), first = await b.execute(), secure = first.content.controls.find(row => row.type === 'password');
  const handoffKey = randomUUID(), args = { ref: secure.ref, text: 'agent-private-input' };
  await assert.rejects(b.execute('browser_fill', args, { idempotency_key: handoffKey }), { code: 'BROWSER_HANDOFF_REQUIRED' });
  const view = await b.service.frame({ thread_id: b.thread.id }), ref = view.controls.find(row => row.type === 'password').ref;
  await b.service.humanInput({ thread_id: b.thread.id, operation: 'type', args: { ref, text: 'owner-private-password' }, request_id: randomUUID() });
  const resumed = await b.service.resume({ thread_id: b.thread.id }), before = b.commands.filter(row => row.method === 'Input.insertText').length;
  assert.equal((await b.execute('browser_fill', args, { idempotency_key: handoffKey })).content.manual_control_completed, true);
  assert.equal(b.commands.filter(row => row.method === 'Input.insertText').length, before);
  const send = resumed.snapshot.controls.find(row => row.label === 'Send message'), key = randomUUID(), click = { ref: send.ref };
  await assert.rejects(b.execute('browser_click', click, { idempotency_key: key }), { code: 'BROWSER_CONFIRMATION_REQUIRED', effect_not_started: true });
  const result = await b.execute('browser_click', click, { idempotency_key: key, approved: true }), count = b.commands.length;
  assert.deepEqual(await b.execute('browser_click', click, { idempotency_key: key, approved: true }), result); assert.equal(b.commands.length, count);
  for (const row of await f.store.recordList({ namespace: 'job', prefix: 'cloud-browser:', limit: 100 })) if (row.value.secret) assert.doesNotMatch(JSON.stringify(vault.open(row.value.secret, 'cloud-browser:' + f.owner + ':' + row.key, ENV)), /owner-private-password|agent-private-input/);
  await assert.rejects(b.service.frame({ thread_id: (await f.thread()).id }), { code: 'BROWSER_IN_USE' });
});

test('unsupported Cloudflare website downloads fail before a session is allocated', async t => {
  const b = await browser(t);
  for (const [operation, args] of [['browser_downloads', {}], ['browser_download', { download_id: 'download-one' }]]) await assert.rejects(b.execute(operation, args), { code: 'BROWSER_FILES_UNAVAILABLE', effect_not_started: true });
  assert.equal(b.requests.length, 0); assert.equal(b.connects.length, 0);
});

test('Cloudflare uploads an owned file only after approval and keeps bytes out of saved browser records', async t => {
  const b = await browser(t, { upload: true }), bytes = Buffer.from('owner-private-upload-content,42\n');
  const files = createStudioFiles({ db: f.db, store: f.store, ownerHash: f.owner });
  const artifact = await files.createArtifact({ name: 'private-report.csv', mime: 'text/csv', content: bytes, threadId: b.thread.id, runId: b.run.id });
  const first = await b.execute(), input = b.dom.window.document.querySelector('input'), key = randomUUID();
  const args = { ref: first.content.controls.find(row => row.type === 'file').ref, file_id: artifact.file.id };
  await assert.rejects(b.execute('browser_upload', args, { idempotency_key: key }), { code: 'BROWSER_CONFIRMATION_REQUIRED', effect_not_started: true });
  assert.equal(f.state.signed.length, 0); assert.equal(input.files.length, 0); assert.deepEqual(b.events, []);
  const result = await b.execute('browser_upload', args, { idempotency_key: key, approved: true });
  const selected = await new Promise((resolve, reject) => { const reader = new b.dom.window.FileReader(); reader.onload = () => resolve(Buffer.from(reader.result)); reader.onerror = reject; reader.readAsArrayBuffer(input.files[0]); });
  assert.deepEqual(selected, bytes); assert.equal(input.files[0].name, artifact.file.name); assert.deepEqual(b.events, ['input', 'change']);
  assert.equal(f.state.signed.length, 1); assert.notEqual(result.content.snapshot_id, first.content.snapshot_id);
  assert.equal(b.commands.some(row => row.method === 'DOM.setFileInputFiles'), false);
  assert.equal(b.requests.some(row => /browserbase|\/uploads(?:\?|$)/.test(row.url)), false);
  assert.doesNotMatch(JSON.stringify(b.commands), /\/tmp\/\.uploads/);
  for (const row of await f.store.recordList({ namespace: 'job', prefix: 'cloud-browser:', limit: 100 })) if (row.value.secret) {
    const saved = JSON.stringify(vault.open(row.value.secret, 'cloud-browser:' + f.owner + ':' + row.key, ENV));
    assert.equal(saved.includes(bytes.toString()), false); assert.equal(saved.includes(bytes.toString('base64')), false); assert.doesNotMatch(saved, /storage\.example\.test|signedUrl/);
  }
  const commandCount = b.commands.length, requestCount = b.requests.length;
  assert.deepEqual(await b.execute('browser_upload', args, { idempotency_key: key, approved: true }), result);
  assert.equal(b.commands.length, commandCount); assert.equal(b.requests.length, requestCount); assert.deepEqual(b.events, ['input', 'change']);
});

test('an uncertain Cloudflare upload is never replayed', async t => {
  const b = await browser(t, { upload: true, uploadResponseLost: true });
  const file = await createStudioFiles({ db: f.db, store: f.store, ownerHash: f.owner }).createArtifact({ name: 'private-report.csv', mime: 'text/csv', content: 'private,42' });
  const first = await b.execute(), key = randomUUID(), args = { ref: first.content.controls.find(row => row.type === 'file').ref, file_id: file.file.id };
  const result = await b.execute('browser_upload', args, { idempotency_key: key, approved: true });
  assert.equal(result.content.action_status, 'unconfirmed'); assert.match(result.content.notice, /may already have happened/); assert.ok(result.content.controls.some(row => row.type === 'file'));
  assert.deepEqual(b.events, ['input', 'change']); const count = b.commands.length;
  assert.deepEqual(await b.execute('browser_upload', args, { idempotency_key: key, approved: true }), result);
  assert.equal(b.commands.length, count); assert.equal(f.state.signed.length, 1); assert.deepEqual(b.events, ['input', 'change']);
});

test('Cloudflare upload cannot read another owner\'s Studio file', async t => {
  const b = await browser(t, { upload: true });
  const file = await createStudioFiles({ db: f.db, ownerHash: f.other }).createArtifact({ name: 'other-owner.csv', mime: 'text/csv', content: 'other,private' });
  const first = await b.execute(), args = { ref: first.content.controls.find(row => row.type === 'file').ref, file_id: file.file.id };
  await assert.rejects(b.execute('browser_upload', args, { approved: true }), { code: 'NOT_FOUND' });
  assert.equal(f.state.signed.length, 0); assert.equal(b.requests.some(row => row.url.startsWith('https://storage.example.test/')), false); assert.deepEqual(b.events, []);
});

for (const [startFailure, code] of [['daily', 'BROWSER_DAILY_LIMIT'], ['capacity', 'BROWSER_CAPACITY']]) test('Cloudflare ' + startFailure + ' limits stop with no paid fallback', async t => {
  const b = await browser(t, { startFailure, settings: { BROWSERBASE_API_KEY: 'synthetic-paid-provider-key', BROWSERBASE_PROJECT_ID: randomUUID() } });
  await assert.rejects(b.execute(), error => { assert.equal(error.code, code); assert.equal(error.status, 429); assert.match(error.message, /will not switch to a paid browser/); return true; });
  assert.equal(b.requests.length, 1); assert.equal(b.connects.length, 0);
});

test('a short wait that Cloudflare states is honoured once and a longer one is reported', async () => {
  const adapter = require('../lib/studio-cloudflare-browser'), sessionId = randomUUID(), env = { CLOUDFLARE_ACCOUNT_ID: 'c'.repeat(32), CLOUDFLARE_BROWSER_API_TOKEN: 'synthetic-private-token' };
  const attempt = async (replies, signal) => { let calls = 0; const started = Date.now(); const outcome = await adapter.createSession({ env, request: async () => replies[Math.min(calls++, replies.length - 1)] }, { timeoutSeconds: 600, signal }).then(value => ({ value }), error => ({ error })); return { ...outcome, calls, elapsed: Date.now() - started }; };
  const busy = seconds => ({ status: 429, text: 'Too many requests', headers: seconds === undefined ? {} : { 'retry-after': String(seconds) } }), ready = { status: 200, text: JSON.stringify({ sessionId }) };
  const waited = await attempt([busy(1), ready]); assert.equal(waited.value.id, sessionId); assert.equal(waited.calls, 2); assert.ok(waited.elapsed >= 950);
  const still = await attempt([busy(1), busy(1)]); assert.equal(still.error.code, 'BROWSER_CAPACITY'); assert.equal(still.calls, 2);
  for (const reply of [busy(120), busy(), busy('Wed, 23 Dec 2026 10:00:00 GMT')]) { const result = await attempt([reply, ready]); assert.equal(result.error.code, 'BROWSER_CAPACITY'); assert.equal(result.error.effect_not_started, true); assert.equal(result.calls, 1); }
  const daily = await attempt([{ status: 429, text: 'Browser time limit exceeded for today', headers: { 'retry-after': '1' } }, ready]); assert.equal(daily.error.code, 'BROWSER_DAILY_LIMIT'); assert.equal(daily.calls, 1); assert.match(daily.error.message, /resets at [78]:00 PM Toronto time/);
  const controller = new AbortController(); setTimeout(() => controller.abort(), 30); const stopped = await attempt([busy(20), ready], controller.signal); assert.equal(stopped.error.code, 'BROWSER_STOPPED'); assert.equal(stopped.error.effect_not_started, true); assert.equal(stopped.calls, 1); assert.ok(stopped.elapsed < 2000);
});

for (const startFailure of ['lost', 'server']) test('an uncertain Cloudflare ' + startFailure + ' acquisition cannot be erased or allocate a second browser', async t => {
  const b = await browser(t, { startFailure });
  await assert.rejects(b.execute(), error => { assert.equal(error.code, 'BROWSER_PROVIDER_UNCERTAIN'); assert.doesNotMatch(error.message, /synthetic-private/); return true; });
  await assert.rejects(b.execute('browser_close'), { code: 'BROWSER_RELEASE_UNCERTAIN' });
  await assert.rejects(b.execute(), { code: 'BROWSER_START_UNCERTAIN' });
  assert.equal(b.requests.length, 1); const saved = (await savedSession()).value; assert.equal(saved.state, 'uncertain');
  assert.equal(Date.parse(saved.expires_at) - Date.parse(saved.created_at), 615000, 'The quarantine covers a late acquisition during the failed HTTP request');
});

test('a stored legacy Browserbase session is released only with its own provider credential', async t => {
  const b = await browser(t), key = 'cloud-browser:active', legacy = { id: randomUUID(), thread_id: b.thread.id, run_id: b.run.id, provider_id: 'legacy-browser', state: 'active', created_at: new Date().toISOString(), last_active_at: new Date().toISOString(), expires_at: new Date(Date.now() + 900000).toISOString() };
  await f.store.recordPut({ namespace: 'job', key, value: { kind: 'cloud_browser', secret: vault.seal(legacy, 'cloud-browser:' + f.owner + ':' + key, ENV) } });
  const requests = [], env = { ...ENV, BROWSERBASE_API_KEY: 'synthetic-legacy-browserbase-key', BROWSERBASE_PROJECT_ID: randomUUID() };
  const service = cloud.createCloudBrowser({ ...b.deps, env, request: async (url, options) => {
    requests.push({ url, options }); assert.equal(url, 'https://api.browserbase.com/v1/sessions/legacy-browser');
    assert.equal(options.headers['X-BB-API-Key'], env.BROWSERBASE_API_KEY); assert.equal(options.headers.Authorization, undefined);
    assert.equal(JSON.parse(options.body).status, 'REQUEST_RELEASE'); return { status: 200, text: JSON.stringify({ status: 'COMPLETED' }) };
  } });
  await assert.rejects(service.execute({ operation: 'browser_snapshot', args: {}, thread_id: b.thread.id, run_id: b.run.id, idempotency_key: randomUUID() }), { code: 'BROWSER_PROVIDER_CHANGED' });
  assert.equal(requests.length, 0);
  assert.equal((await service.close({ thread_id: b.thread.id, run_id: b.run.id })).closed, true); assert.equal(requests.length, 1);
});

test('Cloudflare account changes fail before network access and expiry releases without another CDP connection', async t => {
  const b = await browser(t); await b.execute(); const count = b.requests.length, connected = b.connects.length;
  b.env.CLOUDFLARE_ACCOUNT_ID = 'a'.repeat(32);
  await assert.rejects(b.service.frame({ thread_id: b.thread.id }), { code: 'BROWSER_PROVIDER_CHANGED' }); assert.equal(b.requests.length, count);
  b.env.CLOUDFLARE_ACCOUNT_ID = ACCOUNT; b.advance(600001);
  await assert.rejects(b.service.frame({ thread_id: b.thread.id }), { code: 'BROWSER_SESSION_GONE' });
  assert.equal(b.connects.length, connected); assert.equal(b.requests.at(-1).options.method, 'DELETE');
  assert.equal((await savedSession()).value.state, 'closed');
  await b.service.close({ thread_id: b.thread.id }); assert.equal(b.requests.filter(row => row.options.method === 'DELETE').length, 1);
});

test('Cloudflare CDP authenticates only the exact returned account and session endpoint', async () => {
  const sessionId = randomUUID(), valid = 'wss://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + '/browser-run/devtools/browser/' + sessionId;
  const bad = [valid.replace('api.cloudflare.com', 'api.cloudflare.com.evil.test'), valid.replace(ACCOUNT, 'b'.repeat(32)), valid.replace(sessionId, randomUUID()), valid + '?api_key=private', valid + '#fragment', valid + '/page/other', valid.replace('wss:', 'ws:'), valid.replace('wss://', 'wss://user:password@')];
  let construction = 0, options;
  class Socket extends EventEmitter { constructor(url, value) { super(); construction++; assert.equal(url.href, valid); options = value; queueMicrotask(() => this.emit('open')); } terminate() {} }
  const deps = { env: ENV, WebSocket: Socket, lookup: async () => [{ address: '8.8.8.8', family: 4 }] };
  for (const url of bad) await assert.rejects(cloud.connectCdp(url, deps, undefined, { provider: 'cloudflare', sessionId }), { code: 'BROWSER_PROVIDER_RESPONSE' });
  assert.equal(construction, 0);
  const client = await cloud.connectCdp(valid, deps, undefined, { provider: 'cloudflare', sessionId }); client.close();
  assert.equal(options.headers.Authorization, 'Bearer ' + ENV.CLOUDFLARE_BROWSER_API_TOKEN); assert.equal(options.followRedirects, false); assert.equal(options.rejectUnauthorized, true);
  await assert.rejects(cloud.connectCdp(valid, { ...deps, lookup: async () => [{ address: '127.0.0.1', family: 4 }] }, undefined, { provider: 'cloudflare', sessionId }), { code: 'BROWSER_PROVIDER_RESPONSE' }); assert.equal(construction, 1);
});

test('Cloudflare acquisition ignores returned debugger URLs and connects only to its authenticated account/session', async t => {
  const b = await browser(t, { connectionUrl: 'wss://attacker.example.test/private?jwt=must-not-leak' });
  const result = await b.execute();
  assert.equal(b.connects.length, 1);
  assert.equal(b.connects[0].url, 'wss://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + '/browser-run/devtools/browser/' + b.sessionId);
  assert.deepEqual(b.requests.map(row => row.options.method), ['POST', 'GET']);
  assert.doesNotMatch(JSON.stringify(result), /attacker|must-not-leak/);
  assert.doesNotMatch(JSON.stringify((await savedSession()).value), /attacker|must-not-leak/);
});
test('Cloudflare does not connect if the authenticated account cannot inspect the acquired session', async t => {
  const b = await browser(t, { connectionUrl: 'wss://live.browser.run/api/devtools/browser/alternate?jwt=private' });
  const service = cloud.createCloudBrowser({ ...b.deps, request: async (url, options) => {
    if (options.method === 'GET') return { status: 403, text: '{}', body: Buffer.from('{}') };
    return b.deps.request(url, options);
  } });
  await assert.rejects(service.execute({ operation: 'browser_snapshot', args: {}, thread_id: b.thread.id, run_id: b.run.id, idempotency_key: randomUUID() }), { code: 'BROWSER_PROVIDER_ACCESS' });
  assert.equal(b.connects.length, 0);
});
