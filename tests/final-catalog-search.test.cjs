'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {JSDOM} = require('jsdom');
const {publishMarket} = require('../redesign/integration/market-publication.cjs');
const {publish} = require('../scripts/regional-artwork.cjs');
const {checkSearchOutput} = require('../scripts/check-catalog-export.cjs');
const {products} = require('../nextzy-app/lib/products.ts');
const manifest = require('../assets/products-pure/manifest.json');
const origin = 'https://getpurelabs.com';

test('homepage metadata uses one linked publisher, preserves the storefront and escapes text', () => {
  const {homepageSchema} = require('../scripts/publish-search.cjs');
  const {site} = require('../config/site.ts');
  const image = origin + '/assets/pure-link-preview.jpeg';
  const head = '<title>PURE &amp; research</title><meta name="description" content="A &lt;/script&gt; test">' +
    '<meta property="og:image" content="' + image + '">';
  const tail = '</head><body><!-- React --><main>PURE</main></body></html>';
  const html = homepageSchema('<html><head>' + head + tail, site);
  assert.equal(homepageSchema(html, site), html);
  assert.ok(html.endsWith(tail));
  const fragment = JSDOM.fragment(html);
  const scripts = fragment.querySelectorAll('script[type="application/ld+json"]');
  assert.equal(scripts.length, 1);
  const [organization,website,page] = JSON.parse(scripts[0].textContent)['@graph'];
  assert.equal(website.publisher['@id'], organization['@id']);
  assert.equal(page.isPartOf['@id'], website['@id']);
  assert.equal(page.name, 'PURE & research');
  assert.equal(page.description, 'A </script> test');
  assert.equal(page.image, image);
});

test('regional product IDs come from the catalog even when printed codes differ', () => {
  const {productMarkup} = require('../nextzy-app/lib/product-markup.ts');
  const catalog = require('../lib/catalog.json');
  for (const product of products.filter(p => p.variants.length > 1)) {
    const row = catalog.find(item => item.id === product.id);
    const expected = row.sku_code && !/\p{White_Space}/u.test(row.sku_code) ? row.sku_code : row.id;
    const group = JSON.parse(productMarkup(product,'USD',price => price));
    assert.equal(group.productGroupID, expected, product.id);
  }
});

test('Canadian summaries stay concise and stable when republished', () => {
  for (const id of ['bpc-157','pinealon','nad','bac-3','bac-10']) {
    const route = '/ca/product/' + id;
    const dom = new JSDOM('<head><meta name="description" content="Old"></head><main><h1>' + id + '</h1></main>');
    try {
      const doc = dom.window.document;
      const apply = () => publishMarket(doc,route,new Set([route,route.slice(3)]));
      apply();
      const description = doc.querySelector('meta[name="description"]');
      const summary = description.content;
      assert(summary.includes('CAD') && summary.length > 80 && summary.length <= 160, id);
      apply();
      assert.equal(description.content, summary);
    } finally { dom.window.close(); }
  }
});

function temporaryOutput(t) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(),'pure-final-output-'));
  t.after(() => fs.rmSync(out, {recursive:true,force:true}));
  return out;
}
function put(out,name,content) {
  const file = path.join(out,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,content);
}

test('final catalog drops only superseded dates and retains regional links on repeat publication', t => {
  const {publishCatalog} = require('../scripts/publish-search.cjs');
  const out = temporaryOutput(t);
  const paths = ['/','/shop','/product/sample','/ca/product/sample','/product/other','/fr/guide-achat-canada',
    '/research-documentation/dispatch-vs-delivery','/research-library/cosmetic-labels'];
  const rows = paths.map(route => '<url><loc>' + origin + route + '</loc><lastmod>2026-12-10</lastmod>' +
    (route === '/product/sample' ? '<xhtml:link rel="alternate" hreflang="en-CA" href="' + origin + '/ca/product/sample"/>' : '') +
    '</url>');
  put(out,'sitemap.xml','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
    rows.join('') + '</urlset>');
  put(out,'llms.txt','# PURE');
  const run = () => publishCatalog(out,[{id:'sample'}]);
  assert.deepEqual([...run()],paths.map(route => origin + route));
  const xml = () => fs.readFileSync(path.join(out,'sitemap.xml'),'utf8');
  const first = xml();
  run();
  assert.equal(xml(),first);
  const dom = new JSDOM(first,{contentType:'application/xml'});
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  assert.deepEqual([...doc.querySelectorAll('lastmod')].map(date =>
    [date.parentNode.querySelector('loc').textContent, date.textContent]), [
    [origin + '/shop','2026-12-10'],[origin + '/product/other','2026-12-10'],[origin + '/fr/guide-achat-canada','2026-12-10'],
    [origin + '/research-documentation/dispatch-vs-delivery','2026-12-16'],
    [origin + '/research-library/cosmetic-labels','2026-12-16']
  ]);
  assert.equal(doc.querySelector('[hreflang="en-CA"]').getAttribute('href'),origin + '/ca/product/sample');
});

