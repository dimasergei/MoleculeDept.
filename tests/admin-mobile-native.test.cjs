'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
// Exercise the actual document-start script shipped inside the native app.
const source = fs.readFileSync(path.join(root, 'ios/PureStudio/StudioWebSession.swift'), 'utf8');
const script = source.match(/let script = """\n([\s\S]*?)\n        """/)[1].split('\n').map(line => line.replace(/^        /, '')).join('\n');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

function harness(t, url = 'https://www.moleculedept.com/admin-mobile-home.html') {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const messages = [], events = [], frames = [];
  let frameId = 0;
  dom.window.requestAnimationFrame = callback => { frames.push(callback); return ++frameId; };
  // Advance complete browser frames rather than race nested timers against a
  // short wall-clock sleep when the full suite is contending for the event loop.
  const flushFrames = () => {
    for (let frame = 0; frames.length; frame++) {
      assert.ok(frame < 8, 'native paint work must settle within a bounded number of frames');
      for (const callback of frames.splice(0)) callback(frame * 16);
    }
  };
  dom.window.webkit = { messageHandlers: { pureApp: { postMessage: value => messages.push(value) } } };
  dom.window.addEventListener('pure-studio-foreground', event => events.push(event.detail));
  dom.window.eval(script);
  return { window: dom.window, document: dom.window.document, messages, events, flushFrames };
}

test('native document keeps its light canvas before and after the installed-app stylesheet loads', t => {
  const h = harness(t);
  assert.equal(h.document.documentElement.dataset.pureNative, 'ios');
  assert.equal(h.window.getComputedStyle(h.document.documentElement).backgroundColor, 'rgb(246, 246, 246)');
  assert.equal(h.window.getComputedStyle(h.document.body).backgroundColor, 'rgb(246, 246, 246)');
  assert.equal(h.document.querySelector('#pure-native-style').getAttribute('href'), '/admin-mobile-app.css');
  assert.equal(h.document.querySelectorAll('#pure-native-canvas').length, 1);
  assert.equal(h.window.getComputedStyle(h.document.documentElement).colorScheme, 'light');
  const installedStyle = h.document.createElement('style');
  installedStyle.textContent = fs.readFileSync(path.join(root, 'admin-mobile-app.css'), 'utf8');
  h.document.head.appendChild(installedStyle);
  assert.equal(h.window.getComputedStyle(h.document.documentElement).backgroundColor, 'rgb(246, 246, 246)');
  assert.equal(h.window.getComputedStyle(h.document.body).backgroundColor, 'rgb(246, 246, 246)');
});

test('native foreground coalesces session validation and emits one checked event after it completes', async t => {
  const h = harness(t); let checks = 0, resolve;
  h.window.PureAdminAuth = { refresh: () => { checks++; return new Promise(done => { resolve = done; }); } };
  h.window.PureNativeLifecycle.foreground(); h.window.PureNativeLifecycle.foreground();
  await settle(); assert.equal(checks, 1); assert.equal(h.events.length, 0);
  resolve(true); await settle();
  assert.equal(h.events.length, 1); assert.equal(h.events[0].authChecked, true);
  assert.equal(h.events[0].authRefreshFailed, undefined);
});

test('a late native session refresh does not wake background work', async t => {
  const h = harness(t); let resolve, backgroundEvents = 0;
  h.window.PureAdminAuth = { refresh: () => new Promise(done => { resolve = done; }) };
  h.window.addEventListener('pure-studio-background', () => backgroundEvents++);
  h.window.PureNativeLifecycle.foreground(); await settle();
  h.window.PureNativeLifecycle.background(); resolve(true); await settle();
  assert.equal(backgroundEvents, 1); assert.equal(h.events.length, 0);
  h.window.PureAdminAuth.refresh = async () => true;
  h.window.PureNativeLifecycle.foreground(); await settle();
  assert.equal(h.events.length, 1);
});

