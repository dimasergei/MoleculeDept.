'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const root = path.join(__dirname, '..');
const authSource = fs.readFileSync(path.join(root, 'admin-auth.js'), 'utf8');
const shellSource = fs.readFileSync(path.join(root, 'admin-experience.js'), 'utf8');
const mobileSource = fs.readFileSync(path.join(root, 'admin-mobile.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const clone = value => JSON.parse(JSON.stringify(value));
const owner = { username: 'ownerfixture', role: 'ADMIN', workspaces: ['orders', 'marketing', 'inventory', 'studio'], can_manage_team: true, impersonating: null };
const member = { id: '11111111-1111-4111-8111-111111111111', username: 'fulfillmentfixture', email: 'team@example.test', role: 'TEAM', active: true, version: 1 };
function apiFixture() {
  const api = { account: clone(member), session: clone(owner), calls: [], deferList: false, releaseList: null };
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, async json() { return clone(body); } });
  const session = () => api.session ? { authenticated: true, csrf_token: 'csrf-fixture', expires_at: '2099-01-01T00:00:00Z', ...clone(api.session) } : { authenticated: false };
  api.fetch = async (input, options = {}) => {
    const url = new URL(input, 'https://www.moleculedept.com'), body = options.body ? JSON.parse(options.body) : null;
    api.calls.push({ url: url.pathname + url.search, method: options.method || 'GET', body, headers: new Headers(options.headers || {}) });
    if (url.searchParams.get('admin_auth') === 'team_accounts') {
      if (!api.session?.can_manage_team || (api.session.role !== 'ADMIN' && !api.session.impersonating)) return json(403, { error: 'ADMIN account required.' });
      const reply = json(200, { accounts: [clone(api.account)] });
      if (api.deferList) { api.deferList = false; return new Promise(resolve => { api.releaseList = () => resolve(reply); }); }
      return reply;
    }
    if (!body) return json(200, session());
    assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'), 'csrf-fixture');
    if (body.action === 'logout') { api.session = null; return json(200, { authenticated: false }); }
    if (body.action === 'team_update') {
      if (!api.session?.can_manage_team || (api.session.role !== 'ADMIN' && !api.session.impersonating)) return json(403, { error: 'ADMIN account required.' });
      assert.equal(body.account_id, api.account.id);
      if (body.version !== api.account.version) return json(409, { error: 'This account changed. Reload the latest details before saving.' });
      for (const key of ['username', 'email']) if (Object.hasOwn(body, key)) api.account[key] = body[key];
      api.account.version++;
      return json(200, { account: api.account });
    }
    if (body.action === 'team_view_start') {
      assert.equal(body.account_id, api.account.id);
      api.session = { username: api.account.username, role: 'TEAM', workspaces: ['orders', 'inventory'], can_manage_team: true, impersonating: { account_id: api.account.id, username: api.account.username, admin_username: owner.username } };
      return json(200, { ...session(), return_to: '/admin-orders.html' });
    }
    if (body.action === 'team_view_stop') { api.session = clone(owner); return json(200, { ...session(), return_to: '/admin-orders.html' }); }
    return json(400, { error: 'Unexpected action.' });
  };
  return api;
}
async function harness(t, { api = apiFixture(), page = 'admin-orders.html', mobile = true } = {}) {
  const menu = page === 'admin-mobile-menu.html', navigations = [], errors = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { if (/Not implemented: navigation/.test(error.message)) navigations.push(error.message); else errors.push(error.message); });
  const dom = new JSDOM(fs.readFileSync(path.join(root, page), 'utf8'), { url: 'https://www.moleculedept.com/' + page, runScripts: 'outside-only', virtualConsole });
  const { window } = dom, doc = window.document;
  window.Headers = Headers; window.fetch = api.fetch;
  window.matchMedia = () => ({ matches: mobile, addEventListener() {} });
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; };
  window.eval(authSource); await window.PureAdminAuth.ready();
  window.eval(shellSource); if (menu) window.eval(mobileSource); doc.dispatchEvent(new window.Event('DOMContentLoaded')); await tick();
  const workspace = doc.querySelector(menu ? '.pm-page' : '.ap-workspace'); workspace.hidden = false;
  t.after(() => { window.close(); assert.deepEqual(errors, []); });
  return { api, window, doc, workspace, navigations, auth: window.PureAdminAuth, async open() { if (menu) doc.getElementById('pm-account-open').click(); else { doc.querySelector('.ap-sidebar-toggle').click(); if (!doc.querySelector('.ap-account').open) { doc.querySelector('.ap-account-identity').click(); await tick(); } doc.querySelector('.ap-account-manage').click(); } await tick(); return doc.querySelector('.ap-team-dialog'); } };
}
function submit(window, form) { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); }
const writes = (api, action = 'team_update') => api.calls.filter(call => call.body?.action === action);

