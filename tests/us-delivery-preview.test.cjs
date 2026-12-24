'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {render,publish,verifyPublished}=require('../scripts/us-delivery-preview.cjs');

test('hub has the owner-confirmed domestic facts, not a new shipping guarantee',()=>{
 const html=render();
 assert.match(html,/U\.S\. orders ship from within the United States/);
 assert.match(html,/No import charges apply to those domestic shipments/);
 assert.match(html,/applicable sales tax or the delivery charges/);
 assert.match(html,/transit begins at that point/i);
 assert.match(html,/<link rel="canonical" href="https:\/\/getpurelabs\.com\/delivery">/);
 assert.doesNotMatch(html,/Waterloo|prepaid|cutoff|PO box|\b\d[–-]\d business days|href="\/product\//i);
 for(const route of ['/shipping-policy','/commercial-terms','/track-order','/refund-policy'])assert(html.includes('href="'+route+'"'));
});

test('publishes only hub, once, into final sitemap',()=>{
 const map=new Map([['/fixture/sitemap.xml','<?xml version="1.0"?><urlset><url><loc>https://getpurelabs.com/delivery/ontario</loc></url></urlset>\n']]);
 const io={readFileSync:file=>map.get(file),writeFileSync:(file,data)=>map.set(file,data)};
 publish('/fixture',io);publish('/fixture',io);
 assert.deepEqual([...map.keys()],['/fixture/sitemap.xml','/fixture/delivery.html']);
 assert.equal((map.get('/fixture/sitemap.xml').match(/<loc>https:\/\/getpurelabs\.com\/delivery<\/loc>/g)||[]).length,1);
 assert.match(map.get('/fixture/sitemap.xml'),/\/delivery\/ontario/);
 verifyPublished('/fixture',{rewrites:[{source:'/delivery',destination:'/delivery.html'}]},io);
 assert.throws(()=>verifyPublished('/fixture',{rewrites:[]},io),/Early release has no native delivery rewrite/);
});

test('both host configs and existing public policy agree with the hub',()=>{
 const root=path.join(__dirname,'..');
 for(const file of ['config/legacy-routes.json','redesign/native-vercel.json']){
  const config=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
  assert.deepEqual(config.rewrites.filter(x=>x.source==='/delivery'),[{source:'/delivery',destination:'/delivery.html'}]);
  assert.deepEqual(config.redirects.filter(x=>x.destination==='/delivery').map(x=>[x.source,x.statusCode]),[['/delivery/',301],['/delivery.html',301]]);
 }
 for(const file of ['shipping-policy.html','redesign/integration/market-publication.cjs']){
  const text=fs.readFileSync(path.join(root,file),'utf8');
  assert.match(text,/No import charges apply to those domestic shipments/);
  assert.match(text,/href="\/delivery"/);
 }
});

test('registers the native delivery route before early graph construction and preserves it through final search',()=>{
 const early=fs.readFileSync(path.join(__dirname,'../redesign/build.cjs'),'utf8');
 assert.match(early,/const protectedPage = route =>[^\n]*delivery/);
 const writer=early.indexOf("require('../scripts/us-delivery-preview.cjs').publish(out)");
 assert(writer>0 && writer<early.indexOf('const sourceSitemap=') && writer<early.indexOf('const routes=new Map'));
 const late=fs.readFileSync(path.join(__dirname,'../scripts/integrate-nextzy-storefront.cjs'),'utf8');
 const check=late.indexOf("require('./us-delivery-preview.cjs').verifyPublished(destination,config)");
 assert(check>0 && check<late.indexOf("require('./publish-search-index.cjs').publish(destination)"));
});

test('twelve address references do not claim service, fees, timing or standalone pages',()=>{
 const html=render();
 assert.equal((html.match(/id="state-[a-z]{2}"/g)||[]).length,12);
 assert.match(html,/id="state-ny">New York<\/th><td>NY<\/td>/);
 assert.match(html,/id="state-tx">Texas<\/th><td>TX<\/td>/);
 assert.match(html,/not a list of places we guarantee to serve/);
 assert.match(html,/calculates shipping charges based on the location/);
 assert.match(html,/The carrier varies by shipment/);
 assert.match(html,/pe\.usps\.com\/text\/pub28\/28apb\.htm/);
 assert.doesNotMatch(html,/href="\/delivery\/[a-z]|[0-9]+[–-][0-9]+ business days|duties prepaid|free shipping/i);
});
