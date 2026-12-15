'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.join(__dirname, '..');
const scripts = ['admin-auth.js', 'admin-mobile.js'].map(name => fs.readFileSync(path.join(root, name), 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture(extra = {}) {
  const api = {
    session: { authenticated: true, csrf_token: 'synthetic-mobile-csrf', username: 'ownerfixture', role: 'ADMIN', workspaces: ['orders', 'inventory', 'marketing', 'studio'] },
    calls: [], summaryReplies: [],
    summary: {
      overview: { orders: 1234, needs_fulfillment: 4, pending_payment: 2, paid_order_value: [{ currency: 'CAD', total_cents: 123456 }, { currency: 'USD', total_cents: 78901 }] },
      orders: [
        { source: 'commerce', order_number: 'P00001001', total_cents: 1250, currency: 'CAD', fulfillment_status: 'ready_to_ship' },
        { source: 'store', order_number: 'P00001000', total_cents: 9900, currency: 'USD', fulfillment_status: 'delivered' },
        { source: 'research_subscription', order_number: 'PLAN-ONLY', total_cents: 12345, currency: 'USD', fulfillment_status: 'unfulfilled' }
      ]
    },
    ...extra
  };
  api.fetch = async (input, options = {}) => {
    const url = new URL(input, 'https://getpurelabs.com');
    const method = (options.method || 'GET').toUpperCase(), body = options.body ? JSON.parse(options.body) : null;
    api.calls.push({ url, method, body, headers: new Headers(options.headers), credentials: options.credentials, cache: options.cache, signal: options.signal });
    if (url.pathname === '/api/customer-config' && url.searchParams.get('admin_auth') === 'session') {
      if (body?.action === 'logout') { api.session = { authenticated: false }; return json(api.session); }
      if (body?.action === 'password_login' && api.loginSession) { api.session = api.loginSession; return json(api.session); }
      assert.equal(method, 'GET', 'unexpected authentication mutation');
      return json(api.session);
    }
    if (url.pathname === '/api/admin-orders') {
      assert.equal(method, 'GET', 'the mobile overview must not mutate orders');
      const reply = api.summaryReplies.shift();
      if (reply instanceof Error) throw reply;
      return reply || json(api.summary);
    }
    throw new Error('Unexpected mobile request: ' + url.pathname);
  };
  return api;
}

async function harness(t, page = 'home', api = fixture(), prepare = () => {}) {
  const errors = [], navigations = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { if (/Not implemented: navigation/.test(error.message)) navigations.push(error.message); else errors.push(error.message); });
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'admin-mobile-' + page + '.html'), 'utf8'), {
    url: 'https://getpurelabs.com/admin-mobile-' + page + '.html', runScripts: 'outside-only', virtualConsole
  });
  const { window } = dom;
  window.Headers = Headers; window.fetch = api.fetch;
  prepare(window);
  for (const source of scripts) window.eval(source);
  await settle();
  t.after(() => { window.close(); assert.deepEqual(errors, []); });
  return { api, window, doc: window.document, auth: window.PureAdminAuth, navigations, $: key => window.document.getElementById('pm-' + key) };
}

const overviewCalls = api => api.calls.filter(call => call.url.pathname === '/api/admin-orders');
const currency = (window, cents, code) => new window.Intl.NumberFormat(undefined, { style: 'currency', currency: code, currencyDisplay: 'code' }).format(cents / 100);

