'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');

test('authoritative build emits all crawl exclusions; checkout build no longer edits robots',()=>{
 const writer=read('operations-build.cjs').split('\n').find(line=>line.startsWith("fs.writeFileSync(path.join(out,'robots.txt'),"));
 assert(writer);
 let robots;
 Function('fs','path','out','base',writer)({writeFileSync(file,body){assert.equal(file,'/fixture/robots.txt');robots=body;}},path,'/fixture','https://getpurelabs.com');
 assert.equal(robots,read('public-build/robots.txt'));
 assert.doesNotMatch(read('direct-checkout-build.cjs'),/robots\.txt/);
 assert.deepEqual(robots.match(/^User-agent:.*$/gm),['User-agent: *']);
 const disallowed=robots.match(/^Disallow:.*$/gm);
 assert.equal(disallowed.length,14);
 for(const route of ['/admin-','/account','/my-account','/track-order','/cart$','/api/','/checkout','/pay.html','/invoice','/bulk-checkout','/monthly-checkout','/monthly-orders','/bulk-orders/checkout','/subscribe-and-save/checkout']){
  assert(disallowed.includes('Disallow: '+route),route);
 }
 for(const route of ['/privacy-policy','/shop','/coas','/delivery','/llms.txt','/research-documentation','/downloads/research/supplier-verification-rubric.pdf']){
  for(const policy of disallowed){
   const rule=policy.slice('Disallow: '.length);
   assert.equal(rule.endsWith('$')?route===rule.slice(0,-1):route.startsWith(rule),false,route);
  }
 }
 assert.equal((robots.match(/^Sitemap: https:\/\/getpurelabs\.com\/sitemap\.xml$/gm)||[]).length,1);
});