test('French pages distinguish English navigation from translated controls and French content', t => {
  const {markNavigationLanguage} = require('../scripts/publish-search.cjs');
  const {header,footer} = require('../lib/plain-shell.cjs');
  const dom = new JSDOM('<html lang="fr-CA"><body><a class="plain-skip">Aller au contenu</a>' +
    header + '<main><header>Acheter au Canada</header><a lang="en-CA">Read in English</a></main>' + footer);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  doc.querySelector('[data-plain-back]').setAttribute('aria-label','Retour');
  for (const bag of doc.querySelectorAll('[data-plain-bag]')) bag.setAttribute('aria-label','Ouvrir le panier');
  markNavigationLanguage(doc);
  const language = selector => doc.querySelector(selector).closest('[lang]').lang;
  for (const selector of ['.plain-top .pure-links','.plain-footer nav','.pure-dock']) assert.equal(language(selector),'en');
  for (const selector of ['.plain-skip','main header','[data-plain-back]','.plain-top [data-plain-bag]','.pure-dock [data-plain-bag]']) {
    assert.equal(language(selector),'fr-CA');
  }
  assert.equal(language('main a'),'en-CA');
  const first = dom.serialize();
  markNavigationLanguage(doc);
  assert.equal(dom.serialize(),first);
});

test('Canadian summaries keep prices, product identity, region links and one visible answer', () => {
  for (const id of ['retatrutide','cjc-ipamorelin','ipamorelin','bpc-tb-500']) {
    const route = '/ca/product/' + id;
    const us = '/product/' + id;
    const dom = new JSDOM('<head><link rel="canonical" href="' + origin + route + '"></head>' +
      '<main><h1>Original</h1><div id="detail-price">CAD</div></main>');
    try {
      const doc = dom.window.document;
      for (let i=0; i<2; i++) publishMarket(doc,route,new Set([route,us]));
      assert.equal(doc.querySelectorAll('[data-canadian-label-guide]').length,1);
      assert.equal(doc.querySelector('#detail-price').textContent,'CAD');
      assert.equal(doc.querySelector('link[rel=canonical]').href,origin + route);
      assert.equal(doc.querySelector('link[hreflang="en-CA"]').href,origin + route);
      assert.equal(doc.querySelector('link[hreflang="en-US"]').href,origin + us);
      assert.equal(doc.querySelectorAll('meta[name=description]').length,1);
      const summary = doc.querySelector('meta[name=description]').content;
      assert(summary.length > 80 && summary.length <= 160);
      assert.match(doc.title,/Canada/);
      assert.match(doc.querySelector('h1').textContent,/Canada/);
      const guide = doc.querySelector('[data-canadian-label-guide]');
      if (id==='cjc-ipamorelin') {
        assert.match(summary,/CJC\/Ipamorelin blend/);
        assert.equal(guide.querySelector('a[href="/ca/product/ipamorelin"]').textContent,'Ipamorelin alone');
        assert.match(guide.textContent,/does not specify.*DAC/);
        assert.match(doc.title,/^CJC\/Ipamorelin Blend in Canada/);
      }
      if (id==='bpc-tb-500') {
        assert.match(summary,/BPC-157 and TB-500/);
        const record = require('../data/supplier-coas.json').reports.find(r =>
          r.product_id === id && r.size === '10mg/10mg' && r.scope === 'supplier_reference');
        assert.ok(record && summary.includes(record.product) && guide.textContent.includes(record.product));
        assert.match(doc.title,/^Wolverine Peptide Blend in Canada/);
        assert.match(guide.textContent,/report ID.*printed lot/);
        for (const single of ['bpc-157','tb-500']) assert.ok(guide.querySelector('a[href="/ca/product/' + single + '"]'));
        assert.ok(guide.querySelector('a[href="/research-documentation/report-traceability"]'));
      }
    } finally { dom.window.close(); }
  }
});

