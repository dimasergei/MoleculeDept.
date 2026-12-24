'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM, CookieJar } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../admin-auth.js'), 'utf8');
const legacy = 'browser-existing-admin-secret-'.repeat(2);
const passphrase = 'a calm admin passphrase 🪷';
const adminUsername = 'ownerfixture';
const adminIdentity = { username: adminUsername, role: 'ADMIN', workspaces: ['home', 'orders', 'marketing', 'inventory', 'studio'] };
const setupToken = 'v2.1794916800.' + 'a'.repeat(43) + '.orders.' + 'b'.repeat(43);
const settle = () => new Promise(resolve => setImmediate(resolve));
function server() {
  const jar = new CookieJar(), calls = [], sessions = new Map(); let issued = 0;
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, async json() { return body; } });
  const api = { jar, calls, sessions, identity: adminIdentity, setupToken, passwordConfigured: false, password: passphrase, setupUsed: false, pendingStatus: null, deferStatus: false,
    async fetch(window, input, options = {}) {
      const url = new URL(input, window.location.href), headers = new Headers(options.headers || {});
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ path: url.pathname + url.search, method: options.method || 'GET', headers, body });
      const cookie = jar.getCookieStringSync(url.href).match(/(?:^|; )__Host-pure_admin=([^;]+)/)?.[1];
      const session = cookie && sessions.get(cookie);
      if (!url.searchParams.has('admin_auth')) {
        if (!session) return json(401, { error: 'Unauthorized.' });
        if (options.method && options.method !== 'GET' && headers.get('x-pure-admin-csrf') !== session.csrf) return json(403, { error: 'Missing CSRF' });
        return json(200, { ok: true });
      }
      if (!body) {
        const result = json(200, session ? { authenticated: true, csrf_token: session.csrf, expires_at: '2026-11-24T12:00:00Z', ...session.identity } : { authenticated: false, password_configured: api.passwordConfigured });
        if (api.deferStatus) { api.deferStatus = false; return new Promise(resolve => { api.pendingStatus = () => resolve(result); }); }
        return result;
      }
      if (body.action === 'request_setup') return json(202, { requested: true, message: 'A password setup link has been sent to your admin email. It expires in 30 minutes.' });
      if (['bootstrap', 'password_login', 'set_password'].includes(body.action)) {
        if (body.action === 'bootstrap' && headers.get('x-admin-password') !== legacy) return json(401, { error: 'Unauthorized.' });
        if (body.action === 'password_login' && (!api.passwordConfigured || body.password !== api.password || body.username !== api.identity.username)) return json(401, { error: 'Incorrect admin password.' });
        if (body.action === 'set_password') {
          if (body.token !== api.setupToken || api.setupUsed) return json(401, { error: 'This password setup link has expired or has already been used. Request a new link.' });
          api.setupUsed = true; api.password = body.password; api.passwordConfigured = true; sessions.clear();
        }
        const token = 'test-session-' + (++issued), csrf = 'csrf-' + issued;
        sessions.set(token, { csrf, identity: api.identity });
        jar.setCookieSync(`__Host-pure_admin=${token}; Path=/; Secure; HttpOnly; SameSite=Strict`, url.href);
        return json(200, { authenticated: true, csrf_token: csrf, expires_at: '2026-11-24T12:00:00Z', ...api.identity, ...(body.action === 'set_password' ? { return_to: window.location.pathname } : {}) });
      }
      if (body.action === 'logout') {
        if (session && headers.get('x-pure-admin-csrf') !== session.csrf) return json(403, { error: 'Missing CSRF' });
        if (cookie) sessions.delete(cookie);
        jar.setCookieSync('__Host-pure_admin=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict', url.href);
        return json(200, { authenticated: false });
      }
      return json(400, { error: 'Unexpected test action' });
    }
  };
  return api;
}
function browser(api, page, fragment = '', actualMarkup = false) {
  const html = actualMarkup ? fs.readFileSync(path.join(__dirname, '..', page), 'utf8') : '<!doctype html><html><body></body></html>';
  const dom = new JSDOM(html, { url: 'https://www.moleculedept.com/' + page + fragment, runScripts: 'outside-only', cookieJar: api.jar });
  dom.window.Headers = Headers;
  dom.window.fetch = (url, options) => api.fetch(dom.window, url, options);
  dom.window.eval(source);
  return dom;
}
function bindDashboard(dom, workspace) {
  const prefix = ['home', 'marketing'].includes(workspace) ? 'mk-' : workspace === 'inventory' ? 'iv-' : workspace === 'studio' ? 'st-' : '', doc = dom.window.document;
  const options = {
    form: doc.getElementById(prefix + 'login-form'), heading: doc.getElementById(prefix + 'login-heading'),
    description: doc.getElementById(prefix + 'login-description'), status: doc.getElementById(prefix + 'login-status'),
    error: doc.getElementById(prefix + 'login-error'), workspace, opened: 0,
    async onAuthenticated() { options.opened++; }
  };
  options.form.querySelector('[data-admin-username]').value = adminUsername;
  dom.window.PureAdminAuth.bindForm(options);
  return {
    ...options, options,
    username: options.form.querySelector('[data-admin-username]'),
    password: options.form.querySelector('[data-admin-password]'),
    confirm: options.form.querySelector('[data-admin-password-confirm]'),
    confirmField: options.form.querySelector('[data-admin-confirm-field]'),
    setup: options.form.querySelector('[data-admin-request-setup]'),
    submit: options.form.querySelector('[type="submit"]'),
    send() { options.form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); }
  };
}

