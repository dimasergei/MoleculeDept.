'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..');
const theme = fs.readFileSync(path.join(root, 'admin-theme.js'), 'utf8');
const experience = fs.readFileSync(path.join(root, 'admin-experience.js'), 'utf8');
function browser(file = 'admin-orders.html', saved, { role = 'ADMIN', mobile = false } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, file), 'utf8'), { url: 'https://getpurelabs.com/' + file, runScripts: 'outside-only' });
  const w = dom.window;
  if (saved) w.localStorage.setItem('pure-admin-theme', saved);
  w.matchMedia = () => ({ matches: mobile, addEventListener() {} });
  w.PureAdminAuth = { authenticated: true, username: role === 'TEAM' ? 'pbalan' : 'jamesbondo', role, canManageTeam: role === 'ADMIN' };
  w.eval(theme);
  return dom;
}
function shell(dom) { dom.window.eval(experience); dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded')); }
test('pointer-opened dialogs retain usable focus and keyboard navigation restores its indicator', () => {
  const dom = browser(), w = dom.window, d = w.document;
  const dialog = d.createElement('dialog'), tab = d.createElement('button');
  tab.textContent = 'Summary'; dialog.append(tab); d.body.append(dialog);
  d.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  tab.focus();
  assert.equal(d.documentElement.dataset.adminInputMode, 'pointer');
  assert.equal(d.activeElement, tab, 'the pointer style must not blur the focused tab');
  tab.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
  assert.equal(d.documentElement.dataset.adminInputMode, 'pointer');
  tab.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  assert.equal(d.documentElement.dataset.adminInputMode, 'keyboard');
  tab.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  assert.equal(d.documentElement.dataset.adminInputMode, 'pointer');
  dom.window.close();
});
test('dashboard defaults to light before shell initialization and writes no preference until the owner chooses', () => {
  const dom = browser(), w = dom.window;
  assert.equal(w.document.documentElement.dataset.adminTheme, 'light');
  assert.equal(w.document.documentElement.style.colorScheme, 'light');
  assert.equal(w.localStorage.length, 0);
  w.PureAdminTheme.set('dark');
  assert.equal(w.document.documentElement.dataset.adminTheme, 'dark');
  w.PureAdminTheme.set('light');
  assert.equal(w.localStorage.getItem('pure-admin-theme'), 'light');
  assert.equal(w.document.documentElement.dataset.adminTheme, 'light');
  assert.equal(w.document.querySelector('meta[name="theme-color"]').content, '#f5f6fc');
  assert.equal(w.PureAdminTheme.set('arbitrary-css'), 'light');
  dom.window.close();
});
test('installed Admin keeps native light styling without changing a saved web preference', () => {
  const dom = browser('admin-orders.html', 'dark'), w = dom.window;
  assert.equal(w.PureAdminTheme.get(), 'dark');
  w.document.documentElement.dataset.pureNative = 'ios';
  w.eval(theme);
  assert.equal(w.PureAdminTheme.get(), 'light');
  assert.equal(w.localStorage.getItem('pure-admin-theme'), 'dark');
  dom.window.close();
});
test('the same saved appearance is restored by every dashboard route', () => {
  for (const file of ['admin-orders.html', 'admin-marketing.html', 'admin-inventory.html', 'admin-studio.html']) {
    const dom = browser(file, 'light');
    assert.equal(dom.window.PureAdminTheme.get(), 'light', file);
    assert.equal(dom.window.document.documentElement.dataset.adminTheme, 'light', file);
    dom.window.close();
  }
});
test('theme changes synchronize open tabs without overwriting another preference', () => {
  const dom = browser(), w = dom.window;
  shell(dom);
  w.dispatchEvent(new w.StorageEvent('storage', { key: 'pure-admin-theme', newValue: 'light' }));
  assert.equal(w.PureAdminTheme.get(), 'light');
  assert.equal(w.document.querySelector('[data-admin-theme-option="light"]').getAttribute('aria-pressed'), 'true');
  assert.equal(w.localStorage.getItem('pure-admin-theme'), null, 'storage event must not write back');
  w.dispatchEvent(new w.StorageEvent('storage', { key: 'unrelated', newValue: 'dark' }));
  assert.equal(w.PureAdminTheme.get(), 'light');
  w.dispatchEvent(new w.StorageEvent('storage', { key: 'pure-admin-theme', newValue: null }));
  assert.equal(w.PureAdminTheme.get(), 'light');
  dom.window.close();
});
test('theme controls are available to ADMIN and TEAM without account-management permission', () => {
  for (const role of ['ADMIN', 'TEAM']) {
    for (const file of ['admin-orders.html', 'admin-inventory.html']) {
      const dom = browser(file, undefined, { role });
      shell(dom);
      const d = dom.window.document, light = d.querySelector('[data-admin-theme-option="light"]');
      assert.ok(light);
      assert.equal(light.disabled, false);
      light.click();
      assert.equal(d.documentElement.dataset.adminTheme, 'light');
      assert.equal(light.getAttribute('aria-pressed'), 'true');
      assert.equal(d.querySelector('.ap-account').open, false);
      assert.equal(d.querySelector('.ap-account-manage').hidden, role === 'TEAM');
      assert.deepEqual([...d.querySelectorAll('.ap-sidebar-tools > button')].map(x => x.getAttribute('aria-label')), ['Log out']);
      dom.window.close();
    }
  }
});
test('Orders menu omits duplicate page actions without destroying the existing refresh handler', () => {
  const dom = browser(), d = dom.window.document, refresh = d.getElementById('refresh-button');
  let refreshed = 0;
  refresh.addEventListener('click', () => refreshed++);
  shell(dom);
  const side = d.querySelector('.ap-workspace-sidebar');
  assert.equal(side.querySelector('#refresh-button'), null);
  assert.equal(side.querySelector('.admin-utilities a[href="/"]'), null);
  assert.equal(d.querySelector('.ap-workspace-body #refresh-button'), refresh);
  assert.ok(refresh.closest('[hidden]'));
  assert.ok(d.querySelector('.ap-workspace-topbar .ap-workspace-store-link'));
  refresh.click();
  assert.equal(refreshed, 1);
  dom.window.close();
});
test('appearance still changes when browser storage is unavailable', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://getpurelabs.com/admin-orders.html', runScripts: 'outside-only' });
  Object.defineProperty(dom.window, 'localStorage', { get() { throw new Error('Storage blocked'); } });
  dom.window.eval(theme);
  assert.equal(dom.window.PureAdminTheme.get(), 'light');
  dom.window.PureAdminTheme.set('dark');
  assert.equal(dom.window.document.documentElement.dataset.adminTheme, 'dark');
  dom.window.close();
});
test('Studio desktop admin panel toggles independently and stores only the user choice', () => {
  const dom = browser('admin-studio.html'), w = dom.window, d = w.document;
  shell(dom);
  const app = d.getElementById('st-app'), toggle = app.querySelector('.ap-sidebar-toggle'), sidebar = d.getElementById(toggle.getAttribute('aria-controls'));
  assert.equal(app.classList.contains('ap-navigation-collapsed'), true);
  assert.equal(sidebar.inert, true);
  assert.equal(w.localStorage.getItem('pure-studio-admin-nav'), null);
  toggle.click();
  assert.equal(app.classList.contains('ap-navigation-collapsed'), false);
  assert.equal(sidebar.inert, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(w.localStorage.getItem('pure-studio-admin-nav'), 'open');
  assert.equal(app.querySelector('.ap-workspace-body').inert, false);
  toggle.click();
  assert.equal(sidebar.inert, true);
  assert.equal(w.localStorage.getItem('pure-studio-admin-nav'), 'closed');
  dom.window.close();
});
test('Studio restores an explicitly opened desktop panel and Escape collapses it without trapping desktop focus', () => {
  const dom = browser('admin-studio.html'), w = dom.window, d = w.document;
  w.localStorage.setItem('pure-studio-admin-nav', 'open');
  shell(dom);
  const app = d.getElementById('st-app'), toggle = app.querySelector('.ap-sidebar-toggle'), sidebar = d.getElementById(toggle.getAttribute('aria-controls'));
  app.hidden = false;
  assert.equal(sidebar.inert, false);
  w.dispatchEvent(new w.CustomEvent('pure-admin-auth-change', { detail: { authenticated: false } }));
  assert.equal(sidebar.inert, false, 'transient auth initialization does not discard a desktop layout preference');
  const escape = new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  sidebar.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(sidebar.inert, true);
  assert.equal(w.localStorage.getItem('pure-studio-admin-nav'), 'closed');
  assert.equal(d.activeElement, toggle);
  dom.window.close();
});
