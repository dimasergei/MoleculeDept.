'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {guides, sources} = require('../lib/research-guides.cjs');
const {reports} = require('../data/supplier-coas.json');
const {site} = require('../config/site.ts');
const {enhance} = require('../scripts/compare-records.cjs');

test('single and blend report examples keep their sample names, lot codes and independent source links', t => {
  const guide = guides.find(page => page.route.endsWith('/bpc-157-vs-tb-500'));
  const url = site.origin + guide.route;
  const citation = guide.sources.map(key => sources[key].url);
  const article = {'@type':'Article', url, citation, datePublished:guide.published, dateModified:guide.modified};
  const dom = new JSDOM(`<link rel="canonical" href="${url}">
    <script type="application/ld+json">${JSON.stringify({'@graph':[article]})}</script>
    <main><article><h1>${guide.title}</h1>
    <p class="guide-meta">Published <time datetime="${guide.published}"></time> · Updated <time datetime="${guide.modified}"></time></p>
    <nav class="guide-toc"><ul></ul></nav><div class="guide-body">${guide.body}</div></article></main>`, {url});
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  enhance(doc);
  const once = dom.serialize();
  enhance(doc);
  assert.equal(dom.serialize(), once);
  const section = doc.querySelector('section[aria-labelledby="sample-reports"]');
  assert.ok(section && !section.closest('[hidden],details'));
  assert.equal(doc.querySelector('.guide-toc a').hash, '#sample-reports');
  assert.equal(doc.querySelector('link[rel="canonical"]').href, url);
  const revised = JSON.parse(doc.querySelector('script').textContent)['@graph'][0];
  assert.deepEqual(revised.citation.slice(0, citation.length), citation);
  assert.equal(revised.datePublished, guide.published);
  assert.equal(doc.querySelector('.guide-meta time:first-child').dateTime, guide.published);
  assert.equal(revised.dateModified, '2026-12-16');
  assert.equal(doc.querySelector('.guide-meta time:last-child').dateTime, revised.dateModified);
  const rows = [...section.querySelectorAll('tbody tr')];
  assert.deepEqual(rows.map(row => row.cells[1].textContent), ['KIZN072426','KIZN072426','#031826','#031826']);
  const products = rows.map(row => {
    const link = row.querySelector('a');
    const id = new URL(link.href).searchParams.get('q');
    const record = reports.find(r => r.report_id === id);
    assert.deepEqual([...row.cells].map(cell => cell.textContent), [record.sample_name, record.lot, record.report_id]);
    assert.equal(record.inventory_lot_linked, false);
    assert.ok(revised.citation.includes(link.href));
    return record.product_id;
  });
  assert.deepEqual(products, ['bpc-157','tb-500','bpc-157','bpc-tb-500']);
  assert.match(section.textContent, /None establishes a match to a PURE shipment/);
  assert.ok(section.querySelector('a[href$="#repeated-lot-codes"]'));
  assert.ok(section.querySelector('a[href$="coa-review-worksheet.html"]'));
});
