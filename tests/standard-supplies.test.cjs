'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {standardSupplyIds,isStandardSupply,expectedSupplyCount}=require('../nextzy-app/lib/supply-detail.ts');
test('only eight accessory pages get the US-only detail; existing CA solution slugs excluded',()=>{
 assert.equal(new Set(standardSupplyIds).size,8);
 for(const id of standardSupplyIds)assert(isStandardSupply(id));
 for(const id of ['bac-3','bac-10','retatrutide','format-supplies'])assert(!isStandardSupply(id));
});
test('quantity calculation preserves existing per-line and bag limits',()=>{
 assert.equal(expectedSupplyCount(1,0,undefined),1);assert.equal(expectedSupplyCount(2,60,97),99);
 for(const args of [[0,0,undefined],[101,0,undefined],[1.5,0,undefined],[1,60,undefined],[2,1,99]])
  assert.throws(()=>expectedSupplyCount(...args),/quantity|limit/i);
});
