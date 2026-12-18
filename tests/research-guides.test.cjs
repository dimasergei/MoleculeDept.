'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {site} = require('../config/site.ts');
const {collection, guides, sources, documentationPages} = require('../lib/research-guides.cjs');
const {glossary, glossarySources, worksheets} = require('../lib/research-glossary.cjs');
const {toolCollection, toolPages} = require('../lib/research-tools.cjs');
const guidePages = [...documentationPages, glossary];
const {buildResearchGuides, renderDocumentationPage} = require('../scripts/research-guides-build.cjs');
const {buildHeadSEO} = require('../seo-build.cjs');
const routing = require('../vercel.json');

function fixture(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pure-documentation-'));
  t.after(() => fs.rmSync(out, {recursive: true, force: true}));
  fs.mkdirSync(path.join(out, 'assets'));
  for (const name of ['pure-packaging-studio.webp', 'pure-link-preview.jpeg']) {
    fs.copyFileSync(path.join(__dirname, '../assets', name), path.join(out, 'assets', name));
  }
  return out;
}

test('documentation is readable without JavaScript and connects relevant public records and products', t => {
  const out = fixture(t);
  const unrelated = '<!doctype html><html><body>Existing storefront content</body></html>';
  fs.writeFileSync(path.join(out, 'shop.html'), unrelated);
  buildResearchGuides(out, site);
  assert.equal(fs.readFileSync(path.join(out, 'shop.html'), 'utf8'), unrelated);
  const routes = new Set([...guidePages.map(page => page.route), ...toolPages.map(page => page.route), ...worksheets.flatMap(sheet=>[sheet.html,sheet.csv]), '/research-guides.xml', '/faq', '/contact', '/', '/shop', '/coas', '/local', '/privacy-policy', '/shipping-policy', '/research-documentation/storage-records-for-research-peptides', ...guides.flatMap(guide => (guide.productIds || []).map(id => '/product/' + id))]);
  const printable = require('../lib/supplier-verification-rubric.cjs').pdf;
  assert.ok(fs.readFileSync(path.join(out, printable.slice(1))).subarray(0,5).equals(Buffer.from('%PDF-')), 'rubric PDF is present in the generated public output');
  routes.add(printable);
  const references = new Set(Object.values({...sources,...glossarySources}).map(source => source.url));
  for (const page of documentationPages) {
    const dom = new JSDOM(fs.readFileSync(path.join(out, page.route.slice(1) + '.html'), 'utf8'), {url: site.origin + page.route});
    t.after(() => dom.window.close());
    const doc = dom.window.document;
    assert.equal(doc.querySelectorAll('h1').length, 1);
    assert.equal(doc.querySelector('h1').textContent, page.title);
    assert.ok(doc.querySelector('article').textContent.trim().split(/\s+/).length > 280, page.route);
    assert.equal(doc.querySelectorAll('form, iframe, [data-product], [data-action]').length, 0);
    if (page.published) assert.equal(doc.querySelectorAll('button').length, 0);
    assert.equal(doc.querySelectorAll('script:not([type="application/ld+json"])').length, page.route === collection.route ? 2 : 1);
    assert.equal(doc.querySelector('script').getAttribute('src'), '/marketing-analytics.js', 'one consent-aware analytics loader per document');
    assert.equal(doc.querySelector('.guide-brand').getAttribute('href'), '/');
    for (const destination of ['/', '/shop', '/coas', '/shipping-policy', collection.route]) {
      assert.ok(doc.querySelector('header nav a[href="' + destination + '"]'), page.route + ' has site navigation to ' + destination);
    }
    if (page.published) {
      if(page.route==='/research-documentation/checking-lab-concentration-units') {
        assert.ok(doc.querySelector('article .guide-practical a[href="/research-tools/molar-concentration"]'),'measurement article links to the existing calculator');
        assert.ok(doc.querySelector('article .guide-practical a[href="/research-tools/unit-conversion"]'),'measurement article links to the existing converter');
      } else {
        assert.ok(doc.querySelector('article .guide-practical a[href="/coas"]'), 'guide links to available report records');
      }
      for (const id of page.productIds || []) assert.ok(doc.querySelector('article .guide-practical a[href="/product/' + id + '"]'), 'comparison links to the relevant product');
    }
    for (const link of doc.querySelectorAll('a[href]')) {
      const href = new URL(link.href);
      if (href.protocol === 'mailto:') {
        assert.equal(href.pathname, site.support.email);
        assert.equal(href.searchParams.get('subject'), 'Documentation correction');
      } else if (href.origin === new URL(site.origin).origin) {
        assert.ok(routes.has(href.pathname), 'known public destination: ' + href.href);
        if (href.hash && href.pathname === page.route) assert.ok(doc.getElementById(href.hash.slice(1)), 'fragment target exists: ' + href.href);
      } else assert.ok(references.has(href.href), 'only primary references leave the documentation section');
    }
    for (const id of page.sources) {
      assert.ok(doc.querySelector('a[href="#source-' + id + '"]'), 'reference is cited in the article');
      assert.equal(doc.querySelector('#source-' + id + ' a').href, sources[id].url);
    }
    assert.doesNotMatch(doc.querySelector('main').textContent, /buy now|shop now|add to cart|free shipping|discount code|clinically proven|FDA approved/i);
    if (page.published) assert.match(doc.querySelector('.guide-meta').textContent, /Published by PURE/);
  }
});