test('an existing browser password migrates once, is cleared, and one HttpOnly session authorizes both admin pages', async () => {
  const api = server(), orders = browser(api, 'admin-orders.html'), marketing = browser(api, 'admin-marketing.html');
  try {
    orders.window.sessionStorage.setItem('altapure_admin_password', legacy);
    assert.equal(await orders.window.PureAdminAuth.ready(), true);
    assert.equal(orders.window.sessionStorage.getItem('altapure_admin_password'), null);
    assert.equal(await marketing.window.PureAdminAuth.ready(), true);
    assert.equal(api.calls.filter(c => c.body?.action === 'bootstrap').length, 1);
    assert.equal(api.calls.filter(c => c.body?.action === 'request_setup').length, 0);
    assert.ok(!orders.window.document.cookie.includes('__Host-pure_admin'));
    assert.equal((await orders.window.PureAdminAuth.fetch('/api/admin-orders')).status, 200);
    assert.equal((await marketing.window.PureAdminAuth.fetch('/api/customer-config?marketing=admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
    assert.equal(api.calls.at(-1).headers.get('x-pure-admin-csrf'), 'csrf-1');
    assert.equal(api.calls.at(-1).headers.has('x-admin-password'), false);
    assert.ok(!orders.window.location.href.includes(legacy));
    await assert.rejects(orders.window.PureAdminAuth.fetch('https://evil.example/api'), /must stay on this site/);
  } finally { orders.window.close(); marketing.window.close(); }
});

test('a setup proof is scrubbed synchronously and opening it neither signs in nor requests mail', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html', '#pure_admin_setup=' + setupToken);
  try {
    assert.equal(dom.window.location.hash, '', 'scrub before ready or any network request');
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
    assert.equal(dom.window.PureAdminAuth.pendingSetup, true);
    dom.window.dispatchEvent(new dom.window.Event('focus'));
    await settle();
    assert.equal(api.calls.length, 0, 'a mail scanner cannot consume the proof');
    await assert.rejects(dom.window.PureAdminAuth.setPassword('short', 'short'), /12 to 128/);
    await assert.rejects(dom.window.PureAdminAuth.setPassword(passphrase, passphrase + '!'), /do not match/);
    await assert.rejects(dom.window.PureAdminAuth.setPassword('🔐'.repeat(129), '🔐'.repeat(129)), /12 to 128/);
    assert.equal(api.calls.length, 0);
    const unicodePassword = '🔐'.repeat(12);
    assert.equal(await dom.window.PureAdminAuth.setPassword(unicodePassword, unicodePassword), true);
    assert.equal(dom.window.PureAdminAuth.pendingSetup, false);
    assert.deepEqual(api.calls[0].body, { action: 'set_password', token: setupToken, password: unicodePassword });
    assert.equal(api.calls.filter(c => c.body?.action === 'request_setup').length, 0);
    assert.equal(dom.window.sessionStorage.length, 0);
    assert.doesNotMatch(JSON.stringify(dom.window.localStorage), /v2\.|🔐/);
  } finally { dom.window.close(); }
});

test('legacy, duplicated and invalid fragments never grant access and offer a deliberate fresh setup request', async () => {
  for (const hash of ['#pure_admin=old-v1-proof', '#pure_admin_setup=v1.old', '#pure_admin_setup=' + setupToken + '&pure_admin_setup=' + setupToken]) {
    const api = server(), dom = browser(api, 'admin-orders.html', hash, true);
    try {
      const form = bindDashboard(dom, 'orders');
      await settle();
      assert.equal(dom.window.location.hash, '');
      assert.equal(dom.window.PureAdminAuth.pendingSetup, false);
      assert.equal(dom.window.PureAdminAuth.authenticated, false);
      assert.equal(api.calls.length, 0);
      assert.match(form.error.textContent, /Request a new password setup link/);
      form.setup.click(); await settle();
      assert.deepEqual(api.calls[0].body, { action: 'request_setup', username: adminUsername, return_to: 'orders' });
      assert.equal(form.status.hidden, false);
      assert.doesNotMatch(form.status.textContent, /@/);
    } finally { dom.window.close(); }
  }
});

test('all five dashboard forms request setup only after a click and use the correct workspace', async () => {
  for (const workspace of ['home', 'orders', 'marketing', 'inventory', 'studio']) {
    const api = server(), dom = browser(api, 'admin-' + workspace + '.html', '', true);
    try {
      const form = bindDashboard(dom, workspace);
      await settle();
      assert.equal(dom.window.PureAdminAuth.passwordConfigured, false);
      assert.equal(api.calls.length, 1);
      assert.equal(api.calls[0].method, 'GET');
      assert.equal(form.submit.disabled, false);
      assert.equal(form.password.disabled, false);
      assert.equal(form.confirmField.hidden, true);
      assert.equal(form.confirm.disabled, true);
      assert.equal(form.setup.disabled, false);
      form.setup.click(); await settle();
      assert.deepEqual(api.calls.at(-1).body, { action: 'request_setup', username: adminUsername, return_to: workspace });
      assert.match(form.status.textContent, /expires in 30 minutes/);
      assert.equal(form.options.opened, 0);
      assert.equal(dom.window.PureAdminAuth.authenticated, false);
    } finally { dom.window.close(); }
  }
});

test('all five dashboard password forms reject mistakes, clear passwords, then sign in without sending email', async () => {
  for (const workspace of ['home', 'orders', 'marketing', 'inventory', 'studio']) {
    const api = server(); api.passwordConfigured = true;
    const dom = browser(api, 'admin-' + workspace + '.html', '', true);
    try {
      const form = bindDashboard(dom, workspace);
      await settle();
      assert.equal(form.password.autocomplete, 'current-password');
      assert.equal(form.submit.disabled, false);
      form.password.value = 'mistyped password'; form.send(); await settle();
      assert.equal(form.password.value, '');
      assert.match(form.error.textContent, /Incorrect admin password/);
      assert.equal(form.options.opened, 0);
      form.password.value = passphrase; form.send(); await settle();
      assert.equal(dom.window.PureAdminAuth.authenticated, true);
      assert.equal(form.password.value, '');
      assert.equal(form.error.hidden, true);
      assert.equal(form.options.opened, 1);
      assert.equal(api.calls.filter(c => c.body?.action === 'request_setup').length, 0);
      assert.equal(api.calls.at(-1).body.password, passphrase);
      assert.equal(dom.window.sessionStorage.length, 0);
    } finally { dom.window.close(); }
  }
});

test('setup forms require matching new passwords and submit the one-time proof only with a password', async () => {
  const api = server(), dom = browser(api, 'admin-marketing.html', '#pure_admin_setup=' + setupToken, true);
  try {
    const form = bindDashboard(dom, 'marketing'); await settle();
    assert.equal(form.password.autocomplete, 'new-password');
    assert.equal(form.confirmField.hidden, false);
    assert.equal(form.confirm.required, true);
    assert.equal(form.submit.textContent, 'Save password and enter');
    assert.equal(api.calls.length, 0);
    form.password.value = passphrase; form.confirm.value = 'a different passphrase'; form.send(); await settle();
    assert.match(form.error.textContent, /do not match/);
    assert.equal(api.calls.length, 0);
    assert.equal(form.password.value, '');
    assert.equal(form.confirm.value, '');
    form.password.value = passphrase; form.confirm.value = passphrase; form.send(); form.send(); await settle();
    assert.equal(api.calls.filter(c => c.body?.action === 'set_password').length, 1, 'double-submit cannot consume a proof twice');
    assert.equal(form.options.opened, 1);
    assert.equal(form.password.value, '');
    assert.equal(form.confirm.value, '');
  } finally { dom.window.close(); }
});

test('an expired setup proof shows its error and lets the user request a replacement', async () => {
  const api = server(); api.setupUsed = true;
  const dom = browser(api, 'admin-orders.html', '#pure_admin_setup=' + setupToken, true);
  try {
    const form = bindDashboard(dom, 'orders'); await settle();
    form.password.value = passphrase; form.confirm.value = passphrase; form.send(); await settle();
    assert.equal(dom.window.PureAdminAuth.pendingSetup, false);
    assert.match(form.error.textContent, /expired or has already been used/);
    assert.equal(form.confirmField.hidden, true);
    assert.equal(form.options.opened, 0);
    form.setup.click(); await settle();
    assert.equal(api.calls.at(-1).body.action, 'request_setup');
    assert.equal(form.status.hidden, false);
  } finally { dom.window.close(); }
});

test('cross-tab password sign-in unlocks an already open second workspace and logout locks it again', async () => {
  const api = server(); api.passwordConfigured = true;
  const orders = browser(api, 'admin-orders.html'), marketing = browser(api, 'admin-marketing.html');
  try {
    assert.equal(await marketing.window.PureAdminAuth.ready(), false);
    const events = [];
    marketing.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
    await orders.window.PureAdminAuth.ready();
    await orders.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    marketing.window.dispatchEvent(new marketing.window.StorageEvent('storage', { key: 'pure_admin_session_change', newValue: '1' }));
    await settle();
    assert.equal(marketing.window.PureAdminAuth.authenticated, true);
    assert.equal(await marketing.window.PureAdminAuth.ready(), true);
    assert.ok(events.includes(true));
    await orders.window.PureAdminAuth.logout();
    marketing.window.dispatchEvent(new marketing.window.StorageEvent('storage', { key: 'pure_admin_session_change', newValue: '2' }));
    await settle();
    assert.equal(marketing.window.PureAdminAuth.authenticated, false);
    assert.equal(events.at(-1), false);
    await assert.rejects(marketing.window.PureAdminAuth.fetch('/api/customer-config?marketing=admin'), /Sign in/);
  } finally { orders.window.close(); marketing.window.close(); }
});

test('a tab opened before password setup can still use the password form after a shared-session logout', async () => {
  const api = server(), marketing = browser(api, 'admin-marketing.html', '', true);
  const orders = browser(api, 'admin-orders.html', '#pure_admin_setup=' + setupToken);
  try {
    const form = bindDashboard(marketing, 'marketing'); await settle();
    assert.equal(form.submit.disabled, false);
    await orders.window.PureAdminAuth.ready();
    await orders.window.PureAdminAuth.setPassword(passphrase, passphrase);
    marketing.window.dispatchEvent(new marketing.window.StorageEvent('storage', { key: 'pure_admin_session_change', newValue: 'setup-complete' }));
    await settle();
    assert.equal(marketing.window.PureAdminAuth.authenticated, true);
    await marketing.window.PureAdminAuth.logout();
    assert.equal(form.password.disabled, false);
    assert.equal(form.submit.disabled, false);
    form.password.value = passphrase; form.send(); await settle();
    assert.equal(marketing.window.PureAdminAuth.authenticated, true);
  } finally { orders.window.close(); marketing.window.close(); }
});

test('a delayed pre-logout status response cannot restore a revoked client session', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    await dom.window.PureAdminAuth.ready();
    api.deferStatus = true;
    const pending = dom.window.PureAdminAuth.refresh();
    await settle();
    await dom.window.PureAdminAuth.logout();
    api.pendingStatus();
    await pending;
    assert.equal(dom.window.PureAdminAuth.authenticated, false);
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
  } finally { dom.window.close(); }
});

