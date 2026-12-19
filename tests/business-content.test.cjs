'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {JSDOM}=require('jsdom');
const {site}=require('../config/site.ts');
const {organizationSchema}=require('../lib/business-profile.cjs');
const {buildBusinessProfile}=require('../scripts/business-profile-build.cjs');
const {renderHomeHero}=require('../storefront-v2.js');
const catalog=require('../lib/catalog.json');

test('business information is rendered without a router replacement target or invented premises and credentials',t=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-business-'));t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
  fs.writeFileSync(path.join(out,'shipping-policy.html'),'<!doctype html><html><head><title>Shipping</title></head><body class="pure-policy-page"><a href="#ap-main">Skip</a><main id="ap-main">Old policy</main></body></html>');
  buildBusinessProfile(out,site);
  const first=fs.readFileSync(path.join(out,'about.html'),'utf8'),dom=new JSDOM(first);t.after(()=>dom.window.close());
  const d=dom.window.document,main=d.querySelector('main');
  assert.equal(main.id,'pure-about-main');assert.equal(d.querySelector('#ap-main'),null);
  assert.equal(d.querySelectorAll('h1').length,1);
  assert.match(main.textContent,/U\.S\. orders are fulfilled within the United States/);
  assert.ok(d.querySelector('a[href="/local"]'),'Canadian local service remains linked');
  assert.match(main.textContent,/not establish which lot/);
  assert.ok(d.querySelector('a[href="/track-order"]'));assert.ok(d.querySelector('a[href="/corrections-policy"]'));
  assert.equal(d.querySelector('address'),null);
  assert.doesNotMatch(main.textContent,/145 Columbia|191 King|independently certified|medical doctor|in-house lab/i);
  assert.equal(d.querySelector('a[href="#pure-about-main"]').textContent,'Skip');
  buildBusinessProfile(out,site);assert.equal(fs.readFileSync(path.join(out,'about.html'),'utf8'),first);
  const schema=organizationSchema(site);
  assert.equal(schema.telephone,'+16477929074');
  assert.equal(schema.location.address.streetAddress,undefined);assert.equal(schema.aggregateRating,undefined);
  assert.equal(schema.hasMerchantReturnPolicy.applicableCountry,'CA');
  assert.equal(schema.hasMerchantReturnPolicy.merchantReturnLink,'https://getpurelabs.com/refund-policy');
  assert.equal(schema.hasMerchantReturnPolicy.returnPolicyCategory,undefined,'policy exceptions remain in the linked authoritative policy');
  for(const url of schema.sameAs)assert.ok(d.querySelector('a[href="'+url+'"]'),'identity links are visible');
});

test('homepage offers US and Canadian ordering paths while preserving the approved hero and five vials',()=>{
  const dom=new JSDOM(renderHomeHero(catalog,(p,size)=>'/assets/'+p.id+'-'+size+'.svg'));
  try{
    const d=dom.window.document;
    assert.equal(d.querySelectorAll('h1').length,1);assert.equal(d.querySelector('h1').textContent,'CUTTING EDGEPURITY');
    assert.equal(d.querySelectorAll('.nl-vial').length,5);
    const intro=d.querySelector('.pure-home-canada');
    for(const route of ['/product/bpc-157','/product/tb-500','/product/tirzepatide','/shop','/coas','/volume-pricing','/shipping-policy','/buying-in-the-united-states','/buying-in-canada','/research-documentation','/about'])assert.ok(intro.querySelector('a[href="'+route+'"]'),route);
    assert.match(intro.textContent,/carrier services/);assert.doesNotMatch(intro.textContent,/guaranteed|same.day|BOGO|pick[ -]?up|local delivery/i);
  }finally{dom.window.close();}
});