test('published metadata, schema and sitemap match the visible neutral documents', t => {
  const out = fixture(t);
  buildResearchGuides(out, site);
  const bodyBefore = Object.fromEntries(guidePages.map(page => {
    const html = fs.readFileSync(path.join(out, page.route.slice(1) + '.html'), 'utf8');
    return [page.route, html.slice(html.indexOf('<body'))];
  }));
  assert.deepEqual(buildHeadSEO(out, site), guidePages.map(page => page.route).sort());
  for (const page of guidePages) {
    const html = fs.readFileSync(path.join(out, page.route.slice(1) + '.html'), 'utf8');
    assert.equal(html.slice(html.indexOf('<body')), bodyBefore[page.route], 'metadata preserves the body');
    const dom = new JSDOM(html, {url: site.origin + page.route});
    t.after(() => dom.window.close());
    const doc = dom.window.document, canonical = site.origin + page.route;
    assert.equal(doc.title, page.title + ' | PURE');
    assert.equal(doc.querySelectorAll('meta[name="description"]').length, 1);
    assert.equal(doc.querySelector('meta[name="description"]').content, page.description);
    assert.equal(doc.querySelectorAll('link[rel="canonical"]').length, 1);
    assert.equal(doc.querySelector('link[rel="canonical"]').href, canonical);
    assert.equal(doc.querySelector('meta[property="og:url"]').content, canonical);
    assert.equal(doc.querySelector('meta[property="og:type"]').content, page.published && page.route !== glossary.route ? 'article' : 'website');
    const hasFigure = page.route === '/research-documentation/what-are-peptides';
    const image = site.origin + (hasFigure ? '/assets/peptide-sequence-comparison.png' : '/assets/pure-link-preview.jpeg');
    assert.equal(doc.querySelector('meta[property="og:image"]').content, image);
    assert.equal(doc.querySelector('meta[name="twitter:image"]').content, image);
    assert.equal(doc.querySelector('meta[name="robots"]')?.content, hasFigure ? 'max-image-preview:large' : undefined);
    const graph = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
    const schema = graph.find(node => node['@type'] === (page.route === glossary.route ? 'DefinedTermSet' : page.published ? 'Article' : 'CollectionPage'));
    if (hasFigure) {
      const picture = doc.querySelector('article figure img');
      assert.equal(picture.src, image);
      assert.equal(picture.width, 1600);
      assert.equal(picture.height, 900);
      assert.match(picture.alt, /Gly–Ala.+amino end.+carboxyl end.+Ala–Gly/);
      assert.ok(doc.querySelector('figure figcaption').textContent);
      assert.deepEqual(schema.image, {'@type':'ImageObject', url:image, width:1600, height:900});
      assert.equal(doc.querySelector('meta[property="og:image:type"]').content, 'image/png');
      assert.equal(doc.querySelector('meta[property="og:image:width"]').content, '1600');
      assert.equal(doc.querySelector('meta[property="og:image:height"]').content, '900');
      assert.equal(doc.querySelector('meta[property="og:image:alt"]').content, picture.alt);
      assert.equal(doc.querySelector('meta[name="twitter:image:alt"]').content, picture.alt);
      const artwork = fs.readFileSync(path.join(out, new URL(image).pathname));
      assert.equal(artwork.toString('ascii', 1, 4), 'PNG');
      assert.equal(artwork.readUInt32BE(16), 1600);
      assert.equal(artwork.readUInt32BE(20), 900);
    } else {
      assert.equal(schema.image, undefined);
    }
    assert.equal(schema.url, canonical);
    assert.equal(schema.dateModified, page.modified);
    assert.ok(doc.querySelector('time[datetime="' + schema.dateModified + '"]'));
    const types = ['Article', 'CollectionPage', 'DefinedTermSet', 'BreadcrumbList'];
    if (page.route === '/research-documentation/reading-a-coa') types.push('FAQPage');
    assert.ok(graph.every(node => types.includes(node['@type'])));
    if (page.route === '/research-documentation/reading-a-coa') {
      const faq = graph.find(node => node['@type'] === 'FAQPage');
      assert.deepEqual(faq.mainEntity.map(item => [item.name,item.acceptedAnswer.text]), [...doc.querySelectorAll('#common-coa-questions ~ details')].slice(0,5).map(el => [el.querySelector('summary').textContent,el.querySelector('p').textContent]));
      assert.equal(graph.filter(node => node['@type'] === 'FAQPage').length,1);
      assert.equal(faq.mainEntity.length,5);
    }
    if (page.published && page.route !== glossary.route) {
      assert.equal(schema.headline, doc.querySelector('h1').textContent);
      assert.equal(schema.datePublished, page.published);
      assert.deepEqual(schema.citation, page.sources.map(id => sources[id].url));
      assert.equal(schema.author.name, 'PURE');
      const crumbs = graph.find(node => node['@type'] === 'BreadcrumbList').itemListElement;
      assert.deepEqual(crumbs.map(crumb => crumb.item), [site.origin + collection.route, canonical]);
      assert.deepEqual(crumbs.map(crumb => crumb.name), [...doc.querySelectorAll('.guide-breadcrumb li')].map(node => node.textContent));
    } else if (page.route === collection.route) assert.deepEqual(schema.hasPart.map(item => item.url), [...guides,toolCollection,glossary].map(item => site.origin + item.route));
    else assert.equal(schema.hasDefinedTerm.length, require('../lib/research-glossary.cjs').terms.length);
  }
  const xml = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  const sitemap = new JSDOM(xml, {contentType: 'application/xml'});
  t.after(() => sitemap.window.close());
  assert.deepEqual([...sitemap.window.document.querySelectorAll('url')].map(node => [node.querySelector('loc').textContent, node.querySelector('lastmod').textContent]), guidePages.map(page => [site.origin + page.route, page.modified]).sort((a, b) => a[0].localeCompare(b[0])));
  const before = Object.fromEntries(guidePages.map(page => [page.route, fs.readFileSync(path.join(out, page.route.slice(1) + '.html'), 'utf8')]));
  buildResearchGuides(out, site);
  buildHeadSEO(out, site);
  for (const page of guidePages) assert.equal(fs.readFileSync(path.join(out, page.route.slice(1) + '.html'), 'utf8'), before[page.route], 'repeated builds keep dates and output stable');
  assert.equal(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), xml);
});