test('every regional page and size preview matches its selected WebP and preserves other variant images', t => {
  const out = temporaryOutput(t);
  const fixtures = [];
  const urls = new Set();
  const tags = ['og:image','twitter:image','og:image:alt','twitter:image:alt','og:image:type','og:image:width','og:image:height'];
  for (const product of products) {
    const rows = manifest.filter(row => row.product_id === product.id);
    if (!rows.length) continue;
    const route = '/ca/product/' + product.id;
    const variants = rows.map(row => ({'@type':'Product',size:row.size}));
    const group = variants.length === 1 ? variants[0] : {'@type':'ProductGroup',hasVariant:variants};
    const images = rows.map(row => {
      const index = product.variants.findIndex(v => v.size === row.size);
      assert(index >= 0);
      const image = variants.length === 1 ? product.image : '/assets/pure-variants/' + product.id + '-' + index + '.webp';
      put(out,image,'RIFF0000WEBP');
      return origin + image;
    });
    // Prebuild adds supply photos to the manifest, but only SVG-backed
    // items have regional pages. The publisher still validates every WebP.
    if (!rows.some(row => row.file.endsWith('.svg'))) continue;
    urls.add(origin + route);
    rows.forEach((row,i) => {
      const photo = origin + '/' + row.file.replace(/\.svg$/,'.png');
      const name = '__pure_design/' + (i ? 'variants' + route + '/' + i + '.html' : 'pages' + route + '/index.html');
      const meta = tags.map(tag => '<meta ' + (tag.startsWith('og:')?'property':'name') + '="' + tag +
        '" content="' + (tag==='og:image'?photo:'') + '">').join('');
      put(out,name,'<html><head><link rel="canonical" href="' + origin + route + '">' +
        '<meta name="description" content="Sample record">' + meta +
        '<script type="application/ld+json">' + JSON.stringify({'@graph':[group]}) + '</script></head></html>');
      fixtures.push({name,images,i});
    });
  }
  publish(out,products);
  publish(out,products);
  assert.equal(fixtures.length,manifest.filter(row => row.file.endsWith('.svg')).length);
  for (const {name,images,i} of fixtures) {
    const head = JSDOM.fragment(fs.readFileSync(path.join(out,name),'utf8'));
    const data = JSON.parse(head.querySelector('script').textContent)['@graph'][0];
    assert.equal(data.image,images[i],name);
    assert.equal(head.querySelector('meta[property="og:image"]').content,data.image);
    assert.deepEqual((data.hasVariant || [data]).map(v=>v.image),images);
  }
  const rewrites = [...urls].flatMap(url => {
    const source = new URL(url).pathname;
    return [
      {source, has:[{type:'query',key:'size'}], destination:'/not-the-default.html'},
      {source, destination:'/__pure_design/pages' + source + '/index.html'}
    ];
  });
  checkSearchOutput(out,urls,rewrites);
});

test('a late rewrite cannot shadow a sitemap document with a different canonical', t => {
  const out = temporaryOutput(t);
  for (const route of ['/contact','/customer-care']) {
    put(out,route + '.html','<head><link rel="canonical" href="' + origin + route +
      '"><meta name="description" content="Support"></head>');
  }
  const urls = new Set([origin + '/contact']);
  checkSearchOutput(out,urls,[{source:'/contact',destination:'/contact.html'}]);
  assert.throws(() => checkSearchOutput(out,urls,[{source:'/contact',destination:'/customer-care.html'}]),/Wrong canonical/);
});

test('an absolute origin with or without its root slash identifies the homepage only', t => {
  const out = temporaryOutput(t);
  for (const suffix of ['', '/', '/shop', '/?category=supplies']) {
    put(out,'index.html','<head><link rel="canonical" href="' + origin + suffix +
      '"><meta name="description" content="Home"></head>');
    const check = () => checkSearchOutput(out,new Set([origin + '/']),[]);
    if (suffix === '' || suffix === '/') check();
    else assert.throws(check,/Wrong canonical/);
  }
});

test('final catalog checks the dedicated document and rejects a homepage shadow', t => {
  const out = temporaryOutput(t);
  const page = route => '<head><link rel="canonical" href="' + origin + route +
    '"><meta name="description" content="Catalog"></head>';
  put(out,'index.html',page('/'));
  put(out,'__pure_design/pages/shop/index.html',page('/shop'));
  const urls = new Set([origin + '/', origin + '/shop']);
  checkSearchOutput(out,urls,[{source:'/shop',destination:'/__pure_design/pages/shop/index.html'}]);
  assert.throws(() => checkSearchOutput(out,urls,[{source:'/shop',destination:'/index.html'}]), /Wrong canonical on \/shop/);
});

test('final verification catches an absent description, a duplicate canonical or a missing image file', t => {
  const out = temporaryOutput(t);
  const canonical = '<link rel="canonical" href="' + origin + '/">';
  const description = '<meta name="description" content="Catalog">';
  const check = () => checkSearchOutput(out,[origin + '/'],[]);
  put(out,'index.html','<head>' + canonical + '</head>');
  assert.throws(check,/description/);
  put(out,'index.html','<head>' + canonical + canonical + description + '</head>');
  assert.throws(check,/canonical/);
  const url = origin + '/product/format-sample';
  const image = origin + '/absent.webp';
  put(out,'product/format-sample.html','<head><link rel="canonical" href="' + url + '">' + description +
    '<meta property="og:image" content="' + image + '"><meta name="twitter:image" content="' + image + '"></head>');
  assert.throws(() => checkSearchOutput(out,[url],[]),/absent.webp/);
});
