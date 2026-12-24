'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const map=require('../config/format-public-slugs.json');
const root=require('../config/legacy-routes.json'),native=require('../redesign/native-vercel.json');
const blocked=['format-products-b12-cobalamin','format-products-cjc-1295-ipamorelin-no-dac'];

test('each verified format URL has exactly one direct permanent destination before generic routes',()=>{
 assert.equal(Object.keys(map).length,51);
 assert.equal(new Set(Object.values(map)).size,51);
 for(const config of [root,native]){
  const generic=config.redirects.findIndex(r=>r.source==='/product/:slug/');
  assert.ok(generic>=0);
  assert.deepEqual(config.rewrites.find(r=>r.source==='/product/:slug'),{
   source:'/product/:slug',destination:'/product/:slug.html'
  });
  for(const [old,next] of Object.entries(map)){
   assert.match(old,/^format-(products|nasal-sprays|capsules|pens|creams|supplies)-[a-z0-9-]+$/);
   assert.match(next,/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
   assert(!Object.hasOwn(map,next));
   for(const suffix of ['','/','.html']){
    const source='/product/'+old+suffix;
    assert.deepEqual(config.redirects.filter(r=>r.source===source),[{source,destination:'/product/'+next,statusCode:301}]);
    assert(config.redirects.findIndex(r=>r.source===source)<generic);
   }
   assert(!config.redirects.some(r=>r.source==='/product/'+next));
  }
  for(const old of blocked){
   assert(!Object.hasOwn(map,old));
   assert(!config.redirects.some(r=>r.source==='/product/'+old));
  }
 }
});