test('native Menu account card opens compact switching first with account management collapsed', async t => {
  const h = await harness(t, { page: 'admin-mobile-menu.html' }), card = h.doc.getElementById('pm-account-open');
  assert.equal(card.tagName, 'BUTTON'); assert.equal(card.type, 'button'); assert.equal(card.disabled, false);
  assert.equal(card.getAttribute('aria-haspopup'), 'dialog'); assert.match(card.getAttribute('aria-label'), /Switch or manage accounts/);
  assert.equal(h.api.calls.filter(call => call.url.endsWith('team_accounts')).length, 0);
  const dialog = await h.open(), content = dialog.querySelector('.ap-team-dialog-content'), manage = dialog.querySelector('.ap-team-manage');
  assert.equal(dialog.open, true); assert.equal(h.workspace.inert, true); assert.equal(manage.open, false);
  assert.equal(dialog.querySelector('h2').textContent, 'Switch account');
  assert.equal(dialog.querySelector('.ap-team-open-section button').textContent, 'Switch to ' + member.username);
  assert.ok([...content.children].indexOf(dialog.querySelector('.ap-team-open-section')) < [...content.children].indexOf(manage));
  assert.equal(dialog.querySelector('[name=role]'), null); assert.equal(dialog.querySelector('.ap-team-role').textContent, 'TEAM');
  assert.equal(h.api.calls.filter(call => call.method === 'POST').length, 0);
  dialog.querySelector('.ap-team-close').click(); assert.equal(h.doc.activeElement, card); assert.equal(h.workspace.inert, false);
  assert.deepEqual(h.navigations, []);
});

test('Menu switches through the real session API and returns to ADMIN in place without a logout redirect', async t => {
  const h = await harness(t, { page: 'admin-mobile-menu.html' }), dialog = await h.open(), events = [];
  h.window.addEventListener('pure-admin-auth-change', event => events.push(clone(event.detail)));
  dialog.querySelector('.ap-team-open-section button').click(); await tick();
  assert.deepEqual(writes(h.api, 'team_view_start').map(call => call.body), [{ action: 'team_view_start', account_id: member.id }]);
  assert.equal(h.auth.role, 'TEAM'); assert.equal(h.auth.username, member.username);
  assert.deepEqual([...h.auth.workspaces], ['orders', 'inventory']);
  assert.equal(h.doc.getElementById('pm-menu').hidden, false); assert.equal(h.doc.getElementById('pm-username').textContent, member.username);
  assert.equal(h.doc.getElementById('pm-role').textContent, 'Team'); assert.match(h.doc.getElementById('pm-account-hint').textContent, /Return to administrator/);
  assert.equal(h.doc.querySelector('.ap-team-dialog'), null); assert.equal(h.doc.querySelector('.ap-team-view').hidden, false);
  assert.ok(events.some(event => event.authenticated === false && event.transitioning === true));
  assert.deepEqual(h.navigations, []); assert.equal(h.window.location.pathname, '/admin-mobile-menu.html');
  const visible = [...h.doc.querySelectorAll('[data-admin-workspace]')].filter(node => !node.hidden).map(node => node.dataset.adminWorkspace);
  assert.deepEqual(visible, ['orders', 'inventory']);
  h.doc.getElementById('pm-account-open').click(); await tick();
  assert.equal(writes(h.api, 'team_view_stop').length, 1); assert.equal(h.auth.role, 'ADMIN'); assert.equal(h.auth.username, owner.username);
  assert.equal(h.doc.getElementById('pm-role').textContent, 'Administrator'); assert.equal(h.doc.querySelector('.ap-team-view').hidden, true);
  assert.deepEqual(h.navigations, []); assert.equal(h.doc.getElementById('pm-menu').hidden, false);
  assert.equal(writes(h.api).length, 0); assert.equal(writes(h.api, 'password_login').length, 0); assert.equal(writes(h.api, 'request_setup').length, 0);
});

