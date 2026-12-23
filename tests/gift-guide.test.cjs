'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const {generate,families}=require('../scripts/collection/gifts.cjs');
const nav=require('../nextzy-app/lib/public-navigation.json');
const menus=require('../nextzy-app/lib/public-navigation-submenus.json');
const files=name=>fs.readFileSync(require.resolve('../scripts/'+name),'utf8');

test('Both gift links target the independent guide, and all product families participate',()=>{
 const hero=new JSDOM('<div id="series">'+files('series/frame.html')+'</div>');
 const root=hero.window.document.querySelector('#series');
 require('../scripts/series/render.cjs').render(root);
 assert.equal(root.querySelector('.hero .actions a').getAttribute('href'),'/gifts');
 assert.deepEqual(menus.Shop.flatMap(group=>group.links).filter(([name])=>name==='Shop gifts'),[['Shop gifts','/gifts']]);
 assert.deepEqual(Object.keys(families).sort(),nav.filter(([,url])=>url.startsWith('/series/')&&url!=='/series/shop').map(([name])=>name).sort());
 assert(families['GLP-1'].includes('semaglutide'));
 hero.window.close();
});

test('Gift shortcuts, pack links, price boundaries and motion fallback preserve the catalog identity',()=>{
 const {window:w}=new JSDOM('<html><head><link rel="canonical"><script type="application/ld+json"></script></head><body><main id="main"></main></body></html>',{url:'https://getpurelabs.com/gifts',runScripts:'outside-only',pretendToBeVisual:true});
 try{
  const cards=new Map(Object.values(families).flat().map((id,i)=>[id,{name:id,id,url:'/product/'+id,pic:'<span class="pure-catalog-photo"></span>',
   choices:[{label:'A',size:'A / 1',usd:['$49.99','$50','$100','$100.01'][i%4],cad:'$70'},{label:'B',size:'B + B / 2',usd:'$149',cad:'$203'}]}]));
  const page=generate(w.document,{cards},nav.filter(([,url])=>url.startsWith('/series/')),'');
  const q=s=>w.document.querySelector(s),all=s=>[...w.document.querySelectorAll(s)];
  assert(page.includes('https://getpurelabs.com/gifts'));
  assert.equal(all('h1').length,1);
  const css=files('collection/gifts.css');
  assert.doesNotMatch(css,/\.gg-photo[^{]*\{[^}]*mix-blend-mode:\s*multiply/);
  assert(q('#by-price').hidden&&!q('#gift-budget').children.length,'The price rail needs its controls');
  w.matchMedia=()=>({matches:true});w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLElement.prototype.scrollBy=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
  w.AltaLocale={effectiveCurrency:'USD',onChange:fn=>w.convert=fn};
  w.eval(files('collection/gifts.js'));
  assert(!q('#by-price').hidden);
  const prices=all('#gift-budget article').map(el=>Number(el.querySelector('.gg-price').dataset.usd.slice(1)));
  assert.deepEqual(prices,[...prices].sort((a,b)=>a-b));
  for(const [family,ids] of Object.entries(families)){
   for(const id of ids){
    const mask=['Peptides','GLP-1','BluCu','Stack'].includes(family)?'vial':family==='Accessories'?id:undefined;
    const copies=all('[data-product="'+id+'"] .gg-photo');
    assert.equal(copies.length,2,id);
    for(const copy of copies)assert.equal(copy.dataset.cut,mask,id);
    if(mask)assert(css.includes('[data-cut="'+mask+'"]'),id);
   }
  }
  assert.equal(all('#gift-rail article:not([hidden])').length,Object.keys(families).length);
  for(const link of all('[data-choose]').slice(1)){
   link.click();
   const shown=all('#gift-rail article:not([hidden])');
   assert.deepEqual(shown.map(el=>el.dataset.product),families[link.dataset.choose]);
   assert.equal(q('.gg-visit').href,link.href);
   for(const tile of shown){
    tile.querySelector('button').click();
    assert(q('#gg-dialog').open&&q('.gg-object input').hidden);
    const select=q('#gg-dialog select');select.selectedIndex=1;select.dispatchEvent(new w.Event('change'));
    const target=new URL(q('.gg-options a').href);
    assert.equal(target.pathname,'/product/'+tile.dataset.product);
    assert.equal(target.searchParams.get('size'),'B + B / 2');
    assert.equal(target.hash,'#configure');
    q('.gg-close').click();
   }
  }
  const bands=all('.gg-bands button');
  bands.forEach((b,i)=>{
   b.click();
   const found=new Set(all('#gift-budget article:not([hidden]) .gg-price').map(el=>el.textContent));
   assert.deepEqual([...found],[['$49.99'],['$50','$100'],['$100.01']][i]);
  });
  w.AltaLocale.effectiveCurrency='CAD';w.convert();bands[1].click();
  assert.equal(all('#gift-budget article:not([hidden])').length,cards.size);
  assert(all('.gg-price').every(el=>el.textContent==='$70'));
 }finally{w.close()}
});