test('native session failures report failed validation without an unhandled rejection', async t => {
  const h = harness(t);
  h.window.PureAdminAuth = { refresh: async () => { throw new Error('Offline'); } };
  h.window.PureNativeLifecycle.foreground(); await settle();
  assert.equal(h.events.length, 1); assert.equal(h.events[0].authChecked, true); assert.equal(h.events[0].authRefreshFailed, true);
});

test('a stalled native session check times out and allows activation to retry', async t => {
  const h = harness(t); let timeout;
  const originalTimeout = h.window.setTimeout.bind(h.window);
  h.window.setTimeout = (callback, delay, ...args) => {
    if (delay === 15000) { timeout = callback; return 99999; }
    return originalTimeout(callback, delay, ...args);
  };
  h.window.PureAdminAuth = { refresh: () => new Promise(() => {}) };
  h.window.PureNativeLifecycle.foreground(); await settle();
  timeout(); await settle();
  assert.equal(h.events.length, 1); assert.equal(h.events[0].authRefreshFailed, true);
  h.window.PureAdminAuth.refresh = async () => true;
  h.window.PureNativeLifecycle.foreground(); await settle();
  assert.equal(h.events.length, 2); assert.equal(h.events[1].authRefreshFailed, undefined);
});

test('the native bridge publishes only the intended account identity fields', t => {
  const h = harness(t);
  h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: true, username: 'fixtureowner', role: 'ADMIN', workspaces: ['orders', 'studio'], csrf_token: 'private-test-token' } }));
  assert.deepEqual(JSON.parse(JSON.stringify(h.messages)), [{ type: 'identity', authenticated: true, username: 'fixtureowner', role: 'ADMIN', workspaces: ['orders', 'studio'] }]);
});
test('an account switch clears native media without reporting a false logout', t => {
  const h = harness(t);
  h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: false, transitioning: true, username: 'owner', role: 'ADMIN', csrf_token: 'private' } }));
  h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: true, username: 'teammate', role: 'TEAM', workspaces: ['orders', 'inventory'], impersonating: true } }));
  assert.deepEqual(JSON.parse(JSON.stringify(h.messages)), [
    { type: 'identity-transition' },
    { type: 'identity', authenticated: true, username: 'teammate', role: 'TEAM', workspaces: ['orders', 'inventory'] }
  ]);
});

test('native presentation is not injected outside the PURE origin', t => {
  const h = harness(t, 'https://example.test/admin-mobile-home.html');
  assert.equal(h.document.documentElement.dataset.pureNative, undefined);
  assert.equal(h.window.PureNativeLifecycle, undefined);
  assert.equal(h.document.querySelector('#pure-native-style'), null);
});

test('only the trusted Studio document can request dismissal and no page content goes with it', t => {
  for (const url of ['https://outside.example/admin-studio.html', 'https://www.moleculedept.com/admin-mobile-home.html']) {
    assert.equal(harness(t, url).window.PureNativeApp, undefined);
  }
  const h = harness(t, 'https://www.moleculedept.com/admin-studio.html');
  assert.ok(Object.isFrozen(h.window.PureNativeApp));
  h.window.PureNativeApp.closeStudio('private text');
  assert.deepEqual(JSON.parse(JSON.stringify(h.messages)), [{ type: 'close-studio' }]);
});

test('Studio replaces the native escape control only after its own header is usable', t => {
  const h = harness(t, 'https://www.moleculedept.com/admin-studio.html');
  const ready = () => h.messages.filter(message => message.type === 'studio-header-ready');
  const button = h.document.createElement('button');
  button.id = 'st-close-studio'; button.hidden = true;
  h.document.body.append(button);
  let onResize;
  h.window.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(control) { assert.equal(control, button); onResize = this.callback; }
    disconnect() { onResize = undefined; }
  };
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  assert.equal(ready().length, 0);
  button.hidden = false; onResize();
  assert.equal(ready().length, 0, 'a zero-size control cannot replace native dismissal');
  button.getBoundingClientRect = () => ({ x: 0, y: 0, width: 44, height: 44 });
  onResize();
  assert.equal(onResize, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(ready())), [{ type: 'studio-header-ready' }]);
  h.window.dispatchEvent(new h.window.Event('resize'));
  h.flushFrames();
  assert.equal(ready().length, 1);
  const restored = new h.window.Event('pageshow');
  Object.defineProperty(restored, 'persisted', { value: true });
  h.window.dispatchEvent(restored);
  assert.equal(ready().length, 2);
});

