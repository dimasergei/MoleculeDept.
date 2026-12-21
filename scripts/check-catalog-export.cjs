'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const {isStandardSupply}=require('../nextzy-app/lib/supply-detail.ts');

// Run after the Next export and the regional and pack publishers. The earlier
// redesign checks run before the final HTML exists.
function checkSearchOutput(out, urls, rewrites) {
  if (!(urls instanceof Set)) urls = new Set(urls);
  const origin = 'https://getpurelabs.com';
  const checked = new Set();
  const regional = new Map();
  function image(url, route) {
    const file = new URL(url);
    assert.equal(file.origin, origin, 'Non-production image on ' + route);
    if (checked.has(file.pathname)) return;
    const bytes = fs.readFileSync(path.join(out, file.pathname));
    assert.equal(bytes.toString('ascii',8,12), 'WEBP', 'Invalid product image ' + url);
    checked.add(file.pathname);
  }
  let count = 0;
  for (const url of urls) {
    const route = new URL(url).pathname;
    // A size-specific rewrite can precede the canonical document. Read the
    // first unconditional destination from the configuration just written.
    const rewrite = rewrites.find(row => row.source === route && !row.has?.length && !row.missing?.length);
    const name = rewrite?.destination || (route === '/' ? 'index.html' : route.slice(1) + '.html');
    const html = fs.readFileSync(path.join(out,name),'utf8');
    const end = html.indexOf('</head>');
    assert(end > 0, 'Missing head on ' + route);
    const head = JSDOM.fragment(html.slice(0,end));
    const canonical = head.querySelectorAll('link[rel="canonical"]');
    const description = head.querySelectorAll('meta[name="description"]');
    assert.equal(canonical.length, 1, 'Expected one canonical on ' + route);
    // The Next export can serialize the bare origin without its root slash.
    assert.equal(new URL(canonical[0].getAttribute('href')).href, url, 'Wrong canonical on ' + route);
    assert.equal(description.length, 1, 'Expected one description on ' + route);
    assert(description[0].content.trim(), 'Blank description on ' + route);
    for (const tag of head.querySelectorAll('meta[name="robots"],meta[name="googlebot"]')) {
      assert.doesNotMatch(tag.content, /\b(?:noindex|none)\b/i, 'Blocked sitemap page ' + route);
    }
    if (!/^\/(?:ca\/)?product\//.test(route)) continue;
    const social = head.querySelector('meta[property="og:image"]')?.content;
    assert(social, 'Missing share image on ' + route);
    assert.equal(head.querySelector('meta[name="twitter:image"]')?.content, social, route);
    image(social,route);
    // Next emits product markup in the viewer. Other layouts put it in head.
    const source = route.startsWith('/product/') && !route.startsWith('/product/format-') && !name.startsWith('/__pure_design/')
      ? JSDOM.fragment(html.slice(end)) : head;
    const records = [...source.querySelectorAll('script[type="application/ld+json"]')].flatMap(script => {
      const data = JSON.parse(script.textContent);
      return data['@graph'] || [data];
    }).filter(node => ['Product','ProductGroup'].includes(node['@type']));
    assert(records.length, 'Missing product record on ' + route);
    const primary = route.replace(/^\/ca\//, '/');
    if (urls.has(origin + '/ca' + primary) && urls.has(origin + primary)) {
      for (const [lang, target] of [['en-US',primary],['en-CA','/ca'+primary],['x-default',primary]]) {
        const links = head.querySelectorAll('link[rel="alternate"][hreflang="' + lang + '"]');
        assert.equal(links.length, 1, 'Expected one ' + lang + ' alternate on ' + route);
        assert.equal(links[0].href, origin + target, 'Wrong ' + lang + ' alternate on ' + route);
      }
      const identity = records.map(record => ({
        group:record.productGroupID, skus:(record.hasVariant || [record]).map(item => item.sku).sort()
      }));
      if (regional.has(primary)) assert.deepEqual(identity, regional.get(primary), 'Regional product mismatch on ' + route);
      else regional.set(primary, identity);
    }
    for (const record of records) {
      assert.equal(record.image,social,'Mismatched product preview on ' + route);
      for (const variant of record.hasVariant || [record]) {
        assert(variant.image, 'Missing image for ' + variant.sku + ' on ' + route);
        for (const offer of Array.isArray(variant.offers) ? variant.offers : (variant.offers ? [variant.offers] : [])) {
          assert(['https://schema.org/InStock','https://schema.org/OutOfStock'].includes(offer.availability), 'Missing or invalid stock status for ' + variant.sku + ' on ' + route);
        }
        image(variant.image,route);
        count++;
      }
    }
  }
  console.log('Verified search metadata on ' + urls.size + ' final pages and ' + count + ' product images across ' + checked.size + ' files.');
}

function check(out, products) {
  const headings = new Set(), titles = new Set(), skus = new Set();
  const read = file => fs.readFileSync(path.join(out, file), 'utf8');
  const sitemap = new JSDOM(read('sitemap.xml'), {contentType:'application/xml'});
  const urls = new Set([...sitemap.window.document.querySelectorAll('loc')].map(loc => loc.textContent.trim()));
  sitemap.window.close();
  assert(urls.has('https://getpurelabs.com/shop'));
  assert(urls.has('https://getpurelabs.com/research-documentation/reading-a-coa'));
  assert(!urls.has('https://getpurelabs.com/guides/reading-coa'));
  assert(urls.has('https://getpurelabs.com/fr/guides/reading-coa'));
  const config = JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8'));
  checkSearchOutput(out, urls, config.rewrites);
  const sharedRoutes = new Set(['/local','/service-directory','/coas','/research-tools','/my-account',
    ...config.rewrites.map(r=>r.source).filter(route=>/^\/locations\/ontario\/[a-z0-9-]+$/.test(route))]);
  const primary = require('../nextzy-app/lib/public-navigation.json').map(item=>item[0]);
  for(const route of sharedRoutes) {
    const rewrite=config.rewrites.find(r=>r.source===route&&!r.has?.length&&!r.missing?.length);
    assert(rewrite, 'Missing public route '+route);
    const markup=JSDOM.fragment(read(rewrite.destination));
    const headers=markup.querySelectorAll('header.pure-public-header');
    assert.equal(headers.length,1,'Expected one Pure masthead on '+route);
    const header=headers[0];
    assert(header.querySelector('a[aria-label="Pure home"] svg'),'Inconsistent brand identity on '+route);
    assert.deepEqual([...header.querySelectorAll('.pure-links [data-primary-link]')].map(a=>a.textContent),primary,route);
    assert.equal(header.querySelectorAll('.pure-account,[data-plain-back],.pure-links summary').length,0,'Legacy header controls on '+route);
  }
  const home = new JSDOM(read('index.html'));
  const anchors = new Set([...home.window.document.querySelectorAll('#catalog a')].map(a => a.getAttribute('href')));
  const doc = home.window.document;
  const hints = doc.querySelectorAll('link[rel="preload"][as="image"]');
  assert.equal(hints.length, 1, 'Only the shared vial artwork should preload');
  const file = hints[0].getAttribute('href');
  assert.match(file, /^\/assets\/series\/[a-f0-9]+-retatrutide-3\.webp$/);
  assert.equal(hints[0].getAttribute('fetchpriority'), 'high');
  assert.equal(doc.querySelector('#blank').getAttribute('href'), file);
  assert.equal(fs.readFileSync(path.join(out,file)).toString('ascii',8,12), 'WEBP');
  assert(fs.statSync(path.join(out,file)).size < 120*1024, 'Hero preload budget');
  assert(doc.querySelector('.hero .art use[href="#blank"]'));
  assert(doc.querySelector('#series .blend h2 .mark use[href="#PureMark"]'));
  assert.equal(doc.querySelectorAll('#series .panel').length,9);
  const expectedNav=require('../nextzy-app/lib/public-navigation.json');
  const actualNav=[...doc.querySelectorAll('#nav a[data-primary-link]')].map(a=>[a.textContent,a.getAttribute('href')]);
  assert.deepEqual(actualNav,expectedNav,'Every primary navigation entry must be an accessible direct link');
  assert(doc.querySelector('#pure-us-notice').content.querySelector('#gate-title'));
  assert(doc.querySelector('.pure-header [aria-label^="Open checkout"]'));
  assert.equal(doc.querySelector('.pure-dock'),null,'Legacy bottom dock returned to the homepage');
  assert.equal(doc.querySelectorAll('#series #nav a[href="/cart"][aria-label="Shopping bag"]').length,1,'Homepage needs one visible top bag');
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelector('.hero h1').textContent, 'Built for More.');
  assert.equal(doc.querySelector('.hero .sub').textContent, 'Research materials and lab supplies.');
  assert.equal(doc.querySelector('.hero .research-note').textContent, 'For laboratory research only. Not for human or animal use.');
  assert.equal(doc.querySelectorAll('.hero .actions > *').length, 1);
  assert.equal(doc.querySelector('.hero .actions a.pill[href="/series/accessories?edit=winter#lineup"]')?.textContent, 'Shop gifts', 'Hero Shop gifts must open the winter accessories lineup');
  assert(doc.querySelectorAll('#catalog .pure-catalog-grid a[href^="/product/"]').length>50,'Photo catalog must contain the storefront products');
  assert(doc.querySelectorAll('#catalog .pure-catalog-photo').length>50,'Photo catalog must retain product imagery');
  assert.match(doc.title, /research peptides/i);
  assert.equal(doc.querySelector('meta[property="og:title"]').content, doc.title);
  assert.equal(doc.querySelector('meta[property="og:description"]').content, doc.querySelector('meta[name="description"]').content);
  const preview = new URL(doc.querySelector('meta[property="og:image"]').content);
  assert.equal(preview.href, 'https://getpurelabs.com/assets/pure-link-preview.jpeg');
  assert.equal(doc.querySelector('meta[name="twitter:image"]').content, preview.href);
  assert.equal(fs.readFileSync(path.join(out, preview.pathname)).readUInt16BE(0), 0xffd8);
  const graph = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(script => {
    const data = JSON.parse(script.textContent);
    return data['@graph'] || [data];
  });
  for (const type of ['Organization','WebSite','WebPage']) {
    assert.equal(graph.filter(node => node['@type'] === type).length, 1, 'Homepage ' + type);
  }
  const page = graph.find(node => node['@type'] === 'WebPage');
  assert.equal(page.name, doc.title);
  assert.equal(page.description, doc.querySelector('meta[name="description"]').content);
  assert.equal(page.image, preview.href);
  const canonicals = doc.querySelectorAll('link[rel="canonical"]');
  assert.equal(canonicals.length, 1);
  assert.equal(new URL(canonicals[0].href).href, 'https://getpurelabs.com/');
  home.window.close();
  for (const product of products) {
    const route = '/product/' + product.id;
    const url = 'https://getpurelabs.com' + route;
    assert(anchors.has(route) && urls.has(url), 'Undiscoverable product ' + route);
    const supply=isStandardSupply(product.id);
    if(supply&&process.env.PURE_US_DETAIL_ROLLOUT!=='0'){
      const normal=new JSDOM(read(route+'.html'));
      try{
        const source=normal.window.document, page=source.querySelector('main[data-product-template="standard-us-supply"]');
        assert(page && !page.querySelector('[aria-modal="true"]'), 'Missing standard reading document '+route);
        assert.equal(source.querySelectorAll('h1').length,1,route);
        assert.equal(source.querySelector('link[rel="canonical"]').href,url);
        assert.equal(source.querySelectorAll('link[hreflang]').length,0,'Unexpected regional alternate '+route);
        assert(page.querySelector('a[href="'+route+'/view"]'),'Missing explicit viewer '+route);
        const schema=JSON.parse(page.querySelector('script[type="application/ld+json"]').textContent);
        assert.equal(schema.offers.price,product.variants[0].priceUSD.toFixed(2));
        assert.equal(schema.offers.priceCurrency,'USD');
        assert.equal(schema.image,'https://getpurelabs.com'+product.image);
        assert.equal(page.querySelector('img')?.getAttribute('src'),product.image);
      }finally{normal.window.close();}
    }
    const dom = new JSDOM(read(route + (supply?'/view':'') + '.html'));
    try {
      const doc = dom.window.document;
      if(supply)assert.match(doc.querySelector('meta[name="robots"]').content,/noindex/);
      assert.equal(doc.querySelector('#catalog'), null, 'Hidden catalog duplicated on ' + route);
      assert.equal(doc.querySelector('.pure-dock'),null,'Legacy bottom dock on '+route);
      const header = doc.querySelector('.pure-viewer > .pure-viewer-header');
      assert(header, 'Missing shared storefront masthead in viewer on '+route);
      const links = require('../nextzy-app/lib/public-navigation.json').map(([,href])=>href);
      for (const nav of ['.pure-links', '.pure-public-menu nav']) {
        assert.deepEqual([...header.querySelectorAll(nav+' a[data-primary-link]')].map(a=>a.getAttribute('href')),links,'Wrong shared navigation on '+route);
      }
      assert.equal(doc.querySelectorAll('.pure-links').length,1,'Duplicate desktop navigation on '+route);
      assert.equal(header.querySelectorAll('button[aria-label^="Open checkout"]').length,1,'Wrong visible viewer bag count on '+route);
      assert.equal(header.querySelectorAll('[aria-label="Back to catalog"], [aria-label="Go back"], .pure-account').length,0,'Legacy navigation shortcut on '+route);
      assert.equal(doc.querySelectorAll('h1').length, 1, route);
      const heading = doc.querySelector('h1').textContent.trim();
      assert(heading && !headings.has(heading) && doc.title && !titles.has(doc.title), 'Duplicate heading or title for ' + route);
      headings.add(heading);
      titles.add(doc.title);
      assert.equal(doc.querySelector('link[rel="canonical"]').href, url);
      // The information panel must be present in the direct response, even
      // for an accessory that has no research article or supplier report.
      const info = doc.querySelector('#pure-product-information .pure-record');
      assert(info && info.querySelector('h2'), 'Missing product information on '+route);
      assert(info.textContent.includes(product.code), 'Wrong product code on '+route);
      for (const link of info.querySelectorAll('a[href^="/"]')) {
        const target = new URL(link.getAttribute('href'),url);
        if (target.pathname==='/customer-care') continue;
        if (target.pathname==='/coas/search') {
          assert.equal(target.searchParams.get('product'),product.id,'Incorrect report library link');
          assert(config.rewrites.some(r=>r.source===target.pathname&&r.destination.includes('catalog_view=coas')));
          continue;
        }
        assert(urls.has(target.origin+target.pathname) && target.pathname!==route,
          'Invalid product reference on '+route+' to '+target.pathname);
      }
      const schema = JSON.parse(doc.querySelector('.pure-viewer script[type="application/ld+json"]').textContent);
      const variants = schema.hasVariant || [schema];
      assert.equal(variants.length, product.variants.length);
      variants.forEach((item, index) => {
        assert(item.sku && !skus.has(item.sku), 'Duplicate SKU on ' + route);
        skus.add(item.sku);
        const variant = product.variants[index];
        const photo = variants.length > 1 ? '/assets/pure-variants/' + product.id + '-' + index + '.webp' : product.image;
        assert.equal(item.image, 'https://getpurelabs.com' + photo, 'Wrong strength artwork on ' + item.sku);
        const front = fs.readFileSync(path.join(out, photo));
        const back = fs.readFileSync(path.join(out, photo.replace(/\.webp$/, '-back.webp')));
        for (const view of [front,back]) assert.equal(view.toString('ascii', 8, 12), 'WEBP', item.sku);
        assert(!front.equals(back), 'Duplicate views for ' + item.sku);
        assert.equal(item.offers.price, variant.priceUSD.toFixed(2));
        assert.equal(item.offers.priceCurrency, 'USD');
        assert.equal(item.offers.url, url + (variants.length > 1 ? '?size=' + encodeURIComponent(variant.size) : ''));
      });
    } finally { dom.window.close(); }
  }
  let count = 0, matches = 0;
  const linked = new Set();
  for (const name of ['vials','nasal-sprays','capsules','pens','creams','supplies']) {
    const rows = require('../nextzy-app/lib/variants/' + name + '.json');
    assert.equal(new Set(rows.map(row => row.name)).size, rows.length);
    for (const row of rows) {
      assert.equal(new Set(row.variants).size, row.variants.length);
      count += row.variants.length;
      for (const [label,size] of Object.entries(row.sizes || {})) {
        const key = row.productId + '|' + size;
        assert(!linked.has(key) && row.variants.includes(label), 'Ambiguous listing for ' + label);
        linked.add(key);
        assert(products.find(item => item.id === row.productId)?.variants.some(v => v.size === size), key);
        matches++;
      }
    }
  }
  const {catalogPacks} = require('../nextzy-app/lib/catalog-packs.ts');
  const {itemsFromCatalog,priceLines} = require('../lib/manual-commerce.js');
  const catalog = require('../lib/catalog.json');
  const seen = new Set();
  for (const {id,size,qty} of catalogPacks) {
    const key = JSON.stringify([id,size,qty]);
    assert(!seen.has(key) && qty > 1 && qty <= 100, 'Invalid pack ' + key);
    seen.add(key);
    const variant = products.find(item => item.id === id)?.variants.find(v => v.size === size);
    assert(variant, 'Missing pack unit ' + key);
    const lines = itemsFromCatalog([{id,size,qty}],catalog);
    const cents = Math.round(variant.priceUSD * 100);
    assert.equal(priceLines(lines).subtotal_cents, cents * qty);
    const rate = 1426200;
    assert.equal(priceLines(lines,'member','CAD',rate).subtotal_cents, Math.round(cents * rate / 1000000) * qty);
  }
  for(const product of catalog.filter(product=>product.category==='injectables'&&!product.premixed_blend&&!product.variants.some(variant=>variant.size.includes('/')))){
    for(const variant of products.find(item=>item.id===product.id)?.variants??[]){
      if(!/^\d+(?:\.\d+)?(?:mg|mcg|IU)$/.test(variant.size))continue;
      for(const qty of [3,5,10]){
        const key=JSON.stringify([product.id,variant.size,qty]);
        assert(seen.has(key),'Missing approved vial pack ' + key);
      }
    }
  }
  console.log('Verified ' + seen.size + ' whole-unit pack selections against regular checkout in both currencies.');
  console.log('Verified '+urls.size+' sitemap URLs, '+titles.size+' product titles, '+skus.size+' SKUs and '+count+' reference variants with '+matches+' matching local labels.');
}
module.exports = {check, checkSearchOutput};