test('Menu management saves only explicitly submitted account details and uses the existing CSRF session', async t => {
  const h = await harness(t, { page: 'admin-mobile-menu.html' }), dialog = await h.open(), manage = dialog.querySelector('.ap-team-manage');
  manage.open = true;
  dialog.querySelector('[name=team_username]').value = 'updatedfixture';
  assert.equal(writes(h.api).length, 0);
  submit(h.window, dialog.querySelector('form[aria-label="Team login details"]')); await tick();
  assert.deepEqual(writes(h.api)[0].body, { action: 'team_update', account_id: member.id, version: 1, username: 'updatedfixture', email: member.email });
  assert.equal(writes(h.api)[0].headers.get('x-pure-admin-csrf'), 'csrf-fixture');
  assert.equal(h.auth.username, owner.username); assert.equal(h.auth.role, 'ADMIN');
  assert.equal(writes(h.api, 'team_view_start').length, 0); assert.equal(writes(h.api, 'request_setup').length, 0);
});

test('a real TEAM Menu keeps its identity visible without management, account lists, or an ADMIN return', async t => {
  const api = apiFixture(); api.session = { username: member.username, role: 'TEAM', workspaces: ['orders', 'inventory'], can_manage_team: true, impersonating: null };
  const h = await harness(t, { api, page: 'admin-mobile-menu.html' }), card = h.doc.getElementById('pm-account-open');
  assert.equal(card.disabled, true); assert.equal(h.doc.getElementById('pm-username').textContent, member.username);
  assert.equal(h.doc.querySelector('.ap-team-view').hidden, true);
  card.click(); await tick(); assert.equal(h.doc.querySelector('.ap-team-dialog'), null);
  assert.equal(api.calls.filter(call => call.url.endsWith('team_accounts')).length, 0);
  await assert.rejects(h.auth.returnToAdmin(), /no ADMIN session/);
  assert.equal(api.calls.filter(call => call.method === 'POST').length, 0); assert.deepEqual(h.navigations, []);
});

test('closing Menu account management fences a delayed account list and preserves account-card focus', async t => {
  const api = apiFixture(); api.deferList = true;
  const h = await harness(t, { api, page: 'admin-mobile-menu.html' }), dialog = await h.open();
  assert.equal(dialog.getAttribute('aria-busy'), 'true');
  dialog.querySelector('.ap-team-close').click(); assert.equal(h.doc.activeElement, h.doc.getElementById('pm-account-open'));
  api.releaseList(); await tick();
  assert.equal(h.doc.querySelector('.ap-team-dialog'), null); assert.equal(h.workspace.inert, false);
  assert.equal(api.calls.filter(call => call.method === 'POST').length, 0);
});

test('a pending account switch completes before queued logout without exposing the intermediate account', async t => {
  const h = await harness(t), fetch = h.window.fetch; let release;
  const held = new Promise(resolve => { release = resolve; });
  h.window.fetch = async (input, options = {}) => {
    const response = await fetch(input, options);
    if (options.body && JSON.parse(options.body).action === 'team_view_start') await held;
    return response;
  };
  const events = [];
  h.window.addEventListener('pure-admin-auth-change', event => events.push({ authenticated: event.detail.authenticated, username: event.detail.username }));
  const switching = h.auth.openTeamAccount(member.id); await tick();
  assert.equal(writes(h.api, 'team_view_start').length, 1);
  const earlyRefresh = h.auth.refresh(), logout = h.auth.logout(), ready = h.auth.ready(); await tick();
  assert.equal(writes(h.api, 'logout').length, 0);
  release();
  assert.deepEqual(await Promise.all([switching, earlyRefresh, logout, ready]), [false, false, false, false]);
  assert.deepEqual(events, [{ authenticated: false, username: '' }]);
  assert.equal(h.api.session, null); assert.equal(h.auth.authenticated, false);
  assert.equal(await h.auth.refresh(), false);
});

