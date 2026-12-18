'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {cohort,routesFor,attachOfferNavigation,attachLotLookup}=require('../scripts/shared-product-rollout.cjs');
const ids=['bpc-157',...Array.from({length:19},(_,i)=>'item-'+i)];
test('stable nested pilots, default includes BPC and zero rolls back',()=>{
 const first=cohort(ids), half=cohort(ids,50), all=cohort(ids,100);
 assert.equal(first.size,2); assert(first.has('bpc-157'));
 assert.deepEqual(first,cohort([...ids].reverse(),10));
 assert.equal(half.size,10); assert.equal(all.size,20);
 assert([...first].every(x=>half.has(x))); assert([...half].every(x=>all.has(x)));
 assert.equal(cohort(ids,0).size,0); assert.throws(()=>cohort(ids,12),/must be/);
});
test('US canonical and query rules are retained; viewer is separate; CA untouched',()=>{
 const primary={source:'/product/bpc-157',destination:'/__pure_design/pages/product/bpc-157/index.html'};
 const variant={source:primary.source,has:[{type:'query',key:'size',value:'10mg'}],destination:'/__pure_design/variants/product/bpc-157/1.html'};
 const canada={source:'/ca/product/bpc-157',destination:'/__pure_design/pages/ca/product/bpc-157/index.html'};
 const plan=routesFor(ids,[variant,primary,canada],10);
 assert.equal(plan.size,1);
 assert.deepEqual(plan.get('bpc-157'),{route:primary.source,primary,variants:[variant],viewer:{source:primary.source+'/view',destination:'/__pure_viewer/bpc-157.html'}});
 assert.equal(routesFor(ids,[variant,primary,canada],0).size,0);
});
test('document shell uses native size radios and explicit viewer, rejects a blocking dialog',()=>{
 const {JSDOM}=require('jsdom');
 const {window}=new JSDOM('<main><section data-detail-product><h1>Product</h1><fieldset class="pure-size-options"><input type="radio" value="5mg" data-size-choice checked><input type="radio" value="10mg" data-size-choice></fieldset><section id="panel-documents"></section></section></main><dialog id="ap-age-dialog"><button data-action="age-confirm">Confirm</button></dialog>');
 try{
  const doc=window.document;
  attachOfferNavigation(doc,'/product/bpc-157',{source:'/product/bpc-157/view'});
  attachLotLookup(doc,'/product/bpc-157');
  assert.equal(doc.querySelector('#panel-documents #lot-lookup form').getAttribute('action'),'/coas');
  assert.equal(doc.querySelector('#lot-lookup [name="product"]').value,'bpc-157');
  assert.equal(doc.querySelector('#lot-lookup [name="lot"]').maxLength,120);
  assert(doc.querySelector('[data-product-template="shared-us"] h1'));
  assert.equal(doc.querySelector('a.plain-viewer-link').getAttribute('href'),'/product/bpc-157/view');
  assert.equal(doc.querySelector('noscript a[aria-current="page"]').getAttribute('href'),'/product/bpc-157?size=5mg');
  assert.match(doc.querySelector('noscript').outerHTML,/<a href="\/product\/bpc-157\?size=5mg" aria-current="page">/);
  assert.equal(doc.querySelectorAll('fieldset input').length,2);
  doc.querySelector('main').insertAdjacentHTML('beforeend','<section aria-modal="true"></section>');
  assert.throws(()=>attachOfferNavigation(doc,'/product/bpc-157',{source:'/product/bpc-157/view'}),/Invalid document/);
 }finally{window.close();}
});