test('content dates drive visible dates without inventing a fresh date on each build', () => {
  const html = renderDocumentationPage({...guides[0], modified: '2026-12-09'}, site);
  assert.match(html, /datetime="2026-12-09">December 9, 2026<\/time>/);
  assert.match(html, /Published <time datetime="2026-12-08">December 8, 2026<\/time>/);
});

test('the worked COA example preserves the public report identifiers and sample-only scope', t => {
  const guide = guides.find(page => page.route.endsWith('/reading-a-coa'));
  const sourceRecord = require('../data/supplier-coas.json').reports.find(report => report.id === 'p99-0292-opt-260727-r1');
  const dom = new JSDOM(renderDocumentationPage(guide, site), {url: site.origin + guide.route});
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const example = doc.querySelector('.guide-report-example');
  for (const value of [sourceRecord.report_id, sourceRecord.sample_name, sourceRecord.lot, sourceRecord.lab_name, sourceRecord.report_client]) {
    assert.ok(example.textContent.includes(value), 'example retains the supplier-reference field: ' + value);
  }
  assert.equal(sourceRecord.inventory_lot_linked, false);
  assert.equal(sourceRecord.report_date, '2026-07-29');
  assert.equal(guide.modified, '2026-12-18');
  assert.ok(example.querySelector('a[href="' + sources.bpcExample.url + '"]'));
  assert.ok(example.querySelector('a[href="' + sources.bpcExampleRecord.url + '"]'));
  assert.equal(example.querySelectorAll('tr[data-coa-field]').length,9);
  assert.match(example.textContent, /Purity by RP-HPLC/i);
  assert.match(example.textContent, /≥98\.0%/);
  assert.match(example.textContent, /99\.64%.*PASS/);
  assert.match(example.textContent, /not a separately measured amount/);
  assert.match(example.textContent, /does not list separate sterility, endotoxin, or measured content results/);
  assert.match(example.textContent, /no documented link to PURE inventory or a fulfilled order/);
  assert.ok(example.querySelector('a[href="/coas"]'));
  assert.ok(example.querySelector('a[href="/product/bpc-157"]'));
  assert.match(doc.querySelector('.guide-footer').textContent, /published report example describes its named sample only/);
});