test('focus, storage and native refresh calls share one session request', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    await dom.window.PureAdminAuth.ready();
    const initialReads = api.calls.filter(call => call.method === 'GET').length, events = [];
    dom.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
    api.deferStatus = true;
    const first = dom.window.PureAdminAuth.refresh(), second = dom.window.PureAdminAuth.refresh();
    dom.window.dispatchEvent(new dom.window.Event('focus'));
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'pure_admin_session_change', newValue: 'shared-check' }));
    await settle();
    assert.equal(first, second);
    assert.equal(api.calls.filter(call => call.method === 'GET').length, initialReads + 1);
    api.pendingStatus(); assert.equal(await first, true); await settle();
    assert.deepEqual(events, [true]);
  } finally { dom.window.close(); }
});

test('native refresh during initial authentication joins the existing request', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    api.deferStatus = true;
    const initial = dom.window.PureAdminAuth.ready(), foreground = dom.window.PureAdminAuth.refresh();
    await settle();
    assert.equal(initial, foreground); assert.equal(api.calls.length, 1);
    api.pendingStatus(); assert.equal(await foreground, false);
  } finally { dom.window.close(); }
});

test('a foreground check waits for sign-in instead of superseding its result', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    await dom.window.PureAdminAuth.ready();
    const fetch = api.fetch.bind(api); let release;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'password_login') await held;
      return fetch(window, input, options);
    };
    const login = dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase); await settle();
    const foreground = dom.window.PureAdminAuth.refresh();
    dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key: 'pure_admin_session_change', newValue: 'during-login' }));
    await settle(); assert.equal(api.calls.filter(call => call.method === 'GET').length, 1);
    release(); assert.equal(await login, true); assert.equal(await foreground, true);
    assert.equal(dom.window.PureAdminAuth.username, adminUsername);
    assert.equal(await dom.window.PureAdminAuth.ready(), true);
  } finally { dom.window.close(); }
});

