'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {sitemap, publicResourceIndex} = require('../redesign/integration/resource-discovery.cjs');
const manifest = require('../redesign/release-manifest.json');
const origin = 'https://getpurelabs.com';
const pages = manifest.pages.filter(page => page.indexable);

test('public resource links come from the canonical release, including new tools', () => {
  const tool = {...pages.find(page => page.url.startsWith('/research-tools/')), url: '/research-tools/new-calculator', canonical: '/research-tools/new-calculator'};
  const index = publicResourceIndex([...pages, tool], origin);
  for (const [, url] of index.matchAll(/\]\((https:[^)]+)\)/g)) {
    assert.ok([tool.url, '/sitemap.xml', '/research-guides.xml', ...pages.map(page => page.url)].includes(new URL(url).pathname));
  }
  assert.ok(index.includes(origin + tool.url));
  assert.throws(() => publicResourceIndex(pages.filter(row => row.url !== '/coas'), origin), /requires a published canonical/);
});
test('only reciprocal alternatives for a published language enter the sitemap', () => {
  const en = pages.find(page => page.url === '/buying-in-canada');
  const fr = pages.find(page => page.url === '/fr/guide-achat-canada');
  const links = [en, fr].map(page => ({language: page.language, href: origin + page.url}));
  const alternatives = new Map([[en.url, links], [fr.url, links]]);
  const xml = sitemap([en, fr], alternatives, origin, String);
  assert.equal((xml.match(/<xhtml:link /g) || []).length, 4);
  assert.throws(() => sitemap([en, fr], new Map([[en.url, links]]), origin, String), /reciprocal/);
  assert.throws(() => sitemap([en], alternatives, origin, String), /Invalid language alternative/);
});

test('sitemap publishes only canonical science revision dates corroborated by visible review and structured data', () => {
  const {JSDOM} = require('jsdom');
  const {scienceLastModified} = require('../redesign/integration/resource-discovery.cjs');
  const route='/research-documentation/reading-a-coa', url=origin+route;
  const doc=new JSDOM('<main><p class="guide-meta">Published <time datetime="2026-12-08">December 8</time> · Updated <time datetime="2026-12-10">December 10</time></p></main>').window.document;
  const node=doc.createElement('script');node.type='application/ld+json';doc.head.append(node);
  const write=(address,date)=>{ node.textContent=JSON.stringify({'@graph':[{'@type':'Article',url:address,dateModified:date}]}); };
  write(url, '2026-12-10');
  const row={url:route, canonical:route, indexable:true, language:'en', lastModified:scienceLastModified(doc,url)};
  assert.equal(row.lastModified, '2026-12-10');
  const result=sitemap([row,{url:'/shop',canonical:'/shop',indexable:true,language:'en'}],new Map(),origin,String);
  assert.ok(result.includes('<loc>'+url+'</loc><lastmod>2026-12-10</lastmod>'));
  assert.equal((result.match(/<lastmod>/g)||[]).length,1);
  assert.equal(scienceLastModified(doc,origin+'/shop'),null);
  write(origin+'/other', '2026-12-10');assert.equal(scienceLastModified(doc,url),null);
  write(url,'2026-12-08');assert.equal(scienceLastModified(doc,url),null);
  const time=doc.querySelector('.guide-meta time:last-of-type');
  time.dateTime='2026-02-30';write(url,time.dateTime);assert.equal(scienceLastModified(doc,url),null);
  doc.querySelector('main').textContent='';assert.equal(scienceLastModified(doc,url),null);
  doc.defaultView.close();
});

test('includes the released U.S. hub and verified public PDF, never private or aliased records', () => {
 const extra=[
  {url:'/delivery',canonical:'/delivery',indexable:true,title:'U.S. delivery',description:'Read domestic fulfillment and tracking details.'},
  {url:'/research-tools/private-test',canonical:'/research-tools/private-test',indexable:false,title:'Private',description:'Private'},
  {url:'/research-tools/alias-test',canonical:'/research-tools',indexable:true,title:'Alias',description:'Alias'},
  {url:'/api/customer-config',canonical:'/api/customer-config',indexable:true,title:'API',description:'API'}
 ];
 const out=publicResourceIndex([...pages.filter(row=>row.url!=='/delivery'),...extra],origin,{supplierRubric:true});
 assert.match(out,/https:\/\/getpurelabs\.com\/delivery\)/);
 assert.match(out,/supplier-verification-rubric\.pdf/);
 assert.match(out,/supplier-checklist/);
 assert.doesNotMatch(out,/shipped from Waterloo|private-test|alias-test|customer-config|\?lot=/);
 assert.doesNotMatch(publicResourceIndex(pages,origin),/supplier-verification-rubric\.pdf/);
});


test('machine-readable downloads use only released public resources and preserve both denominators', () => {
  const names = ['supplier-lot-index-2026-12-16.csv', 'record-handoff-worksheet.csv', 'record-handoff-worksheet.html',
    'supplier-lot-index-2026-12-16.ris', 'supplier-lot-index-2026-12-16.bib'];
  const render = files => publicResourceIndex(pages, origin, {hasDownload: file => files.includes(file)});
  const index = render([...names, 'private-order.csv']);
  const urls = [...index.matchAll(/\]\((https:[^)]+)\)/g)].map(m => m[1]).filter(url => url.includes('/downloads/'));
  assert.deepEqual(urls, names.map(file => origin + '/downloads/research/' + file));
  assert.match(index, /34 of 87 overall or 34 of 74/);
  assert.match(index, /commercial research supplier/);
  assert.doesNotMatch(render([]), /Research data and worksheets|private-order/);
  const one = render(['record-handoff-worksheet.csv']);
  assert.match(one, /18 prompts/);
  assert.doesNotMatch(one, /87 supplier|supplier-lot-index|handoff-worksheet.html/);
});
