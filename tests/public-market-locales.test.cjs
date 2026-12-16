'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const manifest = require('../redesign/release-manifest.json');
const {languageForRoute, equivalents, buyingGuides, usGuide, caGuide, frGuide} = require('../lib/public-markets.cjs');
const {publishMarket} = require('../redesign/integration/market-publication.cjs');

const root = path.join(__dirname, '..');
const build = path.join(root, 'public-build');
const origin = 'https://getpurelabs.com';
const records = manifest.pages.filter(row => row.indexable);
const byRoute = new Map(records.map(row => [row.url, row]));
const published = new Set(byRoute.keys());
const xml = fs.readFileSync(path.join(build, 'sitemap.xml'), 'utf8');
const sitemap = new Map(Array.from(xml.matchAll(/<url><loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g), ([, url, head]) =>
  [new URL(url).pathname, Object.fromEntries(Array.from(head.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g), ([, lang, href]) => [lang, href]))]));
const absolute = group => {
  const urls = Object.fromEntries(Object.entries(group).map(([lang, route]) => [lang, origin + route]));
  if (Object.keys(urls).length) urls['x-default'] = urls['en-US'] || urls['en-CA'];
  return urls;
};

function source(route) {
  const row = byRoute.get(route);
  assert.ok(row, route);
  const candidates = row.owner === 'integrated'
    ? [path.join(build, '__pure_design/pages', route, 'index.html')]
    : [path.join(build, route + '.html'), path.join(build, route, 'index.html')];
  const file = candidates.find(file => fs.existsSync(file));
  assert.ok(file, route + ' must have a generated page');
  return fs.readFileSync(file, 'utf8');
}

test('the complete canonical manifest, document roots and sitemap have the same route languages and real alternatives', () => {
  assert.equal(sitemap.size, records.length);
  assert.equal(sitemap.has(usGuide), true);
  assert.equal([...byRoute.values()].filter(row => row.language === 'fr-CA').length, 4);
  for (const {url, canonical, language} of records) {
    assert.equal(canonical, url);
    assert.equal(language, languageForRoute(url), url);
    assert.match(source(url).match(/<html\b[^>]*>/i)[0], new RegExp('\\blang="' + language + '"'), url);
    const peers = equivalents(url, published);
    assert.deepEqual(sitemap.get(url), absolute(peers), url);
    for (const [lang, target] of Object.entries(peers)) {
      assert.equal(byRoute.get(target)?.language, lang);
      assert.deepEqual(equivalents(target, published), peers, target);
    }
  }
  assert.equal((xml.match(/hreflang="x-default"/g)||[]).length, 99);
  assert.equal((xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)||[]).length, records.length);
  assert.deepEqual(equivalents(caGuide, new Set([caGuide, frGuide])), {});
  assert.deepEqual(equivalents(usGuide, published), buyingGuides);
  assert.equal(languageForRoute('/research-documentation/checking-peptide-product-status-in-canada'), 'en-CA');
  assert.equal(languageForRoute('/research-documentation/purity-identity-and-assay'), 'en-US');
});

test('public page and article graphs, HTML and social metadata agree in each published market', () => {
  for (const route of ['/', '/about', '/memberships', '/shop', '/shop/research-peptides', '/product/bpc-157', usGuide, caGuide, frGuide, '/local', '/delivery/quebec', '/fr/livraison/montreal', '/research-documentation/dispatch-vs-delivery', '/research-tools/peptide-molecular-weight', ...[...published].filter(url => url.startsWith('/ca/product/')).slice(0, 2)]) {
    const dom = new JSDOM(source(route), {url: origin + route});
    try {
      const doc = dom.window.document;
      const lang = byRoute.get(route).language;
      const peers = equivalents(route, published);
      assert.equal(doc.documentElement.dataset.publicLanguage, lang, route);
      assert.equal(doc.querySelectorAll('h1').length, 1, route);
      assert.equal(doc.querySelector('link[rel="canonical"]').href, origin + route);
      assert.equal(doc.querySelector('meta[property="og:locale"]').content, lang.replace('-', '_'));
      const expected = absolute(peers);
      assert.deepEqual(Object.fromEntries([...doc.head.querySelectorAll('link[hreflang]')].map(link => [link.hreflang, link.href])), expected);
      assert.deepEqual([...doc.querySelectorAll('meta[property="og:locale:alternate"]')].map(meta => meta.content).sort(), Object.keys(peers).filter(code => code !== lang).map(code => code.replace('-', '_')).sort());
      for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) assert.equal(doc.querySelector(selector).content, doc.title, route);
      const graphs = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(script => {
        const graph = JSON.parse(script.textContent);
        return graph['@graph'] || graph;
      });
      for (const node of graphs.filter(node => ['WebPage', 'CollectionPage', 'ItemPage', 'Article', 'AboutPage', 'ContactPage'].includes(node['@type']))) {
        assert.equal(node.inLanguage, lang, node['@id'] || route);
      }
    } finally { dom.window.close(); }
  }
});

