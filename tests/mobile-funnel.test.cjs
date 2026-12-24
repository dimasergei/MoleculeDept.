'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { PGlite } = require('@electric-sql/pglite');
const { JSDOM } = require('jsdom');
const { BROWSER_GROUPS, browserGroup, checkoutAttribution, handle } = require('../lib/mobile-funnel');

const safari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const chrome = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36';
const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

test('browser coverage preserves historical buckets and includes in-app, mobile and desktop contexts', () => {
  const classify = (ua, headers = {}) => browserGroup({ 'user-agent': ua, ...headers });
  assert.equal(classify(safari), 'iphone_safari');
  assert.equal(classify(chrome, { 'sec-ch-ua': '"Chromium";v="135", "Google Chrome";v="135"' }), 'android_chrome');
  assert.equal(classify(chrome.replace('; K)', '; CUBOT X70)')), 'android_chrome');
  assert.equal(classify(chrome, { 'sec-ch-ua': '"Chromium";v="135", "Brave";v="135"' }), 'other_mobile');
  assert.equal(classify(safari.replace('Version/18.6', 'CriOS/135.0.0')), 'other_mobile');
  assert.equal(classify(safari.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS')), 'other_mobile');
  assert.equal(classify(chrome + ' SamsungBrowser/28.0'), 'other_mobile');
  assert.equal(classify(safari + ' Instagram 401.0'), 'instagram_in_app');
  assert.equal(classify(chrome + ' Instagram 401.0'), 'instagram_in_app');
  for (const app of ['FBAN/FBIOS;FBAV/490.0', 'FB_IAB/FB4A;FBAV/490.0']) assert.equal(classify(safari + ' ' + app), 'facebook_in_app');
  assert.equal(classify(chrome + ' TikTok/39.0'), 'other_in_app');
  assert.equal(classify(chrome.replace('; K)', '; K; wv)')), 'other_in_app');
  assert.equal(classify(safari.replace('Version/18.6 ', '').replace(' Safari/604.1', '')), 'other_in_app');
  assert.equal(classify(desktop), 'desktop_browser');
  assert.equal(classify('Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0'), 'desktop_browser');
});

test('privacy opt-outs, recognized bots, speculative requests and unrecognized clients never receive a bucket', () => {
  for (const ua of [safari, chrome + ' Instagram 401.0', desktop]) {
    for (const headers of [{ dnt: '1' }, { 'sec-gpc': '1' }, { purpose: 'prefetch' },
      { 'sec-purpose': 'prefetch;prerender' }, { 'x-purpose': 'preview prefetch' }, { 'x-moz': 'prefetch' }]) {
      assert.equal(browserGroup({ 'user-agent': ua, ...headers }), null);
    }
  }
  for (const ua of [safari + ' Googlebot/2.1', chrome + ' facebookexternalhit/1.1',
    desktop.replace('Chrome/', 'HeadlessChrome/'), 'curl/8.0', '', 'a'.repeat(1025)]) {
    assert.equal(browserGroup({ 'user-agent': ua }), null, ua);
  }
  assert.equal(browserGroup(), null);
});

test('only ordinary placed checkout can inherit a validated browser/day cohort', () => {
  const req = { headers: { 'user-agent': chrome } };
  const now = new Date('2026-11-26T23:59:01.000Z');
  const record = { kind: 'goods', request: { checkout: {} } };
  const body = { funnel_day: '2026-11-26' };
  assert.deepEqual(checkoutAttribution(req, body, record, now), { browser: 'android_chrome', day: '2026-11-26' });
  assert.deepEqual(checkoutAttribution({ headers: { 'user-agent': safari + ' Instagram 401.0' } }, body, record, now), { browser: 'instagram_in_app', day: '2026-11-26' });
  assert.equal(checkoutAttribution(req, { funnel_day: '2026-10-14' }, record, now), null);
  assert.equal(checkoutAttribution(req, body, { ...record, kind: 'membership' }, now), null);
  assert.equal(checkoutAttribution(req, body, { ...record, request: { ...record.request, bulk_order: true } }, now), null);
  assert.equal(checkoutAttribution(req, body, { ...record, request: { checkout: { coupon: 'CARDTEST' } } }, now), null);
  assert.equal(checkoutAttribution(req, body, { ...record, request: { ...record.request, research_builder_mode: 'member_stack' } }, now), null);
  assert.equal(checkoutAttribution({ headers: { ...req.headers, dnt: '1' } }, body, record, now), null);
  assert.equal(checkoutAttribution({ headers: { ...req.headers, purpose: 'prefetch' } }, body, record, now), null);
});

test('client posts an allowlisted anonymous stage once per tab and suppresses opt-outs', async () => {
  const values = new Map(), posts = [];
  const navigator = {};
  const ctx = {
    location: { origin: 'https://www.moleculedept.com' }, navigator, window: {},
    sessionStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) },
    fetch: async (...args) => { posts.push(args); return { ok: true }; }
  };
  vm.runInNewContext(readFileSync('mobile-funnel.js', 'utf8'), ctx);
  const { mark, cohort } = ctx.window.PureFunnel;
  mark('cart');
  mark('cart');
  mark('checkout');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(posts.map(([, options]) => JSON.parse(options.body)), [{ stage: 'cart' }, { stage: 'checkout' }]);
  assert.ok(posts.every(([url, options]) => url.startsWith('/') && options.credentials === 'omit' && options.referrerPolicy === 'no-referrer'));
  assert.match(cohort(), /^\d{4}-\d{2}-\d{2}$/);
  navigator.globalPrivacyControl = true;
  assert.equal(cohort(), undefined);
  values.clear();
  mark('cart');
  assert.equal(posts.length, 2);
});

