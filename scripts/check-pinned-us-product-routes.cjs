'use strict';
const config=require('../vercel.json');
const {assertMirror}=require('./shared-product-rollout.cjs');
const plan=assertMirror(config);
const {standardSupplyIds}=require('../nextzy-app/lib/supply-detail.ts');
const wildcard=config.rewrites.findIndex(row=>row.source==='/product/:slug');
for(const id of standardSupplyIds){
 const source='/product/'+id+'/view';
 const at=config.rewrites.findIndex(row=>row.source===source);
 if(plan.has(id)||at<0||at>=wildcard||config.rewrites[at].destination!==source+'.html'||config.rewrites.some(row=>row.source==='/ca/product/'+id))
  throw Error('Invalid US-only supply document or viewer route: '+id);
}
console.log('Verified pinned USD size and viewer routing for '+plan.size+' products.');
