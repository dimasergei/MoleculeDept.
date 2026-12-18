'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {buildSync}=require('esbuild');
const React=require('react');
const {act,createElement:h}=React;

function bundle(){
 const directory=path.resolve(__dirname,'..');
 const output=buildSync({
  stdin:{contents:'export {default as ProductDrawer,startingOffer} from "./nextzy-app/components/product-drawer";export * from "./nextzy-app/lib/products";export * from "./nextzy-app/lib/catalog-packs";export * from "./nextzy-app/lib/supply-prices";export * from "./nextzy-app/lib/format-options";',resolveDir:directory,loader:'tsx'},
  tsconfig:path.join(directory,'nextzy-app','tsconfig.json'),bundle:true,platform:'node',format:'cjs',write:false,
  outdir:'test-output',external:['react','react/*','next/*','lucide-react'],jsx:'automatic',loader:{'.module.css':'local-css'}
 });
 const box={exports:{}};
 const Image=({fill,unoptimized,...props})=>h('img',props);
 Function('module','require',output.outputFiles.find(f=>f.path.endsWith('.js')).text)(box,id=>id==='next/image'?Image:require(id));
 return box.exports;
}

test('original viewer previews every size and pack without touching the bag, then saves the exact confirmed line',async t=>{
 const dom=new JSDOM('<main></main>',{url:'https://getpurelabs.com/product/bpc-157'});
 const {window}=dom,{document,localStorage}=window;
 const bindings={window,document,HTMLElement:window.HTMLElement,Event:window.Event,CustomEvent:window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true};
 const prior=Object.getOwnPropertyDescriptors(globalThis);
 Object.assign(globalThis,bindings);
 const root=require('react-dom/client').createRoot(document.querySelector('main'));
 t.after(async()=>{
  await act(()=>root.unmount());
  dom.window.close();
  for(const key of Object.keys(bindings)){
   if(prior[key])Object.defineProperty(globalThis,key,prior[key]);
   else delete globalThis[key];
  }
 });
 const {ProductDrawer,startingOffer,products,getProduct,catalogPacks,formats,formatId,formatSelection}=bundle();
 let resolve,openCount=0;
 const convertUsdCents=cents=>Math.round(cents*1.4262);
 window.AltaLocale={country:'CA',effectiveCurrency:'CAD',ready:new Promise(done=>{resolve=done;}),convertUsdCents};
 const changeCurrency=async currency=>{
  window.AltaLocale.effectiveCurrency=currency;
  window.AltaLocale.convertUsdCents=currency==='CAD'?convertUsdCents:cents=>cents;
  await act(()=>window.dispatchEvent(new window.Event('storage')));
 };
 const cad=new Intl.NumberFormat('en-CA',{currency:'CAD',style:'currency',currencyDisplay:'narrowSymbol'});
 const query=s=>document.querySelector(s);
 const render=(id,size)=>root.render(h(ProductDrawer,{open:true,product:getProduct(id),initialSize:size,
  onOpenChange(open){if(!open)openCount++;},onProductChange:next=>render(next)}));
 const click=async btn=>{assert(btn,'missing control');await act(()=>btn.click());};
 const find=(label,name)=>[...document.querySelectorAll('[aria-label="'+label+'"] button')].find(b=>b.textContent.replace(/\s+/g,'').toLowerCase()===name.replace(/\s+/g,'').toLowerCase());
 const confirm=()=>query('.pure-select-size');
 const amount=()=>query('[aria-live=polite] strong').textContent;
 const cart=()=>JSON.parse(localStorage.getItem('pp-cart'));
 const initial=JSON.stringify([{id:'bac-3',size:'3 mL',qty:2}]);
 localStorage.setItem('pp-cart',initial);
 await act(async()=>render('bpc-157','10mg'));
 assert.equal(amount(),'—');
 assert.equal(confirm().disabled,true);
 assert.match(query('img').src,/bpc-157-1.webp/);
 await act(async()=>resolve());
 const convert=usd=>convertUsdCents(Math.round(usd*100))/100;
 const schedule=require('../nextzy-app/lib/supply-pack-schedule.json');
 const scheduledDefaults=[];
 let singles=0,regular=0,scheduled=0;
 for(const product of products){
  await act(async()=>render(product.id));
  const linkedIds=formats[product.group].filter(row=>row.productId===product.id).map(row=>formatId(product.group,row.name));
  const linked=schedule.filter(row=>linkedIds.includes(row.id));
  const expected=Math.min(...product.variants.map(v=>convertUsdCents(Math.round(v.priceUSD*100))),...linked.map(row=>row.cadCents));
  const offer=startingOffer(product,'CAD',convert);
  assert.equal(offer.cents,expected,product.id+' starting CAD');
  const schema=()=>JSON.parse(query('.pure-viewer script[type="application/ld+json"]').textContent);
  const published=schema();
  const entries=published.hasVariant??[published];
  assert.equal(entries.length,product.variants.length);
  for(const [i,variant] of product.variants.entries()){
   const direct='https://getpurelabs.com/product/'+product.id;
   const destination=entries.length>1||offer.scheduled?direct+'?size='+encodeURIComponent(variant.size):direct;
   assert.equal(entries[i].url,destination,product.id+' product destination');
   assert.equal(entries[i].offers.url,destination,product.id+' offer destination');
  }
  assert.equal(startingOffer(product,'USD',value=>value).cents,
   Math.min(...product.variants.map(v=>Math.round(v.priceUSD*100)),...linked.map(row=>row.usdCents)),product.id+' starting USD');
  assert.equal(amount(),cad.format(expected/100),product.id+' starting price');
  if(offer.scheduled){
   scheduledDefaults.push(product.id);
   assert.equal(linked.find(row=>row.id===offer.id&&row.size===offer.size).cadCents,expected);
   assert.equal(query('[role=img]').getAttribute('aria-label'),product.name+' '+offer.label);
   assert(offer.from);
   if(product.id==='alcohol-prep-pads'){
    assert.equal(query('[role=img] small').textContent,'20 Count');
    assert.equal(query('[aria-live=polite] span').textContent,'$0.15 per pad');
   }
   // A linked original size takes precedence over the lower default pack.
   await act(async()=>render(product.id,product.variants[0].size));
   assert.equal(amount(),cad.format(convert(product.variants[0].priceUSD)));
   assert.deepEqual(schema(),published,'A linked size must not change the advertised URLs');
  }
  for(const [index,variant] of product.variants.entries()){
   const button=find('Size',variant.sizeLabel??variant.size);
   if(button)await click(button);
   const one=find('Pack quantities',product.id==='insulin-syringes'?'10 count':'1');
   if(one)await click(one);
   const price=convertUsdCents(Math.round(variant.priceUSD*100));
   assert.equal(amount(),cad.format(price/100),product.id+' '+variant.size);
   const image=product.variants.length>1?'/assets/pure-variants/'+product.id+'-'+index+'.webp':product.image;
   assert.equal(query('img').getAttribute('src'),image);
   if(product.id==='alcohol-prep-pads')assert.equal(query('[aria-live=polite] span').textContent,'$0.08 per pad');
   assert(!confirm().disabled);
   singles++;
   for(const pack of catalogPacks.filter(pack=>pack.id===product.id&&pack.size===variant.size)){
    await click(find('Pack quantities',product.id==='insulin-syringes'?pack.label:String(pack.qty)));
    assert.equal(amount(),cad.format(price*pack.qty/100),pack.label);
    regular++;
   }
  }
  for(const row of formats[product.group].filter(r=>r.productId===product.id)){
   const id=formatId(product.group,row.name);
   for(const label of row.variants){
    if(!formatSelection(id,label))continue;
    const [size,pack]=label.split(' / ');
    await click(find('Size',size));
    if(pack)await click(find('Pack quantities',String(parseInt(pack,10))));
    const exact=linked.find(entry=>entry.id===id&&entry.size===label);
    assert.equal(amount(),cad.format(exact.cadCents/100));
    await changeCurrency('USD');
    assert.equal(amount(),cad.format(exact.usdCents/100));
    await changeCurrency('CAD');
    assert.equal(amount(),cad.format(exact.cadCents/100));
    scheduled++;
   }
  }
  assert.equal(localStorage.getItem('pp-cart'),initial,product.id);
 }
 assert.deepEqual([singles,regular,scheduled],[92,160,53]);
 assert.deepEqual(scheduledDefaults.sort(),['5-amino-1mq','alcohol-prep-pads','melanotan-1','oxytocin','pinealon']);
 assert.equal(openCount,0);

 await act(async()=>render('bac-3'));
 await click(find('Size','10 mL'));
 assert.equal(window.location.pathname,'/product/bac-10');
 assert.equal(localStorage.getItem('pp-cart'),initial);
 await click(confirm());
 assert.deepEqual(cart().map(x=>[x.id,x.size,x.qty]),[['bac-3','3 mL',2],['bac-10','10 mL',1]]);
 await act(async()=>render('bpc-157'));
 await click(find('Size','10mg'));
 await click(find('Pack quantities','3'));
 await click(confirm());
 await click(find('Size','20mg'));
 await click(find('Pack quantities','5'));
 await click(confirm());
 assert.deepEqual(cart().slice(2).map(x=>[x.id,x.size,x.qty]),[['bpc-157','10mg',3],['format-products-BPC-157','20mg / 5 Vials',1]]);
 assert.equal(openCount,3);
 const full=JSON.stringify([{id:'bpc-157',size:'10mg',qty:99}]);
 localStorage.setItem('pp-cart',full);
 await click(find('Size','10mg'));
 await click(find('Pack quantities','3'));
 await click(confirm());
 assert.match(query('[role=alert]').textContent,/limit/);
 assert.equal(localStorage.getItem('pp-cart'),full);
 assert.equal(openCount,3);
});