test('a foreground check waits for logout and cannot keep a signed-out session open', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    await dom.window.PureAdminAuth.ready();
    const reads = api.calls.filter(call => call.method === 'GET').length, fetch = api.fetch.bind(api); let release;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'logout') await held;
      return fetch(window, input, options);
    };
    const logout = dom.window.PureAdminAuth.logout(); await settle();
    const foreground = dom.window.PureAdminAuth.refresh(); await settle();
    assert.equal(api.calls.filter(call => call.method === 'GET').length, reads);
    release(); await logout; assert.equal(await foreground, false);
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
  } finally { dom.window.close(); }
});

test('login followed by logout serializes the HTTP writes and never publishes the superseded login', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    const auth = dom.window.PureAdminAuth; await auth.ready();
    const fetch = api.fetch.bind(api); let release;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'password_login') await held;
      return fetch(window, input, options);
    };
    const events = [];
    dom.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
    const login = auth.passwordLogin(adminUsername, passphrase); await settle();
    const earlyRefresh = auth.refresh(), logout = auth.logout(), ready = auth.ready(), lateRefresh = auth.refresh();
    await settle();
    assert.equal(api.calls.filter(call => call.body?.action === 'logout').length, 0, 'logout must wait for the server-issued login session');
    release();
    assert.deepEqual(await Promise.all([login, earlyRefresh, logout, ready, lateRefresh]), [false, false, false, false, false]);
    assert.deepEqual(api.calls.filter(call => call.body).map(call => call.body.action), ['password_login', 'logout']);
    assert.equal(api.calls.find(call => call.body?.action === 'logout').headers.get('x-pure-admin-csrf'), 'csrf-1');
    assert.deepEqual(events, [false], 'the superseded account must never unlock the workspace');
    assert.equal(api.sessions.size, 0); assert.equal(await auth.refresh(), false);
  } finally { dom.window.close(); }
});

