'use strict';
const {deliveryInputs} = require('../redesign/integration/public-assets.cjs');
const {deliveryAssets} = require('../redesign/release-manifest.json');

// Exercises the assembled pages and their actual emitted native/static clients.
// All HTTP, auth and browser navigation are isolated in JSDOM; this suite never
// places an order, submits an account form, or calls a live payment service.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM, VirtualConsole} = require('jsdom');
const {tools} = require('../lib/research-tools.cjs');
const {worksheets} = require('../lib/research-glossary.cjs');
const config = require('../config/checkout.json');
const deliveryOptions = require('../config/delivery-options.json');
const shippingZones = require('../config/shipping-zones.json');
const displayLocaleResponse = require('./display-locale-fixture.cjs');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'public-build');
const read = file => fs.readFileSync(path.join(output, file), 'utf8');
const settle = async () => { for (let n = 0; n < 5; n += 1) await new Promise(resolve => setImmediate(resolve)); };
const response = (data, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => data, text: async () => typeof data === 'string' ? data : JSON.stringify(data)});
const card = {id: 'integration-card', native_provider: 'pure_gateway', kind: 'card', currency: 'CAD', gateway_origin: 'https://payments.example.test', countries: ['US', 'CA']};
const preview = {currency: 'CAD', total_cents: 10080, total_cad_cents: 10080, estimated_cad: false, fx_quote: 'fixture-only-rate', subtotal_cents: 8820, discount_cents: 0,
  pricing: {subtotal_cents: 8820, fx_ppm: 1400000, delivery: {shipping_cents: 1260, extras_cents: 0, total_cents: 1260}, shipping_policy: {version: 'cad-shipping-2026-12-v1', currency: 'CAD', threshold_cents: 14900, merchandise_cents: 8820, fx: {fx_ppm: 1400000}}}};

function pageFile(route) {
  const pathname = route.split('?')[0];
  if (pathname === '/cart') return 'cart.html';
  if (/^\/(?:checkout|account|my-account)(?:\/|$)/.test(pathname)) return 'account.html';
  return path.join('__pure_design', 'pages', pathname.slice(1), 'index.html');
}