test('client skips automation and prerendered documents without writing a tab marker', () => {
  for (const blocked of [{ navigator: { webdriver: true } }, { document: { prerendering: true } },
    { document: { visibilityState: 'prerender' } }, { navigator: { doNotTrack: '1' } }]) {
    const writes = [], posts = [];
    const ctx = {
      location: { origin: 'https://www.moleculedept.com' }, navigator: {}, document: {}, window: {}, ...blocked,
      sessionStorage: { getItem: () => new Date().toISOString().slice(0, 10), setItem: (...args) => writes.push(args) },
      fetch: (...args) => { posts.push(args); return Promise.resolve({ ok: true }); }
    };
    vm.runInNewContext(readFileSync('mobile-funnel.js', 'utf8'), ctx);
    ctx.window.PureFunnel.mark('cart');
    ctx.window.PureFunnel.mark('checkout');
    assert.equal(ctx.window.PureFunnel.cohort(), undefined);
    assert.deepEqual(writes, []);
    assert.deepEqual(posts, []);
  }
});

test('public event handler persists only the derived bucket and stage', async () => {
  const req = {
    method: 'POST', headers: { origin: 'https://www.moleculedept.com', 'content-type': 'application/json', 'user-agent': safari },
    body: { stage: 'checkout' }, socket: { remoteAddress: '127.0.0.1' }
  };
  const calls = [];
  const deps = {
    env: { SITE_URL: 'https://www.moleculedept.com' },
    db: { rpc: async (name, payload) => { calls.push([name, payload]); return {}; } },
    rateLimit: async () => {}
  };
  const status = [];
  const res = { status(code) { status.push(code); return this; }, end() {} };
  await handle(req, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, 'user-agent': safari + ' Instagram 401.0' } }, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, 'user-agent': desktop } }, res, 'event', deps);
  await handle({ ...req, body: { stage: 'checkout', email: 'fixture@example.invalid' } }, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, 'sec-gpc': '1' } }, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, 'sec-purpose': 'prefetch' } }, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, 'user-agent': safari + ' Googlebot/2.1' } }, res, 'event', deps);
  await handle({ ...req, headers: { ...req.headers, origin: 'https://other.example' } }, res, 'event', deps);
  assert.deepEqual(status, [204, 204, 204, 400, 204, 204, 204, 403]);
  assert.deepEqual(calls, ['iphone_safari', 'instagram_in_app', 'desktop_browser'].map(browser =>
    ['pure_record_mobile_funnel', { p_browser: browser, p_stage: 'checkout' }]));
  await handle({ method: 'GET', headers: {} }, { status: res.status, json() {} }, 'report', deps);
  assert.equal(status.at(-1), 401);
});

