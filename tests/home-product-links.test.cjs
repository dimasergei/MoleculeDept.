'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {verifyFeatureLinks}=require('../scripts/publish-home.cjs');
const items=[['bpc-157','10mg'],['tb-500','10mg'],['ghk-cu','50mg']];
const url=([id,size])=>'/product/'+id+'?size='+size;

test('all three startup scenes match their actual featured product and exact size',()=>{
 const markup='<div class="pure-hero"><a class="pure-vial-link" href="'+url(items[0])+'"></a>'+
  items.map(([id,size],i)=>'<span class="pure-scene" data-item="'+id+'" data-size="'+size+'" data-label="'+id+'" data-active="'+(i===0)+'"></span>').join('')+
  '<div class="pure-slides">'+items.map((_,i)=>'<button aria-pressed="'+(i===0)+'"></button>').join('')+'</div></div>'+
  '<section class="pure-featured">'+items.map(item=>'<a href="'+url(item)+'" data-item="'+item[0]+'" data-size="'+item[1]+'"></a>').join('')+'</section>'+
  '<section id="catalog"><a href="/product/bpc-157">BPC</a></section>';
 const {window}=new JSDOM(markup);
 try{
  const doc=window.document;
  verifyFeatureLinks(doc);
  doc.querySelector('.pure-featured a:last-child').href='/product/ghk-cu?size=100mg';
  assert.throws(()=>verifyFeatureLinks(doc));
 }finally{window.close();}
});

test('published controller does not intercept standard product anchors',()=>{
 const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
 const home=read('scripts/home/start.js');
 const series=read('scripts/series/client.js');
 assert.doesNotMatch(home,/showProduct|pureProductOverlay|pure-featured button/);
 assert.match(home,/option-format-/);
 assert.match(home,/hero\?\.setAttribute\('href'/);
 assert.doesNotMatch(series,/native\.click\(/);
 assert.match(home,/await allowed;\s+const bag=await import/);
});

test('clicking the two alternate scenes updates the hero link without intercepting it',()=>{
 const js=fs.readFileSync(path.join(__dirname,'..','scripts/home/start.js'),'utf8');
 const rows=items.map(([item,size],i)=>'<span class="pure-scene" data-item="'+item+'" data-size="'+size+'" data-label="'+item+'" data-active="'+(i===0)+'"></span>');
 const {window}=new JSDOM('<div class="pure-page"><div class="pure-header"><button aria-label="Open checkout"><svg></svg></button></div><div class="pure-dock"><button aria-label="Cart"></button></div><div class="pure-hero"><a class="pure-vial-link" href="'+url(items[0])+'"></a><span aria-live="polite"></span>'+rows.join('')+'<div class="pure-slides"><button></button><button></button><button></button></div></div><section id="catalog"><div class="pure-catalog-controls"><button></button></div><a href="/product/bpc-157">BPC</a></section></div>',{url:'https://www.moleculedept.com/',runScripts:'outside-only'});
 try{
  window.AltaLocale={country:'CA',countryReady:Promise.resolve(),ready:new Promise(()=>{})};
  window.eval(js);
  const doc=window.document,hero=doc.querySelector('.pure-vial-link');
  for(const i of [1,2]) {
   doc.querySelectorAll('.pure-slides button')[i].click();
   assert.equal(hero.getAttribute('href'),url(items[i]));
   assert.equal(doc.querySelectorAll('.pure-scene')[i].dataset.active,'true');
  }
  for(const link of [hero,doc.querySelector('#catalog a')]) {
   // Cancel at the window after the controller had an opportunity to act,
   // avoiding a synthetic navigation in jsdom without masking interception.
   window.addEventListener('click',event=>{
    assert.equal(event.defaultPrevented,false);
    event.preventDefault();
   },{once:true});
   link.dispatchEvent(new window.MouseEvent('click',{button:0,bubbles:true,cancelable:true}));
  }
 }finally{window.close();}
});
