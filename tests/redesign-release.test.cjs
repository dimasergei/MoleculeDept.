'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {inspectPage, issueCollector, localUrl, pageFile, verifyHomepagePublication} = require('../redesign/verify.cjs');
const {nativeHomepageInput, publishHomepage, stripDesignAssets} = require('../redesign/build.cjs');
const {installShell} = require('../redesign/integration/shell.cjs');

const record = {url: '/research-example', canonical: '/research-example', title: 'Example | PURE', description: 'A published example.', owner: 'integrated', indexable: true};
const valid = '<!doctype html><html><head><title>Example | PURE</title><meta name="description" content="A published example."><meta name="robots" content="index,follow"><link rel="canonical" href="https://getpurelabs.com/research-example"><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script></head><body><main><h1>Example</h1><section id="method">Method</section></main></body></html>';

test('release metadata gate accepts a crawlable canonical document', () => {
  const dom = new JSDOM(valid); const issues = issueCollector();
  const result = inspectPage(dom.window.document, record, issues.add);
  assert.equal(result.canonical, 'https://getpurelabs.com/research-example');
  assert.ok(result.ids.has('method'));
  assert.deepEqual(issues.values(), []);
  dom.window.close();
});

test('release gate accumulates independent metadata and hydration failures across pages', () => {
  const issues = issueCollector();
  const broken = valid.replace('content="index,follow"', 'content="noindex,follow"')
    .replace('https://getpurelabs.com/research-example', 'https://getpurelabs.com/wrong')
    .replace('{"@context":"https://schema.org","@type":"WebPage"}', '{invalid')
    .replace('</head>', '<script src="/assets/pure-design/store.js"></script></head>')
    .replace('</main>', '<h1>Another heading</h1><p id="method">Repeated ID</p></main>');
  for (const url of ['/research-example', '/another-example']) {
    const dom = new JSDOM(broken);
    inspectPage(dom.window.document, {...record, url, canonical: url}, issues.add);
    dom.window.close();
  }
  const errors = issues.values();
  for (const code of ['canonical-mismatch', 'indexable-blocked', 'jsonld-parse', 'legacy-spa', 'heading-count', 'duplicate-id']) assert.ok(errors.some(error => error.code === code), code);
  assert.equal(errors.find(error => error.code === 'legacy-spa').routes.length, 2);
  assert.equal(errors.find(error => error.code === 'duplicate-id').routes.length, 2);
});

test('release resolver uses public namespace output and keeps relative anchors on their page', () => {
  assert.equal(pageFile('/tmp/release-output', {url: '/', owner: 'integrated'}), '/tmp/release-output/index.html');
  assert.equal(pageFile('/tmp/release-output', {url: '/product/bpc-157', owner: 'integrated'}), '/tmp/release-output/__pure_design/pages/product/bpc-157/index.html');
  assert.equal(pageFile('/tmp/release-output', {url: '/checkout', owner: 'native'}), '/tmp/release-output/account.html');
  assert.equal(localUrl('#method', '/research-example').pathname, '/research-example');
  assert.equal(localUrl('https://www.getpurelabs.com/coas', '/').pathname, '/coas');
  assert.equal(localUrl('https://example.org/reference', '/'), null);
  assert.equal(localUrl('mailto:support@getpurelabs.com', '/'), null);
  assert.equal(localUrl('data:image/svg+xml;base64,test', '/'), null);
});