test('an in-flight legacy migration cannot issue a session after a queued logout', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    const auth = dom.window.PureAdminAuth, fetch = api.fetch.bind(api); let release;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'bootstrap') await held;
      return fetch(window, input, options);
    };
    const initial = auth.ready(); await settle();
    const events = [];
    dom.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
    const logout = auth.logout(), ready = auth.ready(), refresh = auth.refresh(); await settle();
    assert.equal(api.calls.filter(call => call.body?.action === 'logout').length, 0);
    release();
    assert.deepEqual(await Promise.all([initial, logout, ready, refresh]), [false, false, false, false]);
    assert.deepEqual(api.calls.filter(call => call.body).map(call => call.body.action), ['bootstrap', 'logout']);
    assert.equal(api.calls.find(call => call.body?.action === 'logout').headers.get('x-pure-admin-csrf'), 'csrf-1');
    assert.deepEqual(events, [false]);
    assert.equal(dom.window.sessionStorage.getItem('altapure_admin_password'), null);
    assert.equal(api.sessions.size, 0); assert.equal(await auth.refresh(), false);
  } finally { dom.window.close(); }
});

test('ready and refresh follow the latest queued session mutation through login, logout and login', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    const auth = dom.window.PureAdminAuth; await auth.ready();
    const fetch = api.fetch.bind(api); let release, firstLogin = true;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'password_login' && firstLogin) { firstLogin = false; await held; }
      return fetch(window, input, options);
    };
    const events = [];
    dom.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
    const first = auth.passwordLogin(adminUsername, passphrase); await settle();
    const earlyReady = auth.ready(), earlyRefresh = auth.refresh(), logout = auth.logout(), last = auth.passwordLogin(adminUsername, passphrase);
    release();
    assert.deepEqual(await Promise.all([first, earlyReady, earlyRefresh, logout, last]), [true, true, true, true, true]);
    assert.deepEqual(api.calls.filter(call => call.body).map(call => call.body.action), ['password_login', 'logout', 'password_login']);
    assert.deepEqual(events, [true], 'only the final requested account state is published');
    assert.equal(api.sessions.size, 1); assert.equal(auth.authenticated, true);
    assert.equal((await auth.fetch('/api/admin-orders', { method: 'POST' })).status, 200);
    assert.equal(api.calls.at(-1).headers.get('x-pure-admin-csrf'), 'csrf-2');
  } finally { dom.window.close(); }
});

