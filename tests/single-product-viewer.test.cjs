'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {JSDOM}=require('jsdom');
const {render}=require('../scripts/single-product-viewer.cjs');
const origin='https://getpurelabs.com/product/wolverine';
const viewer='<html lang="en-US"><head><meta name="robots" content="noindex,follow"><link rel="canonical" href="'+origin+'"></head><body><main class="pure-viewer"><h1>Wolverine</h1><button>Add to bag</button><button aria-controls="pure-product-information" aria-expanded="false">Product information</button><div id="pure-product-information" hidden></div></main></body></html>';
const details='<html lang="en-US"><head><title>Wolverine | PURE</title><meta name="robots" content="index,follow"><link rel="canonical" href="'+origin+'"><link rel="alternate" hreflang="en-CA" href="https://getpurelabs.com/ca/product/wolverine"></head><body><main><section data-detail-product><h1>Wolverine</h1><p>Verified listing description.</p><form><button>Purchase</button></form><a href="/product/wolverine/view">Open product viewer</a></section><section data-product-reference><h2>Test report</h2><a href="/coas">Reports</a><script>throw Error()</script></section></main></body></html>';
test('canonical response contains one original viewer and an inert payload for its existing information control',()=>{
 const {window}=new JSDOM(render(viewer,details,'wolverine'));
 try{
  const d=window.document,t=d.querySelector('template[data-viewer-information="wolverine"]');
  assert.equal(d.querySelectorAll('.pure-viewer').length,1);
  assert.equal(d.querySelectorAll('h1').length,1);
  assert.equal(d.querySelector('a[href$="/view"]'),null);
  assert.equal(d.querySelector('link[rel=canonical]').href,origin);
  assert.equal(d.querySelector('meta[name=robots]').content,'index,follow');
  assert.ok(d.querySelector('link[hreflang=en-CA]'));
  assert.ok(d.querySelector('#pure-product-information').hidden);
  const els=d.querySelector('#pure-product-information').previousElementSibling;
  assert.equal(els.textContent,'Product information');
  assert.equal(els.previousElementSibling.textContent,'Add to bag');
  assert.match(t.content.textContent,/Verified listing description.*Test report/s);
  assert.equal(t.content.querySelector('a').getAttribute('href'),'/coas');
  assert.equal(t.content.querySelector('script,button,h1,form'),null);
 } finally {window.close();}
});
test('old explicit URL has the same viewer and remains excluded from indexing',()=>{
 const {window}=new JSDOM(render(viewer,details,'wolverine',{alias:true}));
 try{
  assert.equal(window.document.querySelector('meta[name=robots]').content,'noindex,follow');
  assert.ok(window.document.querySelector('template[data-viewer-information=wolverine]'));
 } finally {window.close();}
});
