'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {enhance} = require('../scripts/copper-labels.cjs');

test('copper example has a stable link and names its sources in text and in the existing chapter', t => {
  const url = 'https://getpurelabs.com/research-library/cosmetic-labels';
  const chapter = 'understanding-a-cosmetic-peptide-on-a-label';
  const part = {'@type':'WebPageElement','@id':url+'#'+chapter,citation:['https://www.canada.ca/']};
  const data = {'@graph':[{'@type':'CollectionPage',url,hasPart:[part]}]};
  const dom = new JSDOM(`<link rel="canonical" href="${url}">
    <script type="application/ld+json">${JSON.stringify(data)}</script>
    <main><h1>Cosmetic labels</h1><p class="guide-lead">Start with the label.</p>
    <article id="${chapter}"><section class="pr-section-heading"><h3>Names</h3></section></article>
    <article id="interpreting-peptide-percentages-in-cosmetics"></article></main>`);
  t.after(()=>dom.window.close());
  const doc = dom.window.document;
  enhance(doc);
  const once = dom.serialize();
  enhance(doc);
  assert.equal(dom.serialize(),once);
  assert.equal(doc.querySelector('link[rel="canonical"]').href,url);
  const example = doc.querySelector(doc.querySelector('.guide-lead a').getAttribute('href'));
  assert.equal(example.closest('article').id,chapter);
  assert.match(example.textContent,/GHK-Cu/);
  assert.match(example.textContent,/Copper Tripeptide-1/);
  assert.match(example.textContent,/no concentration or batch result/);
  for (const a of doc.querySelectorAll('a[href^="#"]')) assert(doc.getElementById(a.hash.slice(1)));
  const citations = JSON.parse(doc.querySelector('script').textContent)['@graph'][0].hasPart[0].citation;
  assert.equal(citations[0],part.citation[0]);
  const sources = [...example.querySelectorAll('a[href^="https:"]')].map(a=>a.href);
  assert.equal(sources.length,2);
  assert(sources.every(href=>citations.includes(href)));
});