test('a failed earlier sign-in does not prevent a queued logout from completing', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    const auth = dom.window.PureAdminAuth; await auth.ready();
    const fetch = api.fetch.bind(api); let release;
    const held = new Promise(resolve => { release = resolve; });
    api.fetch = async (window, input, options = {}) => {
      if (options.body && JSON.parse(options.body).action === 'password_login') await held;
      return fetch(window, input, options);
    };
    const failed = auth.passwordLogin(adminUsername, 'incorrect-password'); await settle();
    const logout = auth.logout(); release();
    assert.deepEqual(await Promise.all([failed, logout]), [false, false]);
    assert.equal(auth.authenticated, false); assert.equal(await auth.ready(), false);
    assert.deepEqual(api.calls.filter(call => call.body).map(call => call.body.action), ['password_login', 'logout']);
  } finally { dom.window.close(); }
});

test('a failed obsolete session read cannot clear a successful newer login', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    await dom.window.PureAdminAuth.ready();
    const fetch = api.fetch.bind(api); let reject, holdRead = true;
    api.fetch = async (window, input, options = {}) => {
      if (!options.body && holdRead) { holdRead = false; return new Promise((resolve, fail) => { reject = fail; }); }
      return fetch(window, input, options);
    };
    const old = dom.window.PureAdminAuth.refresh(); await settle();
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    reject(new Error('Old network request failed.'));
    assert.equal(await old, true);
    assert.equal(dom.window.PureAdminAuth.authenticated, true);
    assert.equal(await dom.window.PureAdminAuth.ready(), true);
  } finally { dom.window.close(); }
});

test('a failed obsolete initial check cannot replace the new ready state', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    const fetch = api.fetch.bind(api); let reject, holdRead = true;
    api.fetch = async (window, input, options = {}) => {
      if (!options.body && holdRead) { holdRead = false; return new Promise((resolve, fail) => { reject = fail; }); }
      return fetch(window, input, options);
    };
    const initial = dom.window.PureAdminAuth.ready(); await settle();
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    reject(new Error('Old initial request failed.'));
    assert.equal(await initial, true);
    const count = api.calls.length;
    assert.equal(await dom.window.PureAdminAuth.ready(), true);
    assert.equal(api.calls.length, count);
  } finally { dom.window.close(); }
});

test('a temporary focus connection failure preserves the session; an API 401 still locks it', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    await dom.window.PureAdminAuth.ready();
    const fetch = api.fetch.bind(api); let fail = true;
    api.fetch = async (window, input, options = {}) => {
      if (!options.body && fail) { fail = false; throw new Error('Offline'); }
      return fetch(window, input, options);
    };
    dom.window.dispatchEvent(new dom.window.Event('focus')); await settle();
    assert.equal(dom.window.PureAdminAuth.authenticated, true);
    api.sessions.clear();
    assert.equal((await dom.window.PureAdminAuth.fetch('/api/admin-orders')).status, 401);
    assert.equal(dom.window.PureAdminAuth.authenticated, false);
  } finally { dom.window.close(); }
});

test('a stalled session read times out, releases its shared promise and permits a clean retry', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    let timeout; const originalTimeout = dom.window.setTimeout.bind(dom.window);
    dom.window.setTimeout = (callback, delay, ...args) => {
      if (delay === 15000) { timeout = callback; return 99999; }
      return originalTimeout(callback, delay, ...args);
    };
    api.deferStatus = true;
    const initial = dom.window.PureAdminAuth.ready();
    const rejected = assert.rejects(initial, /connection is taking too long/);
    await settle(); const late = api.pendingStatus; timeout(); await rejected;
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
    api.passwordConfigured = true;
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    late(); await settle();
    assert.equal(dom.window.PureAdminAuth.authenticated, true);
    assert.equal(await dom.window.PureAdminAuth.ready(), true);
  } finally { dom.window.close(); }
});

test('a late API 401 from an earlier session does not clear a newer login', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    await dom.window.PureAdminAuth.ready();
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    const fetch = api.fetch.bind(api); let release;
    api.fetch = async (window, input, options = {}) => {
      if (new URL(input, window.location.href).pathname === '/api/admin-orders') {
        return new Promise(resolve => { release = () => resolve({ ok: false, status: 401, async json() { return { error: 'Old session expired.' }; } }); });
      }
      return fetch(window, input, options);
    };
    const old = dom.window.PureAdminAuth.fetch('/api/admin-orders'); await settle();
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    release(); assert.equal((await old).status, 401);
    assert.equal(dom.window.PureAdminAuth.authenticated, true);
  } finally { dom.window.close(); }
});

