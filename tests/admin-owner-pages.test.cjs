'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), test = require('node:test');
const {JSDOM} = require('jsdom');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const id = n => `${n}1111111-1111-4111-8111-111111111111`;
const owner = {authenticated: true, csrf_token: 'c'.repeat(43), expires_at: '2099-01-01T00:00:00Z', username: 'owner.test', role: 'ADMIN', workspaces: ['home', 'orders', 'marketing', 'inventory', 'studio']};
const ready = {configuration: [{provider: 'pure_gateway', enabled: true, missing: []}], cards_on: false, methods: [], attempts: [], events: [], accounts: []};

async function open(t, name, session, answer) {
  const calls = [];
  const dom = new JSDOM(read(name + '.html'), {url: 'https://www.moleculedept.com/' + name + '.html', runScripts: 'outside-only'}), {window} = dom;
  t.after(() => window.close());
  window.fetch = async (url, options = {}) => {
    const call = {url: String(url), method: options.method || 'GET', headers: new Headers(options.headers), body: options.body && JSON.parse(options.body)};
    calls.push(call);
    return {ok: true, status: 200, json: async () => call.url.includes('admin_auth') ? session : answer(call)};
  };
  window.Headers = Headers;
  window.confirm = () => true;
  Object.defineProperty(window.crypto, 'randomUUID', {value: () => id(9), configurable: true});
  for (const script of window.document.querySelectorAll('script[src]')) window.eval(read(script.getAttribute('src').slice(1)));
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  await settle();
  const button = label => [...window.document.querySelectorAll('button,a')].find(node => node.textContent === label && !node.hidden);
  return {window, calls, settle, button, get: name => window.document.getElementById(name), text: () => window.document.querySelector('[data-owner-content]').textContent,
    press: async label => {button(label).click(); await settle();}};
}

for (const [name, api] of [['admin-gateways', 'native=admin'], ['admin-operations', 'admin_operations'], ['admin-lab-accounts', 'lab_account']]) {
  test(name + ' stays closed for a visitor and a team account', async t => {
    for (const session of [{authenticated: false, password_configured: true}, {...owner, username: 'team.test', role: 'TEAM', workspaces: ['orders', 'inventory']}]) {
      const page = await open(t, name, session, () => ({}));
      assert.equal(page.window.document.querySelector('[data-owner-content]').hidden, true);
      assert.equal(page.get('owner-login').hidden, session.authenticated);
      assert.equal(page.calls.some(call => call.url.includes(api)), false);
    }
  });
}

test('the owner saves the card route with the session, for US products in dollars, off unless chosen', async t => {
  const page = await open(t, 'admin-gateways', owner, () => ready), form = page.get('card-form');
  assert.equal(page.window.document.querySelector('[data-owner-content]').hidden, false);
  form.elements.payee.value = 'Test payee'; form.elements.approval_reference.value = 'reference 1'; form.elements.confirmed.checked = true;
  await form.onsubmit({preventDefault() {}, target: form});
  const posts = page.calls.filter(call => call.method === 'POST' && call.url.includes('native=admin'));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].headers.get('x-pure-admin-csrf'), 'c'.repeat(43));
  assert.equal(posts[0].headers.get('x-admin-password'), null);
  assert.deepEqual(posts[0].body, {provider: 'pure_gateway', label: 'Credit/Debit card', currency: 'USD', countries: ['US'], sale_scope: 'goods',
    payee: 'Test payee', approval_reference: 'reference 1', confirmed: true, active: false, action: 'configure', id: id(9), version: 0});
});

test('card setup names each missing setting and will not save before they are in place', async t => {
  const page = await open(t, 'admin-gateways', owner, () => ({...ready, configuration: [{provider: 'pure_gateway', enabled: false, missing: ['STRIPE_SECRET_KEY (live key)']}]}));
  assert.match(page.get('card-missing').textContent, /STRIPE_SECRET_KEY.*API keys.*STRIPE_PAYMENTS_ENABLED/s);
  assert.equal(page.button('Save').disabled, true);
  assert.match(page.get('card-state').textContent, /Cards are off/);
});

test('card setup edits only the route of the connected account and shows only its payments', async t => {
  const method = (n, payee) => ({id: id(n), payee, active: true, version: 4, acceptance_reference: 'approval ' + n});
  const attempt = (n, current, state) => ({id: id(n), invoice_id: id(n), current, state, operation: 'sale', amount_cents: 4900, currency: 'USD', updated_at: '2026-12-24T00:00:00Z'});
  const data = {...ready, cards_on: true, methods: [method(1, 'Earlier business'), method(2, 'Current business')],
    accounts: [{method_id: id(1), current: false}, {method_id: id(2), current: true}], attempts: [attempt(3, false, 'paid'), attempt(4, true, 'unknown')]};
  const page = await open(t, 'admin-gateways', owner, () => data), form = page.get('card-form');
  assert.equal(form.elements.payee.value, 'Current business');
  assert.equal(page.window.document.querySelectorAll('#card-payments article').length, 1);
  assert.match(page.get('card-state').textContent, /Cards are on/);
  form.elements.confirmed.checked = true;
  await form.onsubmit({preventDefault() {}, target: form});
  assert.deepEqual((({id, version}) => [id, version])(page.calls.find(call => call.body?.action === 'configure').body), [id(2), 4]);
  await page.press('Check with Stripe');
  assert.deepEqual(page.calls.find(call => call.body?.action === 'reconcile').body, {action: 'reconcile', invoice_id: id(4), attempt_id: id(4)});
});

