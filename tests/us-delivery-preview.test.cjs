'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {render,publish}=require('../scripts/us-delivery-preview.cjs');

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
});

test('both host configs and existing public policy agree with the hub',()=>{
 const root=path.join(__dirname,'..');
 for(const file of ['vercel.json','redesign/native-vercel.json']){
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
