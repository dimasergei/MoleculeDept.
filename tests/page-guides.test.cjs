'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { publish } = require('../scripts/page-guides.cjs');

const routes = [
  'collections/cellular-ageing-research', 'collections/digital-gifts', 'collections/featured-compounds',
  'collections/solution-formats', 'collections/tb500-identity', 'contact', 'locations', 'locations/ontario',
  'locations/ontario/cambridge', 'locations/ontario/kitchener', 'memberships', 'payment-options',
  'programmes/partner-enrolment', 'programmes/volume-estimate', 'programmes/wholesale-brief',
  'service-directory', 'skin-research', 'support'
];

test('page guides survive repeat builds and native content refreshes', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-guides-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const files = new Map();
  for (const route of routes) {
    const native = route === 'contact' || route === 'memberships';
    const id = native ? 'ap-main' : 'view';
    const file = native ? path.join(out, route + '.html') : path.join(out, '__pure_design/pages', route, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `<!doctype html><html lang="en"><head>
      <link rel="canonical" href="https://getpurelabs.com/${route}">
      <script type="application/ld+json">{"@type":"WebPage"}</script></head>
      <body><a href="#${id}">Skip to content</a><main id="${id}">
      <section><h1>${route}</h1><form><input value="6"></form></section>
      <section id="payment-options-live" aria-live="polite"></section></main>
      <footer>Footer</footer></body></html>`);
    files.set(route, file);
  }

  const read = route => fs.readFileSync(files.get(route), 'utf8');
  publish(out);
  const first = new Map(routes.map(route => [route, read(route)]));
  publish(out);
  const headings = new Set();
  for (const route of routes) {
    const html = read(route);
    assert.equal(html, first.get(route), route);
    const dom = new JSDOM(html);
    try {
      const doc = dom.window.document;
      assert.equal(doc.querySelectorAll('main').length, 1);
      assert.equal(doc.querySelectorAll('h1').length, 1);
      assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://getpurelabs.com/' + route);
      assert.equal(doc.querySelector('script').textContent, '{"@type":"WebPage"}');
      assert.equal(doc.querySelector('form input').value, '6');
      assert.equal(doc.querySelectorAll('[data-page-guide]').length, 1);
      const guide = doc.querySelector('main > section[data-page-guide]');
      assert.equal(guide.dataset.pageGuide, route);
      assert.ok(guide.querySelectorAll('p').length >= 2);
      headings.add(guide.querySelector('h2').textContent);
      for (const link of guide.querySelectorAll('a')) {
        assert.match(link.getAttribute('href'), /^\/[a-z0-9/-]+$/);
        assert.ok(link.textContent.trim());
      }

      // Exercise the mount boundaries used by workspace-v2, the membership
      // comparison and the live payment method list.
      if (route === 'memberships' || route === 'contact') {
        assert.equal(doc.querySelectorAll('#ap-main').length, 1);
        const mount = doc.querySelector(doc.querySelector('a').getAttribute('href'));
        const reference = mount.querySelector('[data-workspace-reference]');
        mount.innerHTML = '<h1>Loaded</h1>';
        if (route === 'contact') mount.append(reference);
      }
      if (route === 'payment-options') doc.querySelector('#payment-options-live').textContent = 'Updated';
      assert.equal(doc.querySelector('main > section[data-page-guide]'), guide, route);
    } finally { dom.window.close(); }
  }
  assert.equal(headings.size, routes.length);
});