test('every workspace keeps account actions inside a native disclosure that starts collapsed', async t => {
  for (const page of ['admin-orders.html', 'admin-marketing.html', 'admin-inventory.html', 'admin-studio.html']) {
    const h = await harness(t, { page }), panel = h.doc.querySelector('.ap-account'), summary = panel.querySelector('.ap-account-identity'), actions = panel.querySelector('.ap-account-actions');
    assert.equal(panel.tagName, 'DETAILS'); assert.equal(summary.tagName, 'SUMMARY');
    assert.equal(panel.open, false); assert.equal(summary.getAttribute('aria-expanded'), 'false'); assert.equal(actions.hidden, true);
    assert.equal(summary.getAttribute('aria-controls'), actions.id);
    assert.equal(summary.querySelector('.ap-account-name').textContent, owner.username); assert.equal(summary.querySelector('.ap-account-role').textContent, 'ADMIN');
    assert.ok(actions.contains(panel.querySelector('.ap-account-reset'))); assert.ok(actions.contains(panel.querySelector('.ap-account-manage')));
    assert.equal(h.api.calls.filter(call => call.url.endsWith('team_accounts')).length, 0);
    summary.click(); await new Promise(resolve => h.window.setTimeout(resolve, 5));
    assert.equal(panel.open, true); assert.equal(summary.getAttribute('aria-expanded'), 'true'); assert.equal(actions.hidden, false);
    summary.click(); await new Promise(resolve => h.window.setTimeout(resolve, 5));
    assert.equal(panel.open, false); assert.equal(summary.getAttribute('aria-expanded'), 'false'); assert.equal(actions.hidden, true);
  }
});

test('ADMIN menu opens a compact account dialog after dismissing the drawer; TEAM role is fixed and passwords start blank', async t => {
  const h = await harness(t);
  assert.equal(h.doc.querySelector('.ap-account-manage').hidden, false);
  assert.equal(h.api.calls.filter(call => call.url.endsWith('team_accounts')).length, 0);
  const dialog = await h.open();
  assert.equal(dialog.open, true); assert.equal(h.workspace.classList.contains('ap-navigation-open'), false); assert.equal(h.workspace.inert, true);
  assert.equal(dialog.getAttribute('aria-labelledby'), 'ap-team-title');
  assert.equal(dialog.querySelector('[name=team_account]').options.length, 1);
  assert.equal(dialog.querySelector('[name=team_username]').value, member.username);
  assert.equal(dialog.querySelector('[name=team_email]').value, member.email);
  assert.equal(dialog.querySelector('[name=role]'), null);
  assert.equal(dialog.querySelector('.ap-team-role').textContent, 'TEAM');
  assert.equal(dialog.querySelector('[name=team_password]').value, '');
  assert.equal(dialog.querySelector('[name=team_password_confirmation]').value, '');
  assert.equal(writes(h.api).length, 0);
});

test('login and password saves are separate and use the stable UUID plus the latest version', async t => {
  const h = await harness(t), dialog = await h.open();
  dialog.querySelector('[name=team_username]').value = '  NewTeamUser  ';
  dialog.querySelector('[name=team_email]').value = 'new-team@example.test';
  submit(h.window, dialog.querySelector('form[aria-label="Team login details"]')); await tick();
  assert.deepEqual(writes(h.api)[0].body, { action: 'team_update', account_id: member.id, version: 1, username: 'newteamuser', email: 'new-team@example.test' });
  assert.equal(dialog.querySelector('[name=team_account]').selectedOptions[0].textContent, 'newteamuser');
  const password = dialog.querySelector('[name=team_password]'), confirmation = dialog.querySelector('[name=team_password_confirmation]');
  password.value = confirmation.value = 'a private fixture passphrase';
  submit(h.window, dialog.querySelector('form[aria-label="Set team password"]'));
  assert.equal(password.value, ''); assert.equal(confirmation.value, ''); await tick();
  assert.deepEqual(writes(h.api)[1].body, { action: 'team_update', account_id: member.id, version: 2, password: 'a private fixture passphrase' });
  assert.doesNotMatch(dialog.textContent, /a private fixture passphrase/);
  assert.equal(h.auth.username, owner.username); assert.equal(h.auth.role, 'ADMIN');
  assert.equal(h.window.localStorage.length, 0); assert.equal(h.window.sessionStorage.length, 0);
});

