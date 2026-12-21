'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {partner}=require('../config/conversion.json');
const {affiliateMinimum}=require('../lib/order-thresholds');
const {generate}=require('../scripts/collection/partner.cjs');
const html=generate(`<head><link rel="canonical" href="/"><link rel="preload" as="image"><script type="application/ld+json">{}</script></head>
<body><div id="series"><a class="brand" href="#top"></a><main id="main"><h1>Old home</h1></main>
<footer><a href="#catalog">Shop</a></footer></div></body>`,'<script defer src="/partner.js"></script>');
const client=fs.readFileSync(require.resolve('../scripts/collection/partner.js'),'utf8');
const setup=t=>{
 const dom=new JSDOM(html,{url:'https://getpurelabs.com/partner-program',runScripts:'outside-only',pretendToBeVisual:true});
 t.after(()=>dom.window.close());
 return dom.window;
};

test('Partner Program replaces the home content while retaining shell and live enrollment paths',t=>{
 const doc=setup(t).document;
 assert.equal(doc.querySelector('link[rel=canonical]').href,'https://getpurelabs.com/partner-program');
 assert.equal(doc.title,'Pure Partner Program');
 assert.equal(doc.querySelector('.brand').pathname,'/');
 assert.equal(doc.querySelector('footer a').getAttribute('href'),'/#catalog');
 assert.equal(doc.querySelectorAll('h1').length,1);
 assert.equal(doc.querySelector('script[type="application/ld+json"],link[rel=preload]'),null);
 assert.ok(doc.querySelector('head script[defer][src="/partner.js"]'));
 assert.equal(doc.querySelector('.pp-intro .pp-button').pathname,'/account/partner');
 assert.equal(doc.querySelector('.pp-nav .pp-button').pathname,'/account/partner');
 assert.equal(doc.querySelector('.pp-faq a').pathname,'/partner-terms');
 assert.equal(doc.querySelector('.pp-faq details').open,false);
 doc.querySelector('summary').click();
 assert.equal(doc.querySelector('.pp-faq details').open,true);
 const copy=doc.querySelector('#main').textContent;
 for(const bps of [partner.first_order_bps,partner.repeat_order_bps,partner.customer_discount_bps])assert.ok(copy.includes(bps/100+'%'));
 assert.ok(copy.includes(partner.cookie_days+' days'));
 assert.deepEqual(Array.from(doc.querySelectorAll('.pure-price'),el=>Number(el.dataset.usdCents)),[affiliateMinimum,partner.minimum_payout_cents]);
 assert.equal(doc.querySelector('.pp-demo').hidden,true);
});

test('Commission estimate uses configured first and repeat rates even without WebGL',t=>{
 const w=setup(t),doc=w.document;
 w.eval(client);
 assert.equal(doc.querySelector('.pp-demo').hidden,false);
 assert.equal(doc.querySelector('.pp-crystal canvas').hidden,true);
 assert.ok(doc.querySelector('.pp-crystal svg:not([hidden])'));
 const slider=doc.querySelector('#pp-total');
 const show=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:2});
 for(const bps of [partner.first_order_bps,partner.repeat_order_bps]){
  doc.querySelector(`input[type=radio][value="${bps}"]`).click();
  for(const amount of [slider.min,'371',slider.max]){
   slider.value=amount;slider.dispatchEvent(new w.Event('input',{bubbles:true}));
   assert.equal(slider.getAttribute('aria-valuetext'),show.format(Number(amount))+' USD');
   const result=Number(amount)*bps/10000;
   assert.equal(doc.querySelector('output').value,Number.isInteger(result)?show.format(result):'$'+result.toFixed(2));
  }
 }
});

for(const reduced of [false,true])test(`Crystal settles without an idle loop (reduced motion ${reduced})`,t=>{
 const w=setup(t),art=w.document.querySelector('.pp-crystal'),canvas=art.querySelector('canvas');
 Object.defineProperties(art,{clientWidth:{value:420},clientHeight:{value:370}});
 const frames=[],motions=[];
 w.WebGLRenderingContext=class{};
 w.matchMedia=()=>({matches:reduced});
 w.requestAnimationFrame=cb=>frames.push(cb);
 canvas.getContext=()=>new Proxy({
  getProgramParameter:()=>true,
  uniform4f:(_,x,y,t,s)=>motions.push([x,y,t,s])
 },{get:(target,key)=>target[key]||(()=>{})});
 w.eval(client);
 for(let i=0;i<180&&frames.length;i++)frames.shift()(i*17+1);
 assert.equal(frames.length,0);
 assert.equal(motions.length===1,reduced);
 assert.deepEqual(motions.at(-1),[.34,.19,0,1]);
 assert.equal(canvas.hidden,false);
 assert.ok(art.querySelector('svg[hidden]'));
 canvas.dispatchEvent(new w.Event('webglcontextlost'));
 assert.ok(canvas.hidden&&art.querySelector('svg:not([hidden])'));
 canvas.dispatchEvent(new w.Event('webglcontextrestored'));
 frames.shift()(5000);
 assert.equal(canvas.hidden,false);
});