test('the owner reads a message as text and closes it without losing its saved reply', async t => {
  const row = {id: id(1), kind: 'contact', customer_name: 'A Buyer', customer_email: 'buyer@example.test', status: 'new', version: 3, email_status: 'accepted', created_at: '2026-12-19T00:00:00Z'};
  const page = await open(t, 'admin-operations', owner, call => call.body ? {updated: true} : call.url.includes('detail')
    ? {request: {...row, assigned_to: 'Sam', public_reply: 'On its way', payload: {message: '<img src=x onerror=alert(1)> Hello'}}} : {requests: [row], total: 1, has_more: false});
  await page.press('Read message');
  assert.match(page.text(), /<img src=x onerror=alert\(1\)> Hello/);
  assert.equal(page.window.document.querySelector('[data-owner-content] img'), null);
  assert.match(page.button('Reply by email').href, /^mailto:buyer%40example\.test\?subject=.*REQ-11111111/);
  await page.press('Mark done');
  const {note, ...saved} = page.calls.find(call => call.body).body;
  assert.ok(note.length > 2);
  assert.deepEqual(saved, {action: 'update_request', request_id: id(1), version: 3, status: 'resolved', assigned_to: 'Sam', public_reply: 'On its way'});
});

test('the owner approves a lab account', async t => {
  const page = await open(t, 'admin-lab-accounts', owner, call => call.body ? {email_sent: true} : {accounts: [{id: id(1), email: 'lab@example.test', organization: 'A Lab'}], complete: true});
  await page.press('Approve');
  assert.deepEqual(page.calls.find(call => call.body).body, {id: id(1), status: 'approved'});
  assert.match(page.get('lab-note').textContent, /approved\. Email sent/);
});

test('the card status answer marks the connected account and never sends its fingerprint', async () => {
  const gateway = require('../lib/native-gateway'), config = require('../lib/pure-gateway');
  assert.ok(gateway.adminView, 'exported for this test');
  const env = {SITE_URL: 'https://www.moleculedept.com', STRIPE_SECRET_KEY: 'sk_live_' + 'a'.repeat(24), STRIPE_PUBLISHABLE_KEY: 'pk_live_' + 'a'.repeat(24), STRIPE_WEBHOOK_SECRET: 'whsec_' + 'a'.repeat(24),
    STRIPE_ACCOUNT_ID: 'acct_1234567890abcdef', STRIPE_CURRENCIES: 'USD', STRIPE_PAYMENTS_ENABLED: 'true'};
  const tag = config.configuration(env).account_tag;
  assert.ok(tag);
  const rows = {commerce_gateway_accounts: [{method_id: id(1), account_tag: tag}, {method_id: id(2), account_tag: 'earlier'}], commerce_gateway_attempts: [{id: id(3), account_tag: 'earlier'}]};
  const db = {from: table => {
    const query = {then: (done, fail) => Promise.resolve({data: rows[table] || [], error: null}).then(done, fail)};
    for (const step of ['select', 'order', 'limit', 'in', 'eq', 'is', 'not', 'or', 'neq']) query[step] = () => query;
    return query;
  }};
  const answer = await gateway.adminView(db, env);
  assert.deepEqual(answer.accounts, [{method_id: id(1), current: true}, {method_id: id(2), current: false}]);
  assert.deepEqual(answer.attempts, [{id: id(3), current: false}]);
  assert.equal(answer.cards_on, false);
  assert.equal(JSON.stringify(answer).includes(tag), false);
});

const pages = ['Home', 'Orders', 'Messages', 'Lab accounts', 'Partners', 'Inventory', 'Marketing', 'Card payments', 'Studio'];
test('every owner page has the one side menu, in one order, with only the pages the account may open', async t => {
  const menu = page => [...page.window.document.querySelectorAll('#admin-nav .admin-nav-links a:not([hidden])')].map(link => link.textContent);
  for (const [name, label] of [['admin-gateways', 'Card payments'], ['admin-operations', 'Messages'], ['admin-lab-accounts', 'Lab accounts']]) {
    const page = await open(t, name, owner, () => name === 'admin-gateways' ? ready : {accounts: [], requests: []});
    assert.deepEqual(menu(page), pages);
    assert.equal(page.window.document.querySelector('#admin-nav [aria-current="page"]').textContent, label);
    assert.equal(page.window.document.querySelector('.owner-nav'), null);
    const toggle = page.window.document.querySelector('#admin-nav-bar button');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    page.window.document.dispatchEvent(new page.window.KeyboardEvent('keydown', {key: 'Escape'}));
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  }
  assert.deepEqual(menu(await open(t, 'admin-operations', {...owner, role: 'TEAM', workspaces: ['orders', 'inventory']}, () => ({}))), ['Orders', 'Inventory']);
  const visitor = await open(t, 'admin-operations', {authenticated: false, password_configured: true}, () => ({}));
  assert.deepEqual(menu(visitor), []);
  assert.equal(visitor.window.document.body.classList.contains('has-admin-nav'), false);
  const phone = [...new JSDOM(read('admin-mobile-menu.html')).window.document.querySelectorAll('.pm-row[href^="/admin-"] .pm-row-main')].map(node => node.textContent);
  assert.deepEqual(phone.slice(0, 9), pages.map(label => ({Home: 'Home & analytics', Inventory: 'Products & inventory'})[label] || label));
});