test('mismatched and short passwords never reach the API and are cleared from both fields', async t => {
  const h = await harness(t), dialog = await h.open();
  for (const [value, confirmation, message] of [['a private fixture passphrase', 'different password', /do not match/], ['short', 'short', /12 to 128/]]) {
    dialog.querySelector('[name=team_password]').value = value; dialog.querySelector('[name=team_password_confirmation]').value = confirmation;
    submit(h.window, dialog.querySelector('form[aria-label="Set team password"]')); await tick();
    assert.match(dialog.querySelector('.ap-team-status').textContent, message);
    assert.equal(dialog.querySelector('[name=team_password]').value, ''); assert.equal(dialog.querySelector('[name=team_password_confirmation]').value, '');
  }
  assert.equal(writes(h.api).length, 0);
});

test('a version conflict preserves the draft and offers an explicit reload before retry', async t => {
  const h = await harness(t), dialog = await h.open();
  h.api.account.username = 'changedelsewhere'; h.api.account.version = 5;
  dialog.querySelector('[name=team_username]').value = 'unsaveddraft';
  submit(h.window, dialog.querySelector('form[aria-label="Team login details"]')); await tick();
  assert.match(dialog.querySelector('.ap-team-status').textContent, /account changed/);
  assert.equal(dialog.querySelector('[name=team_username]').value, 'unsaveddraft');
  assert.equal(dialog.querySelector('.ap-team-text-button').hidden, false);
  assert.equal(writes(h.api).length, 1);
  dialog.querySelector('.ap-team-text-button').click(); await tick();
  assert.equal(dialog.querySelector('[name=team_username]').value, 'changedelsewhere');
  dialog.querySelector('[name=team_username]').value = 'reviewedchange';
  submit(h.window, dialog.querySelector('form[aria-label="Team login details"]')); await tick();
  assert.equal(writes(h.api)[1].body.version, 5);
});

test('closing or logging out clears password fields, removes the dialog and restores background interaction', async t => {
  const h = await harness(t); let dialog = await h.open();
  const password = dialog.querySelector('[name=team_password]'); password.value = 'discard this fixture password';
  dialog.dispatchEvent(new h.window.Event('cancel', { cancelable: true }));
  assert.equal(password.value, ''); assert.equal(h.doc.querySelector('.ap-team-dialog'), null); assert.equal(h.workspace.inert, false);
  assert.equal(h.doc.activeElement, h.doc.querySelector('.ap-account-identity'));
  assert.equal(h.workspace.classList.contains('ap-navigation-open'), true);
  dialog = await h.open(); const second = dialog.querySelector('[name=team_password]'); second.value = 'another discard fixture';
  await h.auth.logout();
  assert.equal(second.value, ''); assert.equal(h.doc.querySelector('.ap-team-dialog'), null); assert.equal(h.workspace.inert, false);
});

test('a delayed team list cannot reopen or populate a dialog after logout', async t => {
  const api = apiFixture(); api.deferList = true;
  const h = await harness(t, { api }); await h.open();
  assert.ok(api.releaseList); await h.auth.logout(); api.releaseList(); await tick();
  assert.equal(h.doc.querySelector('.ap-team-dialog'), null); assert.equal(h.workspace.inert, false);
});

