'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const core = require('../redesign/integration/core-readings.json');
const {hubs, redirects, destination, rewriteLinks, renderHub} = require('../redesign/integration/guide-consolidation.cjs');
const pkg = require('../redesign/package/page-manifest.json');
const {guides} = require('../lib/research-guides.cjs');
const prefix = '/research-documentation/';

test('the 25 core guides and 135 archived chapters partition the original reading list exactly', () => {
  const original = new Set([...guides.map(g => g.route), ...pkg.filter(r => r.clean.startsWith(prefix)
    && r.clean !== prefix + 'unit-converter').map(r => r.clean)]);
  const featured = core.flatMap(g => g.items.map(([slug]) => prefix + slug));
  assert.equal(featured.length, 25);
  assert.equal(Object.keys(redirects).length, 135);
  assert.equal(new Set(Object.values(redirects)).size, 135);
  assert.equal(original.size, 160);
  assert.deepEqual(new Set([...featured, ...Object.keys(redirects)]), original);
  assert.equal(new Set(hubs.map(h => h.route)).size, 10);
  for (const route of featured) assert.equal(destination(route), route);
});

test('query strings, local anchors and external evidence survive guide migration', () => {
  const previous = prefix + 'currency-and-order-totals';
  const next = '/research-library/purchasing#currency-and-order-totals';
  assert.equal(destination(previous + '.html'), next);
  assert.equal(destination(previous + '/?ref=abc#guide-step-1'), next.replace('#', '?ref=abc#') + '--guide-step-1');
  assert.equal(destination('https://getpurelabs.com' + previous), 'https://getpurelabs.com' + next);
  assert.equal(destination('https://external.example' + previous), 'https://external.example' + previous);
  assert.equal(destination(next), next);
  assert.equal(destination('#guide-step-1'), '#guide-step-1');
  assert.equal(destination(prefix + 'unit-converter'), prefix + 'unit-converter');
});