test('Vercel filesystem homepage matches the integrated output and keeps native input stable', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-home-publication-'));
  const out = path.join(root, 'public-build');
  const integratedPath = path.join(out, '__pure_design/pages/index.html');
  fs.mkdirSync(path.dirname(integratedPath), {recursive: true});
  const native = '<!doctype html><title>Current native metadata</title><main id="ap-main">Native homepage</main>';
  const integrated = '<!doctype html><html data-storefront="native-approved"><head><title>Integrated homepage</title></head><body><main id="ap-main"><section class="nl-hero" data-pure-home-hero>Approved homepage</section></main></body></html>';
  fs.writeFileSync(path.join(out, 'index.html'), native);
  fs.writeFileSync(integratedPath, integrated);
  try {
    const stale = issueCollector(); verifyHomepagePublication(out, stale.add);
    assert.equal(stale.values()[0].code, 'homepage-filesystem-shadow');
    assert.equal(nativeHomepageInput({root, out}), native);
    publishHomepage(out);
    assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), integrated);
    assert.equal(nativeHomepageInput({root, out}), native, 'repeat design builds retain the original native metadata input');
    publishHomepage(out);
    const passed = issueCollector(); verifyHomepagePublication(out, passed.add);
    assert.deepEqual(passed.values(), []);
    const refreshed = native.replace('Current native metadata', 'Updated native metadata');
    fs.writeFileSync(path.join(out, 'index.html'), refreshed);
    assert.equal(nativeHomepageInput({root, out}), refreshed, 'a new native build refreshes the cached input');
    publishHomepage(out);
    assert.equal(nativeHomepageInput({root, out}), refreshed);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('repeated operational integration replaces old shell clients without duplicating navigation handlers', t => {
  const old = '0000000000000000';
  const styles = ['site', 'reference-theme', 'native-theme'];
  const scripts = ['navigation', 'motion'];
  let dom = new JSDOM(`<!doctype html><html><head><title>Your account | PURE</title>
    <meta name="description" content="Your account and checkout."><link rel="canonical" href="https://getpurelabs.com/my-account">
    <link rel="stylesheet" href="/account-experience.css?v=20261210">
    ${styles.map(name => `<link rel="stylesheet" href="/assets/pure-design/${name}.${old}.css">`).join('')}
    <script type="application/ld+json">{"@type":"WebPage","url":"https://getpurelabs.com/my-account"}</script>
    </head><body class="ap-site"><main id="account-main"><h1>Your account</h1><form id="native-account"><input name="email"></form></main>
    <script src="/account.js?v=20261210"></script>
    ${scripts.map(name => `<script defer src="/assets/pure-design/${name}.${old}.js"></script>`).join('')}
    </body></html>`, {url: 'https://getpurelabs.com/my-account', runScripts: 'outside-only'});
  t.after(() => dom.window.close());
  for (const version of ['1111111111111111', '2222222222222222']) {
    const document = dom.window.document;
    stripDesignAssets(document);
    installShell(document, '/my-account', {native: true});
    for (const name of styles) document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="/assets/pure-design/${name}.${version}.css">`);
    for (const name of scripts) document.body.insertAdjacentHTML('beforeend', `<script defer src="/assets/pure-design/${name}.${version}.js"></script>`);
    assert.deepEqual([...document.querySelectorAll('script[src^="/assets/pure-design/"]')].map(node => node.getAttribute('src')), scripts.map(name => `/assets/pure-design/${name}.${version}.js`));
    assert.deepEqual([...document.querySelectorAll('link[rel="stylesheet"][href^="/assets/pure-design/"]')].map(node => node.getAttribute('href')), styles.map(name => `/assets/pure-design/${name}.${version}.css`));
    assert.equal(document.querySelectorAll('[data-pure-site-header]').length, 1);
    assert.equal(document.querySelector('link[data-pure-font-preload]').getAttribute('as'),'font');
    assert.equal(document.querySelectorAll('script[src="/account.js?v=20261210"]').length, 1);
    assert.equal(document.querySelectorAll('link[href="/account-experience.css?v=20261210"]').length, 1);
    assert.ok(document.querySelector('#native-account input[name="email"]'));
    assert.equal(document.title, 'Your account | PURE');
    assert.equal(document.querySelector('link[rel="canonical"]').href, 'https://getpurelabs.com/my-account');
    assert.deepEqual(JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent), {'@type': 'WebPage', url: 'https://getpurelabs.com/my-account'});
    const serialized = dom.serialize();
    dom.window.close();
    dom = new JSDOM(serialized, {url: 'https://getpurelabs.com/my-account', runScripts: 'outside-only'});
  }
  const {window} = dom, document = window.document;
  window.matchMedia = () => ({matches: false});
  window.fetch = async () => ({ok: true, json: async () => []});
  for (const script of document.querySelectorAll('script[src^="/assets/pure-design/"]')) {
    const name = script.getAttribute('src').includes('/navigation.') ? 'navigation' : 'motion';
    window.eval(fs.readFileSync(path.join(__dirname, '../redesign/client', name + '.js'), 'utf8'));
  }
  window.eval(fs.readFileSync(require.resolve('../storefront-navigation.js'),'utf8'));
  const toggle = document.querySelector('.pure-site-menu-toggle');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true', 'one click must open the native page navigation');
  assert.equal(document.getElementById('pure-site-mobile-menu').open, true);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('serialized no-script navigation fallback is active only when scripting is disabled', async t => {
  for (const [route, native] of [['/shop', false], ['/my-account', true]]) await t.test(route, st => {
    const source = new JSDOM(valid);
    st.after(() => source.window.close());
    installShell(source.window.document, route, {native});
    const pass = new JSDOM(source.serialize());
    st.after(() => pass.window.close());
    installShell(pass.window.document, route, {native});
    const html = pass.serialize();
    for (const enabled of [false, true]) {
      const rendered = new JSDOM(html, enabled ? {runScripts: 'dangerously'} : {});
      try {
        const document = rendered.window.document;
        const fallbacks = document.querySelectorAll('noscript[data-pure-navigation-fallback]');
        assert.equal(fallbacks.length, 1, 'repeated integration must keep one fallback');
        assert.equal(fallbacks[0].parentElement, document.head);
        const style = fallbacks[0].querySelector('style');
        if (enabled) {
          assert.equal(style, null, 'a browser with scripting enabled keeps the fallback inert');
          assert.equal(document.styleSheets.length, 0);
        } else {
          assert.ok(style?.sheet, 'serialized style must parse as an active sheet, not escaped text');
          assert.ok(style.sheet.cssRules.length > 0);
          assert.equal(document.styleSheets.length, 1);
        }
        assert.equal(document.body.textContent.includes('@media'), false, 'fallback CSS cannot leak into page content');
        assert.equal(document.querySelector('main h1').textContent, 'Example');
        assert.equal(document.title, 'Example | PURE');
        for (const href of ['/shop', '/research-documentation', '/coas', '/volume-pricing', '/shipping-policy']) assert.ok(document.querySelector('.pure-site-nav a[href="' + href + '"]'));
      } finally { rendered.window.close(); }
    }
  });
});

test('keyboard movement between mega menus cannot let a departed group close the newly opened group', async t => {
  const dom = new JSDOM(valid, {url: 'https://getpurelabs.com/shop', runScripts: 'outside-only', pretendToBeVisual: true});
  t.after(() => dom.window.close());
  const {window} = dom, document = window.document;
  installShell(document, '/shop');
  window.matchMedia = () => ({matches: false});
  window.fetch = async () => ({ok: true, json: async () => []});
  window.eval(fs.readFileSync(path.join(__dirname, '../redesign/client/navigation.js'), 'utf8'));
  const resources = document.querySelector('[aria-controls="pure-site-resource-menu"]');
  const shop = document.querySelector('[aria-controls="pure-site-shop-menu"]');
  resources.click();
  document.querySelector('#pure-site-resource-menu a').focus();
  shop.focus();
  shop.click();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(resources.getAttribute('aria-expanded'), 'false');
  assert.equal(shop.getAttribute('aria-expanded'), 'true');
  assert.equal(document.getElementById('pure-site-shop-menu').hidden, false);
  document.querySelector('.pure-site-account').focus();
  await new Promise(resolve => window.setTimeout(resolve, 10));
  assert.equal(shop.getAttribute('aria-expanded'), 'false');
  assert.equal(document.getElementById('pure-site-shop-menu').hidden, true);
});
