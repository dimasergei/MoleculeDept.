'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {readProductPath,productPath,closeViewerPath,viewerOfferPath}=require('../nextzy-app/lib/product-location.ts');
const origin='https://getpurelabs.com';
test('explicit viewer hydrates without closing, standard and unknown paths remain distinct',()=>{
 assert.deepEqual(readProductPath('/product/bpc-157/view'),{slug:'bpc-157',viewer:true});
 assert.deepEqual(readProductPath('/product/bpc-157'),{slug:'bpc-157',viewer:false});
 assert.equal(readProductPath('/product/bpc-157/view/invalid'),null);
 assert.equal(readProductPath('/product/%2F'),null);
});
test('exact offer navigation keeps its current viewer route and preserves tracking',()=>{
 const href=origin+'/product/bac-3/view?size=3mL&utm_source=test';
 const next=viewerOfferPath(href,'bac-10','10mL');
 assert.equal(next,'/product/bac-10/view?size=10mL&utm_source=test');
 assert.equal(closeViewerPath(origin+next),'/product/bac-10?size=10mL&utm_source=test');
 assert.equal(closeViewerPath(origin+'/product/bac-10'),null);
 assert.equal(viewerOfferPath(origin+'/product/bac-10','bac-10','10mL'),'/product/bac-10?size=10mL');
 assert.equal(viewerOfferPath(origin+'/','bac-10','10mL'),null);
 assert.equal(productPath('bpc-tb-500','10mg/10mg'),'/product/bpc-tb-500?size=10mg%2F10mg');
});