async function assembled(t, route, {cart = [], country = 'CA', verified = true} = {}) {
  const errors = [], requests = [], authCalls = [], externalScripts = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.message));
  const dom = new JSDOM(read(pageFile(route)), {url: 'https://pure.example.test' + route, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole});
  const w = dom.window, d = w.document;
  t.after(() => w.close());
  w.matchMedia = () => ({matches: false, addEventListener() {}, removeEventListener() {}});
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLElement.prototype.scrollBy = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; this.querySelector('[autofocus]')?.focus(); };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  w.TextEncoder = TextEncoder;
  w.localStorage.setItem('pp-cart', JSON.stringify(cart));
  w.localStorage.setItem('ap-shipping-country', country);
  if (verified) w.localStorage.setItem('ap-age-verified', JSON.stringify('welcome-2:' + country + ':21'));
  Object.defineProperty(w.navigator, 'sendBeacon', {value(url, body) { requests.push({url: String(url), method: 'BEACON', body}); return true; }});
  w.fetch = async (value, init = {}) => {
    const url = new URL(String(value), w.location.href), method = init.method || 'GET';
    let body;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = init.body; }
    requests.push({url: url.pathname + url.search, method, body});
    if (body && ['place', 'pay', 'signup', 'submit'].includes(body.action)) throw Error('Forbidden mutation in isolated fixture: ' + body.action);
    if (url.pathname === '/api/customer-config' && url.searchParams.get('display_locale') === 'country') {
      return response({version: 'display-locale-v1', base: 'USD', country, suggested_currency: country === 'US' ? 'USD' : 'CAD', supported_currencies: ['USD', 'CAD', 'EUR', 'GBP', 'AUD']});
    }
    const locale = displayLocaleResponse(url.href);
    if (locale) return locale;
    if (url.pathname === '/api/customer-config') {
      if (url.searchParams.get('checkout') === 'public') return response({config: {...config, currency: 'CAD'}, delivery_options: deliveryOptions, shipping_zones: shippingZones, methods: [card], guest_methods: [card.id], capabilities: {}, nmi: {ready: false}, balances: {points: 0, credit_cents: 0}, membership: {}});
      if (url.searchParams.get('checkout') === 'cart') return response(preview);
      if (url.searchParams.has('reviews')) return response({count: 0});
      if (url.search === '') return response({supabaseUrl: 'https://fixture.supabase.test', anonKey: 'public-fixture-only'});
    }
    const staticFile = path.join(output, url.pathname.slice(1));
    if (url.origin === w.location.origin && fs.existsSync(staticFile) && fs.statSync(staticFile).isFile()) {
      const content = fs.readFileSync(staticFile, 'utf8');
      return response(url.pathname.endsWith('.json') ? JSON.parse(content) : content);
    }
    return response({}, 503);
  };
  w.supabase = {createClient() {
    return {auth: {
      getSession: async () => ({data: {session: null}}), getUser: async () => ({data: {user: null}}),
      onAuthStateChange: () => ({data: {subscription: {unsubscribe() {}}}}),
      signInWithPassword: async () => { authCalls.push('password'); throw Error('Account mutation prohibited'); },
      signInWithOAuth: async () => { authCalls.push('oauth'); throw Error('Account mutation prohibited'); },
      signOut: async () => { authCalls.push('signout'); }
    }};
  }};
  const scripts = [...d.querySelectorAll('script[src]')];
  const ordered = [...scripts.filter(script => !script.defer && !script.async), ...scripts.filter(script => script.defer || script.async)];
  for (const script of ordered) {
    const url = new URL(script.src, w.location.href);
    if (url.origin !== w.location.origin) { externalScripts.push(url.href); continue; }
    // Script-tag execution keeps top-level lexical catalogue bindings alive for
    // the later native store. Separate window.eval calls would lose CATALOG.
    try { vm.runInContext(read(url.pathname.slice(1)), dom.getInternalVMContext(), {filename: url.pathname}); }
    catch (error) { errors.push(url.pathname + ': ' + error.message); }
  }
  await settle();
  return {w, d, errors, requests, authCalls, externalScripts};
}

function noMutation(fixture) {
  assert.deepEqual(fixture.authCalls, []);
  assert.ok(fixture.requests.every(request => !['place', 'pay', 'signup', 'submit'].includes(request.body?.action)), 'no order, payment or account mutations');
  assert.ok(fixture.requests.filter(request => request.method === 'POST').every(request => request.url === '/api/customer-config?checkout=cart'), 'only local mocked cart quotes may use POST');
}