test('retained Studio routes preserve the document and draft, and allow the same action again', t => {
  const h = harness(t, 'https://www.moleculedept.com/admin-studio.html');
  h.document.body.innerHTML = '<textarea id="draft">Keep this draft</textarea>';
  const draft = h.document.getElementById('draft'), routes = [], historyLength = h.window.history.length;
  h.window.addEventListener('pure-studio-route', event => routes.push(event.detail.hash));
  h.window.history.replaceState({ retained: true }, '', h.window.location.href);
  assert.equal(h.window.PureNativeLifecycle.navigate('https://www.moleculedept.com/admin-studio.html#connections'), true);
  assert.equal(h.window.location.hash, '#connections');
  assert.equal(h.document.getElementById('draft'), draft);
  assert.equal(draft.value, 'Keep this draft');
  assert.equal(h.window.history.length, historyLength);
  assert.equal(h.window.history.state.retained, true);
  assert.equal(h.window.PureNativeLifecycle.navigate('https://www.moleculedept.com/admin-studio.html#connections'), true);
  assert.deepEqual(routes, ['#connections', '#connections']);
  assert.equal(h.events.length, 0, 'routing itself must not start another session refresh');
});

test('the retained-route bridge cannot navigate to another origin, document, query or account URL', t => {
  const h = harness(t, 'https://www.moleculedept.com/admin-studio.html'); let routes = 0;
  h.window.addEventListener('pure-studio-route', () => routes++);
  for (const url of ['https://outside.example/admin-studio.html#connections', 'https://www.moleculedept.com/admin-orders.html', 'https://www.moleculedept.com/admin-studio.html?other=1#connections', 'https://user:password@getpurelabs.com/admin-studio.html#connections', 'javascript:alert(1)']) {
    assert.equal(h.window.PureNativeLifecycle.navigate(url), false);
  }
  assert.equal(h.window.location.href, 'https://www.moleculedept.com/admin-studio.html');
  assert.equal(routes, 0);
});

test('native viewport notifications coalesce and sample the layout after it settles', t => {
  const h = harness(t), frames = [], heights = [];
  h.window.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  h.window.addEventListener('pure-studio-viewport', () => heights.push(h.window.innerHeight));
  for (let i = 0; i < 5; i++) h.window.PureNativeLifecycle.viewportChanged();
  assert.equal(frames.length, 1); assert.deepEqual(heights, []);
  frames.shift()();
  Object.defineProperty(h.window, 'innerHeight', { configurable: true, value: 820 });
  assert.deepEqual(heights, []);
  frames.shift()();
  assert.deepEqual(heights, [820]);
  assert.equal(h.events.length, 0, 'layout changes must not refresh authentication');
});

function visibleLogin(h) {
  const html = fs.readFileSync(path.join(root, 'admin-mobile-home.html'), 'utf8');
  h.document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1];
  h.window.HTMLElement.prototype.getBoundingClientRect = function () {
    const hidden = this.closest('[hidden]') || this.closest('[style*="display: none"]');
    return hidden ? { x: 0, y: 0, width: 0, height: 0 } : { x: 18, y: 140, width: 350, height: this.matches('input,button') ? 48 : 500 };
  };
  h.window.PureAdminAuth = { authenticated: false };
}

