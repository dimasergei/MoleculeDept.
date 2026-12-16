'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {enhance} = require('../scripts/canada-search.cjs');
const {site} = require('../config/site.ts');
const {reports} = require('../data/supplier-coas.json');

const url = site.origin + '/buying-in-canada';
function fixture(t) {
  const graph = [
    {'@type':'WebPage',url,mainEntity:{'@id':url+'#article'}},
    {'@type':'Article','@id':url+'#article',url,inLanguage:'en-CA',workTranslation:{'@id':site.origin+'/fr/guide-achat-canada#page'}}
  ];
  const dom = new JSDOM(`<head><link rel="canonical" href="${url}"><link rel="alternate" hreflang="fr-CA" href="${site.origin}/fr/guide-achat-canada">
    <meta name="description" content="old"><meta property="og:description"><meta name="twitter:description">
    <script type="application/ld+json" id="pure-search-schema">${JSON.stringify({'@graph':graph})}</script></head>
    <main><section class="ed-national"><header class="ed-hero"><h1>Buying research peptides in Canada</h1><p></p><a href="/shop">Browse</a></header>
    <div class="ed-layout">
      <section class="ed-box"><h2>Sizes</h2><p></p><table class="ed-buy-table"><tr><td><a href="/product/bpc-157">BPC-157</a></td><td><a href="/coas?product=bpc-157">Reports</a></td></tr></table></section>
      <section class="ed-box"><h2>Reports</h2><p></p><p></p><a href="/coas?q=report">Record</a><a href="/research-documentation/reading-a-coa">Read</a></section>
      <section class="ed-box"><h2>Cost</h2><p></p><p>Existing volume policy</p><a href="/volume-pricing">Volume</a></section>
      <section class="ed-box"><h2>Transit</h2><p></p><a href="/shipping-policy">Shipping</a></section>
    </div>
    <section class="ed-box" data-editorial-section="current-shipping-basis"><h2>Charges</h2><p>Existing Canadian terms</p></section></section></main>`);
  t.after(() => dom.window.close());
  return dom.window.document;
}

test('Canadian guide cites only the supplier sample and retains its live shipping basis', t => {
  const doc = fixture(t);
  enhance(doc);
  const sample = reports.find(r => r.report_id === '0292.OPT.260727-R1');
  const main = doc.querySelector('main');
  assert(main.textContent.includes(sample.report_id) && main.textContent.includes(sample.lot));
  assert.match(main.textContent, /name and vial size alone cannot establish a lot match/);
  assert.ok(main.querySelector('a[href="/ca/product/bpc-157"]'));
  assert.ok(main.querySelector('a[href="/coas?product=bpc-157"]'));
  assert.ok(main.querySelector('a[href="/shop/research-peptides"]'));
  assert.ok(main.querySelector('a[href="/research-documentation/report-traceability"]'));
  assert.ok(main.querySelector('a[href="/research-documentation/dispatch-vs-delivery"]'));
  assert.ok(main.textContent.includes(site.shipping.processingEstimate));
  assert.ok(main.textContent.includes(site.shipping.transitEstimate));
  assert.match(main.textContent, /Existing volume policy/);
  assert.match(main.textContent, /Existing Canadian terms/);
  const once = doc.documentElement.outerHTML;
  enhance(doc);
  assert.equal(doc.documentElement.outerHTML, once);
});

test('the en-CA Article describes the visible sections and preserves translations', t => {
  const doc = fixture(t);
  enhance(doc);
  const [page, article] = JSON.parse(doc.querySelector('#pure-search-schema').textContent)['@graph'];
  assert.equal(page.mainEntity['@id'],article['@id']);
  assert.equal(article.inLanguage,'en-CA');
  assert.equal(article.workTranslation['@id'], doc.querySelector('[hreflang="fr-CA"]').href + '#page');
  assert.equal(article.url, doc.querySelector('[rel="canonical"]').href);
  assert.ok([...doc.querySelectorAll('main a')].some(a=>a.href===article.citation));
  assert.deepEqual(article.articleSection,[...doc.querySelectorAll('.ed-box h2')].map(h=>h.textContent));
  for (const field of doc.querySelectorAll('meta')) assert.equal(field.content,article.description);
  doc.querySelector('[rel="canonical"]').href = site.origin + '/buying-in-the-united-states';
  assert.throws(()=>enhance(doc),/Canadian buying guide/);
});