test('assembled shop keeps its static content while native cart/locale and new commerce co-load', async t => {
  const retired = require('../data/pure-cosmetics.json')[0];
  const stale = {id:retired.id, size:retired.variants[0].size, qty:1};
  const page = await assembled(t, '/shop', {cart:[stale]});
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  assert.ok(w.AltaStore?.addItems && w.AltaLocale?.countryReady);
  assert.equal(w.AltaLocale.country, 'CA');
  assert.equal(w.AltaLocale.effectiveCurrency, 'CAD');
  const grid = d.getElementById('catalog-results');
  assert.ok(grid);
  const cards = [...grid.querySelectorAll('[data-shop-card]')];
  const products = [...w.AltaStore.catalog];
  assert.equal(w.AltaStore.cart.length, 0);
  assert.equal(w.AltaStore.product(stale.id), undefined);
  assert.throws(() => w.AltaStore.addItems([stale]), /Invalid product selection/);
  assert.equal(cards.length, products.length);
  assert.equal(w.PureCosmetics, undefined);
  assert.deepEqual(cards.map(card=>card.dataset.shopCard).sort(), products.map(item=>item.id).sort());
  const chosen = cards.find(item => item.dataset.shopCard === 'bpc-157') || cards[0];
  const button = chosen.querySelector('[data-quick-add]');
  assert.equal(button.disabled, false);
  button.click(); await settle();
  const selected = w.AltaStore.cart.find(line => line.id === chosen.dataset.shopCard);
  assert.ok(selected);
  assert.equal(selected.qty, 1);
  assert.equal(JSON.parse(w.localStorage.getItem('pp-cart'))[0].qty, 1);
  assert.equal(d.getElementById('cart-count').textContent, '1');
  assert.match(d.querySelector('.pure-site-cart').getAttribute('aria-label'), /1 item$/);
  assert.equal(d.getElementById('catalog-results'), grid, 'native rendering must not replace static product content');
  d.getElementById('catalog-search').value = 'bpc 157';
  d.getElementById('catalog-search').dispatchEvent(new w.Event('input', {bubbles: true}));
  assert.ok(grid.querySelector('[data-shop-card="bpc-157"]:not([hidden])'));
  const search = d.querySelector('[data-pure-search-toggle]');
  search.click(); await settle();
  assert.equal(d.getElementById('pure-site-search').hidden, false);
  assert.equal(d.activeElement, d.getElementById('pure-site-query'));
  d.getElementById('pure-site-query').value = 'mass concentration';
  d.getElementById('pure-site-query').dispatchEvent(new w.Event('input', {bubbles: true})); await settle();
  assert.ok(d.querySelector('#pure-site-search-results a[href="/research-tools/mass-concentration"]'));
  d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  assert.equal(d.getElementById('pure-site-search').hidden, true);
  assert.equal(d.activeElement, search);
  const menu = d.querySelector('.pure-site-menu-toggle'); menu.click();
  assert.equal(menu.getAttribute('aria-expanded'), 'true');
  const resources = d.querySelector('[aria-controls="pure-site-resource-menu"]'); resources.click();
  assert.equal(d.getElementById('pure-site-resource-menu').hidden, false);
  d.body.click(); assert.equal(menu.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(page.errors, []); noMutation(page);
});

test('assembled product quantity and size hand off to the actual persisted native cart', async t => {
  const page = await assembled(t, '/product/bpc-157?size=10mg');
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  assert.equal(d.getElementById('detail-size').value, '10mg');
  d.getElementById('detail-quantity').value = '2';
  d.querySelector('[data-add-product]').click(); await settle();
  const line = w.AltaStore.cart.find(item => item.id === 'bpc-157' && item.size === '10mg');
  assert.equal(line.qty, 2);
  assert.equal(line.price, w.AltaStore.product('bpc-157').variants.find(variant => variant.size === '10mg').price);
  assert.equal(d.getElementById('cart-count').textContent, '2');
  assert.equal(d.querySelector('[data-cart-feedback] a').getAttribute('href'), '/cart');
  assert.equal(d.querySelector('.pure-site-account').getAttribute('href'), '/my-account');
  assert.ok(d.querySelector('meta[name="robots"]').content.includes('noindex'));
  noMutation(page);
});

test('assembled shop keeps native US store entry confirmation ahead of a persisted cart addition', async t => {
  const page = await assembled(t, '/shop', {country: 'US', verified: false});
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  const gate = d.getElementById('ap-age-dialog');
  assert.equal(gate.open, true);
  const button = d.querySelector('[data-quick-add]');
  button.click(); await settle();
  assert.equal(w.AltaStore.cart.length, 0);
  assert.match(d.getElementById('app-status').textContent, /entry confirmation/);
  gate.querySelector('[data-action="age-confirm"]').click(); await settle();
  assert.equal(gate.open, false);
  button.click(); await settle();
  assert.equal(w.AltaStore.cart.length, 1);
  assert.equal(JSON.parse(w.localStorage.getItem('pp-cart'))[0].qty, 1);
  assert.deepEqual(page.errors, []); noMutation(page);
});

test('assembled native cart opens after the shared header replacement and preserves checkout handoff', async t => {
  const page = await assembled(t, '/cart', {cart: [{id: 'bpc-157', size: '10mg', qty: 1}]});
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  assert.equal(w.AltaStore.cart.length, 1);
  const dialog = d.getElementById('ap-cart-dialog');
  assert.equal(dialog.open, true, 'the /cart entry must activate the original cart drawer');
  assert.ok(dialog.querySelector('.nlc-line'));
  assert.ok([...dialog.querySelectorAll('a')].some(a => a.getAttribute('href')?.startsWith('/checkout')));
  assert.equal(d.getElementById('cart-count').textContent, '1');
  const increment = dialog.querySelector('[data-action="cart-quantity"][data-step="1"]');
  assert.ok(increment); increment.click(); await settle();
  assert.equal(w.AltaStore.cart[0].qty, 2);
  assert.equal(d.getElementById('cart-count').textContent, '2');
  assert.equal(JSON.parse(w.localStorage.getItem('pp-cart'))[0].qty, 2);
  noMutation(page);
});

test('assembled checkout initializes original guest checkout without account, order or payment mutation', async t => {
  const page = await assembled(t, '/checkout', {cart: [{id: 'bpc-157', size: '10mg', qty: 1}]});
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  assert.ok(d.getElementById('year'), 'native account startup depends on the shared year target');
  assert.match(d.querySelector('#account-root h1').textContent, /Guest checkout/);
  const form = d.querySelector('#account-root form');
  assert.equal(form.elements.country.value, 'CA');
  assert.equal(form.elements.email.required, true);
  assert.equal(form.elements.email.readOnly, false);
  assert.ok(d.querySelector('.nlx-heading a[href^="/account/login"]'));
  for (const [name, value] of Object.entries({first_name: 'Fixture', last_name: 'Researcher', email: 'fixture@example.test', phone: '4165550100', line1: '100 Main St', city: 'Waterloo', region: 'ON', postal_code: 'N2L 3G1'})) form.elements[name].value = value;
  d.querySelector('[data-nlx-next]').click(); await settle();
  assert.match(d.querySelector('.nlx-address-confirm').textContent, /fixture@example\.test/);
  d.querySelector('[data-nlx-next]').click(); await settle();
  assert.equal(d.querySelector('[data-nlx-place]').disabled, true, 'research acknowledgements remain required before final submission');
  assert.deepEqual(page.errors, []); noMutation(page);
});

test('assembled account sign-in preserves safe checkout return and header controls without authenticating', async t => {
  const page = await assembled(t, '/account/login?returnTo=%2Fcheckout');
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  assert.ok(d.getElementById('login'));
  assert.equal(w.sessionStorage.getItem('ap-account-return'), '/checkout');
  assert.equal(d.querySelector('.pure-site-cart').getAttribute('href'), '/cart');
  const menu = d.querySelector('.pure-site-menu-toggle'); menu.click();
  assert.equal(d.getElementById('pure-site-mobile-menu').open, true);
  d.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  assert.equal(d.getElementById('pure-site-mobile-menu').open, false);
  assert.equal(d.activeElement, menu);
  noMutation(page);
});

test('assembled laboratory calculator loads its engine before its client and keeps measurements local', async t => {
  const page = await assembled(t, '/research-tools/mass-concentration');
  const {w, d} = page;
  assert.deepEqual(page.errors, []);
  const scripts = [...d.querySelectorAll('script[src]')].flatMap(node => deliveryInputs(node, deliveryAssets));
  assert.ok(scripts.includes('/laboratory-calculations.js'));
  assert.ok(scripts.indexOf('/laboratory-calculations.js') < scripts.indexOf('/research-tools.js'));
  assert.equal(scripts.some(src => /\/storefront-v2\.js/.test(src || '')), false);
  const form = d.querySelector('[data-lab-tool]');
  const callsBefore = page.requests.length;
  for (const [name, value] of Object.entries({mass: '12', massUnit: 'mg', volume: '6', volumeUnit: 'mL', outputUnit: 'mg/mL'})) form.elements[name].value = value;
  form.querySelector('[type="submit"]').click(); await settle();
  assert.match(form.querySelector('[data-lab-result]').textContent, /2 mg\/mL/);
  assert.match(d.getElementById('formula').parentElement.textContent, /final/i);
  assert.equal(page.requests.length, callsBefore, 'submitting measurements causes no network request');
  assert.ok(d.getElementById('limits'));
  noMutation(page);
});

test('assembled resource hub preserves its full no-JavaScript directory and every shared fragment target', async t => {
  const raw = new JSDOM(read(pageFile('/research-documentation')));
  t.after(() => raw.window.close());
  const d = raw.window.document;
  const catalogRoutes = tools.map(tool => tool.route).sort();
  const links = [...d.querySelectorAll('[data-pr-entry-link]')].map(link => link.getAttribute('href'));
  assert.equal(new Set(links).size, 160 + tools.length + worksheets.length + 2);
  assert.equal(links.length, new Set(links).size, 'the static directory has one entry per destination');
  for (const route of catalogRoutes) assert.ok(links.includes(route), 'calculator is accessible without JavaScript: ' + route);
  assert.equal(d.querySelector('[data-pr-controls]').hidden, true);
  for (const link of d.querySelectorAll('[data-pure-site-header] a, .pure-site-footer a')) {
    const url = new URL(link.getAttribute('href'), 'https://pure.example.test');
    if (url.pathname === '/research-documentation' && url.hash) assert.ok(d.getElementById(url.hash.slice(1)), 'shared resource fragment ' + url.hash + ' exists');
  }
  const page = await assembled(t, '/research-documentation', {cart: [{id: 'bpc-157', size: '10mg', qty: 3}]});
  assert.deepEqual(page.errors, []);
  assert.equal(page.d.getElementById('cart-count').textContent, '3', 'header reads native persisted cart even on pages without AltaStore');
  page.d.querySelector('[data-pr-category="tools"]').click();
  const filtered = [...page.d.querySelectorAll('[data-pr-entry]:not([hidden]) [data-pr-entry-link]')];
  assert.deepEqual(filtered.map(link => link.getAttribute('href')).sort(), catalogRoutes);
  noMutation(page);
});

test('homepage compound and size selectors add all seven exact variants to the native cart', async t => {
  const page = await assembled(t, '/');
  const {w,d} = page;
  const buy = d.querySelector('.ts2buy');
  assert.ok(buy);
  const expected = [
    ['retatrutide', ['20mg','30mg']], ['tirzepatide', ['10mg','30mg']],
    ['ghk-cu', ['50mg']], ['bpc-tb-500', ['10mg/10mg']], ['bac-10', ['10 mL']]
  ];
  const actual = [];
  for (const [id,sizes] of expected) {
    buy.querySelector('[data-product-id="' + id + '"]').click();
    await settle();
    const buttons = [...buy.querySelectorAll('[data-strength]')];
    if (sizes.length > 1) assert.deepEqual(buttons.map(button => button.dataset.strength), sizes);
    for (const size of sizes) {
      if (sizes.length > 1) buy.querySelector('[data-strength="' + size + '"]').click();
      buy.querySelector('[data-add]').click();
      await settle();
      actual.push([id, size]);
      const persisted = JSON.parse(w.localStorage.getItem('pp-cart'));
      const line = persisted.find(item => item.id === id && item.size === size);
      assert.ok(line, id + ' ' + size);
      assert.equal(line.qty, 1);
      d.querySelector('[data-bag-close]').click();
      await settle();
    }
  }
  const lines = JSON.parse(w.localStorage.getItem('pp-cart'));
  assert.deepEqual(lines.map(({id,size}) => [id,size]), actual);
  assert.equal(d.querySelector('[data-checkout]').getAttribute('href'), '/checkout');
  assert.deepEqual(page.errors, []);
  noMutation(page);
});