test('regional offers only become a reciprocal pair when both real pages are available', () => {
  const us = '/product/bpc-157';
  const ca = '/ca/product/bpc-157';
  const paths = new Set([us, ca]);
  const pair = {'en-US': us, 'en-CA': ca};
  assert.deepEqual(equivalents(us, paths), pair);
  assert.deepEqual(equivalents(ca, paths), pair);
  assert.deepEqual(equivalents(us, new Set([us])), {});
  assert.deepEqual(equivalents(ca + '?size=5mg', paths), {});
  for (const route of [us, ca]) {
    const dom = new JSDOM('<title>BPC-157 Research Peptide, 5 mg &amp; 10 mg | PURE</title><meta name="description" content="Check the vial sizes and supplier sample."><main><h1>BPC-157</h1></main>');
    try {
      const doc = dom.window.document;
      publishMarket(doc, route, paths);
      const html = doc.documentElement.outerHTML;
      publishMarket(doc, route, paths);
      assert.equal(doc.documentElement.outerHTML, html);
      assert.equal(doc.documentElement.lang, route === ca ? 'en-CA' : 'en-US');
      assert.equal(doc.title.includes('Canadian Pricing'), route === ca);
      assert.equal(doc.querySelector('[name="description"]').content.includes('prices in CAD'), route === ca);
      assert.deepEqual(Object.fromEntries([...doc.head.querySelectorAll('link[hreflang]')].map(link => [link.hreflang, link.href])), absolute(pair));
    } finally { dom.window.close(); }
  }
});

test('shared market links are crawlable and the US guide explains cross-border receiving', () => {
  for (const route of ['/', '/shop', '/shop/research-peptides', '/shipping-policy', usGuide, caGuide, frGuide]) {
    const dom = new JSDOM(source(route), {url: origin + route});
    try {
      const doc = dom.window.document;
      for (const target of [usGuide, caGuide].filter(target => target !== route)) {
        for (const landmark of ['main', 'footer']) assert.ok(doc.querySelector(landmark + ' a[href="' + target + '"]'), route + ' ' + landmark + ' links to ' + target);
        assert.ok(doc.querySelector('dialog.pure-shop-sheet a[href="'+target+'"]'), route + ' mobile menu links to ' + target);
      }
      if (route === usGuide) {
        const content = doc.querySelector('main').textContent;
        for (const fact of [/Waterloo, Ontario, Canada/, /street and suite/, /ZIP code/, /US dollars/, /brokerage/i, /carrier receives/, /return eligibility/i, /for human or animal use/i]) assert.match(content, fact);
        for (const target of ['/research-use-policy','/shipping-policy','/refund-policy','/coas','/payment-options','/contact']) assert.ok(doc.querySelector('main a[href="' + target + '"]'));
      }
    } finally { dom.window.close(); }
  }
  assert.match(fs.readFileSync(path.join(build, 'research-guides.xml'), 'utf8'), /<language>en-US<\/language>/);
  const llms = fs.readFileSync(path.join(build,'llms.txt'),'utf8');
  for (const path of [usGuide, caGuide, frGuide, '/research-documentation/reading-a-coa', '/research-tools/dilution']) assert.ok(llms.includes(origin + path));
  assert.doesNotMatch(llms, /\]\(https:\/\/getpurelabs\.com\/(?:checkout|account|track-order|collections\/finished-cosmetics)|\?size=/);
});

test('market choices are ordinary keyboard-accessible links in named navigation landmarks', () => {
  const {prepareOffer} = require('../redesign/integration/regional-offers.cjs');
  const fixture = new JSDOM('<main><p class="retail-currency">CAD</p></main>');
  try {
    const doc = fixture.window.document;
    prepareOffer(doc, {id:'bpc-157'}, 'CAD', {}, origin);
    const nav = doc.querySelector('nav[aria-label="Regional prices"]');
    assert.deepEqual([...nav.querySelectorAll('a')].map(el => el.textContent), ['United States (USD)', 'Canada (CAD)']);
    assert.equal(nav.querySelector('[aria-current="page"]').dataset.marketOffer, 'CAD');
    assert.equal(nav.querySelectorAll('[aria-current="page"]').length, 1);
  } finally { fixture.window.close(); }
  const guide = new JSDOM('<main><header class="ed-hero"></header></main>');
  try {
    publishMarket(guide.window.document, usGuide, new Set(Object.values(buyingGuides)));
    const nav = guide.window.document.querySelector('nav[aria-label="Buying guides by destination"]');
    assert.deepEqual([...nav.querySelectorAll('a[href]')].map(el => el.getAttribute('href')), [caGuide, frGuide]);
  } finally { guide.window.close(); }
});

test('translating an account control preserves the document’s published language, title and heading', () => {
  for (const lang of ['en-US','en-CA','fr-CA']) {
    const dom = new JSDOM('<html lang="' + lang + '" data-public-language="' + lang + '"><head><title>Original title</title></head><body><h1>Original heading</h1><button data-i18n="catalog">Catalog</button></body></html>', {url: origin, runScripts: 'outside-only'});
    try {
      const win = dom.window;
      win.fetch = () => new Promise(() => {});
      win.eval(fs.readFileSync(path.join(root, 'locale.js'), 'utf8'));
      win.AltaLocale.setLanguage('fr');
      assert.equal(win.document.documentElement.lang, lang);
      assert.equal(win.document.querySelector('button').lang, 'fr');
      assert.equal(win.document.querySelector('button').textContent, 'Catalogue');
      assert.equal(win.document.title, 'Original title');
      assert.equal(win.document.querySelector('h1').textContent, 'Original heading');
    } finally { dom.window.close(); }
  }
});