test('signing into the mobile app lands on Home and loads its overview', async t => {
  const loginSession = { ...fixture().session, return_to: '/admin-orders.html' };
  const h = await harness(t, 'home', fixture({ session: { authenticated: false, password_configured: true }, loginSession }));
  h.doc.querySelector('[data-admin-username]').value = 'ownerfixture';
  h.doc.querySelector('[data-admin-password]').value = 'synthetic-password-123';
  h.$('login-form').dispatchEvent(new h.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  assert.equal(h.auth.authenticated, true); assert.equal(h.$('app').hidden, false); assert.equal(h.$('login').hidden, true);
  assert.equal(h.api.calls.filter(call => call.body?.action === 'password_login').length, 1);
  assert.equal(overviewCalls(h.api).length, 1); assert.deepEqual(h.navigations, []);
});

test('authenticated mobile Home renders separate currencies, order counts and actual recent orders', async t => {
  const h = await harness(t);
  assert.equal(h.$('login').hidden, true); assert.equal(h.$('app').hidden, false);
  assert.equal(h.$('profile').textContent, 'OW');
  assert.equal(h.$('orders').textContent, new h.window.Intl.NumberFormat().format(1234));
  assert.equal(h.$('fulfillment').textContent, '4'); assert.equal(h.$('pending').textContent, '2');
  assert.deepEqual([...h.$('paid').children].map(node => node.textContent), [currency(h.window, 123456, 'CAD'), currency(h.window, 78901, 'USD')]);
  const rows = [...h.$('recent').querySelectorAll('a')];
  assert.deepEqual(rows.map(row => row.querySelector('strong').textContent), ['P00001001', 'P00001000']);
  assert.equal(rows[0].querySelector('small').textContent, 'ready to ship');
  assert.equal(rows[0].querySelector('.pm-row-value').textContent, currency(h.window, 1250, 'CAD'));
  assert.equal(rows[1].querySelector('.pm-row-value').textContent, currency(h.window, 9900, 'USD'));
  assert.ok(rows.every(row => new URL(row.href).pathname === '/admin-orders.html'));
  assert.doesNotMatch(h.$('recent').textContent, /PLAN-ONLY/); assert.match(h.$('updated').textContent, /^Updated /);
  assert.equal(overviewCalls(h.api).length, 1, 'initial session resolution must not duplicate the overview request');
  const request = overviewCalls(h.api)[0];
  assert.equal(request.url.searchParams.get('mobile_summary'), '1'); assert.equal(request.url.searchParams.has('from'), false);
  assert.equal(request.credentials, 'same-origin'); assert.equal(request.cache, 'no-store');
});

test('signed-out mobile Home keeps account data hidden and makes no order request', async t => {
  const h = await harness(t, 'home', fixture({ session: { authenticated: false, password_configured: true } }));
  assert.equal(h.$('login').hidden, false); assert.equal(h.$('app').hidden, true);
  assert.equal(overviewCalls(h.api).length, 0);
  assert.equal(h.$('login-form').querySelector('[type=submit]').disabled, false);
});

for (const role of ['ADMIN', 'TEAM']) test('mobile Home wordmark uses the current ' + role + ' role without changing navigation', async t => {
  const api = fixture(); api.session.role = role;
  const h = await harness(t, 'home', api);
  assert.equal(h.doc.querySelector('.pm-workspace-brand .pm-wordmark').textContent, 'Pure');
  assert.equal(h.$('workspace-role').textContent, role);
  assert.equal(h.$('profile').getAttribute('href'), '/admin-mobile-menu.html');
  assert.equal(h.doc.querySelector('[data-admin-workspace="studio"]').hidden, role !== 'ADMIN');
  h.$('range').dispatchEvent(new h.window.Event('pointerdown', { bubbles: true }));
  h.$('range').focus();
  assert.equal(h.doc.documentElement.dataset.adminInputMode, 'pointer');
  assert.equal(h.doc.activeElement, h.$('range'));
  h.$('range').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  assert.equal(h.doc.documentElement.dataset.adminInputMode, 'keyboard');
});

for (const role of ['ADMIN', 'TEAM']) test('mobile Menu exposes only the ' + role + ' workspace permissions', async t => {
  const api = fixture(); api.session.role = role; api.session.username = role === 'TEAM' ? 'teamfixture' : 'ownerfixture';
  // The real auth module must clamp an overbroad TEAM response to TEAM workspaces.
  const h = await harness(t, 'menu', api);
  assert.equal(h.$('menu').hidden, false); assert.equal(h.$('username').textContent, api.session.username);
  assert.equal(h.$('role').textContent, role === 'ADMIN' ? 'Administrator' : 'Team');
  const visible = [...h.doc.querySelectorAll('[data-admin-workspace]')].filter(node => !node.hidden).map(node => node.dataset.adminWorkspace);
  assert.deepEqual(visible, role === 'ADMIN' ? ['orders', 'inventory', 'marketing', 'studio', 'studio'] : ['orders', 'inventory']);
  assert.equal(overviewCalls(api).length, 0, 'opening Menu must not start a business operation');
});

test('mobile Home reports a failed refresh, preserves prior data and recovers on retry', async t => {
  const h = await harness(t); h.api.summaryReplies.push(json({ error: 'Synthetic overview temporarily unavailable.' }, 503));
  h.$('refresh').click(); await settle();
  assert.equal(h.$('notice').hidden, false); assert.match(h.$('notice').textContent, /temporarily unavailable/);
  assert.equal(h.$('updated').textContent, 'Refresh needed');
  assert.equal(h.$('orders').textContent, new h.window.Intl.NumberFormat().format(1234));
  assert.equal(h.$('refresh').disabled, false); assert.equal(h.$('range').disabled, false);
  h.api.summary.overview.orders = 9; h.$('refresh').click(); await settle();
  assert.equal(h.$('orders').textContent, '9'); assert.equal(h.$('notice').hidden, true); assert.match(h.$('updated').textContent, /^Updated /);
  assert.equal(overviewCalls(h.api).length, 3);
});

test('mobile Home changes its report range with a read request and shows an empty result honestly', async t => {
  const h = await harness(t); h.api.summary = { overview: { orders: 0, needs_fulfillment: 0, pending_payment: 0, paid_order_value: [] }, orders: [] };
  const before = Date.now(); h.$('range').value = '7'; h.$('range').dispatchEvent(new h.window.Event('change')); await settle();
  const request = overviewCalls(h.api).at(-1), from = Date.parse(request.url.searchParams.get('from'));
  assert.ok(from >= before - 7 * 86400000 && from <= Date.now() - 7 * 86400000);
  assert.equal(request.method, 'GET'); assert.equal(request.body, null);
  assert.equal(h.$('orders').textContent, '0'); assert.equal(h.$('paid').textContent, '—'); assert.equal(h.$('recent').textContent, 'No orders in this period.');
});

test('logout clears mobile Home and a delayed overview cannot restore private data', async t => {
  const h = await harness(t), pending = deferred(); h.api.summaryReplies.push(pending.promise);
  h.$('refresh').click(); await settle(); assert.equal(h.$('refresh').disabled, true);
  await h.auth.logout(); await settle();
  assert.equal(h.$('app').hidden, true); assert.equal(h.$('login').hidden, false); assert.equal(h.$('recent').textContent, '');
  assert.equal(h.$('orders').textContent, '—'); assert.equal(h.$('paid').textContent, '—');
  pending.resolve(json({ overview: { ...h.api.summary.overview, orders: 9999 }, orders: h.api.summary.orders })); await settle();
  assert.equal(h.$('app').hidden, true); assert.equal(h.$('orders').textContent, '—'); assert.equal(h.$('recent').textContent, '');
  const logout = h.api.calls.find(call => call.body?.action === 'logout'); assert.equal(logout.method, 'POST'); assert.equal(logout.headers.get('x-pure-admin-csrf'), 'synthetic-mobile-csrf');
});

test('an old account response cannot replace the new account overview after a session change', async t => {
  const h = await harness(t), pending = deferred(), old = clone(h.api.summary); h.api.summaryReplies.push(pending.promise);
  h.$('refresh').click(); await settle();
  h.api.session = { ...h.api.session, username: 'teamfixture', role: 'TEAM', workspaces: ['orders', 'inventory'] };
  h.api.summary = { overview: { orders: 2, needs_fulfillment: 1, pending_payment: 0, paid_order_value: [{ currency: 'CAD', total_cents: 3210 }] }, orders: [] };
  await h.auth.refresh(); await settle();
  assert.equal(h.$('profile').textContent, 'TE'); assert.equal(h.$('orders').textContent, '2');
  pending.resolve(json(old)); await settle();
  assert.equal(h.$('orders').textContent, '2'); assert.equal(h.$('paid').textContent, currency(h.window, 3210, 'CAD'));
  assert.equal(h.doc.querySelector('[data-admin-workspace=studio]').hidden, true);
});

test('foreground refresh rechecks authentication and only fetches read-only Home data', async t => {
  const h = await harness(t), start = h.api.calls.length;
  const now = h.window.Date.now(); h.window.Date.now = () => now + 16000;
  h.window.dispatchEvent(new h.window.Event('pure-studio-foreground')); await settle();
  const calls = h.api.calls.slice(start);
  assert.deepEqual(calls.map(call => call.url.pathname), ['/api/customer-config', '/api/admin-orders']);
  assert.ok(calls.every(call => call.method === 'GET' && call.body === null));
  assert.equal(overviewCalls(h.api).length, 2);
  h.api.session = { authenticated: false }; const expiredStart = h.api.calls.length;
  h.window.dispatchEvent(new h.window.Event('pure-studio-foreground')); await settle();
  assert.deepEqual(h.api.calls.slice(expiredStart).map(call => call.url.pathname), ['/api/customer-config']);
  assert.equal(h.$('app').hidden, true); assert.equal(h.$('login').hidden, false);
});

test('rapid foreground events coalesce authentication and reuse a fresh overview', async t => {
  const h = await harness(t), start = h.api.calls.length;
  for (let i = 0; i < 4; i++) h.window.dispatchEvent(new h.window.Event('pure-studio-foreground'));
  await settle();
  assert.deepEqual(h.api.calls.slice(start).map(call => call.url.pathname), ['/api/customer-config']);
  assert.equal(overviewCalls(h.api).length, 1);
  assert.equal(h.$('app').hidden, false);
  assert.equal(h.$('orders').textContent, new h.window.Intl.NumberFormat().format(1234));
  h.$('refresh').click(); await settle();
  assert.equal(overviewCalls(h.api).length, 2, 'explicit Refresh always revalidates even when data is fresh');
});

test('native foreground uses its completed authentication check without a second session request', async t => {
  const h = await harness(t), now = h.window.Date.now(), start = h.api.calls.length;
  h.window.Date.now = () => now + 16000;
  h.window.dispatchEvent(new h.window.CustomEvent('pure-studio-foreground', { detail: { authChecked: true } }));
  await settle();
  assert.deepEqual(h.api.calls.slice(start).map(call => call.url.pathname), ['/api/admin-orders']);
  assert.equal(h.$('app').getAttribute('aria-busy'), 'false');
  const failedStart = h.api.calls.length;
  h.window.dispatchEvent(new h.window.CustomEvent('pure-studio-foreground', { detail: { authChecked: true, authRefreshFailed: true } }));
  await settle();
  assert.equal(h.api.calls.length, failedStart);
  assert.match(h.$('notice').textContent, /Reconnect/);
  assert.equal(h.$('app').hidden, false, 'a network error keeps the already-rendered workspace available');
});

test('an unresponsive overview releases loading controls and ignores its late response', async t => {
  const h = await harness(t), pending = deferred(), timers = [];
  const originalTimeout = h.window.setTimeout.bind(h.window);
  h.window.setTimeout = (callback, delay, ...args) => {
    if (delay === 20000) { timers.push(callback); return 99999; }
    return originalTimeout(callback, delay, ...args);
  };
  h.api.summaryReplies.push(pending.promise);
  h.$('refresh').click(); await settle();
  assert.equal(h.$('app').getAttribute('aria-busy'), 'true');
  assert.equal(h.$('refresh').textContent, 'Refreshing…');
  assert.equal(timers.length, 1); timers[0](); await settle();
  assert.equal(overviewCalls(h.api).at(-1).signal.aborted, true);
  assert.equal(h.$('refresh').disabled, false); assert.equal(h.$('range').disabled, false);
  assert.equal(h.$('app').getAttribute('aria-busy'), 'false');
  assert.match(h.$('notice').textContent, /took too long/);
  h.api.summary.overview.orders = 7; h.$('refresh').click(); await settle();
  assert.equal(h.$('orders').textContent, '7');
  pending.resolve(json({ overview: { ...h.api.summary.overview, orders: 9999 }, orders: [] })); await settle();
  assert.equal(h.$('orders').textContent, '7', 'a timed-out result cannot overwrite the successful retry');
});

test('Menu logout uses the authenticated logout action and immediately hides account navigation', async t => {
  const h = await harness(t, 'menu'); h.$('logout').click(); await settle();
  assert.equal(h.auth.authenticated, false); assert.equal(h.$('menu').hidden, true);
  const mutations = h.api.calls.filter(call => call.method !== 'GET');
  assert.equal(mutations.length, 1); assert.deepEqual(mutations[0].body, { action: 'logout' });
  assert.equal(overviewCalls(h.api).length, 0);
});

test('repeated live Home refreshes reuse formatters and preserve unchanged order rows', async t => {
  const formats = { number: 0, date: 0 };
  const h = await harness(t, 'home', fixture(), window => {
    for (const [name, key] of [['NumberFormat', 'number'], ['DateTimeFormat', 'date']]) {
      window.Intl[name] = new Proxy(window.Intl[name], { construct(target, args) { formats[key]++; return Reflect.construct(target, args); } });
    }
  });
  const originalRows = [...h.$('recent').children], originalPaid = [...h.$('paid').children];
  for (let i = 0; i < 3; i++) { h.$('refresh').click(); await settle(); }
  t.diagnostic(JSON.stringify({ liveOverviewReads: overviewCalls(h.api).length, formatterConstructions: formats }));
  assert.equal(overviewCalls(h.api).length, 4, 'render reuse must never skip an explicit live read');
  assert.deepEqual(formats, { number: 3, date: 1 }, 'one number formatter, one per currency, and one time formatter suffice for this page');
  assert.ok([...h.$('recent').children].every((node, index) => node === originalRows[index]), 'unchanged live data must not rebuild the order list');
  assert.ok([...h.$('paid').children].every((node, index) => node === originalPaid[index]), 'unchanged paid totals retain their DOM');
  h.api.summary.orders[0].fulfillment_status = 'delivered';
  h.api.summary.overview.paid_order_value[0].total_cents = 9999;
  h.$('refresh').click(); await settle();
  assert.notEqual(h.$('recent').firstElementChild, originalRows[0]);
  assert.equal(h.$('recent').querySelector('small').textContent, 'delivered');
  assert.equal(h.$('paid').firstElementChild.textContent, currency(h.window, 9999, 'CAD'));
});

test('Menu does not construct overview currency or time formatters', async t => {
  let constructions = 0;
  const h = await harness(t, 'menu', fixture(), window => {
    for (const name of ['NumberFormat', 'DateTimeFormat']) window.Intl[name] = new Proxy(window.Intl[name], { construct(target, args) { constructions++; return Reflect.construct(target, args); } });
  });
  assert.equal(h.$('menu').hidden, false);
  assert.equal(overviewCalls(h.api).length, 0);
  assert.equal(constructions, 0);
});

test('a new signed-in account never reuses the previous account rendered nodes', async t => {
  const h = await harness(t), original = h.$('recent').firstElementChild;
  h.api.session = { ...h.api.session, username: 'secondfixture' };
  await h.auth.refresh(); await settle();
  assert.equal(h.$('profile').textContent, 'SE');
  assert.notEqual(h.$('recent').firstElementChild, original);
  assert.equal(overviewCalls(h.api).length, 2, 'an account change fetches its own overview even if the displayed values match');
});
