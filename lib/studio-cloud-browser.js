'use strict';

// Server-only provider REST and CDP integration. Contexts and CDP URLs stay
// encrypted in owner-scoped RPCs; the public viewer uses controlled screenshots.
// https://docs.browserbase.com/reference/api/create-a-session
// https://chromedevtools.github.io/devtools-protocol/
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');
const network = require('./studio-network');
const vault = require('./studio-crypto');
const cloudflare = require('./studio-cloudflare-browser');
const transfer = require('./studio-cloud-browser-transfer');
const { ownerHash } = require('./admin-auth');
const API = 'https://api.browserbase.com';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ACTIVE = 'cloud-browser:active', PROFILE = 'cloud-browser:profile', LOCK = 'cloud-browser:lock';
const MAX_DOWNLOAD = 10 * 1024 * 1024, MAX_UPLOAD = 3 * 1024 * 1024, MAX_IMAGE = 2 * 1024 * 1024;
const READS = new Set(['browser_snapshot', 'browser_accessibility', 'browser_tabs', 'browser_screenshot', 'browser_downloads']);
const OPERATIONS = Object.freeze(['browser_start', 'browser_open', 'browser_snapshot', 'browser_accessibility', 'browser_click', 'browser_fill', 'browser_key', 'browser_choose', 'browser_scroll', 'browser_tabs', 'browser_select', 'browser_back', 'browser_screenshot', 'browser_upload', 'browser_downloads', 'browser_download', 'browser_handoff', 'browser_close']);
const DOWNLOAD_OPERATIONS = new Set(['browser_downloads', 'browser_download']);
const KEYS = Object.freeze({ Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], Space: ['Space', 32] });
// These failures describe the connection, not the website. On their own they
// never say whether the last command already reached the page.
const TRANSPORT = new Set(['BROWSER_DISCONNECTED', 'BROWSER_CONNECT_FAILED', 'BROWSER_COMMAND_TIMEOUT', 'BROWSER_COMMAND_FAILED', 'BROWSER_PAGE_CHANGED', 'BROWSER_SESSION_GONE', 'BROWSER_PROVIDER_ACCESS', 'BROWSER_PROVIDER_UNCERTAIN', 'BROWSER_PROVIDER_FAILED', 'BROWSER_PROVIDER_RESPONSE', 'BROWSER_CAPACITY', 'BROWSER_STOPPED', 'STOPPED']);
const RECONNECT = new Set(['BROWSER_DISCONNECTED', 'BROWSER_CONNECT_FAILED', 'BROWSER_COMMAND_TIMEOUT', 'BROWSER_SESSION_GONE']);
const EFFECT = /^(?:Input\.|DOM\.setFileInputFiles$|Page\.navigate)/;
const OPENING = new Set(['browser_start', 'browser_open']);
// These act on a page that is already open, so a blank new browser cannot help.
const NEEDS_PAGE = new Set(['browser_click', 'browser_fill', 'browser_key', 'browser_choose', 'browser_scroll', 'browser_select', 'browser_back', 'browser_upload']);
// Steps that usually leave the page in place. Their result repeats only what changed.
const STEPS = new Set(['browser_click', 'browser_fill', 'browser_key', 'browser_choose', 'browser_scroll']);
const PAGE_DATA = new Set(['Document', 'Script', 'XHR', 'Fetch']);
const NOTICES = Object.freeze({
  unread: 'The browser completed this action, but the page could not be read afterwards. Use browser_snapshot before the next action.',
  action: 'The connection dropped while this action was being sent, so it may already have happened. This is the page now. Repeat the action only if this page shows that it did not happen.',
  opening: 'The connection dropped while this page was opening. This is what the browser shows now. Open the address again if it is not the page you need.',
  aborted: 'The website did not open a new page for this address. It may have started a download, which this browser blocks.'
});
const DANGEROUS = /\b(send|submit|publish|purchase|buy|pay|checkout|place order|confirm order|transfer|withdraw|delete|remove permanently|refund|cancel (?:order|subscription)|approve|authorize|grant access)\b/i;
function fail(code, message, status = 409, notStarted = false) { const error = network.problem(code, message, status); if (notStarted) error.effect_not_started = true; throw error; }
function check(value, code, message, status = 400) { if (!value) fail(code, message, status, true); }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function safeString(value, limit = 200) { return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit); }
function utf8Prefix(value, maxBytes) {
  const text = String(value || ''); let low = 0, high = text.length;
  while (low < high) { const middle = Math.ceil((low + high) / 2); if (Buffer.byteLength(text.slice(0, middle)) <= maxBytes) low = middle; else high = middle - 1; }
  if (low && /[\uD800-\uDBFF]/.test(text[low - 1])) low--;
  return text.slice(0, low);
}
function stableUuid(value) { const hash = vault.digest(value); return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) + '-a' + hash.slice(17, 20) + '-' + hash.slice(20, 32); }
function fingerprint(value) { const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v; return vault.digest(JSON.stringify(canonical(value))); }
function selectedProvider(env = process.env) { return env.STUDIO_CLOUD_BROWSER_PROVIDER || 'cloudflare'; }
function configured(env = process.env, provider = selectedProvider(env)) {
  return vault.configured(env) && (provider === 'cloudflare' ? cloudflare.configured(env) : provider === 'browserbase' && typeof env.BROWSERBASE_API_KEY === 'string' && env.BROWSERBASE_API_KEY.length >= 10 && env.BROWSERBASE_API_KEY.length <= 512 && !/[\s\u0000-\u001f]/.test(env.BROWSERBASE_API_KEY) && UUID.test(env.BROWSERBASE_PROJECT_ID || ''));
}
function providerOf(value) { const provider = value?.provider || 'browserbase'; check(['cloudflare', 'browserbase'].includes(provider), 'BROWSER_PROVIDER_RESPONSE', 'The saved browser provider is unavailable.', 502); return provider; }
function providerName(provider) { return provider === 'cloudflare' ? 'Cloudflare Browser Run' : provider === 'browserbase' ? 'Browserbase' : 'Cloud browser'; }
function canUpload(provider) { return provider === 'browserbase' || provider === 'cloudflare' && typeof transfer.uploadFile === 'function'; }
function descriptor(env = process.env) {
  const provider = selectedProvider(env), upload = canUpload(provider), download = provider === 'browserbase';
  return { id: 'cloud_browser', name: 'Cloud browser', provider: providerName(provider), configured: configured(env),
    capabilities: OPERATIONS.filter(operation => (operation !== 'browser_upload' || upload) && (!DOWNLOAD_OPERATIONS.has(operation) || download)),
    file_transfer: upload || download, file_upload: upload, file_download: download, persistent_profile: provider === 'browserbase',
    max_session_seconds: provider === 'cloudflare' ? 600 : 21600, mobile_input: true, fallback: 'paired_chrome' };
}
function publicPageUrl(value) {
  try { const url = new URL(value); if (url.href === 'about:blank') return url.href; if (!['https:', 'http:'].includes(url.protocol)) return ''; url.username = ''; url.password = ''; url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/token|secret|password|credential|session|auth|(?:^|_)code(?:$|_)|api.?key/i.test(key)) url.searchParams.delete(key);
    return url.href.slice(0, 2000);
  } catch { return ''; }
}
async function browserUrl(value, deps = {}, { blank = false } = {}) {
  if (blank && value === 'about:blank') return value;
  check(typeof value === 'string' && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value), 'BROWSER_URL_BLOCKED', 'Use a public HTTPS website.');
  let url; try { url = new URL(value); } catch { fail('BROWSER_URL_BLOCKED', 'Use a public HTTPS website.', 400, true); }
  const hash = url.hash; url.hash = '';
  try { network.publicUrl(url.href); } catch { fail('BROWSER_URL_BLOCKED', 'Private addresses, credentials, custom ports and non-HTTPS navigation are unavailable.', 400, true); }
  let addresses, timer;
  try { addresses = await Promise.race([(deps.lookup || dns.lookup.bind(dns))(url.hostname, { all: true, verbatim: true }), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 4000); timer.unref?.(); })]); }
  catch { fail('BROWSER_URL_BLOCKED', 'This public website could not be resolved safely.', 400, true); }
  finally { clearTimeout(timer); }
  check(Array.isArray(addresses) && addresses.length > 0 && addresses.length <= 64 && addresses.every(row => network.publicAddress(row?.address)), 'BROWSER_URL_BLOCKED', 'Private and internal network addresses are unavailable.');
  url.hash = hash; return url.href;
}
// Cloudflare and Browserbase reject an upgrade with an ordinary HTTP status.
function upgradeProblem(status) {
  if ([401, 403].includes(status)) return network.problem('BROWSER_PROVIDER_ACCESS', 'The cloud browser could not authorize this account. Check its browser API token and account access.', 503);
  if ([404, 410].includes(status)) return network.problem('BROWSER_SESSION_GONE', 'This browser session ended. Start a new browser session.', 410);
  if (status === 429) return network.problem('BROWSER_CAPACITY', 'The cloud browser is busy. Try again shortly.', 429);
  return network.problem('BROWSER_CONNECT_FAILED', 'The cloud browser could not be reached.', 502);
}
function connectUrl(value) {
  let url; try { url = new URL(value); } catch { fail('BROWSER_PROVIDER_RESPONSE', 'The cloud browser connection is unavailable.', 502); }
  check(url.protocol === 'wss:' && !url.username && !url.password && (!url.port || url.port === '443') && /^connect(?:\.(?:usw2|us-west-2|us-east-1|eu-central-1|ap-southeast-1))?\.browserbase\.com$/.test(url.hostname), 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser connection is unavailable.', 502);
  return url.href;
}
class CdpClient {
  constructor(socket, signal) {
    this.socket = socket; this.signal = signal; this.next = 0; this.pending = new Map(); this.listeners = new Map(); this.closed = false;
    this.abort = () => this.close('operation interrupted'); signal?.addEventListener('abort', this.abort, { once: true });
    socket.on('message', data => { let message; try { message = JSON.parse(String(data)); } catch { return this.close('invalid protocol message'); }
      if (message.id) { const pending = this.pending.get(message.id); if (!pending) return; this.pending.delete(message.id); clearTimeout(pending.timer);
        if (message.error) pending.reject(network.problem('BROWSER_COMMAND_FAILED', 'The browser could not complete ' + pending.method + '. Refresh its snapshot before continuing.', 409)); else pending.resolve(message.result || {});
      } else if (typeof message.method === 'string') for (const listener of this.listeners.get(message.method) || []) {
        // Websites cancel requests and remove frames all the time. A listener that
        // answers too late has nothing left to do, and the connection is healthy. A
        // request whose guard failed stays paused, so it is never let through.
        Promise.resolve().then(() => listener(message.params || {}, message.sessionId)).catch(() => {});
      }
    });
    socket.on('close', code => this.close('remote disconnect', code)); socket.on('error', () => this.close('transport error'));
  }
  on(method, listener) { const list = this.listeners.get(method) || []; list.push(listener); this.listeners.set(method, list); }
  send(method, params = {}, sessionId, timeoutMs = 10000) {
    if (this.closed || this.signal?.aborted) return Promise.reject(network.problem('BROWSER_DISCONNECTED', 'The cloud browser disconnected. Inspect its current state before retrying a change.', 409));
    return new Promise((resolve, reject) => { const id = ++this.next; const timer = setTimeout(() => { this.pending.delete(id); reject(network.problem('BROWSER_COMMAND_TIMEOUT', 'The browser did not confirm this action. Inspect its current state before retrying.', 504)); }, timeoutMs); timer.unref?.(); this.pending.set(id, { resolve, reject, timer, method });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); } catch { clearTimeout(timer); this.pending.delete(id); reject(this.disconnected(method, 'send failed')); }
    });
  }
  disconnected(method, cause, code) {
    const stage = /^[A-Za-z]+\.[A-Za-z]+$/.test(method || '') ? ' during ' + method : '';
    const status = Number.isInteger(code) && code >= 1000 && code <= 4999 ? ', WebSocket ' + code : '';
    return network.problem('BROWSER_DISCONNECTED', 'The browser connection ended' + stage + ' (' + cause + status + '). Inspect its current state before retrying a change.', 409);
  }
  close(cause = 'client closed', code) { if (this.closed) return; this.closed = true; this.signal?.removeEventListener('abort', this.abort); for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(this.disconnected(pending.method, cause, code)); } this.pending.clear(); this.listeners.clear(); try { if (cause === 'client closed' && typeof this.socket.close === 'function') this.socket.close(1000); else this.socket.terminate(); } catch {} }
}
async function connectCdp(value, deps = {}, signal, identity = {}) {
  const provider = identity.provider || selectedProvider(deps.env || process.env);
  check(['cloudflare', 'browserbase'].includes(provider), 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser provider is unavailable.', 502);
  const connection = provider === 'cloudflare' ? cloudflare.connection(value, { env: deps.env || process.env, sessionId: identity.sessionId }) : { url: connectUrl(value) };
  const url = new URL(connection.url); let addresses, timer;
  check(!signal?.aborted, 'BROWSER_STOPPED', 'The browser operation stopped.', 409);
  try { addresses = await Promise.race([(deps.lookup || dns.lookup.bind(dns))(url.hostname, { all: true, verbatim: true }), new Promise((_, reject) => { timer = setTimeout(() => reject(network.problem('BROWSER_CONNECT_FAILED', 'The cloud browser could not be reached.', 502)), 4000); timer.unref?.(); })]); }
  finally { clearTimeout(timer); }
  check(!signal?.aborted, 'BROWSER_STOPPED', 'The browser operation stopped.', 409);
  check(addresses?.length && addresses.every(row => network.publicAddress(row.address)), 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser connection is unavailable.', 502);
  const chosen = addresses.find(row => net.isIP(row.address) === 4) || addresses[0], WebSocket = deps.WebSocket || require('ws');
  return new Promise((resolve, reject) => { const socket = new WebSocket(url, { followRedirects: false, perMessageDeflate: false, handshakeTimeout: 8000, maxPayload: 12 * 1024 * 1024, rejectUnauthorized: true, servername: url.hostname, ...(connection.headers ? { headers: connection.headers } : {}), lookup: (_host, options, callback) => options?.all ? callback(null, [{ address: chosen.address, family: net.isIP(chosen.address) }]) : callback(null, chosen.address, net.isIP(chosen.address)) });
    const abort = () => { socket.terminate(); reject(network.problem('BROWSER_STOPPED', 'The browser operation stopped.', 409)); }; signal?.addEventListener('abort', abort, { once: true });
    socket.once('open', () => { signal?.removeEventListener('abort', abort); resolve(new CdpClient(socket, signal)); }); socket.on('error', () => { signal?.removeEventListener('abort', abort); reject(network.problem('BROWSER_CONNECT_FAILED', 'The cloud browser could not be reached.', 502)); });
    socket.once('unexpected-response', (_request, response) => { signal?.removeEventListener('abort', abort); reject(upgradeProblem(response?.statusCode)); response?.resume?.(); socket.terminate(); }); if (signal?.aborted) abort();
  });
}
function createCloudBrowser(deps = {}) {
  const env = deps.env || process.env, owner = deps.actor?.owner_hash || deps.ownerHash || ownerHash(env);
  check(/^[a-f0-9]{64}$/.test(owner || ''), 'ACCESS_DENIED', 'Cloud browsing requires your ADMIN account.', 403);
  const store = deps.store || require('./studio-store').createStudioStore({ db: deps.db || require('./inventory-db').inventoryDb(), ownerHash: owner });
  // Only the server-side local session adapter supplies this lease. No
  // browser input or tool argument can stand in for a hosted run.
  const local = deps.localTask;
  const now = () => deps.now ? deps.now() : Date.now();
  const context = key => 'cloud-browser:' + owner + ':' + key;
  const unpack = row => row?.value?.secret ? vault.open(row.value.secret, context(row.key), env) : null;
  const read = async key => { const row = await store.recordGet({ namespace: 'job', key }); return { row, value: unpack(row) }; };
  const save = (key, value, row) => store.recordPut({ namespace: 'job', key, version: row?.version || null, value: { kind: 'cloud_browser', secret: vault.seal(value, context(key), env), ...(['completed', 'failed', 'uncertain', 'closed'].includes(value.state) ? { status: ['completed', 'closed'].includes(value.state) ? 'completed' : 'failed', finished_at: new Date(now()).toISOString() } : {}) } });
  const needConfig = (provider = selectedProvider(env)) => check(configured(env, provider), 'BROWSER_NOT_CONFIGURED', 'The selected cloud browser needs server setup. Use the paired Chrome browser when available.', 503);
  const accountFor = provider => provider === 'cloudflare' ? cloudflare.account(env) : env.BROWSERBASE_PROJECT_ID;
  function sessionProvider(value) {
    const provider = providerOf(value); needConfig(provider);
    check(value.provider_account ? value.provider_account === accountFor(provider) : provider === 'browserbase', 'BROWSER_PROVIDER_CHANGED', 'This browser belongs to different provider settings. Restore those settings to close it, or wait for it to expire.', 409);
    return provider;
  }
  function allowOperation(provider, operation) {
    check(operation !== 'browser_upload' || canUpload(provider), 'BROWSER_FILES_UNAVAILABLE', 'File upload is unavailable with this cloud browser. Use the paired Chrome browser.', 409);
    check(provider !== 'cloudflare' || !DOWNLOAD_OPERATIONS.has(operation), 'BROWSER_FILES_UNAVAILABLE', 'Website downloads are unavailable with this cloud browser. Saved Studio attachments can still be downloaded to your device.', 409);
  }
  const validThread = thread => check(UUID.test(thread || ''), 'INVALID_BROWSER_THREAD', 'Choose a Studio conversation.');
  async function validRun(runId, threadId) {
    check(UUID.test(runId || ''), 'INVALID_BROWSER_RUN', 'Browser work needs an active Studio task.');
    const saved = await store.getRunState({ runId }), run = saved?.run || saved;
    check(run && run.thread_id === threadId && !run.cancel_requested && !['completed', 'cancelled', 'failed'].includes(run.status), 'RUN_CANCELLED', 'This task is no longer accepting browser actions.', 409);
    return run;
  }
  async function api(path, { method = 'GET', body, bytes, mime, maxBytes = 1048576, binary = false, signal } = {}) {
    check(/^\/v1\/(?:contexts|sessions|downloads)(?:\/[A-Za-z0-9_-]{1,128})?(?:\/(?:debug|uploads))?(?:\?[A-Za-z0-9_%=&.:-]*)?$/.test(path), 'BROWSER_PROVIDER_PATH', 'Unsupported cloud browser operation.');
    let response;
    try { response = await (deps.request || network.request)(API + path, { method, timeoutMs: 20000, maxBytes, signal, accept: binary ? 'application/octet-stream' : 'application/json', headers: { 'X-BB-API-Key': env.BROWSERBASE_API_KEY, ...(body !== undefined || bytes ? { 'Content-Type': mime || 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : bytes ? { body: bytes } : {}) }, deps); }
    catch (error) { if (error?.code === 'STOPPED') throw error; fail('BROWSER_PROVIDER_UNCERTAIN', 'The cloud service did not confirm the request. Existing work will not be repeated automatically.', 502); }
    if (response.status < 200 || response.status >= 300) {
      const code = response.status === 401 || response.status === 403 ? 'BROWSER_PROVIDER_ACCESS' : response.status === 429 ? 'BROWSER_CAPACITY' : response.status === 404 ? 'BROWSER_SESSION_GONE' : 'BROWSER_PROVIDER_FAILED';
      fail(code, response.status === 429 ? 'Cloud browser capacity is currently unavailable. Close an existing session or use paired Chrome.' : 'The cloud browser service could not complete this request.', response.status === 404 ? 410 : 503, true);
    }
    if (binary) return response.body;
    if (response.status === 204) return {};
    let value; try { value = JSON.parse(response.text ?? response.body.toString('utf8')); } catch { fail('BROWSER_PROVIDER_RESPONSE', 'The cloud browser returned an invalid response.', 502); }
    check(value && typeof value === 'object', 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser returned an invalid response.', 502);
    return value;
  }
  // The viewer, manual input and Studio's own steps share one browser. A step
  // waits its turn; only background viewer refreshes give up at once.
  async function locked(fn, waitMs = 0) {
    let row, delay = 150; const until = Date.now() + waitMs;
    while (!row) {
      try { row = await store.recordPut({ namespace: 'oauth', key: LOCK, version: null, expiresAt: new Date(now() + 90000).toISOString(), value: { kind: 'cloud_browser_lock', marker: randomUUID() } }); }
      catch (error) {
        if (!['CONFLICT', '40001', 'PT409'].includes(error.code)) throw error;
        if (deps.signal?.aborted || Date.now() + delay >= until) fail('BROWSER_BUSY', 'Another browser action is still in progress. Wait for it to finish.', 409, true);
        await pause(delay); delay = Math.min(1000, Math.round(delay * 1.6));
      }
    }
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 65000); timer.unref?.();
    const abort = () => controller.abort(); deps.signal?.addEventListener('abort', abort, { once: true });
    try { if (deps.signal?.aborted) controller.abort(); return await fn(controller.signal); }
    finally { clearTimeout(timer); deps.signal?.removeEventListener('abort', abort); await store.recordDelete({ namespace: 'oauth', key: LOCK, version: row.version }).catch(() => {}); }
  }
  function publicState(value) {
    if (!value) return null;
    const expired = Date.parse(value.expires_at) <= now(), state = expired && !['closed', 'failed'].includes(value.state) ? 'expired' : value.state;
    return { id: value.id, thread_id: value.thread_id, run_id: value.run_id || null, state, resumable: state === 'human', provider: providerName(providerOf(value)), created_at: value.created_at, expires_at: value.expires_at, last_active_at: value.last_active_at, url: publicPageUrl(value.url), title: safeString(value.title), mobile_input: true };
  }
  async function current(threadId) {
    const saved = await read(ACTIVE);
    if (saved.value && !['closed', 'failed'].includes(saved.value.state) && Date.parse(saved.value.expires_at) > now()) check(saved.value.thread_id === threadId, 'BROWSER_IN_USE', 'The cloud browser is open in another conversation. Finish or close that browser first.', 409);
    return saved;
  }
  async function release(value, signal) {
    if (!value?.provider_id) return;
    if (sessionProvider(value) === 'cloudflare') return cloudflare.releaseSession(deps, { id: value.provider_id, signal });
    try { await api('/v1/sessions/' + value.provider_id, { method: 'POST', body: { projectId: env.BROWSERBASE_PROJECT_ID, status: 'REQUEST_RELEASE' }, signal }); }
    catch (error) { if (error.code !== 'BROWSER_SESSION_GONE') throw error; }
  }
  // A task that has ended gives up its browser. Scheduled cleanup may not have
  // reached it yet, and the next task should not have to wait for that.
  async function abandoned(value) {
    if (!UUID.test(value?.run_id || '') || value.local_task_id) return false;
    const saved = await store.getRunState({ runId: value.run_id }).catch(() => null), run = saved?.run || saved;
    return Boolean(run?.status) && (run.cancel_requested === true || ['completed', 'cancelled', 'failed'].includes(run.status));
  }
  async function forget(saved) {
    saved.value.state = 'closed'; delete saved.value.connect_url; delete saved.value.snapshot; delete saved.value.last_snapshot;
    saved.row = await save(ACTIVE, saved.value, saved.row);
  }
  async function ensure(threadId, runId, signal, { timeoutSeconds, create = true } = {}) {
    const provider = selectedProvider(env);
    const saved = await read(ACTIVE); let value = saved.value;
    const open = Boolean(value) && !['closed', 'failed'].includes(value.state) && Date.parse(value.expires_at) > now(), ready = open && ['active', 'human'].includes(value.state);
    const owned = open && value.thread_id === threadId && value.local_task_id === local?.id && (!runId || !value.run_id || value.run_id === runId);
    const ended = ready && !owned && await abandoned(value);
    check(!open || value.thread_id === threadId || ended, 'BROWSER_IN_USE', 'The cloud browser is open in another conversation. Finish or close that browser first.', 409);
    if (ready && (value.thread_id === threadId || !ended)) {
      check(sessionProvider(value) === provider, 'BROWSER_PROVIDER_CHANGED', 'Close the existing browser before changing its provider.', 409);
      if (owned) return saved;
      check(ended && runId && !local, 'BROWSER_IN_USE', 'This browser belongs to another active task. Finish that task first.', 409);
      // The next task in the same conversation continues on the page that is
      // already open, with its own references and without another start.
      value.run_id = runId; value.state = 'active'; value.last_active_at = new Date(now()).toISOString(); delete value.pending_key;
      if (value.snapshot) value.snapshot.shown = false;
      saved.row = await save(ACTIVE, value, saved.row); return saved;
    }
    check(!value || !['creating', 'uncertain'].includes(value.state) || Date.parse(value.expires_at) <= now(), 'BROWSER_START_UNCERTAIN', 'The last cloud browser start has not been reconciled. Wait for its bounded session to expire before creating another.', 409);
    check(create, 'BROWSER_NOT_OPEN', 'No website is open in the cloud browser. Open the page with browser_start or browser_open first.', 409);
    if (value?.provider_id && !['closed', 'failed'].includes(value.state)) await release(value, signal);
    const timeout = Math.max(60, Math.min(provider === 'cloudflare' ? 600 : 21600, Math.floor(timeoutSeconds || Number(env.STUDIO_CLOUD_BROWSER_TIMEOUT_SECONDS) || (provider === 'cloudflare' ? 600 : 900))));
    value = { id: randomUUID(), provider, provider_account: accountFor(provider), thread_id: threadId, run_id: runId || null, ...(local ? { local_task_id: local.id } : {}), state: 'creating', created_at: new Date(now()).toISOString(), last_active_at: new Date(now()).toISOString(), expires_at: new Date(now() + timeout * 1000).toISOString() };
    saved.row = await save(ACTIVE, value, saved.row); let created;
    try {
      if (provider === 'cloudflare') {
        created = await cloudflare.createSession(deps, { timeoutSeconds: timeout, signal });
        check(UUID.test(created.id || ''), 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser session is unavailable.', 502);
        value.provider_id = created.id.toLowerCase(); value.connect_url = cloudflare.connection(created.connectUrl, { env, sessionId: value.provider_id }).url; value.state = 'active';
        saved.row = await save(ACTIVE, value, saved.row); return { row: saved.row, value };
      }
      let profile = await read(PROFILE);
      if (!profile.value?.context_id) {
        const made = await api('/v1/contexts', { method: 'POST', body: { projectId: env.BROWSERBASE_PROJECT_ID }, signal });
        check(ID.test(made.id || ''), 'BROWSER_PROVIDER_RESPONSE', 'The persistent browser context is unavailable.', 502);
        profile.value = { context_id: made.id };
        try { await save(PROFILE, profile.value, profile.row); } catch (error) { await api('/v1/contexts/' + made.id, { method: 'DELETE', signal }).catch(() => {}); throw error; }
      }
      created = await api('/v1/sessions', { method: 'POST', body: { projectId: env.BROWSERBASE_PROJECT_ID, keepAlive: true, timeout, browserSettings: { context: { id: profile.value.context_id, persist: true }, viewport: { width: 1280, height: 800 }, recordSession: false, logSession: false, solveCaptchas: false, ignoreCertificateErrors: false }, userMetadata: { pure_session: value.id } }, signal });
      check(ID.test(created.id || '') && (!created.projectId || created.projectId === env.BROWSERBASE_PROJECT_ID), 'BROWSER_PROVIDER_RESPONSE', 'The cloud browser session is unavailable.', 502);
      value.provider_id = created.id; value.connect_url = connectUrl(created.connectUrl); value.state = 'active';
      if (Number.isFinite(Date.parse(created.expiresAt))) value.expires_at = new Date(Math.min(Date.parse(value.expires_at), Date.parse(created.expiresAt))).toISOString();
      saved.row = await save(ACTIVE, value, saved.row); return { row: saved.row, value };
    } catch (error) {
      if (created?.id && (provider === 'cloudflare' ? UUID : ID).test(created.id)) await release({ ...value, provider_id: created.id }, signal).catch(() => {});
      value.state = ['BROWSER_PROVIDER_UNCERTAIN', 'BROWSER_PROVIDER_RESPONSE', 'STOPPED'].includes(error.code) ? 'uncertain' : 'failed'; delete value.connect_url;
      // An unacknowledged acquisition may have happened near the end of the
      // request timeout. Quarantine it for a full provider inactivity window
      // from that last possible start, not merely from our local dispatch.
      if (provider === 'cloudflare' && value.state === 'uncertain') value.expires_at = new Date(Math.max(Date.parse(value.expires_at), now() + timeout * 1000)).toISOString();
      await save(ACTIVE, value, saved.row).catch(() => {}); throw error;
    }
  }
  async function attach(saved, signal, fn) {
    const value = saved.value, ended = 'This browser session ended. Start a new browser session.';
    check(value?.provider_id, 'BROWSER_SESSION_GONE', ended, 410);
    const provider = sessionProvider(value), expired = () => Date.parse(value.expires_at) <= now();
    const expire = async () => { await release(value, signal); await forget(saved); };
    if (expired()) { await expire(); fail('BROWSER_SESSION_GONE', ended, 410, true); }
    let endpoint = value.connect_url;
    // One authenticated lookup confirms that this account owns a new session.
    // Later connections use the same stored account and session, so repeating the
    // lookup before every action would only slow the action down.
    if (provider !== 'cloudflare' || !value.verified) {
      const remote = provider === 'cloudflare' ? await cloudflare.inspectSession(deps, { id: value.provider_id, signal }) : await api('/v1/sessions/' + value.provider_id, { signal });
      check(remote.id === value.provider_id && (provider === 'cloudflare' || !remote.projectId || remote.projectId === env.BROWSERBASE_PROJECT_ID) && remote.status === 'RUNNING', 'BROWSER_SESSION_GONE', ended, 410);
      if (provider === 'cloudflare') value.verified = true; else endpoint = remote.connectUrl || endpoint;
      if (expired()) { await expire(); fail('BROWSER_SESSION_GONE', ended, 410, true); }
    }
    const url = provider === 'cloudflare' ? cloudflare.connection(endpoint, { env, sessionId: value.provider_id }).url : connectUrl(endpoint);
    const client = await (deps.connect || connectCdp)(url, deps, signal, { provider, sessionId: value.provider_id });
    const deadline = setTimeout(() => client.close('session expired'), Math.max(1, Date.parse(value.expires_at) - now())); deadline.unref?.();
    try {
      await client.send('Browser.setDownloadBehavior', provider === 'cloudflare' ? { behavior: 'deny' } : { behavior: 'allow', downloadPath: 'downloads', eventsEnabled: true });
      const result = await fn(client, value);
      if (expired()) fail('BROWSER_SESSION_GONE', 'This browser session reached its time limit and has ended.', 410);
      return result;
    }
    finally { clearTimeout(deadline); client.close(); if (expired()) await expire(); }
  }
  // Until something was sent to the website, a dropped connection is replaced
  // once, on the same session. A session the provider confirms has ended is
  // reported as gone; nothing here starts another browser.
  async function active(saved, signal, fn, untouched = () => true) {
    try { return await attach(saved, signal, fn); }
    catch (error) {
      if (!RECONNECT.has(error.code) || signal?.aborted || !untouched() || saved.value?.state === 'closed' || providerOf(saved.value) !== 'cloudflare') throw error;
      await cloudflare.inspectSession(deps, { id: saved.value.provider_id, signal });
      return attach(saved, signal, fn);
    }
  }
  async function tabs(client) {
    const result = await client.send('Target.getTargets');
    return (result.targetInfos || []).filter(tab => tab.type === 'page' && !tab.url?.startsWith('devtools:')).slice(0, 30);
  }
  async function page(client, value, { opening = false } = {}) {
    const list = await tabs(client); let target = list.find(tab => tab.targetId === value.target_id) || list[0];
    if (!target) { const made = await client.send('Target.createTarget', { url: 'about:blank' }); target = { targetId: made.targetId, url: 'about:blank' }; }
    // An address this browser refused must not stop the next one from opening.
    if (!opening) await browserUrl(target.url || 'about:blank', deps, { blank: true });
    const attached = await client.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const session = attached.sessionId; value.target_id = target.targetId;
    const send = async (method, params = {}, timeoutMs) => { check(Date.parse(value.expires_at) > now(), 'BROWSER_SESSION_GONE', 'This browser session reached its time limit.', 410); return client.send(method, params, session, timeoutMs); };
    const on = (method, listener) => client.on(method, (event, eventSession) => eventSession === session ? listener(event) : undefined);
    const cache = new Map(), loading = new Map(), dialogs = []; let blocked = false, frame;
    on('Fetch.requestPaused', async event => {
      let allowed = false;
      try { const raw = event.request?.url || '', url = new URL(raw); url.hash = ''; network.publicUrl(url.href); if (url.protocol === 'https:') { const key = url.origin; if (!cache.has(key)) cache.set(key, browserUrl(raw, deps)); await cache.get(key); allowed = true; } } catch {}
      if (!allowed) blocked = true;
      await send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? { requestId: event.requestId } : { requestId: event.requestId, errorReason: 'BlockedByClient' });
    });
    // An unanswered website dialog freezes the page. Notices are closed; a question
    // is never accepted for the owner, only cancelled and reported.
    on('Page.javascriptDialogOpening', async event => {
      const accept = ['alert', 'beforeunload'].includes(event.type);
      if (dialogs.length < 5) dialogs.push({ type: safeString(event.type, 20), message: safeString(event.message, 300), answer: accept ? 'closed' : 'cancelled' });
      await send('Page.handleJavaScriptDialog', { accept });
    });
    on('Network.requestWillBeSent', event => { if (PAGE_DATA.has(event.type)) loading.set(event.requestId, event.type === 'Document' && event.frameId === frame); });
    for (const method of ['Network.loadingFinished', 'Network.loadingFailed']) on(method, event => { loading.delete(event.requestId); });
    // The requests of a page that was left are dropped without another event.
    on('Page.frameNavigated', event => { if (event.frame?.id === frame) for (const id of loading.keys()) if (id !== event.frame.loaderId) loading.delete(id); });
    // The page is still paused here, so one round trip can carry its settings. The
    // request guard is confirmed before the page is allowed to run again.
    const [tree] = await Promise.all([
      send('Page.getFrameTree'), send('Page.enable'), send('Network.enable'), send('Network.setBypassServiceWorker', { bypass: true }),
      send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
      // Pausing a page also hides it, and hidden pages run timers once a second and
      // skip lazy content. This keeps the resumed page in its visible state.
      send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {}),
      ...(providerOf(value) === 'cloudflare' ? [send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })] : [])
    ]);
    frame = tree.frameTree.frame.id;
    await send('Page.setWebLifecycleState', { state: 'active' });
    const evaluate = async (fn, argument, object = false, awaitPromise = false) => {
      const isolate = () => send('Page.createIsolatedWorld', { frameId: frame, worldName: 'PURE Studio ' + value.id, grantUniveralAccess: false });
      let world;
      try { world = await isolate(); }
      catch (error) { if (error.code !== 'BROWSER_COMMAND_FAILED') throw error; frame = (await send('Page.getFrameTree')).frameTree.frame.id; world = await isolate(); }
      const result = await send('Runtime.evaluate', { expression: '(' + fn.toString() + ')(' + JSON.stringify(argument ?? null) + ')', contextId: world.executionContextId, returnByValue: !object, awaitPromise, timeout: 8000 });
      check(!result.exceptionDetails && result.result && (object ? result.result.objectId : Object.hasOwn(result.result, 'value')), 'BROWSER_PAGE_CHANGED', 'The page changed. Request a fresh browser snapshot.', 409);
      return object ? result.result.objectId : result.result.value;
    };
    // Reading a page before its data arrives costs a whole extra model step, so wait
    // for its document, scripts and data as well as for its content to stop moving.
    const settle = async ({ quiet = 220, maximum = 2600 } = {}) => {
      const started = Date.now(); let limit = started + maximum;
      // Pages that keep polling would never be idle, so follow a few rounds of data.
      for (let rounds = 4; rounds > 0;) {
        await observe(() => evaluate(untilQuiet, { quiet, maximum: Math.max(quiet, Math.min(1500, limit - Date.now())) }, false, true));
        const waiting = [...loading.keys()];
        if ([...loading.values()].includes(true)) limit = started + Math.max(maximum, 9000); else rounds--;
        if (!waiting.length) return;
        while (waiting.some(id => loading.has(id)) && Date.now() < limit && !client.closed) await pause(40);
        if (Date.now() >= limit) return;
      }
    };
    return { send, evaluate, settle, target, session, dialogs, known: new Set([target, ...list].map(tab => tab.targetId)), blocked: () => blocked, freeze: async () => { await send('Page.setWebLifecycleState', { state: 'frozen' }).catch(() => {}); } };
  }
  // Clocks, carousels and progress bars never stop changing. An element that keeps
  // replacing its own content no longer delays reading the rest of the page.
  function untilQuiet(limits) {
    return new Promise(resolve => {
      let quiet, observer; const changes = new Map();
      const done = () => { clearTimeout(quiet); clearTimeout(maximum); observer?.disconnect(); resolve(true); };
      const maximum = setTimeout(done, limits.maximum);
      const reset = () => { clearTimeout(quiet); quiet = setTimeout(done, limits.quiet); };
      observer = new MutationObserver(records => {
        let fresh = false;
        for (const target of new Set(records.map(record => record.target))) { const count = (changes.get(target) || 0) + 1; changes.set(target, count); if (count <= 3) fresh = true; }
        if (fresh || records.some(record => record.addedNodes.length && !record.removedNodes.length)) reset();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true }); reset();
    });
  }
  // Navigation can destroy an isolated execution world after a successful click.
  // Re-observe the document only; never repeat the effect that caused navigation.
  async function observe(readOnly) {
    for (let attempt = 0; ; attempt++) {
      try { return await readOnly(); }
      catch (error) { if (attempt >= 4 || !['BROWSER_PAGE_CHANGED', 'BROWSER_COMMAND_FAILED'].includes(error.code)) throw error; await pause(75 * 2 ** attempt); }
    }
  }
  function collectSnapshot(input) {
    const clean = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    // What an editable element contains is the owner's input, never its label.
    const label = el => {
      const field = ['input', 'textarea', 'select'].includes(el.localName) || el.isContentEditable || el.getAttribute('role') === 'textbox';
      // A label may wrap its own list or text box. Neither belongs in the name.
      const words = item => { if (!['select', 'textarea'].includes(el.localName)) return item.textContent; let out = ''; const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT); while (walker.nextNode()) if (!el.contains(walker.currentNode)) out += walker.currentNode.nodeValue + ' '; return out; };
      return clean(el.getAttribute('aria-label') || (el.labels && [...el.labels].map(words).join(' ')) || el.getAttribute('title') || el.getAttribute('placeholder')
        || (el.localName === 'input' && ['submit', 'button', 'reset'].includes(el.type) ? el.value : '') || (field ? '' : (el.innerText || el.textContent || el.querySelector('img[alt]')?.alt)) || el.getAttribute('name') || el.localName);
    };
    const sensitive = el => el.type === 'password' || /(?:one-time-code|cc-|password|passcode|verification.?code|secret|token|api.?key|cvv|social.?security)/i.test([el.autocomplete, el.name, el.id, el.getAttribute('aria-label')].join(' '));
    const visible = el => { const rect = el.getBoundingClientRect(), style = getComputedStyle(el); return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'; };
    // A styled checkbox usually hides its real input and leaves only the label.
    const proxy = el => el.localName === 'label' && ['checkbox', 'radio'].includes(el.control?.type) && !visible(el.control);
    const elements = [...document.querySelectorAll('a[href],button,input:not([type="hidden"]),textarea,select,label,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="option"],[role="combobox"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[contenteditable="true"],summary')]
      .filter(el => (el.localName !== 'label' || proxy(el)) && visible(el)).slice(0, 800);
    const references = new Map(), controls = [], previous = globalThis.__pureStudioSnapshot;
    const names = elements.map(label), types = elements.map(el => String(el.type || el.localName || '').slice(0, 40));
    // While the same controls stay on the same page, their references stay valid.
    const same = Boolean(input.keep && previous && previous.nonce === input.keep && previous.href === location.href && previous.origin === performance.timeOrigin && previous.references.size === elements.length
      && elements.every((el, index) => { const entry = previous.references.get(String(index + 1)); return entry?.el === el && entry.name === names[index] && entry.type === types[index]; }));
    const nonce = same ? input.keep : input.nonce;
    elements.forEach((el, index) => {
      const ref = String(index + 1), name = names[index], type = types[index], secure = sensitive(el), state = el.localName === 'label' ? el.control : el, role = el.getAttribute('role');
      references.set(ref, { el, name, type, sensitive: secure });
      const control = { ref: nonce.slice(0, 8) + ':' + ref, label: name, role: role || (el.localName === 'label' ? el.control.type : ({ a: 'link', button: 'button', input: ['submit', 'button', 'reset', 'image'].includes(type) ? 'button' : ['checkbox', 'radio'].includes(type) ? type : 'textbox', textarea: 'textbox', select: 'combobox', summary: 'button' }[el.localName] || el.localName)) };
      if (type === 'textarea' || type !== el.localName && type !== control.role && !type.startsWith('select') && (type !== 'submit' || el.form)) control.type = type;
      if (secure) control.sensitive = true;
      if (el.disabled || state.disabled || el.getAttribute('aria-disabled') === 'true') control.disabled = true;
      if (['checkbox', 'radio'].includes(state.type)) control.checked = Boolean(state.checked);
      else if (el.hasAttribute('aria-checked')) control.checked = el.getAttribute('aria-checked') === 'true';
      if (el.getAttribute('aria-selected') === 'true') control.selected = true;
      if (el.hasAttribute('aria-expanded')) control.expanded = el.getAttribute('aria-expanded') === 'true';
      if (['input', 'textarea'].includes(el.localName) && !['submit', 'button', 'reset', 'image', 'checkbox', 'radio'].includes(type)) { if (el.value) control.filled = true; else if (el.required) control.required = true; }
      try { if (el.matches(':user-invalid')) control.problem = clean(el.validationMessage) || 'Not accepted'; } catch { /* An older engine has no such state to report. */ }
      if (el.localName === 'select') { control.value = clean(el.selectedOptions?.[0]?.label); control.options = [...el.options].slice(0, 40).map(o => ({ label: clean(o.label), value: o.value.slice(0, 200) })); }
      controls.push(control);
    });
    let text = '', nodes = 0; const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && nodes++ < 20000 && text.length < 60000) {
      const parent = walker.currentNode.parentElement;
      if (!parent || parent.closest('script,style,noscript,textarea,input,select,[contenteditable="true"],[hidden],[aria-hidden="true"]') || !visible(parent)) continue;
      text += clean(walker.currentNode.nodeValue) + ' ';
    }
    globalThis.__pureStudioSnapshot = { nonce, references, label, href: location.href, origin: performance.timeOrigin };
    const page = controls.slice(input.offset, input.offset + 80);
    const publicCandidate = !location.search && !location.hash && !document.querySelector('input[type="password"]')
      && !controls.some(el => el.sensitive)
      && ![...document.querySelectorAll('meta[name]')].some(el => /^(robots|purestudioresearch|googlebot|tdm-reservation)$/i.test(el.name)
        && /none|noindex|noarchive|nocache|nosnippet|noai|no-?tdm|max-snippet|unavailable_after|^1$/i.test(el.content));
    return { publicCandidate, title: clean(document.title), url: location.href, text: text.slice(input.text_offset, input.text_offset + 14000), controls: page, next_offset: input.offset + page.length < controls.length ? input.offset + page.length : null, next_text_offset: input.text_offset + 14000 < text.length ? input.text_offset + 14000 : null, viewport: { width: innerWidth, height: innerHeight }, frames: [...document.querySelectorAll('iframe')].slice(0, 10).map(el => ({ title: clean(el.title), url: el.src })), snapshot_id: nonce };
  }
  async function snapshot(p, value, args = {}, keep = null) {
    const nonce = randomBytes(18).toString('base64url');
    const output = await observe(() => p.evaluate(collectSnapshot, { nonce, keep, offset: args.offset || 0, text_offset: args.text_offset || 0 }));
    check([nonce, keep].includes(output?.snapshot_id) && Array.isArray(output.controls), 'BROWSER_PAGE_CHANGED', 'The page changed. Request a fresh browser snapshot.', 409);
    value.snapshot = { id: output.snapshot_id, target_id: value.target_id, created_at: now(), publicCandidate: output.publicCandidate === true && output.url === publicPageUrl(output.url) };
    delete output.publicCandidate;
    value.url = publicPageUrl(output.url); value.title = safeString(output.title);
    output.url = value.url; output.scope = 'main_document'; output.frames = (output.frames || []).map(frame => ({ title: safeString(frame.title), url: publicPageUrl(frame.url) }));
    if (output.frames.length) output.embedded_controls = 'Use manual takeover for controls inside embedded or shadow-root documents.';
    // Bound UTF-8 bytes, not character count: CJK/emoji and dense option lists
    // must fit both the encrypted active record and its durable tool receipt.
    const text = utf8Prefix(output.text, 8000);
    if (text.length < output.text.length) output.next_text_offset = (args.text_offset || 0) + text.length;
    output.text = text;
    for (const control of output.controls) {
      control.role = safeString(control.role, 40);
      while (control.options?.length > 1 && Buffer.byteLength(JSON.stringify(control)) > 6500) { control.options.pop(); control.options_truncated = true; }
    }
    while (output.controls.length > 1 && Buffer.byteLength(JSON.stringify(output)) > 24000) { output.controls.pop(); output.next_offset = (args.offset || 0) + output.controls.length; }
    while (output.frames.length && Buffer.byteLength(JSON.stringify(output)) > 24000) { output.frames.pop(); output.frames_truncated = true; }
    check(Buffer.byteLength(JSON.stringify(output)) <= 24000, 'BROWSER_SNAPSHOT_TOO_LARGE', 'This page needs a narrower browser observation.', 413);
    value.last_snapshot = output; return output;
  }
  // After a step that left the page in place, repeat only what changed. The full
  // observation stays with the viewer and with the saved session.
  function changes(before, after) {
    if (!before || before.snapshot_id !== after.snapshot_id || before.next_offset !== after.next_offset) return after;
    const { controls, text, next_text_offset, ...rest } = after, known = new Map(before.controls.map(control => [control.ref, JSON.stringify(control)]));
    const updated = controls.filter(control => known.get(control.ref) !== JSON.stringify(control)), still = text === before.text && next_text_offset === before.next_text_offset;
    return { ...rest, controls_unchanged: true, ...(updated.length ? { updated_controls: updated } : {}), ...(still ? { text_unchanged: true } : { text, next_text_offset }) };
  }
  // What one operation leaves on screen, for Studio and for the model.
  async function observation(p, client, value, operation, args = {}) {
    const step = STEPS.has(operation), explicit = ['browser_snapshot', 'browser_accessibility'].includes(operation), paging = explicit && Boolean(args.offset || args.text_offset);
    // The model can only reuse references that it was actually given.
    const before = (step || paging) && value.snapshot?.shown === true && value.snapshot.target_id === value.target_id ? value.last_snapshot : null;
    await p.settle(explicit ? { quiet: 90 } : OPENING.has(operation) ? { quiet: 350 } : {});
    const [seen, open] = await Promise.all([snapshot(p, value, explicit ? args : {}, before ? value.snapshot.id : null), step ? tabs(client).catch(() => []) : []]);
    value.snapshot.shown = true;
    const opened = open.map((tab, index) => ({ index, url: publicPageUrl(tab.url), title: safeString(tab.title), id: tab.targetId })).filter(tab => !p.known.has(tab.id)).map(({ id, ...tab }) => tab);
    const { viewport, scope, frames, ...lean } = step && !local ? changes(before, seen) : seen;
    return { ...lean, ...(frames.length ? { frames } : {}), ...(p.blocked() ? { blocked_requests: true } : {}), ...(p.dialogs.length ? { website_dialogs: p.dialogs } : {}), ...(opened.length ? { new_tabs: opened } : {}) };
  }
  function inspectElement(input) {
    const s = globalThis.__pureStudioSnapshot;
    if (!s || s.nonce !== input.nonce || s.href !== location.href || s.origin !== performance.timeOrigin) return { stale: true };
    const entry = s.references.get(input.ref), el = entry?.el;
    if (!el || !el.isConnected || el.disabled) return { stale: true };
    const clean = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 180), name = s.label(el);
    if (name !== entry.name || String(el.type || el.localName || '') !== entry.type) return { stale: true };
    const sensitive = entry.sensitive || el.type === 'password' || /(?:one-time-code|cc-|password|passcode|verification.?code|secret|token|api.?key|cvv)/i.test([el.autocomplete, el.name, el.id].join(' '));
    if (input.scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = el.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, hit = document.elementFromPoint(x, y);
    return { label: name, type: entry.type, tag: el.localName, sensitive, editable: ['input', 'textarea'].includes(el.localName) || el.isContentEditable, x, y, hittable: Boolean(hit && (hit === el || el.contains(hit) || hit.localName === 'label' && hit.control === el)), href: el.localName === 'a' ? el.href : '', form: Boolean(el.form), form_label: clean(el.form?.getAttribute('aria-label') || el.form?.querySelector('button[type="submit"],input[type="submit"]')?.textContent) };
  }
  async function element(p, value, args, human = false) {
    const match = /^\[data-pure-studio-ref="([A-Za-z0-9_-]{8,24}:\d{1,4})"\]$/.exec(args.selector || '');
    const opaque = match?.[1] || args.ref, parts = typeof opaque === 'string' ? /^([A-Za-z0-9_-]{8,24}):(\d{1,4})$/.exec(opaque) : null, ref = parts?.[2];
    check(ref && value.snapshot?.id?.startsWith(parts[1]) && value.snapshot?.target_id === value.target_id && now() - value.snapshot.created_at < 300000, 'BROWSER_STALE_REFERENCE', 'Use a reference from a fresh browser snapshot.', 409);
    const found = await p.evaluate(inspectElement, { nonce: value.snapshot.id, ref, scroll: true });
    check(found && !found.stale, 'BROWSER_STALE_REFERENCE', 'This element changed. Request a fresh browser snapshot.', 409);
    if (found.sensitive && !human) fail('BROWSER_HANDOFF_REQUIRED', 'Continue this secure field yourself in the browser, then return control to Studio.', 409, true);
    return { ...found, ref };
  }
  async function screenshot(p) {
    const result = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 65, fromSurface: true, captureBeyondViewport: false });
    check(typeof result.data === 'string' && result.data.length <= Math.ceil(MAX_IMAGE * 4 / 3) && /^[A-Za-z0-9+/]*={0,2}$/.test(result.data), 'BROWSER_IMAGE_TOO_LARGE', 'The browser image exceeded its limit.', 413);
    return { mime: 'image/jpeg', base64: result.data, width: 1280, height: 800 };
  }
  const files = () => deps.files || require('./studio-files').createStudioFiles({ store, db: deps.db || require('./inventory-db').inventoryDb(), ownerHash: owner });
  function validateOperation(operation, args, human) {
    check(OPERATIONS.includes(operation) && args && typeof args === 'object' && !Array.isArray(args) && Buffer.byteLength(JSON.stringify(args)) <= 40000, 'INVALID_BROWSER_ACTION', 'Choose a supported browser action with bounded arguments.');
    const allowed = {
      browser_start: ['url'], browser_open: ['url', 'new_tab'], browser_snapshot: ['offset', 'text_offset'], browser_accessibility: ['offset', 'text_offset'], browser_click: human ? ['selector', 'ref', 'x', 'y', 'snapshot_id'] : ['selector', 'ref'], browser_fill: ['selector', 'ref', 'text'], browser_key: ['key'], browser_choose: ['selector', 'ref', 'value'], browser_scroll: ['direction', 'pixels'], browser_tabs: ['offset'], browser_select: ['index'], browser_back: [], browser_screenshot: [], browser_upload: ['selector', 'ref', 'file_id'], browser_downloads: ['offset'], browser_download: ['download_id'], browser_handoff: [], browser_close: []
    }[operation];
    check(Object.keys(args).every(key => allowed.includes(key)), 'INVALID_BROWSER_ACTION', 'Use only the documented arguments for this browser action.');
    for (const key of ['offset', 'text_offset']) if (args[key] !== undefined) check(Number.isSafeInteger(args[key]) && args[key] >= 0 && args[key] <= 60000, 'INVALID_BROWSER_ACTION', 'Use nonnegative snapshot offsets.');
    if (['browser_open', 'browser_start'].includes(operation) && (operation === 'browser_open' || args.url !== undefined)) check(typeof args.url === 'string' && args.url.length <= 4096, 'INVALID_BROWSER_ACTION', 'Provide a public HTTPS URL.');
    if (operation === 'browser_fill') check(typeof args.text === 'string' && args.text.length <= 16000, 'INVALID_BROWSER_ACTION', 'Provide at most 16,000 characters.');
    if (operation === 'browser_key') check(Object.hasOwn(KEYS, args.key), 'INVALID_BROWSER_ACTION', 'Choose a supported keyboard key.');
    if (operation === 'browser_scroll') check(['up', 'down', 'left', 'right'].includes(args.direction) && Number.isSafeInteger(args.pixels) && args.pixels >= 1 && args.pixels <= 2000, 'INVALID_BROWSER_ACTION', 'Scroll between 1 and 2,000 pixels.');
    if (operation === 'browser_select') check(Number.isSafeInteger(args.index) && args.index >= 0 && args.index < 30, 'INVALID_BROWSER_ACTION', 'Choose a currently listed tab index.');
    if (operation === 'browser_choose') check(typeof args.value === 'string' && args.value.length <= 200, 'INVALID_BROWSER_ACTION', 'Choose a currently listed option.');
    if (operation === 'browser_upload') check(UUID.test(args.file_id || ''), 'INVALID_BROWSER_ACTION', 'Choose a private Studio file.');
    if (operation === 'browser_download') check(ID.test(args.download_id || ''), 'INVALID_BROWSER_ACTION', 'Choose a currently listed download.');
  }
  async function focused(p) {
    return p.evaluate(() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return { tag: el?.localName, type: el?.type, editable: Boolean(el && ((el.localName === 'input' && !['button','submit','reset','checkbox','radio','file','range','color'].includes(el.type)) || el.localName === 'textarea' || el.isContentEditable)), sensitive: el?.type === 'password' || /(?:one-time-code|cc-|password|passcode|verification.?code|secret|token|api.?key|cvv)/i.test([el?.autocomplete, el?.name, el?.id].join(' ')), form: Boolean(el?.form), label: String(el?.getAttribute('aria-label') || el?.name || (el?.localName === 'button' ? el.innerText || el.textContent : '') || '').slice(0, 180), search: el?.type === 'search' || Boolean(el?.closest('[role="search"]')) }; });
  }
  async function press(p, key) { const [code, keyCode] = KEYS[key]; await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: key === 'Space' ? ' ' : key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: key === 'Space' ? ' ' : key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }); }
  async function click(p, x, y) {
    check(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x < 1280 && y >= 0 && y < 800, 'BROWSER_ELEMENT_OBSCURED', 'The control is outside the browser view. Refresh and try again.', 409);
    // Menus and many buttons only respond once the pointer has arrived.
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async function navigate(p, client, url) {
    let ready = false, outcome;
    client.on('Page.domContentEventFired', (_event, session) => { if (session === p.session) ready = true; });
    try { outcome = await p.send('Page.navigate', { url }, 25000); }
    catch (error) {
      if (error.code !== 'BROWSER_COMMAND_TIMEOUT') throw error;
      await p.send('Page.stopLoading').catch(() => {});
      fail('BROWSER_NAVIGATION_FAILED', 'This website did not respond within 25 seconds. Try it again later or use another source.', 504, true);
    }
    const reason = /^net::(ERR_[A-Z0-9_]{1,60})$/.exec(outcome.errorText || '')?.[1], aborted = reason === 'ERR_ABORTED';
    // A page that never opened changed nothing on the website, so the next step can simply choose another address.
    if (outcome.errorText && !aborted) fail('BROWSER_NAVIGATION_FAILED', reason === 'ERR_BLOCKED_BY_CLIENT' ? 'This website redirected to an address that Studio’s browser does not open.' : 'This website could not be opened' + (reason ? ' (' + reason + ')' : '') + '. Check the address or use another source.', 502, true);
    const until = Date.now() + (aborted ? 1000 : 5000);
    while (!ready && !client.closed && Date.now() < until) await pause(40);
    return aborted;
  }
  async function perform(client, value, operation, args, { human = false, approved = false, receiptKey, signal, onEffect = () => {}, onActed = () => {}, onSeen } = {}) {
    allowOperation(providerOf(value), operation);
    // A local request to submit a form cannot authorize unrelated payments,
    // deletions or permission grants described by an untrusted page.
    const canSubmit = target => approved && (!local || !/\b(purchase|buy|pay|checkout|order|transfer|withdraw|delete|remove|refund|cancel|approve|authorize|grant|subscribe|sign up)\b/i.test(target.label + ' ' + (target.form_label || '')));
    const confirm = label => { const error = network.problem('BROWSER_CONFIRMATION_REQUIRED', 'Confirm this website action before Studio continues.', 409); error.effect_not_started = true; error.review = { label: safeString(label, 180), url: publicPageUrl(value.url), operation }; throw error; };
    if (operation === 'browser_tabs') { const list = await tabs(client); return { content: { tabs: list.map((tab, index) => ({ index, url: publicPageUrl(tab.url), title: safeString(tab.title), active: tab.targetId === value.target_id })) } }; }
    if (operation === 'browser_select') { const list = await tabs(client); check(list[args.index], 'BROWSER_TAB_GONE', 'This tab is no longer available.', 409); value.target_id = list[args.index].targetId; onEffect(); await client.send('Target.activateTarget', { targetId: value.target_id }); }
    if (operation === 'browser_open' && args.new_tab === true) { await browserUrl(args.url, deps); onEffect(); const made = await client.send('Target.createTarget', { url: 'about:blank' }); value.target_id = made.targetId; }
    const opening = OPENING.has(operation) && Boolean(args.url), p = await page(client, value, { opening }), send = p.send; let notice;
    p.send = (method, params, timeoutMs) => { if (EFFECT.test(method)) onEffect(); return send(method, params, timeoutMs); };
    try {
      if (opening) { if (await navigate(p, client, await browserUrl(args.url, deps))) notice = NOTICES.aborted; }
      else if (operation === 'browser_click') {
        if (human && args.x !== undefined) { check(args.snapshot_id === value.snapshot?.id, 'BROWSER_STALE_REFERENCE', 'Refresh the browser view before tapping.', 409); await click(p, args.x, args.y); }
        else { const target = await element(p, value, args, human); check(target.hittable, 'BROWSER_ELEMENT_OBSCURED', 'This control is covered. Refresh the browser view.', 409); if (target.href) await browserUrl(target.href, deps); if (!human && !canSubmit(target) && (DANGEROUS.test(target.label + ' ' + target.form_label) || (target.type === 'submit' && target.form))) confirm(target.label || 'Complete this website action'); await click(p, target.x, target.y); }
      } else if (operation === 'browser_fill') {
        if (args.selector || args.ref) { const target = await element(p, value, args, human); check(target.editable && target.hittable, 'BROWSER_NOT_EDITABLE', 'Choose a visible text field.', 409); await click(p, target.x, target.y); await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }); }
        else check(human, 'BROWSER_STALE_REFERENCE', 'Choose a field from a fresh browser snapshot.', 409);
        const target = await focused(p); check(target.editable || (human && !args.ref && !args.selector), 'BROWSER_NOT_EDITABLE', 'Tap a text field first.', 409); if (target.sensitive && !human) fail('BROWSER_HANDOFF_REQUIRED', 'Continue this secure field yourself, then return control to Studio.', 409, true); await p.send('Input.insertText', { text: args.text });
      } else if (operation === 'browser_key') {
        const target = await focused(p); if ((target.sensitive || target.tag === 'iframe') && !human) fail('BROWSER_HANDOFF_REQUIRED', 'Complete this secure field yourself in the browser.', 409, true); if (!human && !canSubmit(target) && (args.key === 'Enter' && !target.search || args.key === 'Space' && !target.editable && (DANGEROUS.test(target.label) || target.form || ['button','submit'].includes(target.type)))) confirm(target.label || 'Submit this website form'); await press(p, args.key);
      } else if (operation === 'browser_scroll') await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: ['left', 'right'].includes(args.direction) ? args.pixels * (args.direction === 'left' ? -1 : 1) : 0, deltaY: ['up', 'down'].includes(args.direction) ? args.pixels * (args.direction === 'up' ? -1 : 1) : 0 });
      else if (operation === 'browser_choose') {
        const target = await element(p, value, args, human); check(target.tag === 'select', 'BROWSER_NOT_SELECT', 'Choose a select control from the snapshot.', 409);
        onEffect();
        const selected = await p.evaluate(input => { const entry = globalThis.__pureStudioSnapshot?.references.get(input.ref), el = entry?.el; if (!el?.isConnected || el.localName !== 'select' || ![...el.options].some(option => option.value === input.value)) return false; el.value = input.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; }, { ref: target.ref, value: args.value });
        check(selected, 'BROWSER_OPTION_GONE', 'This option changed. Refresh the snapshot.', 409);
      } else if (operation === 'browser_back') {
        const history = await p.send('Page.getNavigationHistory'), entry = history.entries?.[history.currentIndex - 1];
        check(entry, 'BROWSER_NO_HISTORY', 'There is no previous page in this tab.', 409); await browserUrl(entry.url, deps, { blank: true }); await p.send('Page.navigateToHistoryEntry', { entryId: entry.id });
      } else if (operation === 'browser_upload') {
        const target = await element(p, value, args, human); check(target.type === 'file', 'BROWSER_NOT_FILE_INPUT', 'Choose a file input from a fresh browser snapshot.', 409);
        if (!human && !approved) confirm('Share the selected Studio file with this website');
        const downloaded = await files().download({ id: args.file_id });
        check(downloaded.file?.size <= MAX_UPLOAD, 'BROWSER_UPLOAD_TOO_LARGE', 'Cloud browser uploads support files up to 3 MiB. Use paired Chrome for larger files.', 413);
        const response = await (deps.request || network.request)(downloaded.url, { signal, timeoutMs: 15000, maxBytes: MAX_UPLOAD }, deps);
        check(response.status === 200 && response.body.length === downloaded.file.size, 'BROWSER_UPLOAD_FAILED', 'The private file could not be read for upload.', 502);
        if (providerOf(value) === 'cloudflare') {
          await transfer.uploadFile(p, { snapshotId: value.snapshot.id, ref: target.ref, file: downloaded.file, bytes: response.body, human, signal, onEffect });
        } else {
          const filename = 'pure-' + randomBytes(10).toString('hex') + '-' + safeString(downloaded.file.name, 100).replace(/[^A-Za-z0-9._-]/g, '_'), boundary = 'pure' + randomBytes(16).toString('hex');
          const bytes = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + filename + '"\r\nContent-Type: application/octet-stream\r\n\r\n'), response.body, Buffer.from('\r\n--' + boundary + '--\r\n')]);
          await api('/v1/sessions/' + value.provider_id + '/uploads', { method: 'POST', bytes, mime: 'multipart/form-data; boundary=' + boundary, signal });
          const objectId = await p.evaluate(input => globalThis.__pureStudioSnapshot?.references.get(input.ref)?.el, { ref: target.ref }, true);
          try { await p.send('DOM.setFileInputFiles', { files: ['/tmp/.uploads/' + filename], objectId }); } finally { await p.send('Runtime.releaseObject', { objectId }).catch(() => {}); }
        }
      } else if (operation === 'browser_downloads') {
        const response = await api('/v1/downloads?' + new URLSearchParams({ sessionId: value.provider_id, limit: '40', offset: String(args.offset || 0) }), { signal });
        const downloads = (Array.isArray(response.downloads) ? response.downloads : []).filter(item => item.sessionId === value.provider_id && ID.test(item.id || '')).slice(0, 40).map(item => ({ id: item.id, name: safeString(item.filename, 160), mime: safeString(item.mimeType, 100), size: Number(item.size), importable: Number.isSafeInteger(item.size) && item.size >= 0 && item.size <= MAX_DOWNLOAD }));
        return { content: { downloads, next_offset: (args.offset || 0) + downloads.length < response.total ? (args.offset || 0) + downloads.length : null } };
      } else if (operation === 'browser_download') {
        const file = await api('/v1/downloads/' + args.download_id, { signal });
        check(file.sessionId === value.provider_id && file.id === args.download_id, 'BROWSER_DOWNLOAD_FORBIDDEN', 'This download does not belong to your browser session.', 403);
        check(Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= MAX_DOWNLOAD, 'BROWSER_DOWNLOAD_TOO_LARGE', 'Cloud browser downloads support files up to 10 MiB.', 413);
        const bytes = await api('/v1/downloads/' + args.download_id, { signal, binary: true, maxBytes: MAX_DOWNLOAD });
        check(bytes.length === file.size, 'BROWSER_DOWNLOAD_CHANGED', 'The downloaded file changed. Refresh the download list.', 409);
        check(/^[a-f0-9]{64}$/i.test(file.checksum || '') && createHash('sha256').update(bytes).digest('hex') === file.checksum.toLowerCase(), 'BROWSER_DOWNLOAD_CHANGED', 'The downloaded file checksum did not match.', 409);
        const artifact = await files().createArtifact({ requestId: stableUuid('cloud-download:' + owner + ':' + receiptKey), name: safeString(file.filename, 160), mime: safeString(file.mimeType, 100), content: bytes, threadId: value.thread_id, runId: value.run_id || null });
        const id = artifact.file?.id || artifact.id; return { content: { downloaded: true, file: artifact.file || { id } }, artifact_ids: [id] };
      } else if (operation === 'browser_screenshot') {
        const image = await screenshot(p), artifact = await files().createArtifact({ requestId: stableUuid('cloud-screenshot:' + owner + ':' + receiptKey), name: 'browser-screenshot.jpg', mime: image.mime, content: Buffer.from(image.base64, 'base64'), threadId: value.thread_id, runId: value.run_id || null });
        const id = artifact.file?.id || artifact.id; return { content: { captured: true, file_id: id, url: publicPageUrl(value.url) }, artifact_ids: [id] };
      }
      onActed();
      const content = await observation(p, client, value, operation, args);
      if (onSeen) await onSeen(p);
      return { content: { ...content, ...(notice ? { notice } : {}) } };
    } finally { await p.freeze(); }
  }
  // Reads the open page without sending it anything.
  const look = (saved, signal) => active(saved, signal, async (client, value) => { const p = await page(client, value); try { return await observation(p, client, value, 'browser_snapshot'); } finally { await p.freeze(); } });
  async function execute({ operation, args = {}, run_id, thread_id, idempotency_key, approved = false }) {
    needConfig(); validThread(thread_id); validateOperation(operation, args, false);
    if (['browser_open', 'browser_start'].includes(operation) && args.url) await browserUrl(args.url, deps);
    check(typeof idempotency_key === 'string' && idempotency_key.length > 0 && idempotency_key.length <= 200, 'INVALID_BROWSER_REQUEST', 'Browser actions need a stable request identifier.');
    const permitted = () => local ? local.check() : validRun(run_id, thread_id);
    return locked(async signal => {
      if (local) check(!run_id && UUID.test(local.id) && local.thread === thread_id, 'INVALID_BROWSER_RUN', 'Choose a saved local task.');
      const key = 'cloud-browser:receipt:' + vault.digest(idempotency_key), hash = fingerprint({ operation, args, run_id, thread_id });
      const [, receipt] = await Promise.all([permitted(), read(key)]);
      if (receipt.value) {
        check(receipt.value.args_hash === hash, 'BROWSER_REQUEST_CONFLICT', 'This browser request identifier was already used for another action.', 409);
        if (receipt.value.state === 'completed') return receipt.value.result;
        if (local && receipt.value.state === 'human') {
          // Poll a paused receipt without restarting a manually closed session.
          const { value } = await read(ACTIVE);
          check(value?.local_task_id === local.id && value.pending_key === key && value.state === 'human' &&
            Date.parse(value.expires_at) > now(), 'BROWSER_SESSION_GONE', 'This browser session ended.', 410);
          fail('BROWSER_HANDOFF_REQUIRED', 'Finish this step in the browser.', 409, true);
        }
        check(!['started', 'uncertain'].includes(receipt.value.state), 'BROWSER_RESULT_UNCERTAIN', 'This action may already have run. Inspect the browser before requesting a new action; it will not be repeated automatically.', 409);
        if (receipt.value.state === 'approval' && !approved) fail('BROWSER_CONFIRMATION_REQUIRED', 'Confirm this website action before Studio continues.', 409, true);
      }
      const record = { state: 'started', operation, args_hash: hash, run_id, thread_id, created_at: new Date(now()).toISOString() };
      receipt.row = await save(key, record, receipt.row);
      let saved, effect = false, acted = false;
      // The website may already have received this action, so it is never sent
      // again. Read the page over a fresh connection and report what it shows.
      const recheck = async error => {
        if (!acted && error.effect_not_started === true && !TRANSPORT.has(error.code)) throw error;
        let content = null;
        if (!signal.aborted) {
          try { await permitted(); content = await look(saved, signal); }
          catch (failure) { if (failure.code === 'BROWSER_SESSION_GONE' && saved.value.state !== 'closed') await forget(saved).catch(() => {}); }
        }
        if (!content && !acted) throw Object.assign(error, { outcome_unknown: true });
        return { content: { ...content, action_status: acted ? 'completed' : 'unconfirmed', ...(acted && content ? {} : { notice: acted ? NOTICES.unread : OPENING.has(operation) ? NOTICES.opening : NOTICES.action }) } };
      };
      try {
        if (operation === 'browser_close') {
          saved = await current(thread_id);
          if (!saved.value || saved.value.thread_id !== thread_id || ['closed', 'failed'].includes(saved.value.state)) {
            const result = { content: { closed: false }, artifact_ids: [], receipt: { browser_session_id: null, operation, completed_at: new Date(now()).toISOString() } };
            await save(key, { ...record, state: 'completed', result }, receipt.row); return result;
          }
          check(saved.value.local_task_id === local?.id && (!saved.value.run_id || saved.value.run_id === run_id), 'BROWSER_IN_USE', 'This browser belongs to another task.', 409);
          if (['creating', 'uncertain'].includes(saved.value.state) && !saved.value.provider_id && Date.parse(saved.value.expires_at) > now()) fail('BROWSER_RELEASE_UNCERTAIN', 'The cloud service has not confirmed its session identifier. Its automatic timeout remains in force.', 409, true);
        }
        allowOperation(selectedProvider(env), operation);
        saved ||= await ensure(thread_id, run_id, signal, { create: !NEEDS_PAGE.has(operation) });
        if (local) await local.check();
        if (saved.value.state === 'human' || operation === 'browser_handoff') throw Object.assign(network.problem('BROWSER_HANDOFF_REQUIRED', 'The browser is yours. Continue there, then return control to Studio.', 409), { owner_control: saved.value.state === 'human' && !saved.value.pending_key });
        let result;
        if (operation === 'browser_close') { await release(saved.value, signal); await forget(saved); result = { content: { closed: true } }; }
        else {
          for (let replaced = false; !result;) {
            try {
              result = await active(saved, signal, (client, value) => perform(client, value, operation, args, { approved: approved === true, receiptKey: key, signal, onEffect: () => { effect = true; }, onActed: () => { acted = true; } }), () => !effect);
            } catch (error) {
              if (effect && !['BROWSER_HANDOFF_REQUIRED', 'BROWSER_CONFIRMATION_REQUIRED'].includes(error.code)) { result = await recheck(error); break; }
              if (error.code !== 'BROWSER_SESSION_GONE' || signal.aborted) throw error;
              // Only a session the provider confirms has ended is replaced, once, and
              // only when opening a page. Any other step needs the page it lost.
              if (saved.value.state !== 'closed') await forget(saved);
              if (replaced || !OPENING.has(operation) || providerOf(saved.value) !== 'cloudflare') throw error;
              await permitted(); saved = await ensure(thread_id, run_id, signal); replaced = true;
            }
          }
        }
        saved.value.last_active_at = new Date(now()).toISOString(); saved.row = await save(ACTIVE, saved.value, saved.row);
        result = { content: result.content, artifact_ids: result.artifact_ids || [], receipt: { browser_session_id: saved.value.id, operation, completed_at: new Date(now()).toISOString() } };
        await save(key, { ...record, state: 'completed', result }, receipt.row); return result;
      } catch (error) {
        if (['BROWSER_HANDOFF_REQUIRED', 'BROWSER_CONFIRMATION_REQUIRED'].includes(error.code)) {
          // An unrequested submission in a local session must be completed
          // manually. Only a resumed snapshot may complete its receipt.
          const handoff = Boolean(local) || error.code === 'BROWSER_HANDOFF_REQUIRED';
          if (saved) { if (handoff) { saved.value.state = 'human'; saved.value.pending_key ||= key; } saved.row = await save(ACTIVE, saved.value, saved.row); }
          await save(key, { ...record, state: handoff ? 'human' : 'approval', ...(!handoff && error.review ? { review: error.review } : {}) }, receipt.row);
          error.effect_not_started = true; throw error;
        }
        // Nothing reached the website unless an input was dispatched. After that, only
        // the page's own answer can say that nothing changed.
        const unknown = effect && (error.outcome_unknown === true || error.effect_not_started !== true || TRANSPORT.has(error.code));
        await save(key, { ...record, state: unknown ? 'uncertain' : 'retryable', error_code: safeString(error.code, 80) }, receipt.row).catch(() => {});
        if (saved?.value) await save(ACTIVE, saved.value, saved.row).catch(() => {});
        const failure = error?.studioSafe ? error : unknown ? network.problem('BROWSER_OPERATION_UNCERTAIN', 'The browser action did not finish cleanly. Inspect the browser before requesting another change.', 502)
          : network.problem('BROWSER_OPERATION_FAILED', 'The browser could not start this action. Nothing was sent to the website.', 502);
        delete failure.effect_not_started; delete failure.outcome_unknown;
        // Another identical request is refused by its receipt, so it is safe to tell
        // the task that the outcome is unknown and let it inspect the page first.
        throw Object.assign(failure, unknown ? { outcome_unknown: true, recoverable: true } : { effect_not_started: true });
      }
    }, 20000);
  }
  // Owner-only diagnostic: uses the exact production transport, page safety
  // checks and renderer without invoking a model or navigating a saved task.
  async function probe({ thread_id } = {}) {
    needConfig('cloudflare'); validThread(thread_id);
    check(selectedProvider(env) === 'cloudflare', 'BROWSER_PROVIDER_CHANGED', 'The free Cloudflare browser must be selected for this test.', 409);
    return locked(async signal => {
      const currentState = await current(thread_id);
      check(!currentState.value || ['closed','failed'].includes(currentState.value.state) || Date.parse(currentState.value.expires_at) <= now(),
        'BROWSER_BUSY', 'Finish or close the existing browser session before testing a new one.', 409);
      const saved = await ensure(thread_id, null, signal, { timeoutSeconds: 60 });
      let result, failure;
      try {
        result = await active(saved, signal, (client, value) => perform(client, value, 'browser_start', {url:'https://example.com/'}, {signal}));
        check(result.content?.url === 'https://example.com/' && /example domain/i.test(result.content?.title || ''),
          'BROWSER_PROBE_FAILED', 'Cloud browser did not return the expected Example Domain page.', 502);
      } catch (error) { failure = error; throw error; } finally {
        // Release the dedicated test session even when its original signal
        // was cancelled. Keep state quarantined if the provider cannot confirm.
        const cleanup = new AbortController(), timer = setTimeout(() => cleanup.abort(), 12000); timer.unref?.();
        try {
          await release(saved.value,cleanup.signal); await forget(saved);
        } catch (cleanupError) { if (!failure) throw cleanupError; } finally { clearTimeout(timer); }
      }
      return {ok:true,title:result.content.title,url:result.content.url,closed:true};
    }, 10000);
  }
  async function status({ thread_id } = {}) {
    validThread(thread_id);
    if (!configured(env)) return { configured: false, session: null, setup_required: true, fallback: 'paired_chrome' };
    const saved = await read(ACTIVE);
    return { configured: true, session: saved.value?.thread_id === thread_id ? publicState(saved.value) : null, busy: Boolean(saved.value && saved.value.thread_id !== thread_id && ['creating', 'active', 'human', 'uncertain'].includes(saved.value.state) && Date.parse(saved.value.expires_at) > now()), fallback: 'paired_chrome' };
  }
  async function picture(p, observed) {
    return { image: await screenshot(p), url: publicPageUrl(observed.url), title: safeString(observed.title), controls: observed.controls, snapshot_id: observed.snapshot_id };
  }
  async function view(saved, signal, refresh = false) {
    const seen = await active(saved, signal, async (client, value) => {
      const p = await page(client, value);
      try {
        await p.settle(refresh ? {} : { quiet: 90, maximum: 800 });
        return await picture(p, refresh || !value.last_snapshot ? await snapshot(p, value) : value.last_snapshot);
      } finally { await p.freeze(); }
    });
    saved.row = await save(ACTIVE, saved.value, saved.row);
    return { session: publicState(saved.value), ...seen };
  }
  async function frame({ thread_id }) {
    needConfig(); validThread(thread_id);
    return locked(async signal => { const saved = await current(thread_id); check(saved.value?.thread_id === thread_id && ['active', 'human'].includes(saved.value.state), 'BROWSER_NOT_OPEN', 'There is no active browser in this conversation.', 409); return view(saved, signal, saved.value.state === 'human'); });
  }
  async function handoff({ thread_id }) {
    needConfig(); validThread(thread_id);
    return locked(async signal => { const saved = await current(thread_id); check(saved.value?.thread_id === thread_id && ['active', 'human'].includes(saved.value.state), 'BROWSER_NOT_OPEN', 'There is no active browser in this conversation.', 409); saved.value.state = 'human'; saved.value.last_active_at = new Date(now()).toISOString(); saved.row = await save(ACTIVE, saved.value, saved.row); return view(saved, signal, true); }, 20000);
  }
  async function resume({ thread_id }) {
    needConfig(); validThread(thread_id);
    return locked(async signal => {
      const saved = await current(thread_id); check(saved.value?.thread_id === thread_id && saved.value.state === 'human', 'BROWSER_NOT_PAUSED', 'The browser is not waiting for manual control.', 409);
      const fresh = await active(saved, signal, async (client, value) => { const p = await page(client, value); try { await p.settle({ quiet: 90 }); return await snapshot(p, value); } finally { await p.freeze(); } });
      // A secure-field handoff is completed by the human. The paused tool returns
      // this fresh observation; it must never replay the old credential/action.
      if (saved.value.pending_key) {
        const receipt = await read(saved.value.pending_key);
        if (receipt.value?.state === 'human') { await save(saved.value.pending_key, { ...receipt.value, state: 'completed', result: { content: { manual_control_completed: true, ...fresh }, artifact_ids: [], receipt: { browser_session_id: saved.value.id, operation: receipt.value.operation, completed_at: new Date(now()).toISOString() } } }, receipt.row); saved.value.snapshot.shown = true; }
      }
      delete saved.value.pending_key; saved.value.state = 'active'; saved.value.last_active_at = new Date(now()).toISOString(); await save(ACTIVE, saved.value, saved.row);
      return { session: publicState(saved.value), snapshot: fresh };
    }, 20000);
  }
  async function humanInput({ thread_id, operation, args = {}, request_id }) {
    needConfig(); validThread(thread_id); check(UUID.test(request_id || ''), 'INVALID_BROWSER_REQUEST', 'Manual browser input needs a fresh request identifier.');
    const mapped = { click: 'browser_click', type: 'browser_fill', key: 'browser_key', scroll: 'browser_scroll', navigate: 'browser_open', select: 'browser_choose', tab: 'browser_select' }[operation] || operation;
    check(['browser_click', 'browser_fill', 'browser_key', 'browser_scroll', 'browser_open', 'browser_choose', 'browser_select', 'browser_back', 'browser_upload'].includes(mapped), 'INVALID_BROWSER_ACTION', 'Choose a supported manual browser action.');
    validateOperation(mapped, args, true);
    return locked(async signal => {
      const saved = await current(thread_id);
      check(saved.value?.thread_id === thread_id && saved.value.state === 'human', 'BROWSER_MANUAL_CONTROL_REQUIRED', 'Take control of the browser before sending input.', 409);
      const key = 'cloud-browser:human:' + request_id, previous = await read(key);
      if (previous.value) {
        check(previous.value.session_id === saved.value.id && previous.value.operation === mapped, 'BROWSER_REQUEST_CONFLICT', 'This manual input request was already used.', 409);
        if (previous.value.state === 'completed') return view(saved, signal, true);
        check(previous.value.state === 'retryable', 'BROWSER_RESULT_UNCERTAIN', 'This input may already have reached the website. Check the browser before entering it again.', 409);
      }
      const record = { session_id: saved.value.id, operation: mapped, state: 'started', created_at: new Date(now()).toISOString() };
      let row = await save(key, record, previous.row), effect = false, acted = false, seen;
      try {
        await active(saved, signal, (client, value) => perform(client, value, mapped, args, { human: true, approved: true, receiptKey: key, signal, onEffect: () => { effect = true; }, onActed: () => { acted = true; }, onSeen: async p => { seen = await picture(p, value.last_snapshot); } }), () => !effect);
        saved.value.last_active_at = new Date(now()).toISOString(); saved.row = await save(ACTIVE, saved.value, saved.row);
        // Neither cleartext nor a dictionary-testable password hash is journalled.
        await save(key, { ...record, state: 'completed' }, row);
        return { session: publicState(saved.value), ...seen };
      } catch (error) {
        const unknown = effect && !acted && (error.effect_not_started !== true || TRANSPORT.has(error.code));
        if (effect) delete error.effect_not_started;
        row = await save(key, { ...record, state: acted ? 'completed' : unknown ? 'uncertain' : 'retryable' }, row).catch(() => row);
        // The input is never sent twice. The owner can see whether it arrived.
        if ((acted || unknown) && !signal.aborted) {
          const checked = await view(saved, signal, true).catch(() => null);
          if (checked) return { ...checked, ...(acted ? {} : { notice: 'That input was not confirmed. Check the page before entering it again.' }) };
        }
        if (error?.studioSafe) throw error; fail('BROWSER_OPERATION_UNCERTAIN', 'The manual input was not confirmed. Check the browser before entering it again.', 502);
      }
    }, 20000);
  }
  async function close({ thread_id, run_id, local_task_id, reason = 'closed' }) {
    check(vault.configured(env), 'BROWSER_NOT_CONFIGURED', 'Private browser storage needs server setup.', 503); validThread(thread_id);
    return locked(async signal => {
      const saved = await read(ACTIVE);
      if (!saved.value || saved.value.thread_id !== thread_id || (run_id && saved.value.run_id !== run_id) ||
          (local_task_id && saved.value.local_task_id !== local_task_id)) return { closed: false, session: null };
      if (['creating', 'uncertain'].includes(saved.value.state) && !saved.value.provider_id && Date.parse(saved.value.expires_at) > now()) fail('BROWSER_RELEASE_UNCERTAIN', 'The cloud service has not confirmed its session identifier. Its automatic timeout remains in force; another session will not be started meanwhile.', 409);
      if (saved.value.state !== 'closed') await release(saved.value, signal);
      saved.value.state = 'closed'; saved.value.closed_at = new Date(now()).toISOString(); saved.value.reason = ['completed', 'cancelled', 'failed', 'idle', 'expired', 'closed'].includes(reason) ? reason : 'closed';
      delete saved.value.connect_url; delete saved.value.snapshot; delete saved.value.last_snapshot;
      await save(ACTIVE, saved.value, saved.row); return { closed: true, session: publicState(saved.value) };
    }, 5000);
  }
  async function cleanup() {
    if (!vault.configured(env)) return { closed: false };
    const saved = await read(ACTIVE), value = saved.value;
    if (!value || ['closed', 'failed'].includes(value.state)) return { closed: false };
    if (!configured(env, providerOf(value))) return { closed: false };
    let terminal = false;
    if (value.run_id) { const savedRun = await store.getRunState({ runId: value.run_id }); const run = savedRun?.run || savedRun; terminal = !run || run.cancel_requested || ['completed', 'failed', 'cancelled'].includes(run.status); }
    const expired = Date.parse(value.expires_at) <= now(), idle = Date.parse(value.last_active_at) < now() - 300000;
    if (!terminal && !expired && !idle) return { closed: false };
    return close({ thread_id: value.thread_id, run_id: value.run_id, local_task_id: value.local_task_id, reason: expired ? 'expired' : terminal ? 'completed' : 'idle' });
  }
  // A reviewed research source may read visible text already captured in
  // this owner's session. Never create a session or expose controls/cookies.
  async function researchExcerpt({thread_id,url}) {
    validThread(thread_id);
    const {value}=await current(thread_id);
    const page=value?.last_snapshot;
    check(value?.thread_id===thread_id&&value.state==='active'&&Date.parse(value.expires_at)>now()&&
      value.snapshot?.publicCandidate===true&&value.snapshot.created_at>=now()-120000&&
      value.snapshot.target_id===value.target_id&&value.snapshot.id===page?.snapshot_id&&page.url===url&&
      value.url===url&&page.scope==='main_document'&&typeof page.text==='string',
      'BROWSER_REVIEW_REQUIRED','Review a fresh public page snapshot in this conversation first.',409);
    return {text:page.text,captured_at:new Date(value.snapshot.created_at).toISOString()};
  }
  // No interactive provider bearer URL is issued to watch mode or transcripts.
  return { status, execute, frame, handoff, resume, humanInput, close, cleanup, researchExcerpt, probe, live: frame };
}
module.exports = { configured, descriptor, createCloudBrowser, OPERATIONS, browserUrl, publicPageUrl, CdpClient, connectCdp, MAX_UPLOAD, MAX_DOWNLOAD };
