'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const questions = require('../scripts/record-questions.cjs');
const {reports} = require('../data/supplier-coas.json');

for (const [name,slug,reportId,content,target] of [
  ['storage','storage-records-for-research-peptides','coa_fb7e65927de34fe85000883b06ed79ba',/expiry date as unknown/,'report-traceability'],
  ['sds','coa-vs-sds','#148941',/excludes purity/,'bpc-157-vs-tb-500']
]) {
  test(name + ' answer preserves the publication date and cites the matching archived record', t => {
    const url = 'https://getpurelabs.com/research-documentation/' + slug;
    const record = reports.find(r=>r.report_id === reportId);
    if (name === 'storage') assert.match(record.lot,/^\d{8}/);
    else assert.match(record.match_note, /purity is explicitly excluded/);
    const schema = {'@graph':[{'@type':'Article',url,citation:['https://www.fda.gov/']}]};
    const dom = new JSDOM(`<link rel="canonical" href="${url}">
      <script id="pure-search-schema" type="application/ld+json">${JSON.stringify(schema)}</script>
      <main><p class="guide-meta">Added <time datetime="2026-12-10">December 10, 2026</time></p>
      <div class="ed-toc"></div><article class="ed-article"></article></main>`);
    t.after(()=>dom.window.close());
    const doc = dom.window.document;
    questions[name](doc);
    const once = dom.serialize();
    questions[name](doc);
    assert.equal(dom.serialize(), once);
    const toc = doc.querySelector('.ed-toc a');
    const section = doc.querySelector(toc.hash);
    assert.equal(section.querySelector('h2').textContent,toc.textContent);
    assert.match(section.textContent, content);
    assert.equal(section.querySelector('time').dateTime,record.report_date);
    assert.equal(section.querySelector('[data-lot]').textContent,record.lot);
    assert(section.querySelector('a[href="/research-documentation/'+target+'"]'));
    const source = new URL(section.querySelector('a[data-report]').getAttribute('href'),url);
    assert.equal(source.searchParams.get('q'), reportId);
    const article = JSON.parse(doc.querySelector('script').textContent)['@graph'][0];
    assert.deepEqual(article.citation, ['https://www.fda.gov/',source.href]);
    assert.equal(article.dateModified,'2026-12-16');
    assert.deepEqual([...doc.querySelectorAll('.guide-meta time')].map(e=>e.dateTime),['2026-12-10',article.dateModified]);
  });
}
