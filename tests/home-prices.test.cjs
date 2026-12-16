'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const path=require('node:path');
const os=require('node:os');
const {priceLists,compactLocale}=require('../scripts/publish-home.cjs');

test('homepage reads display names and switches accessible prices with the region',async t=>{
 const dom=new JSDOM(`<main class="pure-page">
  <div class="pure-header"><button aria-label="Open checkout"></button></div>
  <div class="pure-dock"><button aria-label="Cart"></button></div>
  <div class="pure-catalog-controls"><button></button></div>
  <button class="pure-vial-link"></button>
  <div id="catalog">
   <a><span><strong>Pure</strong></span><strong>Pinealon</strong><span class="pure-card-price" data-cad="From $70.00" data-usd="$42.00">—</span></a>
   <article><h2><a>Pack</a></h2><span class="pure-format-price" data-cad="From $12.00" data-usd="$8.00">—</span></article>
  </div>
 </main>`,{url:'https://getpurelabs.com/',runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window;
 let change;
 w.AltaLocale={country:'CA',effectiveCurrency:'CAD',ready:Promise.resolve(),onChange:fn=>{change=fn;}};
 w.eval(fs.readFileSync(require.resolve('../scripts/home/start.js'),'utf8'));
 await w.AltaLocale.ready;
 const labels=()=>Array.from(w.document.querySelectorAll('#catalog a'),a=>a.getAttribute('aria-label'));
 assert.deepEqual(labels(),['Open Pinealon, starting at $70.00','Pack, From $12.00']);
 w.AltaLocale.effectiveCurrency='USD';
 change();
 assert.deepEqual(labels(),['Open Pinealon, starting at $42.00','Pack, $8.00']);
});

test('both static price lists select the same artwork and every price has a regional label',()=>{
 const [usd,cad]=priceLists();
 assert.equal(usd.size,cad.size);
 assert(usd.size>0);
 for(const [url,item] of usd){
  assert.match(url,/^\/product\/[a-z0-9-]+$/);
  assert.equal(cad.get(url)?.size,item.size,url);
  for(const value of [item,cad.get(url)]){
   assert.match(value.text,/^(From )?\$[0-9,]+\.\d{2}$/,url);
   assert(value.label.includes(value.text.replace(/^From /,'')),url);
  }
 }
 assert.notEqual(cad.get('/product/bac-3').text,usd.get('/product/bac-3').text);
});

test('Canadian startup uses the published reference even when rates are offline',async t=>{
 const dom=new JSDOM('<html data-pure-locale="react"><body></body></html>',{url:'https://getpurelabs.com/',runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window,requests=[];
 w.fetch=async url=>{
  requests.push(url);
  if(!url.endsWith('=country'))throw Error('offline');
  return {ok:true,json:async()=>({version:'display-locale-v1',base:'USD',country:'CA',supported_currencies:['USD','CAD']})};
 };
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-home-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 for(const file of ['display-pricing.js','locale.js'])fs.copyFileSync(require.resolve('../'+file),path.join(out,file));
 const script=compactLocale(out);
 assert.match(script,/^\/assets\/home\/region-[a-f0-9]{16}\.js$/);
 w.eval(fs.readFileSync(path.join(out,script),'utf8'));
 await w.AltaLocale.ready;
 assert.equal(w.AltaLocale.effectiveCurrency,'CAD');
 assert.deepEqual(requests,['/api/customer-config?display_locale=country']);
 assert.equal(w.AltaLocale.convertUsdCents(10000),require('../display-pricing.js').cadCents(10000));
});
