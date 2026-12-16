'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'..','locale.js'),'utf8');

test('React handles price rendering while country, language and currency events remain available',async t=>{
 const dom=new JSDOM('<html data-pure-locale="react"><body><main></main></body></html>',{
  url:'https://getpurelabs.com/',runScripts:'outside-only'
 });
 const w=dom.window;
 t.after(()=>w.close());
 let observers=0;
 w.MutationObserver=class extends w.MutationObserver{constructor(fn){super(fn);observers++;}};
 w.PureDisplayPricing=require('../display-pricing.js');
 w.fetch=async()=>({ok:true,json:async()=>({
  version:'display-locale-v1',base:'USD',country:'CA',supported_currencies:['USD','CAD'],
  welcome:{version:1,minimum_age:21}
 })});
 w.eval(source);
 const a=w.AltaLocale;
 await a.countryReady;
 await a.ready;
 assert.equal(a.country,'CA');
 assert.equal(a.welcome.required,false);
 assert.equal(a.effectiveCurrency,'CAD');
 assert.equal(w.document.documentElement.dataset.displayCurrency,'CAD');
 const changes=[];
 const off=a.onChange(event=>changes.push(event.effectiveCurrency));
 await a.setCurrency('USD');
 assert.equal(changes.at(-1),'USD');
 assert.equal(a.convertUsdCents(574),574);
 a.setLanguage('fr');
 assert.equal(w.document.documentElement.lang,'fr');
 assert.equal(w.document.documentElement.dataset.displayCurrency,'USD');
 assert.equal(observers,0);
 off();
});
