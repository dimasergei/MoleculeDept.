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
  return {dir,handler};
}
test('all format detail pages agree with scheduled pack totals, schema and exact selector targets',t=>{
  const {dir,handler} = exportPages(t);
  const slugs = fs.readdirSync(path.join(dir,'product'));
  assert.equal(slugs.length,53);
  const unique = new Set();
  for (const slug of slugs) {
    const url = 'https://getpurelabs.com/product/'+slug.replace(/\.html$/,'');
    const dom = new JSDOM(fs.readFileSync(path.join(dir,'product',slug),'utf8'),{url,runScripts:'outside-only'});
    try {
      const doc=dom.window.document;
      assert.equal(doc.querySelector('link[rel="canonical"]').href,url);
      const target = doc.querySelector('[data-pack-target]');
      const option = decodeURIComponent(target.hash.slice(1));
      assert.ok(option.startsWith('option-format-'));
      const id = option.slice('option-'.length);
      const rows = [...doc.querySelectorAll('[data-pack-table] tbody tr')];
      const prices = rows.map(row=>supplyPrice(id,row.cells[0].textContent));
      const schema = ()=>JSON.parse(doc.querySelector('[data-pack-schema]').textContent);
      function verify(currency) {
        const data = schema();
        assert.equal(data['@type'],rows.length===1?'Product':'ProductGroup');
        const variants = data.hasVariant||[data];
        assert.equal(rows.length,variants.length);
        assert.equal(doc.querySelector('[data-pack-currency]').textContent,currency);
        rows.forEach(({cells},index)=>{
          const label = cells[0].textContent;
          const item = variants[index];
          assert.equal(item.size,label);
          assert.ok(item.sku);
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
