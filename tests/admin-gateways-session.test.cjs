'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), test = require('node:test');
const {JSDOM} = require('jsdom');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

async function page(session) {
  const calls = [], reply = {configuration: [], methods: [], attempts: [], events: [], accounts: []};
  const dom = new JSDOM(read('admin-gateways.html'), {url: 'https://www.moleculedept.com/admin-gateways.html', runScripts: 'outside-only'});
  dom.window.fetch = async (url, options = {}) => {
    calls.push({url: String(url), method: options.method || 'GET', headers: new Headers(options.headers)});
    return {ok: true, status: 200, json: async () => String(url).includes('admin_auth') ? session : reply};
  };
  dom.window.Headers = Headers;
  dom.window.crypto.randomUUID ||= () => '11111111-1111-4111-8111-111111111111';
  dom.window.eval(read('admin-auth.js'));
  dom.window.eval(read('admin-gateways.js'));
  await new Promise(resolve => setTimeout(resolve, 30));
  return {dom, calls, get: id => dom.window.document.getElementById(id)};
}

test('a signed-in owner opens card setup and saves a route with the session, not a password', async t => {
  const {dom, calls, get} = await page({authenticated: true, csrf_token: 'c'.repeat(43), expires_at: '2099-01-01T00:00:00Z', username: 'owner.test', role: 'ADMIN', workspaces: ['home', 'orders', 'marketing', 'inventory', 'studio']});
  t.after(() => dom.window.close());
  assert.equal(get('ng-login').hidden, true);
  assert.equal(get('ng-workspace').hidden, false);
  const form = get('ng-configure');
  assert.equal(form.elements.countries.value, 'US');
  form.elements.payee.value = 'Test payee'; form.elements.approval_reference.value = 'reference 1'; form.elements.confirmed.checked = true;
  await form.onsubmit({preventDefault() {}, target: form});
  const post = calls.find(call => call.method === 'POST' && call.url.includes('native=admin'));
  assert.equal(post.headers.get('x-pure-admin-csrf'), 'c'.repeat(43));
  assert.equal(post.headers.get('x-admin-password'), null);
});

test('card setup stays closed for a visitor and a team account', async t => {
  for (const session of [{authenticated: false, password_configured: true},
    {authenticated: true, csrf_token: 'c'.repeat(43), expires_at: '2099-01-01T00:00:00Z', username: 'team.test', role: 'TEAM', workspaces: ['orders', 'inventory']}]) {
    const {dom, calls, get} = await page(session);
    t.after(() => dom.window.close());
    assert.equal(get('ng-login').hidden, false);
    assert.equal(get('ng-workspace').hidden, true);
    assert.equal(calls.some(call => call.url.includes('native=admin')), false);
  }
});