test('coverage migration preserves history, accepts only bounded groups and counts eligible verified paid orders', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema commerce_internal;
      create table public.commerce_invoices(id int primary key, kind text, paid_at timestamptz, total_cents integer, request_data jsonb);
      create table public.commerce_gateway_attempts(invoice_id int, operation text, mode text, state text);
    `);
    await db.exec(readFileSync('supabase/migrations/20261126020506_mobile_checkout_funnel.sql', 'utf8'));
    await db.exec(`
      set role service_role;
      select public.pure_record_mobile_funnel('android_chrome', 'cart');
      select public.pure_record_mobile_funnel('android_chrome', 'cart');
      select public.pure_record_mobile_funnel('android_chrome', 'checkout');
      reset role;
      insert into commerce_internal.mobile_funnel_days values
        ((now() at time zone 'UTC')::date - 1, 'iphone_safari', 'cart', 4),
        ((now() at time zone 'UTC')::date - 30, 'iphone_safari', 'checkout', 99);
    `);
    await db.exec(readFileSync('supabase/migrations/20261209042505_checkout_funnel_browser_coverage.sql', 'utf8'));
    await db.exec('set role service_role');
    for (const browser of BROWSER_GROUPS.slice(2)) {
      await db.query('select public.pure_record_mobile_funnel($1, $2)', [browser, 'cart']);
      await db.query('select public.pure_record_mobile_funnel($1, $2)', [browser, 'checkout']);
    }
    await assert.rejects(db.query("select public.pure_record_mobile_funnel('fixture@example.invalid', 'cart')"), /check constraint/);
    await assert.rejects(db.query("select public.pure_record_mobile_funnel('desktop_browser', 'email')"), /check constraint/);
    await db.exec('reset role');
    const dates = (await db.query("select to_char(now() at time zone 'UTC', 'YYYY-MM-DD') as today, to_char((now() at time zone 'UTC') - interval '1 day', 'YYYY-MM-DD') as yesterday")).rows[0];
    const order = (browser = 'android_chrome', extra = {}, day = dates.today) => ({ ...extra, measurement: { browser, day } });
    for (const [id, kind, paid, total, data] of [
      [1, 'goods', true, 1000, order()],
      [2, 'goods', false, 1000, order()],
      [3, 'goods', true, 1000, order()],
      [4, 'goods', true, 0, order()],
      [5, 'goods', true, 99, order('android_chrome', { checkout: { coupon: 'CARDTEST' } })],
      [6, 'membership', true, 1000, order()],
      [7, 'goods', true, 1000, order('instagram_in_app')],
      [8, 'goods', true, 1000, order('instagram_in_app', { bulk_order: true })],
      [9, 'goods', true, 1000, order('facebook_in_app', { research_builder_mode: 'member_stack' })],
      [10, 'goods', true, 1000, order('desktop_browser', {}, '2000-01-01')],
      [11, 'goods', true, 1000, order('unrecognized')],
      [12, 'goods', true, 1000, order('iphone_safari', {}, dates.yesterday)],
      [13, 'goods', true, 1000, order('facebook_in_app')],
      [14, 'goods', true, 1000, order('desktop_browser')]
    ]) await db.query('insert into public.commerce_invoices values ($1, $2, case when $3 then now() else null end, $4, $5::jsonb)', [id, kind, paid, total, JSON.stringify(data)]);
    await db.exec(`
      insert into public.commerce_gateway_attempts values (3, 'sale', 'sandbox', 'paid');
      set role service_role;
    `);
    const { rows } = await db.query('select * from public.pure_mobile_funnel_report() order by browser');
    assert.deepEqual(rows, [
      { browser: 'android_chrome', carts: 2, checkouts: 1, paid: 1 },
      { browser: 'desktop_browser', carts: 1, checkouts: 1, paid: 1 },
      { browser: 'facebook_in_app', carts: 1, checkouts: 1, paid: 1 },
      { browser: 'instagram_in_app', carts: 1, checkouts: 1, paid: 1 },
      { browser: 'iphone_safari', carts: 4, checkouts: 0, paid: 1 },
      { browser: 'other_in_app', carts: 1, checkouts: 1, paid: 0 },
      { browser: 'other_mobile', carts: 1, checkouts: 1, paid: 0 }
    ]);
    await assert.rejects(db.query('select * from commerce_internal.mobile_funnel_days'), /permission denied/);
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role);
      await assert.rejects(db.query('select * from public.pure_mobile_funnel_report()'), /permission denied/);
      await assert.rejects(db.query("select public.pure_record_mobile_funnel('desktop_browser', 'cart')"), /permission denied/);
    }
    await db.exec('reset role');
    assert.deepEqual((await db.query("select column_name from information_schema.columns where table_schema='commerce_internal' and table_name='mobile_funnel_days' order by ordinal_position")).rows.map(row => row.column_name), ['utc_day', 'browser', 'stage', 'tally']);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='commerce_internal.mobile_funnel_days'::regclass")).rows[0].relrowsecurity, true);
  } finally {
    await db.close();
  }
});

test('admin renders browser-context events and orders without conversion ratios or missing-data zeroes', async t => {
  const dom = new JSDOM(readFileSync('admin-marketing.html', 'utf8'), { url: 'https://www.moleculedept.com/admin-marketing.html', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  let report = BROWSER_GROUPS.map(browser => ({ browser, carts: 2, checkouts: 1, paid: 3 }));
  window.PureAdminAuth = { authenticated: true, bindForm() {}, async fetch(url) {
    assert.equal(url, '/api/customer-config?mobile_funnel=report');
    return { ok: true, async json() { return { rows: report }; } };
  } };
  window.eval(readFileSync('admin-marketing.js', 'utf8'));
  const select = window.document.getElementById('mk-section-select');
  const refresh = async () => {
    select.value = 'insights';
    select.dispatchEvent(new window.Event('change'));
    for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
  };
  await refresh();
  const table = window.document.querySelector('#mk-mobile-results table');
  assert.equal(table.querySelectorAll('thead th').length, 4);
  assert.equal(table.querySelectorAll('tbody tr').length, 7);
  assert.deepEqual(Array.from(table.querySelectorAll('tbody tr')[2].children, cell => cell.textContent), ['Instagram in-app', '2', '1', '3']);
  assert.doesNotMatch(table.textContent, /%|conversion|Cart to checkout|Checkout to paid/i);
  assert.match(table.closest('.mk-card').textContent, /not unique people, sessions or session conversion rates/);
  assert.match(table.closest('.mk-card').textContent, /All countries · last 30 UTC days/);
  assert.match(table.closest('.mk-card').textContent, /including orders later refunded/);
  assert.match(table.closest('.mk-card').textContent, /earlier activity was not recorded/);
  report = report.slice(0, 2);
  await refresh();
  assert.deepEqual(Array.from(table.querySelectorAll('tbody tr')[2].children, cell => cell.textContent), ['Instagram in-app', '—', '—', '—']);
  assert.match(window.document.getElementById('mk-mobile-status').textContent, /Some browser groups are not available/);
});
