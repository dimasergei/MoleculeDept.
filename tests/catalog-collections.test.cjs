'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {buildCollections,collectionPages,collectionSchema}=require('../scripts/catalog-collections-build.cjs');
const {buildHeadSEO}=require('../seo-build.cjs');
const catalog=require('../lib/catalog.json');
const pricing=require('../display-pricing.js');
const {site}=require('../config/site.ts');
const repo=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(repo,name),'utf8');

function build(t){
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-collections-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 fs.writeFileSync(path.join(out,'shipping-policy.html'),'<!doctype html><html><head><title>Shipping policy</title><meta name="description" content="Old shipping description"><meta name="robots" content="noindex"><link rel="canonical" href="https://getpurelabs.com/shipping-policy"><script type="application/ld+json">{"@type":"WebPage","name":"Shipping"}</script></head><body class="ap-site pure-policy-page"><a class="ap-skip" href="#pure-policy-main">Skip to content</a><header>PURE</header><main id="pure-policy-main"><h1>Shipping policy</h1><p>Old policy body.</p></main><footer><a href="/shop">Catalogue</a></footer></body></html>');
 buildCollections(out,site);
 const file=path.join(out,'collections/peptide-blends.html');
 const html=fs.readFileSync(file,'utf8');
 const dom=new JSDOM(html,{url:site.origin+'/collections/peptide-blends',runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 return {out,file,html,dom,d:dom.window.document,w:dom.window};
}

test('the blend collection exposes only genuine catalog variants and source-derived prices',t=>{
 const {d}=build(t);
 const expectedIds=['bpc-tb-500','glow','klow','cjc-ipamorelin','tesa-ipa','semax-selank'];
 const blends=expectedIds.map(id=>catalog.find(product=>product.id===id));
 const cards=[...d.querySelectorAll('[data-collection-product]')];
 assert.deepEqual(cards.map(card=>card.dataset.collectionProduct),blends.map(p=>p.id));
 assert.equal(cards.length,6);
 assert.equal(d.querySelectorAll('h1').length,1);
 assert.equal(d.querySelector('#ap-main'),null,'shared scripts cannot replace the collection main');
 assert.equal(d.querySelector('.ap-skip').getAttribute('href'),'#pure-collection-main');
 for(const card of cards){
  const p=blends.find(p=>p.id===card.dataset.collectionProduct);
  const rows=[...card.querySelectorAll('tbody tr')];
  assert.equal(rows.length,p.variants.length);
  p.variants.forEach((variant,index)=>{
   const link=new URL(rows[index].querySelector('th a').href);
   assert.equal(link.pathname,'/product/'+p.id);
   assert.equal(link.searchParams.get('size'),variant.size);
   const cents=Math.round(variant.price*100);
   assert.equal(rows[index].querySelector('[data-usd-cents]').dataset.usdCents,String(cents));
   assert.equal(rows[index].querySelector('td').textContent,pricing.formatUsdCents(cents,{currency:'USD',trimWhole:true}));
   assert.doesNotMatch(rows[index].querySelector('td').textContent,/CA\$|USD|CAD/);
  });
  const photo=card.querySelector('img');
  assert.equal(photo.getAttribute('width'),'1081');assert.equal(photo.getAttribute('height'),'1455');
  assert.ok(photo.alt.includes(p.name));
  assert.equal(card.querySelector('a[href^="/coas?"]').search,'?product='+p.id);
 }
 assert.equal(cards[0].querySelector('img').getAttribute('fetchpriority'),'high');
 assert.equal(cards[1].querySelector('img').getAttribute('loading'),'lazy');
 assert.match(cards[0].textContent,/5mg \+ 5mg; 10mg total/);
 assert.match(cards[0].textContent,/15mg \+ 15mg; 30mg total/);
 assert.match(cards[1].textContent,/70mg total; component masses are not listed/);
 assert.match(cards[2].textContent,/80mg total; component masses are not listed/);
 assert.match(cards[3].textContent,/10mg \+ 10mg; 20mg total/);
 assert.match(cards[4].textContent,/5mg \+ 5mg; 10mg total/);
 assert.match(cards[5].textContent,/10mg \+ 10mg; 20mg total/);
 assert.equal(d.querySelectorAll('.pure-blend-card tbody tr').length,8,'all eight exact blend variants are represented once');
 for(const id of expectedIds.slice(3))assert.match(catalog.find(product=>product.id===id).blurb,/Premixed.*Mass is listed per component\./);
 assert.doesNotMatch(d.querySelector('main').textContent,/in stock|same.day|treats|cures|heals|FDA.approved/i);
 for(const route of ['/research-documentation/glow-vs-klow','/research-documentation/reading-a-coa','/coas','/volume-pricing','/shipping-policy'])assert.ok(d.querySelector('main a[href="'+route+'"]'),route);
});

test('the source collection keeps its canonical and factual schema before final redirect publication',t=>{
 const {d,out,file,html}=build(t);
 const page=collectionPages[0];
 assert.equal(d.title,page.title+' | '+site.name);
 assert.equal(d.querySelector('meta[name="description"]').content,page.description);
 assert.equal(d.querySelector('meta[name="robots"]'),null);
 assert.equal(d.querySelector('link[rel="canonical"]').href,site.origin+page.route);
 assert.equal(d.querySelectorAll('script[type="application/ld+json"]').length,1);
 const graph=collectionSchema(page,site);
 assert.equal(graph[0]['@type'],'CollectionPage');
 assert.equal(graph[0].mainEntity.numberOfItems,6);
 assert.deepEqual(graph[0].mainEntity.itemListElement.map(item=>item.url),page.productIds.map(id=>site.origin+'/product/'+id));
 assert.equal(page.route,'/collections/peptide-blends','the final redirect has a real source document to consolidate');
 assert.equal(d.querySelectorAll('script[src="/marketing-analytics.js"]').length,1);
 buildCollections(out,site);
 assert.equal(fs.readFileSync(file,'utf8'),html,'rebuilding has no duplicate cards, scripts or wrappers');
});


test('only the two verified classic collections redirect; every distinct collection still rewrites',()=>{
 const {redirects,rewrites}=require('../vercel.json');
 const moved={
  '/collections/peptide-blends':'/shop/blends',
  '/collections/metabolic-signalling':'/shop/metabolic-research',
 };
 for(const [url,destination] of Object.entries(moved)){
  for(const source of [url,url+'/',url+'.html'])
   assert.deepEqual(redirects.filter(rule=>rule.source===source),[{source,destination,statusCode:301}]);
  assert(!rewrites.some(rule=>rule.source===url),'No competing rewrite for '+url);
 }
 const distinct=[
  'multi-item-research-sets','featured-compounds','cellular-ageing-research',
  'metabolic-reference','laboratory-support','tissue-reference','solution-formats',
  'tb500-identity','assortment-requests','launch-enquiries','digital-gifts',
 ];
 for(const slug of distinct){
  const source='/collections/'+slug;
  assert(rewrites.some(rule=>rule.source===source&&rule.destination==='/__pure_design/pages'+source+'/index.html'),'Missing standalone collection '+source);
  assert(!redirects.some(rule=>rule.source===source||rule.source===source+'/'||rule.source===source+'.html'),'Distinct collection unexpectedly redirected '+source);
 }
 assert(!redirects.some(rule=>rule.source.startsWith('/collections/')&&
  !/^\/collections\/:page\([a-z0-9|-]+\)(?:\/|\.html)$/.test(rule.source)&&/[:*]/.test(rule.source)),'No blanket collection redirects');
});

test('six blend cards keep each price, size and regional destination together on explicit currency switches',async t=>{
 const {d,w}=build(t);
 w.fetch=async()=>({ok:true,json:async()=>({version:'display-locale-v1',base:'USD',country:null,supported_currencies:['USD','CAD']})});
 w.eval(read('display-pricing.js'));
 w.eval(read('locale.js'));
 await w.AltaLocale.ready;
 for(const currency of ['USD','CAD','USD']){
  await w.AltaLocale.setCurrency(currency);
  for(const card of d.querySelectorAll('[data-collection-product]')){
   const product=catalog.find(product=>product.id===card.dataset.collectionProduct);
   for(const row of card.querySelectorAll('tbody tr')){
    const link=row.querySelector('th a');
    const variant=product.variants.find(variant=>variant.size===new URL(link.href).searchParams.get('size'));
    assert.ok(variant);
    assert.equal(link.pathname,(currency==='CAD'?'/ca':'')+'/product/'+product.id);
    assert.equal(row.querySelector('td').textContent,pricing.formatUsdCents(Math.round(variant.price*100),{currency,trimWhole:true}));
   }
  }
 }
});

test('the shared storefront preserves the complete collection document',async t=>{
 const {d,w}=build(t);
 const main=d.querySelector('main'),body=main.innerHTML;
 w.fetch=async()=>({ok:true,json:async()=>[]});
 const source=['display-pricing.js','products.js','product-images.js','quantity-pricing.js','storefront-v2.js'].map(read).join('\n');
 w.eval(source);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(d.querySelector('main'),main);
 assert.equal(main.innerHTML,body);
 assert.equal(d.querySelectorAll('[data-collection-product]').length,6);
 assert.ok(w.AltaStore,'navigation and cart helpers remain available');
});

test('the final metadata pass keeps the collection content, canonical, graph and sitemap entry',t=>{
 const {out,file}=build(t);
 fs.mkdirSync(path.join(out,'assets'),{recursive:true});
 for(const name of ['pure-packaging-studio.webp','pure-link-preview.jpeg'])fs.copyFileSync(path.join(repo,'assets',name),path.join(out,'assets',name));
 const routes=buildHeadSEO(out,site),page=collectionPages[0];
 assert.ok(routes.includes(page.route));
 assert.match(fs.readFileSync(path.join(out,'sitemap.xml'),'utf8'),/<loc>https:\/\/getpurelabs\.com\/collections\/peptide-blends<\/loc>/);
 const dom=new JSDOM(fs.readFileSync(file,'utf8')),d=dom.window.document;t.after(()=>dom.window.close());
 assert.equal(d.title,page.title+' | '+site.name);
 assert.equal(d.querySelector('link[rel="canonical"]').href,site.origin+page.route);
 assert.equal(d.querySelectorAll('[data-collection-product]').length,6);
 const graph=JSON.parse(d.querySelector('script[type="application/ld+json"]').textContent)['@graph'];
 assert.equal(graph.find(item=>item['@type']==='CollectionPage').mainEntity.numberOfItems,6);
 const breadcrumb=graph.find(item=>item['@type']==='BreadcrumbList');
 assert.deepEqual(breadcrumb.itemListElement.map(item=>item.item),[site.origin+'/',site.origin+'/shop',site.origin+page.route]);
 assert.equal(d.querySelectorAll('script[src="/marketing-analytics.js"]').length,1);
});
