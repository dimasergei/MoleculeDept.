'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'admin-home.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'admin-home.js'), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const measure = (value, unit = 'cents', previous = 0) => ({ value, previous, unit, change_percent: previous ? (value - previous) / Math.abs(previous) * 100 : null, status: value === null ? 'unavailable' : 'available' });
function response(overrides = {}) {
  return {
    version: 1, generated_at: '2026-12-08T14:30:00Z', timezone: 'America/Toronto', currency: 'USD', currencies: ['USD', 'CAD'],
    range: { start: '2026-12-01', end: '2026-12-08', previous_start: '2026-11-23', previous_end: '2026-11-30' },
    metrics: {
      total_sales: measure(12500, 'cents', 10000), gross_sales: measure(12000), discounts: measure(1000), returns: measure(0), refunds: measure(0), net_sales: measure(11000), shipping: measure(500), taxes: measure(1000),
      collections: measure(12500), paid_orders: measure(2, 'count', 1), average_order_value: measure(5500, 'cents', 5000),
      customers: measure(2, 'count', 1), returning_customers: measure(1, 'count', 0), returning_customer_rate: measure(50, 'percent', 0),
      pending_orders: measure(1, 'count', null), unfulfilled_orders: measure(2, 'count', null),
      sessions: { ...measure(null, 'count', null), reason: 'No connected sessions source.' }, conversion_rate: measure(null, 'percent', null)
    },
    daily: [{ date: '2026-12-01', sales_cents: 5000, orders: 1, previous_date: '2026-11-23', previous_sales_cents: 10000, previous_orders: 1 }, { date: '2026-12-02', sales_cents: 7500, orders: 1, previous_date: '2026-11-24', previous_sales_cents: 0, previous_orders: 0 }],
    products: [{ id: 'product1', name: 'Research vial', variant: '10 mg', units: 2, sales_cents: 11000, status: 'available' }],
    channels: [{ id: 'online', label: 'Online store', orders: 2, sales_cents: 12500 }],
    payment_methods: [{ id: 'interac', label: 'Interac e-Transfer', orders: 2, sales_cents: 12500 }],
    order_status: [{ id: 'unfulfilled', label: 'Unfulfilled', count: 2 }],
    transactions: { items: [{ id: 'transaction1', source: 'commerce', order_number: 'P00001000', occurred_at: '2026-12-08T14:00:00Z', type: 'payment', status: 'paid', provider: 'Interac', currency: 'USD', amount_cents: 7500, order_href: '/admin-orders.html?order=abc&source=commerce' }], page: 1, page_size: 25, total: 1, has_next: false },
    quality: { complete: true, notes: ['Sales use recorded payment dates.'], sources: [{ id: 'commerce_orders', status: 'available' }], excluded: { test: 1 } },
    settlements: { status: 'unavailable', reason: 'Processor settlements are not synchronized.' }, ...overrides
  };
}
function browser(fetcher = async () => response(), role = 'ADMIN') {
  const dom = new JSDOM(html, { url: 'https://getpurelabs.com/admin-home.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const calls = [], downloads = [], blobs = [];
  const auth = {
    authenticated: true, role, username: 'testowner',
    async fetch(url, options) { calls.push({ url, options }); const data = await fetcher(url, options); return data?.ok === false ? { ...data, json: async () => data.body || {} } : { ok: true, status: 200, json: async () => data }; },
    bindForm(options) { auth.open = options.onAuthenticated; Promise.resolve().then(options.onAuthenticated); },
    async logout() { auth.authenticated = false; window.dispatchEvent(new window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: false, role: '' } })); }
  };
  window.PureAdminAuth = auth;
  window.Blob = class { constructor(parts) { this.parts = parts; blobs.push(this); } };
  window.URL.createObjectURL = () => 'blob:test-export'; window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, href: this.href }); };
  window.eval(script);
  return { dom, window, document: window.document, auth, calls, downloads, blobs, close: () => window.close() };
}
test('Home renders real metrics, accessible chart, honest unavailable sessions, and a transaction order link', async () => {
  const env = browser();
  try {
    await settle();
    assert.equal(env.calls.length, 1);
    assert.match(env.calls[0].url, /view=home-analytics/);
    assert.equal(env.document.getElementById('home-app').hidden, false);
    assert.equal(env.document.getElementById('home-results').hidden, false);
    assert.match(env.document.getElementById('home-metrics').textContent, /\$125\.00/);
    assert.deepEqual([...env.document.querySelectorAll('.home-metric-label')].map(node => node.textContent), ['Revenue', 'Orders', 'AOV', 'Customers']);
    assert.equal(env.document.querySelector('#home-metrics article:last-child .home-metric-value').textContent, '2');
    assert.match(env.document.getElementById('home-audience').textContent, /Returning customer rate50%/);
    assert.match(env.document.getElementById('home-leaders').textContent, /Research vial10 mg100%/);
    assert.equal(env.document.querySelectorAll('#home-chart svg[role="img"]').length, 1);
    assert.equal(env.document.querySelectorAll('#home-chart-rows tr').length, 2);
    assert.match(env.document.getElementById('home-audience').textContent, /Store sessions—Tracking data unavailable/);
    assert.equal(env.document.getElementById('home-quality').hidden, true);
    assert.match(env.document.querySelector('#home-transactions a').getAttribute('href'), /^\/admin-orders\.html\?order=abc/);
    assert.match(env.document.getElementById('home-settlement-note').textContent, /not synchronized/);
  } finally { env.close(); }
});
test('Null money remains unavailable and unsafe record content is rendered as text', async () => {
  const data = response();
  data.metrics.total_sales = { ...measure(null), reason: 'Refund allocation is incomplete.' };
  data.products[0].name = '<img src=x onerror="alert(1)">';
  data.transactions.items[0].order_href = 'javascript:alert(1)';
  data.quality.complete = false;
  data.quality.notes.push('<script>window.compromised=true</script>');
  const env = browser(async () => data);
  try {
    await settle();
    assert.equal(env.document.querySelector('#home-metrics .home-metric-value').textContent, '—');
    assert.match(env.document.getElementById('home-chart').textContent, /Refund allocation is incomplete/);
    assert.equal(env.document.querySelector('#home-products img'), null);
    assert.match(env.document.getElementById('home-products').textContent, /<img/);
    assert.equal(env.document.querySelector('#home-transactions a'), null);
    assert.equal(env.window.compromised, undefined);
    assert.equal(env.document.getElementById('home-quality').hidden, false);
  } finally { env.close(); }
});
test('Currency changes fetch isolated reports and comparison toggles redraw without extra requests', async () => {
  const env = browser(async url => response({ currency: new URL(url, 'https://getpurelabs.com').searchParams.get('currency') }));
  try {
    await settle();
    const select = env.document.getElementById('home-currency'); select.value = 'CAD'; select.dispatchEvent(new env.window.Event('change'));
    await settle();
    assert.match(env.calls[1].url, /currency=CAD/);
    assert.match(env.document.getElementById('home-period-label').textContent, /CAD/);
    const compare = env.document.getElementById('home-compare'); compare.value = 'none'; compare.dispatchEvent(new env.window.Event('change'));
    assert.equal(env.calls.length, 2);
    assert.equal(env.document.getElementById('home-previous-legend').hidden, true);
    assert.equal(env.document.querySelector('#home-chart .home-chart-line-previous'), null);
    env.document.getElementById('home-chart-orders').click();
    assert.equal(env.document.getElementById('home-trend-title').textContent, 'Orders over time');
  } finally { env.close(); }
});
test('Custom dates are validated and transaction pagination requests the selected page', async () => {
  const initial = response(); initial.transactions.total = 30; initial.transactions.has_next = true;
  const env = browser(async url => ({ ...initial, transactions: { ...initial.transactions, page: Number(new URL(url, 'https://getpurelabs.com').searchParams.get('transaction_page')) } }));
  try {
    await settle();
    env.document.getElementById('home-transactions-next').click(); await settle();
    assert.match(env.calls[1].url, /transaction_page=2/);
    const range = env.document.getElementById('home-range'); range.value = 'custom'; range.dispatchEvent(new env.window.Event('change'));
    env.document.getElementById('home-start').value = '2026-12-02'; env.document.getElementById('home-end').value = '2026-12-01';
    env.document.getElementById('home-filters').dispatchEvent(new env.window.Event('submit', { cancelable: true }));
    assert.equal(env.calls.length, 2);
    assert.match(env.document.getElementById('home-error-message').textContent, /on or before/);
    env.document.getElementById('home-start').value = '2026-01-01'; env.document.getElementById('home-end').value = '2026-01-31';
    env.document.getElementById('home-filters').dispatchEvent(new env.window.Event('submit', { cancelable: true })); await settle();
    assert.match(env.calls[2].url, /start=2026-01-01&end=2026-01-31/);
  } finally { env.close(); }
});
test('Session loss clears financial records and discards an in-flight response', async () => {
  let resolve;
  const env = browser(() => new Promise(done => { resolve = done; }));
  try {
    await settle();
    env.auth.authenticated = false;
    env.window.dispatchEvent(new env.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: false } }));
    resolve(response()); await settle();
    assert.equal(env.document.getElementById('home-app').hidden, true);
    assert.equal(env.document.getElementById('mk-login').hidden, false);
    assert.equal(env.document.getElementById('home-transactions').textContent, '');
    assert.equal(env.document.getElementById('home-metrics').textContent, '');
    assert.equal(env.document.getElementById('home-export').disabled, true);
  } finally { env.close(); }
});
test('TEAM users never fetch analytics', async () => {
  const env = browser(async () => response(), 'TEAM');
  try { await settle(); assert.equal(env.calls.length, 0); assert.equal(env.document.getElementById('home-app').hidden, true); }
  finally { env.close(); }
});
test('CSV exports preserve currency and page scope, and escape spreadsheet formula content', async () => {
  const data = response(); data.products[0].name = '=HYPERLINK("https://bad.invalid")';
  const env = browser(async () => data);
  try {
    await settle(); env.document.getElementById('home-export').click();
    assert.equal(env.downloads.length, 1);
    assert.match(env.downloads[0].name, /PURE-analytics-.*-USD\.csv$/);
    const contents = env.blobs[0].parts.join('');
    assert.match(contents, /"'\=HYPERLINK/);
    assert.match(contents, /Only the transactions loaded on this page/);
    assert.match(contents, /"Currency","USD"/);
    assert.match(contents, /"Sessions","","","","count","unavailable"/);
  } finally { env.close(); }
});
test('A failed reload removes previously displayed financial data and offers a retry', async () => {
  let fail = false;
  const env = browser(async () => fail ? { ok: false, status: 503, body: { error: 'Reporting is temporarily unavailable.' } } : response());
  try {
    await settle(); fail = true; env.document.getElementById('home-refresh').click(); await settle();
    assert.equal(env.document.getElementById('home-results').hidden, true);
    assert.equal(env.document.getElementById('home-error').hidden, false);
    assert.equal(env.document.getElementById('home-export').disabled, true);
    fail = false; env.document.getElementById('home-retry').click(); await settle();
    assert.equal(env.document.getElementById('home-error').hidden, true);
    assert.equal(env.document.getElementById('home-results').hidden, false);
  } finally { env.close(); }
});

test('Stripe snapshot keeps account identity, balances and payouts separate from period sales and currencies', async () => {
  const settlements = { status: 'available', source: 'Stripe', mode: 'live', as_of: '2026-12-08T14:00:00Z', account: { id: 'acct_fixture', business_name: 'PURE test account' },
    balances: { status: 'available', available: [{ currency: 'CAD', amount_cents: 50000 }, { currency: 'USD', amount_cents: 20000 }], pending: [{ currency: 'CAD', amount_cents: 3000 }] },
    payouts: { status: 'available', items: [{ id: 'po_fixture', currency: 'CAD', amount_cents: 10000, status: 'paid', arrival_date: '2026-12-09' }], has_more: true, limit: 25 } };
  const env = browser(async () => response({ settlements }));
  try {
    await settle();
    assert.equal(env.document.getElementById('home-settlements-content').hidden, false);
    assert.match(env.document.getElementById('home-settlements-identity').textContent, /Configured Stripe account · PURE test account · acct_fixture · As of/);
    const rows = [...env.document.querySelectorAll('#home-stripe-balances tbody tr')].map(row => row.textContent);
    assert.deepEqual(rows, ['CAD$500.00$30.00', 'USD$200.00—']);
    assert.match(env.document.getElementById('home-stripe-payouts').textContent, /Dec 9, 2026\$100\.00CADPaid/);
    assert.match(env.document.getElementById('home-payouts-scope').textContent, /not a payout total for the selected sales period/);
    assert.match(env.document.querySelector('#home-metrics .home-metric-value').textContent, /\$125\.00/);
    const link = env.document.querySelector('.home-settlements-card a');
    assert.equal(link.href, 'https://dashboard.stripe.com/'); assert.match(link.rel, /noopener/);
    await env.auth.logout();
    assert.equal(env.document.getElementById('home-stripe-balances').textContent, '');
    assert.equal(env.document.getElementById('home-settlements-identity').textContent, '');
  } finally { env.close(); }
});

test('Partial and unavailable Stripe access stays honest and does not hide store analytics', async () => {
  let snapshot = { status: 'partial', source: 'Stripe', reason: 'Payout permission is unavailable.', balances: { status: 'available', available: [], pending: [] }, payouts: { status: 'unavailable', reason: 'This key cannot read payouts.' } };
  const env = browser(async () => response({ settlements: snapshot }));
  try {
    await settle();
    assert.equal(env.document.getElementById('home-results').hidden, false);
    assert.match(env.document.getElementById('home-stripe-payouts').textContent, /Payouts unavailableThis key cannot read payouts/);
    assert.match(env.document.getElementById('home-stripe-balances').textContent, /No balance entries returned/);
    snapshot = { status: 'unavailable', reason: 'No live Stripe key is configured.' };
    env.document.getElementById('home-refresh').click(); await settle();
    assert.equal(env.document.getElementById('home-results').hidden, false);
    assert.equal(env.document.getElementById('home-settlements-content').hidden, true);
    assert.match(env.document.getElementById('home-settlements-status').textContent, /No live Stripe key is configured/);
    assert.doesNotMatch(env.document.getElementById('home-settlements-identity').textContent, /live account data/);
  } finally { env.close(); }
});