test('the owner retains account management in delegated TEAM view while workspace permissions stay restricted', async t => {
  const h = await harness(t), dialog = await h.open();
  dialog.querySelector('.ap-team-open-section button').click(); await tick();
  assert.deepEqual(writes(h.api, 'team_view_start')[0].body, { action: 'team_view_start', account_id: member.id });
  assert.equal(h.doc.querySelector('.ap-team-dialog'), null);
  assert.equal(h.auth.role, 'TEAM'); assert.equal(h.auth.username, member.username); assert.equal(h.auth.canManageTeam, true);
  assert.equal(h.doc.querySelector('[data-admin-workspace=marketing]').hidden, true);
  assert.equal(h.doc.querySelector('[data-admin-workspace=studio]').hidden, true);
  assert.equal(h.doc.querySelector('.ap-account-manage').hidden, false);
  assert.equal(h.doc.querySelector('.ap-account').open, false); assert.equal(h.doc.querySelector('.ap-account-actions').hidden, true);
  const banner = h.doc.querySelector('.ap-team-view'); assert.equal(banner.hidden, false); assert.match(banner.textContent, /Viewing as fulfillmentfixture/);
  const style = h.doc.createElement('style'); style.textContent = fs.readFileSync(path.join(root, 'admin-workspace-shell.css'), 'utf8'); h.doc.head.append(style);
  const delegatedDialog = await h.open();
  assert.notEqual(h.window.getComputedStyle(h.doc.querySelector('.ap-account-manage')).display, 'none');
  assert.equal(delegatedDialog.querySelector('[name=team_username]').value, member.username);
  assert.equal(delegatedDialog.querySelector('.ap-team-status').hidden, true);
  delegatedDialog.querySelector('.ap-team-close').click();
  banner.querySelector('button').click(); await tick();
  assert.equal(writes(h.api, 'team_view_stop').length, 1);
  assert.equal(h.auth.role, 'ADMIN'); assert.equal(h.auth.username, owner.username);
  assert.equal(banner.hidden, true); assert.equal(h.doc.querySelector('.ap-account-manage').hidden, false);
  assert.equal(h.doc.querySelector('.ap-account').open, false); assert.equal(h.doc.querySelector('.ap-account-actions').hidden, true);
  assert.equal(h.doc.querySelector('[data-admin-workspace=marketing]').hidden, false);
  assert.equal(writes(h.api, 'password_login').length, 0);
});

test('a real TEAM session gets neither management nor Return to ADMIN, even if a manager flag is incorrectly present', async t => {
  const api = apiFixture(); api.session = { username: member.username, role: 'TEAM', workspaces: ['orders', 'inventory'], can_manage_team: true, impersonating: null };
  const h = await harness(t, { api });
  assert.equal(h.auth.canManageTeam, false); assert.equal(h.auth.impersonating, null);
  assert.equal(h.doc.querySelector('.ap-account-manage').hidden, true); assert.equal(h.doc.querySelector('.ap-team-view').hidden, true);
  await assert.rejects(h.auth.teamAccounts(), /requires your ADMIN/);
  await assert.rejects(h.auth.updateTeamAccount({ account_id: member.id, version: 1, username: 'changed' }), /requires your ADMIN/);
  await assert.rejects(h.auth.returnToAdmin(), /no ADMIN session/);
  assert.equal(api.calls.filter(call => call.method === 'POST').length, 0);
});

test('TEAM view status persists on Inventory through the server session rather than browser storage', async t => {
  const api = apiFixture(); api.session = { username: member.username, role: 'TEAM', workspaces: ['orders', 'inventory'], can_manage_team: true, impersonating: { account_id: member.id, username: member.username, admin_username: owner.username } };
  const h = await harness(t, { api, page: 'admin-inventory.html' });
  assert.equal(h.doc.querySelector('.ap-team-view').hidden, false);
  assert.match(h.doc.querySelector('.ap-team-view').textContent, /Viewing as fulfillmentfixture/);
  assert.equal(h.doc.querySelector('[data-admin-workspace=marketing]').hidden, true);
  assert.equal(h.window.localStorage.length, 0); assert.equal(h.window.sessionStorage.length, 0);
});

test('the modal traps keyboard focus between its first and last visible controls', async t => {
  const h = await harness(t), dialog = await h.open();
  const first = dialog.querySelector('.ap-team-close'), last = dialog.querySelector('.ap-team-open-section button');
  last.focus(); last.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(h.doc.activeElement, first);
  first.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(h.doc.activeElement, last);
});