test('existing hub canonical aliases survive and only the known guide routes are published', () => {
  const hubRewrite = routing.rewrites.find(rule => rule.source.startsWith('/:policy('));
  assert.ok(hubRewrite.source.includes('research-documentation'));
  assert.equal(hubRewrite.destination, '/:policy.html');
  const hubRedirect = routing.redirects.find(rule => rule.source.startsWith('/:page('));
  assert.ok(hubRedirect.source.includes('research-documentation'));
  assert.equal(hubRedirect.destination, '/:page');
  assert.equal(hubRedirect.statusCode, 301);
  const guideRewrite = routing.rewrites.find(rule => rule.source.startsWith(collection.route + '/:guide('));
  const guideRedirect = routing.redirects.find(rule => rule.source.startsWith(collection.route + '/:guide(') && rule.source.endsWith('.html'));
  const known = guides.map(guide => guide.route.slice(collection.route.length + 1));
  const pattern = guideRewrite.source.match(/:guide\(([^)]+)\)$/)[1];
  assert.deepEqual(pattern.split('|'), known);
  assert.equal(new RegExp('^(?:' + pattern + ')$').test('missing-guide'), false);
  assert.equal(guideRewrite.destination, collection.route + '/:guide.html');
  assert.equal(guideRedirect.source, guideRewrite.source + '.html');
  assert.equal(guideRedirect.destination, collection.route + '/:guide');
  assert.equal(guideRedirect.statusCode, 301);
  assert.deepEqual(routing.redirects.find(rule => rule.source === collection.route + '/'), {source: collection.route + '/', destination: collection.route, statusCode: 301});
  assert.deepEqual(routing.redirects.find(rule => rule.source === guideRewrite.source + '/'), {source: guideRewrite.source + '/', destination: collection.route + '/:guide', statusCode: 301});
  assert.equal(Object.hasOwn(routing, 'trailingSlash'), false, 'unrelated URL behavior is unchanged');
});

test('priority worked cases preserve sample limits and give readers an independent evidence check', t => {
  const cases = {
    'reading-a-coa': ['acceptance-example', /1\.64 percentage points/, '/downloads/research/coa-review-worksheet.html'],
    'purity-identity-and-assay': ['area-example', /9,850.*98\.5%.*99\.09%/, '/downloads/research/coa-review-worksheet.html'],
    'report-traceability': ['shared-lot-example', /KIZN072426.*0327\.OPT\.260729-R1.*0312\.OPT\.260729-R1/, '/coas']
  };
  const hub = new JSDOM(renderDocumentationPage(collection, site));
  t.after(() => hub.window.close());
  for (const [slug, [anchor, expected, worksheet]] of Object.entries(cases)) {
    const guide = guides.find(item => item.route === collection.route + '/' + slug);
    const dom = new JSDOM(renderDocumentationPage(guide, site)); t.after(() => dom.window.close());
    const doc = dom.window.document;
    assert.ok(doc.getElementById(anchor));
    assert.match(doc.querySelector('.guide-body').textContent, expected);
    assert.ok(doc.querySelector('a[href="' + worksheet + '"]'));
    assert.ok(hub.window.document.querySelector('.guide-body > p a[href="' + guide.route + '"]'));
  }
  const records = require('../data/supplier-coas.json').reports;
  for (const [id, key] of [['p99-0312-opt-260729-r1','araTraceExample'],['p99-0327-opt-260729-r1','bpcTraceExample']]) {
    const record = records.find(entry=>entry.id === id);
    assert.equal(record.document_url, sources[key].url);
    assert.equal(record.lot, 'KIZN072426');
    assert.equal(record.inventory_lot_linked, false);
  }
});

test('laboratory concentration article is a sourced standalone measurement audit',()=>{
 const route='/research-documentation/checking-lab-concentration-units';
 const page=guides.find(item=>item.route===route);
 assert.ok(page);
 const env=new JSDOM(renderDocumentationPage(page,site),{url:site.origin+route});
 try{
  const doc=env.window.document;
  assert.equal(doc.querySelector('link[rel=canonical]').href,site.origin+route);
  assert.equal(doc.querySelector('h1').textContent,'How to Check Laboratory Concentration Units');
  assert.match(doc.querySelector('.guide-meta').textContent,/Published by PURE/);
  assert.equal(doc.querySelectorAll('article table tbody tr').length,6);
  assert.match(doc.querySelector('#worked-record + p').textContent,/0\.58443 g.*100\.0 mL.*58\.443 g\/mol.*0\.1000 mol\/L/);
  assert(doc.querySelector('a[href="https://webbook.nist.gov/cgi/cbook.cgi?ID=7647-14-5"]'));
  assert(doc.querySelector('a[href="https://goldbook.iupac.org/terms/view/A00295"]'));
  assert(doc.querySelector('article a[href="/research-documentation/storage-records-for-research-peptides"]'));
  assert.equal(doc.querySelectorAll('article a[href^="/product/"],article a[href^="/checkout"],article form').length,0);
 }finally{env.window.close();}
});