test('collections keep accessible headings, namespaced anchors, original sources and documented dates', t => {
  const {window} = new JSDOM('<head><meta name="description" content="Previous"></head><main id="view"></main>');
  t.after(() => window.close());
  const d = window.document, hub = hubs[0], source = 'https://example.org/original';
  const archive = new Map(hub.slugs.map((slug, i) => [prefix + slug, {
    citations: [source],
    html: `<section class="ed-page"><header class="ed-hero"><h1>Reading ${i}</h1><p>Intro ${i}</p></header>
      <article class="ed-article"><section id="guide-step-0" aria-labelledby="name"><h2 id="name">A case</h2>
        <a href="#guide-step-0">Example</a><a href="/downloads/research/coa-review-worksheet.html">Worksheet</a>
        ${i ? '' : '<p data-editorial-review><time datetime="2026-12-09">Reviewed</time></p>'}</section></article>
        <section class="ed-box" data-guide-sources><h2>Sources</h2><a href="${source}">Source</a></section>
        <section class="ed-box"><a href="${prefix}${hub.slugs[0]}">Related chapter</a></section></section>`
  }]));
  assert.equal(renderHub(d, '/shop', archive), false);
  assert.equal(renderHub(d, hub.route, archive), true);
  rewriteLinks(d);
  const ids = [...d.querySelectorAll('[id]')].map(n => n.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(d.querySelectorAll('h1').length, 1);
  assert.equal(d.querySelector('h1').textContent, hub.title);
  assert.equal(d.querySelectorAll('article').length, hub.slugs.length);
  for (const slug of hub.slugs) {
    const article = d.getElementById(slug);
    assert.ok(article.matches('article[tabindex="-1"]'));
    assert.equal(article.getAttribute('aria-labelledby'), article.querySelector('h2').id);
    const section = d.getElementById(slug + '--guide-step-0');
    assert.equal(section.getAttribute('aria-labelledby'), section.querySelector('h3').id);
    assert.ok(section.querySelector('a[href="#' + section.id + '"]'));
    assert.ok(article.querySelector('[data-guide-sources] a[href="' + source + '"]'));
    assert.ok(article.querySelector('a[href="/downloads/research/coa-review-worksheet.html"]'));
    assert.ok(article.querySelector('a[href="' + redirects[prefix + hub.slugs[0]] + '"]'));
    assert.ok(d.querySelector('.pr-contents a[href="#' + slug + '"]'));
  }
  const page = JSON.parse(d.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];
  assert.equal(page['@type'], 'CollectionPage');
  assert.equal(page.hasPart[0].dateModified, '2026-12-09');
  assert.equal(page.hasPart[1].dateModified, undefined);
  assert.deepEqual(page.hasPart[1].citation, [source]);
  assert.throws(() => renderHub(d, hub.route, new Map()), /Missing source/);
});

test('fresh and pre-migration feeds preserve publisher metadata and stable GUIDs across all 135 moves', t => {
  const {researchFeed} = require('../redesign/integration/guide-consolidation.cjs');
  const origin = 'https://getpurelabs.com';
  const items = routes => '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>' +
    routes.map(route => '<item><title>Evidence &amp; scope</title><link>' + origin + route +
      '</link><guid isPermaLink="true">' + origin + route + '</guid><description>Check the original</description>' +
      '<pubDate>Wed, 09 Dec 2026 12:00:00 GMT</pubDate></item>').join('') + '</channel></rss>';
  const routes = [...core.flatMap(group => group.items.map(([slug]) => prefix + slug)), ...Object.keys(redirects)];
  const records = routes.map(url => ({url, heading:'Evidence & scope', description:'Check the original'}));
  for (const initial of [guides.map(g => g.route), routes]) {
    const result = researchFeed(items(initial), records);
    const dom = new JSDOM(result.xml, {contentType:'application/xml'});
    t.after(() => dom.window.close());
    const list = [...dom.window.document.querySelectorAll('channel > item')];
    assert.equal(list.length, 160);
    assert.equal(result.count, list.length);
    const existing = new Set(initial.map(route => origin + route));
    const links = new Set();
    for (const item of list) {
      const guid = item.querySelector('guid');
      const expectedDate = existing.has(guid.textContent) ? 'Wed, 09 Dec 2026 12:00:00 GMT' : 'Thu, 10 Dec 2026 06:00:47 GMT';
      assert.deepEqual([...item.querySelectorAll('pubDate')].map(node => node.textContent), [expectedDate]);
      const href = item.querySelector('link').textContent;
      assert.equal(href, destination(guid.textContent));
      assert.equal(guid.getAttribute('isPermaLink'), String(href === guid.textContent));
      assert.equal(item.querySelector('title').textContent,'Evidence & scope');
      links.add(href);
    }
    assert.deepEqual(links, new Set(routes.map(route => origin + destination(route))));
    assert.equal(researchFeed(result.xml, records).xml, result.xml);
  }
  assert.throws(() => researchFeed(items([routes[0],routes[0]]), records), /duplicate research GUID/);
});

test('design-only rebuild repairs missing RSS dates by original GUID without backdating later guides', t => {
  const {researchFeed} = require('../redesign/integration/guide-consolidation.cjs');
  const origin = 'https://getpurelabs.com';
  const routes = [prefix + 'single-materials-and-blends', Object.keys(redirects)[0], prefix + 'future-release'];
  const records = routes.map(url => ({url, heading:'Guide', description:'Archive', lastModified:'2026-12-20'}));
  const items = routes.map(route => '<item><title>Guide</title><link>' + origin + destination(route) +
    '</link><guid>' + origin + route + '</guid><description>Archive</description></item>');
  const result = researchFeed('<rss version="2.0"><channel>' + items.join('') + '</channel></rss>', records);
  const dom = new JSDOM(result.xml, {contentType:'application/xml'});
  t.after(() => dom.window.close());
  const list = [...dom.window.document.querySelectorAll('channel > item')];
  assert.deepEqual(list.map(item => item.querySelector('guid').textContent), routes.map(route => origin + route));
  assert.deepEqual(list.map(item => item.querySelector('pubDate')?.textContent),
    ['Thu, 10 Dec 2026 06:00:47 GMT', 'Thu, 10 Dec 2026 06:00:47 GMT', undefined]);
  assert.equal(researchFeed(result.xml, records).xml, result.xml);
});

test('RSS adds the canonical glossary once and preserves its first inclusion date', t => {
  const {researchFeed} = require('../redesign/integration/guide-consolidation.cjs');
  const {glossary} = require('../lib/research-glossary.cjs');
  const row = {url:glossary.route, canonical:glossary.route, indexable:true};
  const source = '<rss version="2.0"><channel><lastBuildDate>Thu, 10 Dec 2026 06:00:47 GMT</lastBuildDate></channel></rss>';
  assert.equal(researchFeed(source, [{...row,indexable:false},{...row,canonical:'/redirect'}]).count, 0);
  const output = researchFeed(source, [row,row]);
  const dom = new JSDOM(output.xml, {contentType:'application/xml'});
  t.after(() => dom.window.close());
  const item = dom.window.document.querySelector('item');
  assert.equal(output.count, 1);
  assert.equal(item.querySelector('title').textContent, glossary.title);
  assert.equal(item.querySelector('description').textContent, glossary.description);
  assert.equal(item.querySelector('guid').textContent, 'https://getpurelabs.com/research-glossary');
  assert.equal(item.querySelector('link').textContent, item.querySelector('guid').textContent);
  const first = item.querySelector('pubDate').textContent;
  assert.equal(first, 'Tue, 22 Dec 2026 07:33:08 GMT');
  assert.equal(researchFeed(output.xml, [row]).xml, output.xml);
  const prior = output.xml.replace('<pubDate>' + first, '<pubDate>Mon, 21 Dec 2026 10:12:13 GMT');
  assert.equal(researchFeed(prior, [row]).xml, prior);
});

test('final RSS includes only released, cited, canonical Journal pages and the standalone matching activity', t => {
  const fs = require('node:fs'), path = require('node:path');
  const {publish} = require('../scripts/research-feed-extras.cjs');
  const {researchFeed, activityRoute} = require('../redesign/integration/guide-consolidation.cjs');
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pure-rss-'));
  t.after(() => fs.rmSync(out, {recursive:true, force:true}));
  const origin = 'https://getpurelabs.com';
  const write = (name, text) => {
    const file = path.join(out, name);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, text);
  };
  const initial = researchFeed('<rss version="2.0"><channel/></rss>', []).xml;
  write('research-guides.xml', initial);
  const read = () => fs.readFileSync(path.join(out, 'research-guides.xml'), 'utf8');
  const pages = ['/guides/focus-stack','/guides/winter-edit','/guides/reading-coa','/guides/cold-chain','/fr/guides/focus-stack'];
  write('sitemap.xml', '<urlset>' + pages.map(route => '<url><loc>'+origin+route+'</loc></url>').join('') + '</urlset>');
  const page = route => '<link rel="canonical" href="'+origin+route+'"><meta name="description" content="Sample summary">' +
    '<main><h1>Evidence &amp; records</h1><article><ol><li id="source-1"><a href="https://example.org/">Source</a></li></ol></article></main>';
  for (const route of [...pages, '/guides/micro-dosing']) write(route+'.html', page(route));
  write('/guides/winter-edit.html', page('/redirect'));
  write(activityRoute, page(activityRoute) + '<main><fieldset></fieldset><table><tbody><tr><td>Pairs</td></tr></tbody></table></main>');
  publish(out);
  const first = read();
  const dom = new JSDOM(first, {contentType:'application/xml'});
  t.after(() => dom.window.close());
  assert.deepEqual([...dom.window.document.querySelectorAll('guid')].map(node => node.textContent),
    [origin+activityRoute, origin+'/guides/focus-stack']);
  publish(out);
  assert.equal(read(), first);
  assert.equal(researchFeed(first, []).xml, initial);
  fs.unlinkSync(path.join(out,activityRoute));
  write('/guides/focus-stack.html', '<meta name="robots" content="noindex,follow">' + page('/guides/focus-stack'));
  publish(out);
  assert.equal(read(), initial);
});

