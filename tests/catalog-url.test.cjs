'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {canonicalRoutes,linkCatalog}=require('../scripts/catalog-url.cjs');
const config=require('../vercel.json');
const target='/research-documentation/reading-a-coa';

test('The public catalog uses a dedicated document and one-hop aliases',()=>{
 const copy=structuredClone(config);
 copy.rewrites.unshift({source:'/shop',destination:'/index.html'});
 copy.redirects.unshift({source:'/shop',destination:'/',statusCode:301});
 const expected=['/shop/supplies','/shop/research-peptides','/shop/blends','/shop/browse','/','/cart','/checkout'];
 for(const current of [config,canonicalRoutes(copy)]){
  assert.deepEqual(current.rewrites.filter(r=>r.source==='/shop'),[{source:'/shop',destination:'/__pure_design/pages/shop/index.html'}]);
  assert(!current.redirects.some(r=>r.source==='/shop'));
  for(const source of ['/shop/','/shop.html']){
   assert.deepEqual(current.redirects.filter(r=>r.source===source),[{source,destination:'/shop',statusCode:301}]);
   assert(!current.rewrites.some(r=>r.source===source));
  }
  for(const route of expected)assert(current.rewrites.some(r=>r.source===route),route);
 }
 const prior=structuredClone(copy);assert.deepEqual(canonicalRoutes(copy),prior);
});
test('English COA aliases do not intercept the French article or unrelated URLs',()=>{
 for(const source of ['/guides/reading-coa','/guides/reading-coa/','/guides/reading-coa.html','/learn/reading-a-coa'])
  assert.deepEqual(config.redirects.filter(r=>r.source===source),[{source,destination:target,statusCode:301}]);
 for(const url of ['/fr/guides/reading-coa','/shop','/shop/browse','/shop?currency=CAD','/#catalog','https://example.com/guides/reading-coa'])
  assert.equal(linkCatalog('<a href="'+url+'">Go</a>'),'<a href="'+url+'">Go</a>');
});
test('COA links preserve anchors and query strings, but not obsolete hreflang',()=>{
 const sample='<a href="/guides/reading-coa#report">Guide</a><a href="https://getpurelabs.com/learn/reading-a-coa?src=nav">Guide</a>';
 const expected='<a href="'+target+'#report">Guide</a><a href="'+target+'?src=nav">Guide</a>';
 assert.equal(linkCatalog(sample),expected);
 assert.equal(linkCatalog(expected),expected);
 assert.equal(linkCatalog('<link rel="alternate" hreflang="en" href="https://getpurelabs.com/guides/reading-coa">'),'');
});