test('native readiness requires visible usable login controls without serializing private values', t => {
  const h = harness(t); visibleLogin(h);
  const form = h.document.getElementById('pm-login-form');
  form.querySelector('[data-admin-username]').value = 'private-account-fixture';
  form.querySelector('[data-admin-password]').value = 'private-password-fixture';
  let state = h.window.PureNativeLifecycle.pageState();
  assert.equal(state.contentVisible, true); assert.equal(state.loginVisible, true); assert.equal(state.loginReady, false);
  for (const element of form.querySelectorAll('input,button')) element.disabled = false;
  state = h.window.PureNativeLifecycle.pageState();
  assert.equal(state.loginReady, true); assert.equal(state.usernameBounds.width, 350);
  assert.equal(JSON.stringify(state).includes('private-'), false);
  assert.equal(Object.hasOwn(state, 'username'), false); assert.equal(Object.hasOwn(state, 'text'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(h.window.PureNativeLifecycle.contentState())), { path: '/admin-mobile-home.html', contentVisible: true });
  h.window.PureAdminAuth.authenticated = true;
  assert.equal(h.window.PureNativeLifecycle.pageState().loginReady, false);
});

test('native readiness rejects a hidden login and zero-sized rendered content', t => {
  const h = harness(t); visibleLogin(h);
  for (const element of h.document.querySelectorAll('#pm-login-form input,#pm-login-form button')) element.disabled = false;
  h.document.getElementById('pm-login').hidden = true;
  assert.equal(h.window.PureNativeLifecycle.pageState().loginReady, false);
  h.document.getElementById('pm-login').hidden = false;
  h.window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 });
  const state = h.window.PureNativeLifecycle.pageState();
  assert.equal(state.contentVisible, false); assert.equal(state.loginVisible, false); assert.equal(state.loginReady, false);
  assert.equal(h.window.PureNativeLifecycle.contentState().contentVisible, false);
});

test('native content-ready notifications contain only the document path', t => {
  const h = harness(t); visibleLogin(h);
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  h.flushFrames();
  const ready = h.messages.filter(message => message.type === 'content-ready');
  assert.ok(ready.length > 0);
  for (const message of ready) assert.deepEqual(JSON.parse(JSON.stringify(message)), { type: 'content-ready', path: '/admin-mobile-home.html' });
});

test('native readiness rejects offscreen controls and transparent ancestors', t => {
  const h = harness(t); visibleLogin(h);
  for (const element of h.document.querySelectorAll('#pm-login-form input,#pm-login-form button')) element.disabled = false;
  const username = h.document.querySelector('[data-admin-username]');
  username.getBoundingClientRect = () => ({ x: 18, y: 2000, width: 350, height: 48 });
  assert.equal(h.window.PureNativeLifecycle.pageState().loginReady, false);
  delete username.getBoundingClientRect;
  h.document.getElementById('pm-login').style.opacity = '0';
  const state = h.window.PureNativeLifecycle.pageState();
  assert.equal(state.loginVisible, false); assert.equal(state.contentVisible, false);
  assert.equal(h.window.PureNativeLifecycle.contentState().contentVisible, false);
});

test('production resize readiness recovers a document painted before native layout', t => {
  const h = harness(t); visibleLogin(h);
  const rect = h.window.HTMLElement.prototype.getBoundingClientRect;
  h.window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 });
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  h.flushFrames();
  assert.equal(h.messages.filter(message => message.type === 'content-ready').length, 0);
  h.window.HTMLElement.prototype.getBoundingClientRect = rect;
  h.window.dispatchEvent(new h.window.Event('resize'));
  h.flushFrames();
  assert.ok(h.messages.some(message => message.type === 'content-ready'));
});

test('native attachment of a loaded WebView recovers readiness without a browser resize event', t => {
  const h = harness(t); visibleLogin(h);
  const rect = h.window.HTMLElement.prototype.getBoundingClientRect;
  h.window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0 });
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  h.flushFrames();
  assert.equal(h.messages.filter(message => message.type === 'content-ready').length, 0);
  h.window.HTMLElement.prototype.getBoundingClientRect = rect;
  h.window.PureNativeLifecycle.viewportChanged();
  h.flushFrames();
  assert.equal(h.messages.filter(message => message.type === 'content-ready').length, 1);
});