test('chapters retain the lede, a single edition note and actual source links without inventing review dates', t => {
  const {enhanceReading} = require('../redesign/integration/comparisons.cjs');
  const dom = new JSDOM('<head><meta name="description"></head><main></main>');
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const archive = new Map(), hub=hubs[0];
  for (const slug of hub.slugs) {
    doc.querySelector('main').innerHTML = '<section class="ed-page"><header class="ed-hero"><div><h1>Topic</h1><p>Original introduction</p></div></header>' +
      '<article class="ed-article"><h2>Findings</h2><p>Evidence</p></article>' +
      '<section class="ed-box" data-guide-sources><h2>Sources</h2><a href="https://example.org/study">Original</a></section></section>';
    enhanceReading(doc, prefix + slug, {});
    archive.set(prefix + slug, {html: doc.querySelector('main').innerHTML});
  }
  renderHub(doc, hub.route, archive);
  enhanceReading(doc, hub.route, {});
  for (const article of doc.querySelectorAll('.pr-chapter')) {
    assert.equal(article.querySelectorAll('.guide-meta').length, 1);
    assert.equal(article.querySelector('.guide-meta + p').textContent, 'Original introduction');
    assert.doesNotMatch(article.textContent, /Updated|Reviewed/);
  }
  for (const chapter of JSON.parse(doc.querySelector('script').textContent)['@graph'][0].hasPart) {
    assert.deepEqual(chapter.citation, ['https://example.org/study']);
    assert.equal(chapter.dateModified, undefined);
  }
});

