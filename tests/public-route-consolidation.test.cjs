'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {routes,configure,moveHref}=require('../scripts/public-route-consolidation.cjs');

test('only reviewed exact public paths redirect directly to canonical equivalents',()=>{
 const sources=Object.keys(routes);
 const config={redirects:[{source:'/old-skin',destination:'/skin-research#details',statusCode:301},{source:'/guides/cold-chain/',destination:'/guides/cold-chain',statusCode:301}],rewrites:[
    ...sources.map(source=>({source,destination:source+'.html'})),
    ...['/fr/guides/cold-chain','/local','/locations','/service-directory','/collections/multi-item-research-sets','/account'].map(source=>({source,destination:source+'.html'})),
 ]};
 configure(config);
 for(const from of sources){
  for(const source of [from,from+'/',from+'.html']){
   const result=config.redirects.filter(rule=>rule.source===source);
   assert.deepEqual(result,[{source,destination:routes[from],statusCode:301}]);
  }
  assert(!config.rewrites.some(rule=>rule.source===from));
 }
 assert(config.rewrites.some(rule=>rule.source==='/fr/guides/cold-chain'));
 assert(config.rewrites.some(rule=>rule.source==='/account'));
 assert.equal(config.redirects.find(rule=>rule.source==='/old-skin').destination,'/shop/skin-research#details');
 assert.equal(config.redirects.filter(rule=>rule.source.startsWith('/collections/')).length,6);
});
test('canonical URL cleanup preserves exact variants, fragments, regional/unique destinations and external sites',()=>{
 assert.equal(moveHref('/collections/peptide-blends?size=5mg%2F5mg#label'),'/shop/blends?size=5mg%2F5mg#label');
 assert.equal(moveHref('https://getpurelabs.com/guides/cold-chain.html#source-1'),'https://getpurelabs.com/research-documentation/storage-records-for-research-peptides#source-1');
 for(const url of ['/fr/guides/cold-chain','/locations','/local','/service-directory','/collections/tb500-identity','/buying-in-the-united-states','/collections/unknown','https://other.example/skin-research'])assert.equal(moveHref(url),url);
});
