'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {publishPreview, routes, validateLanes, render} = require('../scripts/us-delivery-preview.cjs');
const lanes = require('../config/us-delivery-lanes.json');

test('delivery preview cannot alter the public production build even when the feature flag is set',()=>{
  for(const VERCEL_ENV of ['production','development',undefined]){
    const config={rewrites:[{source:'/buying-in-the-united-states',destination:'/existing.html'}]};
    assert.deepEqual(publishPreview('/fake',config,{VERCEL_ENV,PURE_DELIVERY_PREVIEW:'1'},{}),[]);
    assert.deepEqual(config,{rewrites:[{source:'/buying-in-the-united-states',destination:'/existing.html'}]});
  }
  assert.deepEqual(publishPreview('/fake',{}, {VERCEL_ENV:'preview'},{}),[]);
});

test('preview renders 13 undiscoverable pages, preserving the Canadian and legacy US routes',()=>{
  validateLanes();
  const config={rewrites:[{source:'/delivery/ontario',destination:'/existing.html'}],redirects:[{source:'/legacy',destination:'/buying-in-the-united-states'}]};
  const writes=new Map();
  const io={mkdirSync(){},writeFileSync(file,data){writes.set(file,data);}};
  const rewrites=publishPreview('/fake',config,{VERCEL_ENV:'preview',PURE_DELIVERY_PREVIEW:'1'},io);
  assert.equal(writes.size,13);
  assert.deepEqual(rewrites.map(x=>x.source),routes);
  for(const r of rewrites){
    const doc=writes.get('/fake'+r.destination);
    assert.match(doc,/<meta name="robots" content="noindex,follow">/);
    assert(doc.includes('https://getpurelabs.com'+r.source+'"'));
    assert.match(doc,/<th scope="col">/);
    assert.match(doc,/href="\/shipping-policy"/);
    assert.doesNotMatch(doc,/href="\/(?:product|checkout)\/|duties are prepaid|UPS or FedEx/i);
  }
  assert.deepEqual(config.rewrites.at(-1),{source:'/delivery/ontario',destination:'/existing.html'});
  assert.deepEqual(config.redirects,[{source:'/legacy',destination:'/buying-in-the-united-states'}]);
});

test('detects disabled lane claims and duplicate routing; Texas has three distinct estimates',()=>{
  const tx=lanes.find(lane=>lane.code==='TX');
  const text=render(tx);
  for(const range of ['5–6','5–7','6–7']) assert(text.includes(range+' business days'));
  assert.equal((text.match(/href="\/delivery\//g)||[]).length,3);
  assert.throws(()=>publishPreview('/fake',{rewrites:[{source:'/delivery'}]}, {VERCEL_ENV:'preview',PURE_DELIVERY_PREVIEW:'1'},{}),/already exists/);
});