test('six featured guides retain source links, publication dates, report matches, and working examples', t => {
  const {enhanceReading} = require('../redesign/integration/comparisons.cjs');
  const {renderDocumentationPage, documentationSchema}=require('../scripts/research-guides-build.cjs');
  const {site}=require('../config/site.ts');
  const byId = new Map(require('../lib/catalog.json').map(p => [p.id,p]));
  const {reports}=require('../data/supplier-coas.json');
  const examples = new Set(['reading-a-coa','purity-identity-and-assay','report-traceability']);
  const selected = guides.filter(g=>g.productIds?.length === 2 || examples.has(g.route.split('/').at(-1)));
  assert.equal(selected.length,6);
  for (const g of selected) {
    const dom = new JSDOM(renderDocumentationPage(g,site),{url:site.origin+g.route});
    t.after(()=>dom.window.close());
    const doc=dom.window.document;
    const schema=doc.createElement('script');
    schema.type='application/ld+json';
    schema.textContent=JSON.stringify({'@graph':documentationSchema(g,site)});
    doc.head.append(schema);
    const sources=()=>[...doc.querySelectorAll('main .guide-sources a')].map(a=>a.href);
    const before=sources();
    assert.ok(before.length);
    enhanceReading(doc,g.route,{byId,reports});
    enhanceReading(doc,g.route,{byId,reports});
    assert.deepEqual(sources(),before);
    const article=[...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(n=>{
      const data=JSON.parse(n.textContent); return data['@graph']||[data];
    }).find(n=>n['@type']==='Article');
    assert.equal(article.datePublished,g.published);
    assert.deepEqual(article.citation,documentationSchema(g,site)[0].citation);
    assert.equal(article.dateModified, g.productIds ? '2026-12-10' : g.modified);
    assert.deepEqual([...doc.querySelectorAll('.guide-meta time')].map(t=>t.dateTime), [g.published, article.dateModified]);
    if (g.productIds) {
      assert.equal(doc.querySelectorAll('.labs-compare').length, 1);
      const panel=doc.querySelector('.labs-compare');
      assert.equal(panel.querySelectorAll('details').length,2);
      assert.equal(panel.querySelectorAll('th[scope=col]').length,2);
      assert.doesNotMatch(panel.textContent,/KPV/);
      for (const id of g.productIds) {
        assert.ok(panel.querySelector('a[href="/product/'+id+'"]'));
        for (const r of reports.filter(r=>r.product_id===id)) {
          assert.ok(panel.querySelector('a[href="/coas?product='+id+'#report-'+r.id+'"]').textContent.includes(r.report_id));
        }
      }
    } else {
      assert.equal(doc.querySelectorAll('[data-reading-aid]').length,1);
      for (const a of doc.querySelectorAll('[data-reading-aid] a')) {
        if(a.hash)assert.ok(doc.getElementById(a.hash.slice(1)),a.href);
        if(a.pathname==='/coas'){
          const q=new URL(a.href).searchParams.get('q');
          assert.ok(reports.some(r=>r.lot===q||r.report_id===q));
        }
      }
    }
  }
});
