'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {JSDOM} = require('jsdom');

const output = path.resolve(__dirname, '../public-build');
const sections = [
  'ts2nav', 'ts2hero', 'ts2stmt', 'ts2sil', 'ts2feat', 'ts2det', 'ts2life',
  'ts2cmp', 'ts2rev', 'ts2buy', 'ts2faq', 'ts2fin', 'ts2foot', 'ts2bag',
];
const products = ['retatrutide', 'tirzepatide', 'ghk-cu', 'bpc-tb-500', 'bac-10'];

function homepage(t) {
  const root = fs.readFileSync(path.resolve(__dirname, '../redesign/tesound/storefront.html'), 'utf8');
  const dom = new JSDOM(root, {url:'https://getpurelabs.com/'});
  t.after(() => dom.window.close());
  return dom.window.document;
}

test('both published root paths retain the approved black five-vial homepage', t => {
  const rules = require('../vercel.json').rewrites;
  const destination = rules.find(rule => rule.source === '/').destination;
  const root = fs.readFileSync(path.join(output,'index.html'));
  assert.deepEqual(fs.readFileSync(path.join(output,destination)), root);
  const live=new JSDOM(root.toString('utf8'),{url:'https://getpurelabs.com/'});t.after(()=>live.window.close());
  const d=live.window.document;
  assert.equal(d.documentElement.dataset.storefront,'native-approved');
  assert.equal(d.querySelectorAll('h1').length,1);
  assert.equal(d.querySelector('.nl-hero h1').textContent.replace(/\s/g,''),'CUTTINGEDGEPURITY');
  assert.equal(d.querySelectorAll('.nl-hero .nl-vial img').length,5);
  assert.ok(d.querySelector('#ap-main'));
  assert.equal(d.querySelector('.ts2hero'),null);
  assert.equal(d.querySelector('link[rel="canonical"]').href,'https://getpurelabs.com/');
  assert.doesNotMatch(d.querySelector('meta[name="robots"]')?.content||'',/noindex/i);
  for(const id of ['catalog','coas','subscribe','memberships','bulk','pickup'])assert.ok(d.getElementById(id),'lost bookmark '+id);
});

test('archived TESOUND source retains all fourteen original sections', t => {
  const doc = homepage(t);
  const visibleSections = [...doc.querySelectorAll(sections.map(name => '.' + name).join(','))];
  assert.deepEqual(visibleSections.map(node => sections.find(name => node.classList.contains(name))), sections);
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelector('h1').textContent.replace(/\s/g,'').toLowerCase(), 'purepeptides.nothingelse.');
  const hero = doc.querySelector('.ts2hero');
  assert.deepEqual([...hero.querySelectorAll('[data-product-id]')].map(el => [el.dataset.productId, el.dataset.heroCode]), [
    ['retatrutide', 'RT3 / 01'], ['tirzepatide', 'TZ2 / 02'], ['ghk-cu', 'GHK-CU / 03'],
  ]);
  assert.deepEqual([...hero.querySelectorAll('[data-hero-image]')].map(el => el.dataset.heroImage), products.slice(0, 3));
  assert.equal(hero.querySelector('[data-hero-image].on').dataset.heroImage, 'retatrutide');
  assert.equal(doc.querySelector('[rel="canonical"]').href, 'https://getpurelabs.com/');
  assert.doesNotMatch(doc.querySelector('meta[name="robots"]')?.content || '', /noindex/i);
  assert.doesNotMatch(doc.body.textContent, /Original TESOUND|Maya C\.|Camille R\.|Wireless headphones|editorial preview/i);
});

test('archived TESOUND source retains the original structure and route references', t => {
  const doc = homepage(t);
  const buy = doc.querySelector('.ts2buy');
  assert.deepEqual([...buy.querySelectorAll('[data-product-id]')].map(el => el.dataset.productId), products);
  const thumbnails = [...buy.querySelectorAll('.thumbs img')];
  assert.equal(new Set(thumbnails.map(image => image.getAttribute('src'))).size, thumbnails.length);
  assert.ok(thumbnails.every(image => image.alt));
  for (const selector of ['[data-add]', '[data-checkout-now]', '[data-quantity]']) assert.ok(buy.querySelector(selector), selector);
  assert.equal(doc.querySelector('[data-checkout]').getAttribute('href'), '/checkout');
  for (const href of ['/my-account', '/track-order', '/coas', '/privacy-policy', '/terms-and-conditions', '/shipping-policy', '/refund-policy']) {
    assert.ok(doc.querySelector('a[href="' + href + '"]'), href);
  }
  const anchors = [...doc.querySelectorAll('a[href^="#"]')].map(link => link.hash.slice(1)).filter(Boolean);
  for (const id of new Set(anchors)) assert.ok(doc.getElementById(id), 'broken page fragment #' + id);
  for (const id of ['catalog','coas','subscribe','memberships','bulk','pickup']) assert.ok(doc.getElementById(id), 'lost bookmark #' + id);
  for (const image of doc.querySelectorAll('img[src]')) {
    assert.ok(image.hasAttribute('alt'), image.getAttribute('src'));
    const resource = new URL(image.src);
    if (resource.origin === 'https://getpurelabs.com') {
      const file=resource.pathname.startsWith('/tesound/media/')?path.resolve(__dirname,'../redesign',resource.pathname.slice(1)):path.join(output,resource.pathname);
      assert.ok(fs.existsSync(file),resource.pathname);
    }
  }
});


test('approved hero specs, Idea wording and purity stages are preserved', t => {
  const doc = homepage(t);
  assert.deepEqual([...doc.querySelectorAll('.ts2hero .spec b')].map(e=>e.textContent), ['99.4%','3 mL','−20°C','24h']);
  assert.equal(doc.querySelector('.ts2stmt .big').textContent.trim(), "Every filler, solvent, and shortcut was removed until only the molecule remained. Verified by independent testing, so nothing stands between you and the purest powder.");
  const tabs = [...doc.querySelectorAll('.ts2sil .seg button')];
  assert.deepEqual(tabs.map(e=>[e.textContent,e.dataset.step,e.dataset.caption]), [["Raw","91","Impure bulk yield"],["Filtered","96.5","Standard grade"],["PURE grade","99.4","Verified peptide purity"]]);
  assert.equal(doc.querySelector('.ts2sil .meter b').textContent, '91%');
  assert.deepEqual([...doc.querySelectorAll('.ts2feat article .label')].map(e=>e.textContent), ['01 — Purity','02 — Stability','03 — Precision','04 — Verification','05 — Containment']);
  assert.equal(doc.querySelectorAll('.ts2feat .segs i').length, 24);
});