test('a rendered native document stops readiness scans and bridge messages during later resizes', t => {
  const h = harness(t); visibleLogin(h);
  let styleReads = 0;
  const computedStyle = h.window.getComputedStyle.bind(h.window);
  h.window.getComputedStyle = element => { styleReads++; return computedStyle(element); };
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  h.flushFrames();
  const readyCount = h.messages.filter(message => message.type === 'content-ready').length, initialReads = styleReads;
  assert.equal(readyCount, 1, 'first visible content must notify the native loader');
  for (let i = 0; i < 4; i++) {
    h.window.dispatchEvent(new h.window.Event('resize'));
    h.window.PureNativeLifecycle.viewportChanged();
    h.window.dispatchEvent(new h.window.CustomEvent('pure-admin-auth-change', { detail: { authenticated: false } }));
    h.flushFrames();
  }
  const extraReports = h.messages.filter(message => message.type === 'content-ready').length - readyCount;
  t.diagnostic(JSON.stringify({ initialStyleReads: initialReads, extraStyleReads: styleReads - initialReads, extraReadyReports: extraReports }));
  assert.equal(extraReports, 0);
  assert.equal(styleReads, initialReads, 'keyboard/layout and unchanged auth events must not rescan an accepted document');
  // Explicit inspection must still measure the current DOM rather than return
  // the old success when content is hidden or another navigation is inspected.
  h.document.getElementById('pm-login').hidden = true;
  assert.equal(h.window.PureNativeLifecycle.pageState().contentVisible, false);
});

test('a page restored from browser history can notify native readiness again', t => {
  const h = harness(t); visibleLogin(h);
  h.document.dispatchEvent(new h.window.Event('DOMContentLoaded'));
  h.flushFrames();
  assert.equal(h.messages.filter(message => message.type === 'content-ready').length, 1);
  const restored = new h.window.Event('pageshow'); Object.defineProperty(restored, 'persisted', { value: true });
  h.window.dispatchEvent(restored);
  h.flushFrames();
  assert.equal(h.messages.filter(message => message.type === 'content-ready').length, 2);
});

test('publishing keeps the stylesheet that only the installed app asks for', t => {
  const { sweep } = require('../scripts/lab-store/sweep.cjs');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'app-style-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  fs.mkdirSync(path.join(out, 'images/journal'), { recursive: true });
  for (const file of ['admin-mobile-app.css', 'images/journal/prism.svg', 'studio-assets-manifest.json', 'unused-earlier-file.css']) fs.writeFileSync(path.join(out, file), 'a{}');
  sweep(out);
  assert.deepEqual(fs.readdirSync(out).sort(), ['admin-mobile-app.css', 'images', 'studio-assets-manifest.json']);
  assert.deepEqual(fs.readdirSync(path.join(out, 'images/journal')), ['prism.svg']);
});

test('the app opens plugin sign-in at the address the server returns it to', () => {
  const scheme = /static let signInScheme = "([a-z-]+)"/.exec(source)[1];
  const server = fs.readFileSync(path.join(root, 'lib/studio-connections.js'), 'utf8');
  assert.ok(server.includes(`const APP_CALLBACK = '${scheme}://oauth'`));
  const project = fs.readFileSync(path.join(root, 'ios/PureStudio.xcodeproj/project.pbxproj'), 'utf8');
  for (const [, major, minor] of project.matchAll(/MARKETING_VERSION = (\d+)\.(\d+)/g)) assert.ok(Number(major) > 1 || Number(minor) >= 1);
  assert.match(source, /applicationNameForUserAgent = "PURE-iOS\/" \+ Self\.version/);
});
