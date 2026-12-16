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
      } else {
        assert.equal(doc.querySelector('#packs').textContent,'Compare packs');
        assert.ok(description.includes('Compare packs of'));
      }
      if (slug==='format-capsules-5-amino-1mq-capsules.html') {
        assert.match(description,/60, 90,? or 120 capsules per bottle/);
        assert.match(description,/1, 3, 5,? or 10 bottles/);
        assert.equal(unit,'Per bottle');
      }
      if (slug==='format-products-b12-cobalamin.html') assert.match(description,/10 mL.+1, 3,? or 5 bottles/);
      if (slug==='format-supplies-pen-tips-4mm-32g.html') assert.equal(unit,'Per tip');
      assert.deepEqual(labels,[...labels].sort(new Intl.Collator('en',{numeric:true}).compare));
      const photo = doc.querySelector('.pack-art img[src][alt=""]');
      assert.ok(photo);
      assert.match(photo.src,/^https:\/\/getpurelabs\.com\/(?:assets\/pure-vial|packshots\/(?:bottle|spray|pen|jar|box))\.webp$/);
      const prices = rows.map(row=>supplyPrice(id,row.cells[0].textContent));
      const schema = ()=>JSON.parse(doc.querySelector('[data-pack-schema]').textContent);
      assert.equal(doc.querySelector('meta[property="og:image"]').content,photo.src);
      assert.equal(doc.querySelector('meta[name="twitter:image"]').content,photo.src);
      assert.equal(doc.querySelector('meta[property="og:url"]').content,url);
      function verify(currency) {
        const data = schema();
        assert.equal(data.image,photo.src,'Missing pack or group preview for '+slug);
        assert.equal(data.description,description);
        assert.equal(data['@type'],rows.length===1?'Product':'ProductGroup');
        const variants = data.hasVariant||[data];
        assert.equal(rows.length,variants.length);
        assert.equal(doc.querySelector('[data-pack-currency]').textContent,currency);
        rows.forEach(({cells},index)=>{
          const label = cells[0].textContent;
          const item = variants[index];
          assert.equal(item.size,label);
          assert.ok(item.sku);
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