test('an API 401 fences an already-running status read for that same session', async () => {
  const api = server(), dom = browser(api, 'admin-orders.html');
  try {
    dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
    await dom.window.PureAdminAuth.ready();
    api.deferStatus = true;
    const status = dom.window.PureAdminAuth.refresh(); await settle();
    api.sessions.clear();
    assert.equal((await dom.window.PureAdminAuth.fetch('/api/admin-orders')).status, 401);
    api.pendingStatus(); assert.equal(await status, false);
    assert.equal(dom.window.PureAdminAuth.authenticated, false);
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
  } finally { dom.window.close(); }
});

test('all five dashboards load shared authentication before their clients without exposing an owner email', () => {
  for (const page of ['admin-orders.html', 'admin-marketing.html', 'admin-inventory.html', 'admin-studio.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
    assert.match(html, /type="password" autocomplete="current-password"/);
    assert.match(html, /data-admin-request-setup type="button"/);
    assert.doesNotMatch(html, /Send sign-in link|dimasrgh@gmail\.com|#pure_admin=/);
    assert.ok(html.indexOf('/admin-auth.js') < html.indexOf(page === 'admin-orders.html' ? '/admin-fulfillment.js' : page === 'admin-inventory.html' ? '/admin-inventory.js' : page === 'admin-studio.html' ? '/admin-studio.js' : '/admin-marketing.js'));
  }
  const orders = fs.readFileSync(path.join(__dirname, '../admin-orders.html'), 'utf8');
  const marketing = fs.readFileSync(path.join(__dirname, '../admin-marketing.js'), 'utf8');
  assert.match(orders, /else if \(ordersView\.hidden\) openAdminWorkspace/);
  assert.match(marketing, /else if\(!loggedIn\)login\(\)/);
  assert.match(orders, /Contact: support@moleculedept\.com/);
  assert.match(marketing, /Molecule Dept\.\\nsupport@moleculedept\.com/);
});

test('username is required for login and reset, normalized, and never stored in browser storage', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html', '', true);
  try {
    const form = bindDashboard(dom, 'orders'); await settle();
    form.username.value = '';
    form.password.value = passphrase; form.send(); await settle();
    assert.match(form.error.textContent, /Enter your username/);
    form.setup.click(); await settle();
    assert.equal(api.calls.filter(call => call.method === 'POST').length, 0);
    form.username.value = '  OWNERFIXTURE  ';
    form.password.value = passphrase; form.send(); await settle();
    assert.deepEqual(api.calls.at(-1).body, { action: 'password_login', username: adminUsername, password: passphrase });
    assert.equal(dom.window.PureAdminAuth.username, adminUsername);
    assert.equal(dom.window.PureAdminAuth.role, 'ADMIN');
    assert.equal(dom.window.sessionStorage.length, 0);
    assert.doesNotMatch(JSON.stringify(dom.window.localStorage), /ownerfixture|calm admin/);
  } finally { dom.window.close(); }
});

test('TEAM sees only Orders and Inventory, account identity, and a reset action for that account', async () => {
  for (const workspace of ['orders', 'inventory']) {
    const api = server(); api.passwordConfigured = true;
    api.identity = { username: 'fulfillmentfixture', role: 'TEAM', workspaces: ['orders', 'inventory'] };
    const dom = browser(api, 'admin-' + workspace + '.html', '', true);
    try {
      const form = bindDashboard(dom, workspace); await settle();
      form.username.value = api.identity.username; form.password.value = passphrase; form.send(); await settle();
      dom.window.matchMedia = () => ({ matches: false, addEventListener() {} });
      dom.window.eval(fs.readFileSync(path.join(__dirname, '../admin-experience.js'), 'utf8'));
      dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
      const doc = dom.window.document;
      assert.equal(dom.window.PureAdminAuth.canAccess('marketing'), false);
      assert.equal(dom.window.PureAdminAuth.canAccess('orders'), true);
      assert.equal(dom.window.PureAdminAuth.canAccess('inventory'), true);
      assert.deepEqual([...doc.querySelectorAll('.admin-nav [data-admin-workspace]')].filter(node => !node.hidden).map(node => node.textContent.trim()), ['Orders', 'Inventory']);
      assert.equal(doc.querySelector('.ap-account-name').textContent, api.identity.username);
      assert.equal(doc.querySelector('.ap-account-role').textContent, 'TEAM');
      assert.equal(doc.querySelector('.ap-top-admin-label').textContent, 'TEAM');
      assert.equal(doc.documentElement.dataset.adminRole, 'TEAM');
      assert.equal(api.calls.filter(call => call.body?.action === 'request_setup').length, 0);
      assert.equal(doc.querySelector('.ap-account').open, false);
      assert.equal(doc.querySelector('.ap-account-actions').hidden, true);
      doc.querySelector('.ap-account-identity').click(); await new Promise(resolve => dom.window.setTimeout(resolve, 5));
      assert.equal(doc.querySelector('.ap-account-actions').hidden, false);
      doc.querySelector('.ap-account-reset').click(); await settle();
      assert.deepEqual(api.calls.at(-1).body, { action: 'request_setup', username: api.identity.username, return_to: workspace });
      assert.equal(doc.querySelector('.ap-account-status').hidden, false);
      await dom.window.PureAdminAuth.logout();
      assert.equal(doc.querySelector('.ap-account').hidden, true);
    } finally { dom.window.close(); }
  }
});

test('a TEAM session on Marketing redirects before any workspace unlock or data request', async () => {
  const dom = new JSDOM('<html><body><a data-admin-workspace="marketing">Marketing</a></body></html>', { url: 'https://www.moleculedept.com/admin-marketing.html' });
  const redirects = [], calls = [], events = [];
  const location = { pathname: '/admin-marketing.html', search: '', hash: '', href: 'https://www.moleculedept.com/admin-marketing.html', origin: 'https://www.moleculedept.com', replace(value) { redirects.push(value); } };
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, async json() { return { authenticated: true, csrf_token: 'csrf-team', username: 'fulfillmentfixture', role: 'TEAM', workspaces: ['home', 'orders', 'marketing', 'inventory', 'studio'] }; } };
  };
  dom.window.addEventListener('pure-admin-auth-change', event => events.push(event.detail.authenticated));
  dom.window.sessionStorage.setItem('altapure_admin_password', legacy);
  try {
    vm.runInNewContext(source, { window: dom.window, document: dom.window.document, location, history: dom.window.history, sessionStorage: dom.window.sessionStorage, localStorage: dom.window.localStorage, URL, URLSearchParams, Headers, CustomEvent: dom.window.CustomEvent, fetch });
    assert.equal(await dom.window.PureAdminAuth.ready(), false);
    assert.deepEqual(redirects, ['/admin-orders.html']);
    assert.equal(events.includes(true), false);
    assert.equal(dom.window.PureAdminAuth.authenticated, false);
    assert.equal(dom.window.document.querySelector('[data-admin-workspace="marketing"]').hidden, true);
    assert.equal(dom.window.sessionStorage.getItem('altapure_admin_password'), null);
    await assert.rejects(dom.window.PureAdminAuth.fetch('/api/customer-config?marketing=admin'), /Sign in/);
    assert.equal(calls.length, 1, 'only the session check runs; neither bootstrap nor Marketing data can load');
  } finally { dom.window.close(); }
});

