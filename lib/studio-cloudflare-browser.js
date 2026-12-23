'use strict';

// Server-only lifecycle transport. Studio's shared browser core owns the task,
// lock, approvals, receipts and human-input boundary; this module owns no state.
// https://developers.cloudflare.com/browser-run/cdp/session-management/
// https://developers.cloudflare.com/browser-run/cdp/
const network = require('./studio-network');
const ORIGIN = 'https://api.cloudflare.com';
const ACCOUNT = /^[a-f0-9]{32}$/i, SESSION = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_SESSION_SECONDS = 600;
// The free plan starts one browser every 20 seconds. A stated wait of that size
// is worth one more try; anything longer is reported instead.
const MAX_RETRY_MS = 21000;
function fail(code, message, status = 502, notStarted = false) { const error = network.problem(code, message, status); if (notStarted) error.effect_not_started = true; throw error; }
function configured(env = process.env) { return ACCOUNT.test(env.CLOUDFLARE_ACCOUNT_ID || '') && typeof env.CLOUDFLARE_BROWSER_API_TOKEN === 'string' && /^[!-~]{10,512}$/.test(env.CLOUDFLARE_BROWSER_API_TOKEN); }
function account(env = process.env) { if (!configured(env)) fail('BROWSER_NOT_CONFIGURED', 'Cloudflare Browser Run needs its account ID and browser API token in server settings.', 503, true); return env.CLOUDFLARE_ACCOUNT_ID.toLowerCase(); }
function sessionPath(env, id) {
  const base = '/client/v4/accounts/' + account(env) + '/browser-run/devtools/browser';
  if (id === undefined) return base;
  if (!SESSION.test(id || '')) fail('BROWSER_PROVIDER_RESPONSE', 'The cloud browser session identifier is unavailable.', 502, true);
  return base + '/' + id.toLowerCase();
}
function connection(value, { env = process.env, sessionId } = {}) {
  let url; try { url = new URL(value); } catch { fail('BROWSER_PROVIDER_RESPONSE', 'The cloud browser connection is unavailable.'); }
  const expected = sessionPath(env, sessionId);
  if (!SESSION.test(sessionId || '') || url.protocol !== 'wss:' || url.hostname !== 'api.cloudflare.com' || url.username || url.password || url.port || url.pathname !== expected || url.search || url.hash) fail('BROWSER_PROVIDER_RESPONSE', 'The cloud browser connection does not match this account and session.');
  return { url: url.href, headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_BROWSER_API_TOKEN } };
}
// The allowance resets at midnight UTC. Say when that is for the owner.
function resetTime(now = Date.now()) {
  const next = new Date(now); next.setUTCHours(24, 0, 0, 0);
  return next.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' });
}
function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(Object.assign(network.problem('BROWSER_STOPPED', 'The browser operation stopped.', 409), { effect_not_started: true })); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, milliseconds);
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  });
}
async function request(deps, path, method, signal) {
  const env = deps.env || process.env, base = sessionPath(env);
  const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
  if (!(method === 'POST' && new RegExp('^' + base + '\\?keep_alive=\\d+&recording=false$').test(path) || method === 'GET' && new RegExp('^' + base + '/' + id + '/json/list$').test(path) || method === 'DELETE' && new RegExp('^' + base + '/' + id + '$').test(path))) fail('BROWSER_PROVIDER_PATH', 'Unsupported Cloudflare browser operation.', 400, true);
  let response;
  try { response = await (deps.request || network.request)(ORIGIN + path, { method, timeoutMs: method === 'POST' ? 20000 : 10000, maxBytes: 1048576, signal, accept: 'application/json', headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_BROWSER_API_TOKEN } }, deps); }
  catch (error) { if (error?.code === 'STOPPED') throw error; fail('BROWSER_PROVIDER_UNCERTAIN', 'Cloudflare did not confirm this browser request. Existing work will not be repeated automatically.'); }
  if (response.status < 200 || response.status >= 300) {
    if (response.status >= 500 && method === 'POST') fail('BROWSER_PROVIDER_UNCERTAIN', 'Cloudflare did not confirm whether this browser started. Another browser will not be created until its bounded session can expire.');
    if (response.status === 429) {
      const daily = /browser time limit exceeded for today|daily.{0,30}(?:limit|quota)/i.test(String(response.text || ''));
      const seconds = /^\d{1,5}$/.test(response.headers?.['retry-after'] || '') ? Math.max(1, Number(response.headers['retry-after'])) : 0;
      const error = network.problem(daily ? 'BROWSER_DAILY_LIMIT' : 'BROWSER_CAPACITY', daily ? 'Cloudflare’s free daily browser allowance is used up. It resets at ' + resetTime() + ' Toronto time; Studio will not switch to a paid browser.'
        : 'Cloudflare’s browser capacity or free allowance is currently unavailable. Try again ' + (seconds ? 'in ' + seconds + ' seconds' : 'later') + '; Studio will not switch to a paid browser.', 429);
      throw Object.assign(error, { effect_not_started: true }, !daily && seconds ? { retry_after_ms: seconds * 1000 } : {});
    }
    const gone = [404, 410].includes(response.status), access = [401, 403].includes(response.status);
    fail(gone ? 'BROWSER_SESSION_GONE' : access ? 'BROWSER_PROVIDER_ACCESS' : 'BROWSER_PROVIDER_FAILED', gone ? 'This browser session ended. Start a new browser session.' : access ? 'Cloudflare Browser Run could not authorize this account. Check its browser API token and account access.' : 'Cloudflare Browser Run could not complete this request.', gone ? 410 : 503, true);
  }
  if (response.status === 204) return method === 'DELETE' ? { status: 'closed' } : {};
  let data; try { data = JSON.parse(response.text ?? response.body.toString('utf8')); } catch { fail('BROWSER_PROVIDER_RESPONSE', 'Cloudflare returned an invalid browser response.'); }
  if (!data || typeof data !== 'object') fail('BROWSER_PROVIDER_RESPONSE', 'Cloudflare returned an invalid browser response.');
  return data;
}
async function createSession(deps, { timeoutSeconds, signal } = {}) {
  if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > MAX_SESSION_SECONDS) fail('INVALID_BROWSER_TIMEOUT', 'Cloudflare browser sessions are limited to ten minutes.', 400, true);
  const start = () => request(deps, sessionPath(deps.env) + '?keep_alive=' + timeoutSeconds * 1000 + '&recording=false', 'POST', signal);
  // A 429 confirms that nothing was started, so this cannot create a second browser.
  const data = await start().catch(async error => {
    if (!(error.retry_after_ms <= MAX_RETRY_MS)) throw error;
    await wait(error.retry_after_ms, signal); return start();
  });
  // The authenticated account-scoped create response supplies the session ID.
  // Construct the documented browser-level CDP endpoint ourselves. Provider
  // debugger URLs may use alternate representations or contain viewer tokens;
  // never follow or persist one. The core inspects this exact account and session
  // before its first CDP connection, and connection() remains strictly validated.
  const id = data.sessionId;
  return { id, connectUrl: SESSION.test(id || '') ? 'wss://api.cloudflare.com' + sessionPath(deps.env, id) : null };
}
async function inspectSession(deps, { id, signal }) {
  const targets = await request(deps, sessionPath(deps.env, id) + '/json/list', 'GET', signal);
  if (!Array.isArray(targets)) fail('BROWSER_PROVIDER_RESPONSE', 'Cloudflare returned an invalid session state.');
  // Target bearer URLs are deliberately discarded; the browser-level endpoint
  // is bound to our stored account/session and authenticated only server-side.
  return { id, status: 'RUNNING' };
}
async function releaseSession(deps, { id, signal }) {
  try {
    const result = await request(deps, sessionPath(deps.env, id), 'DELETE', signal);
    if (!['closing', 'closed'].includes(result.status)) fail('BROWSER_PROVIDER_RESPONSE', 'Cloudflare has not confirmed that the browser is closing.');
  } catch (error) { if (error.code !== 'BROWSER_SESSION_GONE') throw error; }
}
module.exports = { configured, account, connection, createSession, inspectSession, releaseSession, MAX_SESSION_SECONDS };
