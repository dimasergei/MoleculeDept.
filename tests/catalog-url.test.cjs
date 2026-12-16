'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {canonicalRoutes,linkCatalog}=require('../scripts/catalog-url.cjs');
const config=require('../vercel.json');
test('The generated and checked-in routes use the same one-hop catalogue redirects',()=>{
 const copy=structuredClone(config);
 copy.rewrites.unshift({source:'/shop',destination:'/index.html'});
 copy.redirects=copy.redirects.filter(r=>!['/shop','/shop/','/shop.html'].includes(r.source));
 copy.redirects.find(r=>r.source==='/offers').destination='/shop';
 assert.deepEqual(canonicalRoutes(copy),config);
 assert.deepEqual(canonicalRoutes(copy),config);
 for(const source of ['/shop','/shop/','/shop.html','/catalog','/offers','/offers.html']){
  const rules=config.redirects.filter(r=>r.source===source);
  assert.equal(rules.length,1);
  assert.equal(rules[0].destination,'/');
  assert.ok(rules[0].statusCode===301||rules[0].permanent===true);
  assert(!config.rewrites.some(r=>r.source===source));
 }
 for (const src of ['/shop/supplies','/shop/research-peptides','/shop/blends','/shop/browse','/','/cart','/checkout']) {
  assert(config.rewrites.some(r=>r.source===src));
  assert(!config.redirects.some(r=>r.source===src));
 }
});
test('Direct links point to the existing catalogue without changing subpages or interactive links',()=>{
 const sample='<a href="/shop">Shop</a><a class="cta" href="https://getpurelabs.com/shop">All</a>';
 const links=linkCatalog(sample);
 assert.equal(links, sample.replace('https://getpurelabs.com/shop','/#catalog').replace('/shop','/#catalog'));
 assert.equal(linkCatalog(links),links);
 for(const url of ['/shop/browse','/shop/blends','/shop?currency=CAD','/shop#write-review','/shop/supplies','https://example.com/shop']){
  const markup='<a data-href="/shop" href="'+url+'">Go</a>';
  assert.equal(linkCatalog(markup),markup);
 }
});
test('Only the shop breadcrumb target changes in structured data',()=>{
 const tag='<script type="application/ld+json">{"item":"https://getpurelabs.com/shop","url":"https://getpurelabs.com/shop/blends"}</script>';
 assert.equal(linkCatalog(tag),tag.replace('/shop"','/#catalog"'));
});