test('a v3 account reset proof is scrubbed and can set a TEAM password without requiring a username', async () => {
  const api = server();
  api.identity = { username: 'fulfillmentfixture', role: 'TEAM', workspaces: ['orders', 'inventory'] };
  api.setupToken = 'v3.1794916800.' + 'a'.repeat(43) + '.inventory.' + 'c'.repeat(64) + '.' + 'b'.repeat(43);
  const dom = browser(api, 'admin-inventory.html', '#pure_admin_setup=' + api.setupToken, true);
  try {
    const form = bindDashboard(dom, 'inventory'); await settle();
    assert.equal(dom.window.location.hash, '');
    assert.equal(form.username.disabled, true);
    assert.equal(form.username.required, false);
    form.username.value = '';
    assert.equal(api.calls.length, 0);
    form.password.value = passphrase; form.confirm.value = passphrase; form.send(); await settle();
    assert.equal(dom.window.PureAdminAuth.authenticated, true);
    assert.equal(dom.window.PureAdminAuth.role, 'TEAM');
    assert.deepEqual(api.calls.at(-1).body, { action: 'set_password', token: api.setupToken, password: passphrase });
  } finally { dom.window.close(); }
});

test('switching from ADMIN to TEAM clears the previous workspace state before unlocking the new account', async () => {
  const api = server(); api.passwordConfigured = true;
  const dom = browser(api, 'admin-orders.html');
  try {
    await dom.window.PureAdminAuth.ready();
    await dom.window.PureAdminAuth.passwordLogin(adminUsername, passphrase);
    const events = [];
    dom.window.addEventListener('pure-admin-auth-change', event => events.push({ authenticated: event.detail.authenticated, actual: dom.window.PureAdminAuth.authenticated }));
    for (const session of api.sessions.values()) session.identity = { username: 'fulfillmentfixture', role: 'TEAM', workspaces: ['orders', 'inventory'] };
    await dom.window.PureAdminAuth.refresh();
    assert.deepEqual(events, [{ authenticated: false, actual: false }, { authenticated: true, actual: true }]);
    assert.equal(dom.window.PureAdminAuth.username, 'fulfillmentfixture');
    assert.equal(dom.window.PureAdminAuth.canAccess('marketing'), false);
  } finally { dom.window.close(); }
});
