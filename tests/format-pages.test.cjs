'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {JSDOM} = require('jsdom');
const {publish} = require('../scripts/new-format-pages.cjs');
const {products} = require('../nextzy-app/lib/products.ts');
const {supplyPrice} = require('../nextzy-app/lib/supply-prices.ts');
const {skuKey} = require('../lib/commerce-eligibility.js');

function exportPages(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'pure-format-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const sitemap = path.join(dir,'sitemap.xml');
  fs.writeFileSync(sitemap,'<urlset></urlset>');
  publish(dir,products);
  const first = fs.readFileSync(sitemap,'utf8');
  publish(dir,products);
  assert.equal(fs.readFileSync(sitemap,'utf8'),first);
  assert.equal(new Set(first.match(/<loc>[^<]+/g)).size,53);
  const handler = fs.readFileSync(path.join(dir,'assets','format-page-prices.js'),'utf8');
  assert.ok(fs.statSync(path.join(dir,'assets','format-page.css')).size > 0);
  for (const file of ['format-page.css','format-page-prices.js']) {
    const output = fs.readFileSync(path.join(dir,'assets',file),'utf8');
    assert.equal(output.trim().split('\n').length,1);
  }
  return {dir,handler};
}
test('all format detail pages agree with scheduled pack totals, schema and exact selector targets',t=>{
  const {dir,handler} = exportPages(t);
  const slugs = fs.readdirSync(path.join(dir,'product'));
  assert.equal(slugs.length,53);
  const unique = new Set(), titles = new Set(), descriptions = new Set();
  const listingKeys = new Map();
  function checkIdentifier(key, value) {
    assert.match(value, /^[a-z0-9-]{1,50}$/);
    if (key.length <= 50) assert.equal(value,key);
    if (listingKeys.has(key)) assert.equal(value,listingKeys.get(key));
    listingKeys.set(key,value);
  }
  const names = new Map(), incoming = new Map(), guides = new Set(), examples = new Set();
  const resources = new Set(['/shop/supplies','/research-library/cosmetic-labels',
    '/research-documentation/single-materials-and-blends','/research-documentation/batch-numbers-and-lot-labels']);
  for (const slug of slugs) {
    const url = 'https://getpurelabs.com/product/'+slug.replace(/\.html$/,'');
    const dom = new JSDOM(fs.readFileSync(path.join(dir,'product',slug),'utf8'),{url,runScripts:'outside-only'});
    try {
      const doc=dom.window.document;
      assert.equal(doc.querySelector('link[rel="canonical"]').href,url);
      const description = doc.querySelector('meta[name="description"]').content;
      for (const name of ['display-pricing','locale']) {
        const src = doc.querySelector('script[src^="/assets/pure-static/'+name+'."]').getAttribute('src');
        assert.ok(fs.statSync(path.join(dir,src)).size > 0);
      }
      assert.ok(doc.title.startsWith(doc.querySelector('h1').textContent));
      assert.ok(!titles.has(doc.title) && doc.title.length<=60,doc.title);
      assert.ok(!descriptions.has(description) && description.length<=160,description);
      titles.add(doc.title);
      descriptions.add(description);
      assert.ok(description.includes(doc.querySelector('.pack-heading + .pack-note').textContent));
      assert.match(doc.querySelector('main').textContent,/For laboratory research only\. Not for human or animal use\./);
      assert.ok(doc.querySelector('.pack-actions a[href="/coas"]'));
      const route = new URL(url).pathname;
      names.set(route,doc.querySelector('h1').textContent);
      const main = doc.querySelector('main').cloneNode(true);
      main.querySelectorAll('svg,script,noscript,[aria-hidden=true],[hidden],details:not([open])').forEach(node=>node.remove());
      // Count prose only. Linked catalog names, price rows and navigation
      // can inflate the apparent length of an otherwise short page.
      const prose = main.cloneNode(true);
      prose.querySelectorAll('table,nav,a').forEach(node=>node.remove());
      const wordCount = text=>text.split(/\s+/).filter(word=>/[a-z0-9]/i.test(word)).length;
      const words = wordCount([...prose.querySelectorAll('.pack-note,.pack-guide p')].map(p=>p.textContent).join(' '));
      assert.ok(words>210,slug+' has only '+words+' visible prose words');
      const guide = [...main.querySelectorAll('.pack-guide')].map(part=>part.textContent).join(' ');
      assert.ok(guide && !guides.has(guide),'Missing or repeated pack guide for '+slug);
      guides.add(guide);
      assert.doesNotMatch(guide,/undefined|NaN|\$|\b(?:USD|CAD)\b/);
      assert.ok(resources.has(main.querySelector('.pack-guide a').getAttribute('href')));
      const related = [...main.querySelectorAll('.pack-related a[href]')];
      assert.ok(related.length>=2,slug);
      for (const link of related) {
        const href = link.getAttribute('href');
        assert.notEqual(href,route,'Self link on '+slug);
        if (!incoming.has(href)) incoming.set(href,new Map());
        const sources = incoming.get(href);
        assert.ok(!sources.has(route),'Duplicate link to '+href+' on '+slug);
        sources.set(route,link.textContent);
      }
      const target = doc.querySelector('[data-pack-target]');
      const option = decodeURIComponent(target.hash.slice(1));
      assert.ok(option.startsWith('option-format-'));
      const id = option.slice('option-'.length);
      const rows = [...doc.querySelectorAll('[data-pack-table] tbody tr')];
      const labels = rows.map(row=>row.cells[0].textContent);
      const unit = doc.querySelector('thead th:last-child').textContent;
      if (labels[0].endsWith(' / 1 Stack')) {
        assert.equal(doc.querySelector('#packs').textContent,'Stack price');
        assert.equal(unit,'Per stack');
        assert.ok(description.includes('One stack includes'));
        assert.equal(doc.querySelectorAll('.pack-art.is-stack img').length,3);
        assert.match(guide,/complete set/);
        for (const component of names.get(route).split(' + ')) assert.ok(guide.includes(component));
      } else {
        assert.equal(doc.querySelector('#packs').textContent,'Compare packs');
        assert.ok(description.includes('Compare packs of'));
      }
      if (slug==='format-capsules-5-amino-1mq-capsules.html') {
        assert.match(description,/60, 90,? or 120 capsules per bottle/);
        assert.match(description,/1, 3, 5,? or 10 bottles/);
        assert.equal(unit,'Per bottle');
        assert.match(guide,/180, 270,? or 360 capsules/);
      }
      if (slug==='format-products-b12-cobalamin.html') {
        assert.match(description,/10 mL.+1, 3,? or 5 bottles/);
        assert.match(guide,/30 mL across 3 bottles and 50 mL across 5/);
        assert.match(guide,/B-12 by mass/);
      }
      if (slug==='format-products-l-carnitine.html') {
        assert.match(guide,/60 mL across 3 bottles and 100 mL across 5/);
        assert.match(guide,/concentration, expressed in milligrams per millilitre/);
        assert.doesNotMatch(guide,/B-12 by mass/);
      }
      if (slug==='format-supplies-pen-tips-4mm-32g.html') {
        assert.equal(unit,'Per tip');
        assert.match(guide,/20-count pack and 2 packs of 10/);
        assert.match(guide,/box label/);
      }
      if (slug.startsWith('format-nasal-sprays-')) assert.match(guide,/10 Pack.+10 bottles/);
      if (slug.startsWith('format-creams-') && labels.length===8) assert.match(guide,/Both packs contain 300 mL/);
      assert.deepEqual(labels,[...labels].sort(new Intl.Collator('en',{numeric:true}).compare));
      const photo = doc.querySelector('.pack-art img[src][alt=""]');
      assert.ok(photo);
      assert.match(photo.src,/^https:\/\/getpurelabs\.com\/(?:assets\/pure-vial|packshots\/(?:bottle|spray|pen|jar|box))\.webp$/);
      const prices = rows.map(row=>supplyPrice(id,row.cells[0].textContent));
      const example = main.querySelector('[data-pack-example]')?.textContent;
      if (example) {
        assert.ok(!examples.has(example),slug+' has a repeated example');
        examples.add(example);
        assert.ok(wordCount(example)>=65 && wordCount(example)<=90,slug+' example length');
        if (unit==='Per stack') {
          assert.match(example,/six individual items/);
          for (const name of names.get(route).split(' + ')) assert.ok(example.includes(name));
        } else {
          assert.ok(example.includes(names.get(route)));
          const costs = new Map(labels.map((label,i)=>[parseInt(label.split(' / ').at(-1),10),prices[i]]));
          const ratios = ['usdCents','cadCents'].map(currency=>{
            const cost = n=>costs.get(n)[currency];
            const ratio = unit==='Per tip'?(cost(20)+cost(10))/(3*cost(10))
              : unit==='Per pen'?(cost(5)+cost(3))/(2*cost(3)+2*cost(1))
              : slug.startsWith('format-nasal-sprays-')?(cost(3)+cost(1))/(4*cost(1))
              : (cost(5)+cost(1))/(2*cost(3));
            return Math.round(ratio*100);
          });
          const percent = example.match(/about (\d+) percent/)?.[1];
          assert.equal(percent,ratios[0]===ratios[1]?String(ratios[0]):undefined,slug);
        }
      }
      if ((unit==='Per jar' && labels.length===8) || (unit==='Per bottle' && labels.length===12)) {
        const priceFor = (size,count)=>prices[labels.findIndex(label=>label.startsWith(size) && parseInt(label.split(' / ')[1],10)===count)];
        const jar = unit==='Per jar';
        const first = priceFor(jar?'30ml':'60 Caps',5);
        const second = priceFor(jar?'60ml':'90 Caps',3);
        const equal = first.usdCents===second.usdCents && first.cadCents===second.cadCents;
        assert.equal(guide.includes(' are equal.'),equal);
        if (equal) assert.ok(guide.includes(jar?'150 mL in total and the second contains 180 mL':'300 capsules in total and the second contains 270 capsules'));
      }
      const schema = ()=>JSON.parse(doc.querySelector('[data-pack-schema]').textContent);
      if (slug.startsWith('format-products-')) {
        const type = labels[0].split(' / ')[1].split(' ')[1];
        assert.equal(schema().category,type+'s');
        assert.equal(doc.querySelector('.pack-category').textContent,'Catalog / '+type+'s');
        assert.equal(new URL(photo.src).pathname,type==='Bottle'?'/packshots/bottle.webp':'/assets/pure-vial.webp');
      }
      assert.equal(doc.querySelector('meta[property="og:image"]').content,photo.src);
      assert.equal(doc.querySelector('meta[name="twitter:image"]').content,photo.src);
      assert.equal(doc.querySelector('meta[property="og:url"]').content,url);
      function verify(currency) {
        const data = schema();
        assert.equal(data.image,photo.src,'Missing pack or group preview for '+slug);
        assert.equal(data.description,description);
        assert.equal(data['@type'],rows.length===1?'Product':'ProductGroup');
        const productId = path.basename(slug,'.html');
        if (data.hasVariant) checkIdentifier(productId,data.productGroupID);
        const variants = data.hasVariant||[data];
        assert.equal(rows.length,variants.length);
        assert.equal(doc.querySelector('[data-pack-currency]').textContent,currency);
        rows.forEach(({cells},index)=>{
          const label = cells[0].textContent;
          const item = variants[index];
          assert.equal(item.size,label);
          checkIdentifier(skuKey(productId,label),item.sku);
          assert.equal(item.image,photo.src,'Incorrect product image for '+item.sku);
          assert.equal(item.url,url+'?size='+encodeURIComponent(label));
          const price = prices[index];
          if (!price) {
            assert.equal(item.offers,undefined);
            assert.equal(cells[1].textContent,'Unavailable');
            return;
          }
          const amount = (currency==='CAD'?price.cadCents:price.usdCents)/100;
          const money = new Intl.NumberFormat('en-US',{style:'currency',currency,currencyDisplay:'narrowSymbol'}).format(amount);
          assert.equal(cells[1].textContent,money);
          const linked = new URL(cells[0].querySelector('a').href);
          assert.equal(linked.searchParams.get('size'),label);
          assert.equal(linked.hash,target.hash);
          const count = parseInt(label.split(' / ').at(-1),10);
          assert.equal(Number(cells[2].dataset.packCount),count);
          const cents = currency==='CAD'?price.cadCents:price.usdCents;
          const perUnit = new Intl.NumberFormat('en-US',{style:'currency',currency,currencyDisplay:'narrowSymbol'}).format(Math.round(cents/count)/100);
          assert.equal(cells[2].textContent,perUnit);
          assert.equal(item.offers.price,amount.toFixed(2));
          assert.equal(item.offers.priceCurrency,currency);
          assert.equal(item.offers.url,item.url);
          assert.equal(item.offers.availability,undefined);
        });
      }
      verify('USD');
      for(const item of schema().hasVariant||[schema()]) {
        assert.ok(!unique.has(item.sku));
        unique.add(item.sku);
      }
      const sample = prices.findLast(Boolean);
      if (sample) dom.window.history.replaceState(null,'',url+'?size='+encodeURIComponent(sample.size));
      let changed;
      dom.window.AltaLocale={effectiveCurrency:'CAD',onChange(fn){changed=fn;}};
      dom.window.eval(handler);
      verify('CAD');
      if (sample) {
        assert.equal(new URL(target.href).searchParams.get('size'),sample.size);
        assert.equal(decodeURIComponent(target.hash.slice(1)),option);
      }
      dom.window.AltaLocale.effectiveCurrency='USD';
      changed();
      verify('USD');
    } finally {dom.window.close();}
  }
  assert.equal(unique.size,245);
  assert.equal(new Set(listingKeys.values()).size,listingKeys.size);
  assert.equal(listingKeys.get('format-capsules-5-amino-1mq-capsules-60-caps-50mg-each-1-bottle'),
    'format-capsules-5-amino-1mq-capsu-52fc77669463d20e');
  assert.equal(listingKeys.get('format-creams-ghk-cu-face-cream-w-hyaluronic-acid-snap-8'),
    'format-creams-ghk-cu-face-cream-w-8c9efb3aefd8ae6f');
  assert.equal(examples.size,46);
  assert.deepEqual(new Set(incoming.keys()),new Set(names.keys()),'Links must cover exactly the published pack routes');
  for (const [route,sources] of incoming) {
    assert.ok(sources.size>=2,'Too few incoming links for '+route);
    for (const label of sources.values()) assert.equal(label,names.get(route),'Incorrect related title for '+route);
  }
});
test('delay the first visible amount until the country settles without waiting for exchange rates',async t=>{
  const {dir,handler} = exportPages(t);
  const html = fs.readFileSync(path.join(dir,'product','format-products-b12-cobalamin.html'),'utf8');
  const dom = new JSDOM(html,{url:'https://getpurelabs.com/product/format-products-b12-cobalamin',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window} = dom;
  const code = window.document.querySelector('[data-pack-currency]');
  const first = window.document.querySelector('[data-pack-usd]');
  // Outside-only jsdom exposes no-script content. Confirm that the static
  // amounts are confined there, then follow what a scripted client sees.
  assert.equal(code.querySelector('noscript').textContent,'USD');
  assert.ok(first.querySelector('noscript').textContent.startsWith('$'));
  window.document.querySelectorAll('noscript').forEach(n=>n.remove());
  let settle, changed;
  window.AltaLocale = {
    effectiveCurrency:'USD',
    countryReady:new window.Promise(resolve=>{settle=resolve;}),
    ready:new window.Promise(()=>{}),
    onChange(fn){changed=fn;}
  };
  window.eval(handler);
  await Promise.resolve();
  assert.equal(code.textContent,'');
  assert.equal(first.textContent,'');
  window.AltaLocale.effectiveCurrency='CAD';
  settle();
  await window.AltaLocale.countryReady;
  assert.equal(code.textContent,'CAD');
  assert.equal(first.textContent,'$89.99');
  assert.equal(first.parentNode.cells[0].textContent,'10ml / 1 Bottle');
  assert.equal(window.document.querySelectorAll('[data-pack-count]')[1].textContent,'$75.00');
  window.AltaLocale.effectiveCurrency='USD';
  changed();
  assert.equal(code.textContent,'USD');
  assert.equal(first.textContent,'$63.20');
});
test('a bad or duplicate size parameter cannot change the catalog link',t=>{
  const {dir,handler}=exportPages(t);
  const folder=path.join(dir,'product');
  const file=fs.readdirSync(folder)[0];
  const html=fs.readFileSync(path.join(folder,file),'utf8');
  for(const query of ['?size=invalid','?size=a&size=b']){
    const dom = new JSDOM(html,{url:'https://getpurelabs.com/product/test'+query,runScripts:'outside-only'});
    try{
      const link=dom.window.document.querySelector('[data-pack-target]');
      const original=link.href;
      dom.window.eval(handler);
      assert.equal(link.href,original);
    }finally{dom.window.close();}
  }
});
