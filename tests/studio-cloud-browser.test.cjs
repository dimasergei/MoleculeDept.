'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const cloud = require('../lib/studio-cloud-browser');
const vault = require('../lib/studio-crypto');
const OWNER = 'a'.repeat(64), OTHER = 'b'.repeat(64), THREAD = randomUUID(), RUN = randomUUID();
const ENV = { STUDIO_CLOUD_BROWSER_PROVIDER: 'browserbase', BROWSERBASE_API_KEY: 'bb_synthetic_never_display', BROWSERBASE_PROJECT_ID: randomUUID(), STUDIO_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString('base64url') };
function fixture({ records = new Map(), owner = OWNER, html } = {}) {
  let clock = Date.now(), remoteState = 'RUNNING', providerCount = 0, contextCount = 0;
  const requests = [], commands = [], runs = new Map([[RUN, { id: RUN, thread_id: THREAD, status: 'running' }]]);
  const store = {
    async recordGet({ namespace, key }) { const row = records.get(owner + ':' + namespace + ':' + key); return row && (!row.expires_at || Date.parse(row.expires_at) > clock) ? structuredClone(row) : null; },
    async recordPut({ namespace, key, value, version = null, expiresAt = null }) {
      const id = owner + ':' + namespace + ':' + key, previous = records.get(id);
      if (namespace === 'oauth' && previous?.expires_at && Date.parse(previous.expires_at) <= clock) records.delete(id);
      const existing = records.get(id);
      if ((version === null && existing) || (version !== null && existing?.version !== version)) throw Object.assign(new Error('conflict'), { code: 'CONFLICT' });
      const row = { namespace, key, value: structuredClone(value), version: (existing?.version || 0) + 1, expires_at: expiresAt };
      records.set(id, row); return structuredClone(row);
    },
    async recordDelete({ namespace, key, version }) { const id = owner + ':' + namespace + ':' + key; if (records.get(id)?.version !== version) throw Object.assign(new Error('conflict'), { code: 'CONFLICT' }); records.delete(id); },
    async getRunState({ runId }) { return { run: structuredClone(runs.get(runId)) }; }
  };
  const dom = new JSDOM(html || '<main><h1>Public page</h1><p>Useful information.</p><input id="secure" type="password" value="hidden-password"><input id="query" type="search" aria-label="Search"><button type="button" id="next">Next page</button><button type="button" id="send">Send message</button></main>', { url: 'https://public.example.com/', runScripts: 'outside-only' });
  const window = dom.window;
  Object.defineProperty(window, 'innerWidth', { value: 1280 }); Object.defineProperty(window, 'innerHeight', { value: 800 });
  window.HTMLElement.prototype.getBoundingClientRect = function () { return { x: 10, y: 10, left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 }; };
  window.HTMLElement.prototype.scrollIntoView = function () { window.__hit = this; };
  window.document.elementFromPoint = () => window.__hit || window.document.querySelector('#next');
  const clients = []; let failMutation = false, failSnapshot = false;
  function client() {
    const listeners = new Map();
    const value = {
      on(name, fn) { const list = listeners.get(name) || []; list.push(fn); listeners.set(name, list); },
      async emit(name, data, session = 'attached') { await Promise.all((listeners.get(name) || []).map(fn => fn(data, session))); },
      async send(method, params = {}, session) {
        commands.push({ method, params, session });
        if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', targetId: 'page-one', title: 'Public page', url: window.location.href }] };
        if (method === 'Target.attachToTarget') return { sessionId: 'attached' };
        if (method === 'Target.createTarget') return { targetId: 'page-one' };
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'frame-one' } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 };
        if (method === 'Runtime.evaluate') {
          if (failSnapshot && params.expression.includes('function collectSnapshot')) throw Object.assign(new Error('simulated disconnect'), { code: 'BROWSER_DISCONNECTED', studioSafe: true });
          let result = vm.runInContext(params.expression, dom.getInternalVMContext()); if (params.awaitPromise) result = await result;
          return { result: params.returnByValue ? { value: JSON.parse(JSON.stringify(result)) } : { objectId: 'element-object' } };
        }
        if (method === 'Page.navigate') { dom.reconfigure({ url: params.url }); queueMicrotask(() => value.emit('Page.domContentEventFired', {})); return { frameId: 'frame-one' }; }
        if (method === 'Page.captureScreenshot') return { data: Buffer.from('synthetic-image').toString('base64') };
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') { if (failMutation) throw Object.assign(new Error('disconnected after send'), { code: 'BROWSER_DISCONNECTED', studioSafe: true }); (window.__hit || window.document.querySelector('#next')).focus(); }
        if (method === 'Input.insertText') { if (failMutation) throw Object.assign(new Error('disconnected after send'), { code: 'BROWSER_DISCONNECTED', studioSafe: true }); window.document.activeElement.value = params.text; }
        return {};
      },
      close() { value.closed = true; }
    }; clients.push(value); return value;
  }
  async function request(url, options) {
    requests.push({ url, options }); const path = new URL(url).pathname; let data;
    if (path === '/v1/contexts' && options.method === 'POST') { contextCount++; data = { id: 'context-' + contextCount }; }
    else if (path === '/v1/sessions' && options.method === 'POST') { providerCount++; remoteState = 'RUNNING'; data = { id: 'provider-' + providerCount, projectId: ENV.BROWSERBASE_PROJECT_ID, status: remoteState, connectUrl: 'wss://connect.browserbase.com?apiKey=private-connect-secret', expiresAt: new Date(clock + 900000).toISOString() }; }
    else if (path.startsWith('/v1/sessions/') && options.method === 'POST') { remoteState = 'COMPLETED'; data = { status: remoteState }; }
    else if (path.startsWith('/v1/sessions/')) data = { id: path.split('/').pop(), projectId: ENV.BROWSERBASE_PROJECT_ID, status: remoteState, connectUrl: 'wss://connect.browserbase.com?apiKey=private-connect-secret' };
    else throw new Error('Unexpected provider path: ' + path);
    return { status: 200, text: JSON.stringify(data), body: Buffer.from(JSON.stringify(data)), headers: {} };
  }
  const deps = { env: ENV, actor: { owner_hash: owner }, store, now: () => clock, lookup: async () => [{ address: '8.8.8.8', family: 4 }], request, connect: async () => client() };
  const service = cloud.createCloudBrowser(deps);
  const execute = (operation = 'browser_snapshot', args = {}, extra = {}) => service.execute({ operation, args, run_id: RUN, thread_id: THREAD, idempotency_key: randomUUID(), ...extra });
  return { service, deps, execute, store, records, requests, commands, clients, runs, window, dom, advance: ms => { clock += ms; }, counts: () => ({ providerCount, contextCount }), breakMutation: () => { failMutation = true; }, breakSnapshot: () => { failSnapshot = true; } };
}
test('starts one bounded persistent browser without exposing provider secrets or input values', async () => {
  const f = fixture(), result = await f.execute(); assert.ok(result.content.controls.length >= 4);
  assert.doesNotMatch(JSON.stringify(result), /hidden-password|private-connect-secret|bb_synthetic/);
  assert.doesNotMatch(JSON.stringify([...f.records.values()]), /private-connect-secret|hidden-password|context-1|provider-1/);
  const create = f.requests.find(item => item.url === 'https://api.browserbase.com/v1/sessions' && item.options.method === 'POST'), body = JSON.parse(create.options.body);
  assert.equal(body.timeout, 900); assert.equal(body.keepAlive, true); assert.equal(body.browserSettings.context.persist, true);
  assert.equal(body.browserSettings.recordSession, false); assert.equal(body.browserSettings.logSession, false); assert.equal(body.browserSettings.solveCaptchas, false);
  assert.equal(create.options.headers['X-BB-API-Key'], ENV.BROWSERBASE_API_KEY);
  assert.ok(f.commands.some(command => command.method === 'Page.setWebLifecycleState' && command.params.state === 'frozen'));
  assert.deepEqual(f.commands.find(command => command.method === 'Browser.setDownloadBehavior').params, { behavior: 'allow', downloadPath: 'downloads', eventsEnabled: true });
  assert.deepEqual(f.counts(), { providerCount: 1, contextCount: 1 }); assert.equal((await f.service.status({ thread_id: THREAD })).session.state, 'active'); f.dom.window.close();
});
test('same action receipt replays without a second click and rejects argument substitution', async () => {
  const f = fixture(), first = await f.execute(), ref = first.content.controls.find(item => item.label === 'Next page').ref, key = randomUUID();
  const request = { operation: 'browser_click', args: { ref }, run_id: RUN, thread_id: THREAD, idempotency_key: key };
  const result = await f.service.execute(request), count = f.commands.length;
  assert.deepEqual(await f.service.execute(request), result); assert.equal(f.commands.length, count);
  assert.equal(f.commands.filter(item => item.method === 'Input.dispatchMouseEvent' && item.params.type === 'mousePressed').length, 1);
  await assert.rejects(f.service.execute({ ...request, args: { ref: 'different' } }), { code: 'BROWSER_REQUEST_CONFLICT' }); f.dom.window.close();
});
test('blocks unsafe URLs and private DNS before starting a paid session', async () => {
  const f = fixture();
  for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://localhost/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://person:secret@example.com/', 'https://example.com:8443/']) await assert.rejects(f.execute('browser_open', { url }), { code: 'BROWSER_URL_BLOCKED' });
  await assert.rejects(cloud.browserUrl('https://public.example.com/', { lookup: async () => [{ address: '10.1.2.3' }] }), { code: 'BROWSER_URL_BLOCKED' });
  assert.equal(f.requests.length, 0); assert.equal(await cloud.browserUrl('https://example.com/#section', f.deps), 'https://example.com/#section'); f.dom.window.close();
});
test('owner storage boundaries hide other sessions and encrypted records are owner-bound', async () => {
  const f = fixture(); await f.execute(); const other = fixture({ records: f.records, owner: OTHER });
  assert.equal((await other.service.status({ thread_id: THREAD })).session, null);
  await assert.rejects(other.service.frame({ thread_id: THREAD }), { code: 'BROWSER_NOT_OPEN' });
  const stolen = structuredClone(f.records.get(OWNER + ':job:cloud-browser:active')); f.records.set(OTHER + ':job:cloud-browser:active', stolen);
  await assert.rejects(other.service.status({ thread_id: THREAD }), { code: 'CONNECTION_KEY_CHANGED' }); f.dom.window.close(); other.dom.window.close();
});
test('secure handoff preserves manual privacy and resume cannot replay old credentials', async () => {
  const f = fixture(), initial = await f.execute(), secure = initial.content.controls.find(item => item.type === 'password');
  const action = { operation: 'browser_fill', args: { ref: secure.ref, text: 'agent-must-not-type-this' }, run_id: RUN, thread_id: THREAD, idempotency_key: randomUUID() };
  await assert.rejects(f.service.execute(action), { code: 'BROWSER_HANDOFF_REQUIRED', effect_not_started: true });
  assert.equal((await f.service.status({ thread_id: THREAD })).session.state, 'human');
  const frame = await f.service.frame({ thread_id: THREAD }), control = frame.controls.find(item => item.type === 'password');
  await f.service.humanInput({ thread_id: THREAD, operation: 'type', args: { ref: control.ref, text: 'owner-private-password' }, request_id: randomUUID() });
  assert.equal(f.window.document.querySelector('#secure').value, 'owner-private-password');
  assert.doesNotMatch(JSON.stringify([...f.records.values()]), /owner-private-password|agent-must-not-type-this/);
  await assert.rejects(f.execute(), { code: 'BROWSER_HANDOFF_REQUIRED' });
  const resumed = await f.service.resume({ thread_id: THREAD }); assert.equal(resumed.session.state, 'active');
  const before = f.commands.filter(item => item.method === 'Input.insertText').length, receipt = await f.service.execute(action);
  assert.equal(receipt.content.manual_control_completed, true); assert.equal(f.commands.filter(item => item.method === 'Input.insertText').length, before);
  assert.notEqual(resumed.snapshot.snapshot_id, frame.snapshot_id); f.dom.window.close();
});
test('dangerous action waits for the owner and remains retryable under the same request key', async () => {
  const f = fixture(), initial = await f.execute(), send = initial.content.controls.find(item => item.label === 'Send message');
  const action = { operation: 'browser_click', args: { ref: send.ref }, run_id: RUN, thread_id: THREAD, idempotency_key: randomUUID() };
  await assert.rejects(f.service.execute(action), { code: 'BROWSER_CONFIRMATION_REQUIRED', effect_not_started: true });
  assert.equal(f.commands.filter(item => item.method === 'Input.dispatchMouseEvent').length, 0);
  const watched = await f.service.frame({ thread_id: THREAD }); assert.equal(watched.snapshot_id, initial.content.snapshot_id);
  await f.service.execute({ ...action, approved: true });
  assert.equal(f.commands.filter(item => item.method === 'Input.dispatchMouseEvent' && item.params.type === 'mousePressed').length, 1); f.dom.window.close();
});
test('uncertain clicks and failures after a successful click are observed, reported and never replayed', async () => {
  for (const [failure, status, notice] of [['breakMutation', 'unconfirmed', /may already have happened/], ['breakSnapshot', 'completed', /could not be read afterwards/]]) {
    const f = fixture(), initial = await f.execute(), next = initial.content.controls.find(item => item.label === 'Next page');
    const action = { operation: 'browser_click', args: { ref: next.ref }, run_id: RUN, thread_id: THREAD, idempotency_key: randomUUID() }; f[failure]();
    const result = await f.service.execute(action); assert.equal(result.content.action_status, status); assert.match(result.content.notice, notice);
    // Only the first case could still read the page, so only it describes one.
    assert.equal(Boolean(result.content.controls), failure === 'breakMutation');
    const presses = () => f.commands.filter(item => item.method === 'Input.dispatchMouseEvent' && item.params.type === 'mousePressed').length; assert.equal(presses(), 1);
    const count = f.commands.length; assert.deepEqual(await f.service.execute(action), result); assert.equal(f.commands.length, count); assert.equal(presses(), 1); f.dom.window.close();
  }
});
test('an unknown outcome that cannot be observed is refused on every later attempt', async () => {
  const f = fixture(), initial = await f.execute(), next = initial.content.controls.find(item => item.label === 'Next page');
  const action = { operation: 'browser_click', args: { ref: next.ref }, run_id: RUN, thread_id: THREAD, idempotency_key: randomUUID() }; f.breakMutation(); f.breakSnapshot();
  await assert.rejects(f.service.execute(action), error => { assert.equal(error.outcome_unknown, true); assert.equal(error.recoverable, true); assert.notEqual(error.effect_not_started, true); return true; });
  const count = f.commands.length; await assert.rejects(f.service.execute(action), { code: 'BROWSER_RESULT_UNCERTAIN' }); assert.equal(f.commands.length, count); f.dom.window.close();
});
test('a step that leaves the page in place returns only what changed and keeps its references', async () => {
  const f = fixture(), initial = await f.execute(), query = initial.content.controls.find(item => item.label === 'Search');
  const filled = await f.execute('browser_fill', { ref: query.ref, text: 'directory listings' });
  assert.equal(filled.content.controls_unchanged, true); assert.equal(filled.content.text_unchanged, true); assert.equal(filled.content.controls, undefined); assert.equal(filled.content.text, undefined);
  assert.deepEqual(filled.content.updated_controls, [{ ...query, filled: true }]); assert.doesNotMatch(JSON.stringify(filled), /directory listings/);
  assert.equal(filled.content.snapshot_id, initial.content.snapshot_id);
  const next = initial.content.controls.find(item => item.label === 'Next page'), clicked = await f.execute('browser_click', { ref: next.ref });
  assert.equal(clicked.content.controls_unchanged, true); assert.equal(clicked.content.updated_controls, undefined);
  // The viewer keeps the complete page, not the shortened result.
  assert.equal((await f.service.frame({ thread_id: THREAD })).controls.length, initial.content.controls.length);
  f.dom.window.document.querySelector('main').insertAdjacentHTML('beforeend', '<button type="button">Appeared</button>');
  const changed = await f.execute('browser_click', { ref: next.ref }); assert.ok(changed.content.controls.some(item => item.label === 'Appeared')); assert.notEqual(changed.content.snapshot_id, initial.content.snapshot_id);
  await assert.rejects(f.execute('browser_click', { ref: next.ref }), { code: 'BROWSER_STALE_REFERENCE', effect_not_started: true });
  // An explicit observation is always complete.
  assert.ok((await f.execute()).content.controls.length > initial.content.controls.length); f.dom.window.close();
});
test('controls report their real name and state without repeating entered values', async () => {
  const f = fixture({ html: '<main><label>Company <input name="company" required></label><label>Type <select><option>Directory</option><option>Shop</option></select></label><label><input type="checkbox" checked> Newsletter</label><input type="button" value="Delete draft"><div role="button">Choose category</div><textarea aria-label="Notes">private notes</textarea><a href="/about"><img alt="About us" src="x.png"></a></main>' });
  const { controls } = (await f.execute()).content, by = label => controls.find(item => item.label === label);
  assert.deepEqual(controls.map(item => item.label), ['Company', 'Type', 'Newsletter', 'Delete draft', 'Choose category', 'Notes', 'About us']);
  assert.equal(by('Company').required, true); assert.equal(by('Company').filled, undefined); assert.equal(by('Type').value, 'Directory'); assert.equal(by('Newsletter').checked, true); assert.equal(by('Notes').filled, true); assert.equal(by('About us').role, 'link');
  assert.doesNotMatch(JSON.stringify(controls), /private notes|selector/);
  // A button that is only drawn from its value still needs the owner's approval.
  await assert.rejects(f.execute('browser_click', { ref: by('Delete draft').ref }), { code: 'BROWSER_CONFIRMATION_REQUIRED' }); f.dom.window.close();
});
test('website dialogs are answered without accepting a question for the owner', async () => {
  const f = fixture(), initial = await f.execute(), next = initial.content.controls.find(item => item.label === 'Next page');
  f.window.document.querySelector('#next').addEventListener('focus', () => { for (const [type, message] of [['alert', 'Saved'], ['confirm', 'Remove everything?'], ['prompt', 'Your code']]) f.clients.at(-1).emit('Page.javascriptDialogOpening', { type, message }); });
  const result = await f.execute('browser_click', { ref: next.ref });
  assert.deepEqual(result.content.website_dialogs, [{ type: 'alert', message: 'Saved', answer: 'closed' }, { type: 'confirm', message: 'Remove everything?', answer: 'cancelled' }, { type: 'prompt', message: 'Your code', answer: 'cancelled' }]);
  assert.deepEqual(f.commands.filter(item => item.method === 'Page.handleJavaScriptDialog').map(item => item.params.accept), [true, false, false]); f.dom.window.close();
});
test('manual takeover is exclusive and old page references become unusable after resume', async () => {
  const f = fixture(), initial = await f.execute(), next = initial.content.controls.find(item => item.label === 'Next page');
  await assert.rejects(f.service.humanInput({ thread_id: THREAD, operation: 'key', args: { key: 'Tab' }, request_id: randomUUID() }), { code: 'BROWSER_MANUAL_CONTROL_REQUIRED' });
  await f.service.handoff({ thread_id: THREAD }); await f.service.resume({ thread_id: THREAD });
  await assert.rejects(f.execute('browser_click', { ref: next.ref }), { code: 'BROWSER_STALE_REFERENCE', effect_not_started: true }); f.dom.window.close();
});
test('close releases the session, keeps the context, and a completed task cannot start new work', async () => {
  const f = fixture(); await f.execute(); assert.equal((await f.service.close({ thread_id: THREAD, run_id: RUN })).closed, true);
  const release = f.requests.find(item => item.options.method === 'POST' && item.url.includes('/sessions/provider-1')); assert.equal(JSON.parse(release.options.body).status, 'REQUEST_RELEASE');
  await f.execute(); assert.deepEqual(f.counts(), { providerCount: 2, contextCount: 1 });
  f.runs.set(RUN, { thread_id: THREAD, status: 'completed' }); await assert.rejects(f.execute(), { code: 'RUN_CANCELLED' });
  assert.equal((await f.service.cleanup()).closed, true); f.dom.window.close();
});
test('CDP matches out-of-order replies, sanitizes protocol errors and rejects pending work on abort', async () => {
  const socket = new EventEmitter(), sent = []; socket.send = message => sent.push(JSON.parse(message)); socket.terminate = () => {};
  const controller = new AbortController(), client = new cloud.CdpClient(socket, controller.signal), first = client.send('Page.enable'), second = client.send('Runtime.enable');
  socket.emit('message', JSON.stringify({ id: sent[1].id, result: { enabled: 2 } })); socket.emit('message', JSON.stringify({ id: sent[0].id, result: { enabled: 1 } }));
  assert.deepEqual(await Promise.all([first, second]), [{ enabled: 1 }, { enabled: 2 }]);
  const failed = client.send('Page.navigate'); socket.emit('message', JSON.stringify({ id: sent[2].id, error: { message: 'private-response-secret' } }));
  await assert.rejects(failed, error => { assert.equal(error.code, 'BROWSER_COMMAND_FAILED'); assert.doesNotMatch(error.message, /private-response-secret/); return true; });
  const pending = client.send('Page.enable'); controller.abort(); await assert.rejects(pending, { code: 'BROWSER_DISCONNECTED' });
});
test('human input reaches iframe focus while automated keys require takeover', async () => {
  const f = fixture({ html: '<main><iframe title="Secure sign-in"></iframe></main>' }); await f.execute();
  await f.service.handoff({ thread_id: THREAD }); f.window.document.querySelector('iframe').focus();
  await f.service.humanInput({ thread_id: THREAD, operation: 'type', args: { text: 'owner-only-input' }, request_id: randomUUID() });
  assert.equal(f.commands.filter(command => command.method === 'Input.insertText').length, 1);
  await f.service.resume({ thread_id: THREAD });
  await assert.rejects(f.execute('browser_key', { key: 'Enter' }), { code: 'BROWSER_HANDOFF_REQUIRED' }); f.dom.window.close();
});
test('request guard rejects private endpoints and credential URLs even after a hostname was allowed', async () => {
  const f = fixture(); await f.execute(); const client = f.clients.at(-1);
  await client.emit('Fetch.requestPaused', { requestId: 'one', request: { url: 'https://example.com/image.png' } });
  await client.emit('Fetch.requestPaused', { requestId: 'two', request: { url: 'https://person:secret@example.com/after-cache' } });
  await client.emit('Fetch.requestPaused', { requestId: 'three', request: { url: 'http://169.254.169.254/latest/meta-data/' } });
  assert.ok(f.commands.some(command => command.method === 'Fetch.continueRequest' && command.params.requestId === 'one'));
  for (const id of ['two', 'three']) assert.ok(f.commands.some(command => command.method === 'Fetch.failRequest' && command.params.requestId === id)); f.dom.window.close();
});

test('research extraction reads only recent public text in this thread without creating another session',async t=>{
  const f=fixture({html:'<article>Public trail conditions</article>'});
  t.after(()=>f.dom.window.close());
  const result=await f.execute('browser_open',{url:'https://example.org/trail/'});
  const url=result.content.url;
  const input={thread_id:THREAD,url};
  const before=f.requests.length;
  const observed=await f.service.researchExcerpt(input);
  assert.equal(observed.text.trim(),'Public trail conditions');
  assert.deepEqual(Object.keys(observed).sort(),['captured_at','text']);
  await assert.rejects(f.service.researchExcerpt({...input,url:'https://example.org/elsewhere'}));
  await assert.rejects(f.service.researchExcerpt({...input,thread_id:randomUUID()}));
  f.advance(121000);
  await assert.rejects(f.service.researchExcerpt(input));
  assert.equal(f.requests.length,before);
  const privatePage=fixture();
  t.after(()=>privatePage.dom.window.close());
  const p=await privatePage.execute('browser_open',{url:'https://example.org/trail/'});
  await assert.rejects(privatePage.service.researchExcerpt({thread_id:THREAD,url:p.content.url}),{code:'BROWSER_REVIEW_REQUIRED'});
});
