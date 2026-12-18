'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {cohort,routesFor,attachOfferNavigation,attachLotLookup,verifiedArtwork,publishArtwork}=require('../scripts/shared-product-rollout.cjs');
const ids=['bpc-157',...Array.from({length:19},(_,i)=>'item-'+i)];
test('stable nested pilots, default includes BPC and zero rolls back',()=>{
 const first=cohort(ids,10), half=cohort(ids,50), all=cohort(ids,100);
 assert.equal(first.size,2); assert(first.has('bpc-157'));
 assert.deepEqual(first,cohort([...ids].reverse(),10));
 assert.equal(half.size,10); assert.equal(all.size,20); assert.deepEqual(cohort(ids),all);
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

test('single and multiple approved offers use exact WebP artwork, never merchant image fallbacks',()=>{
 const webp=Buffer.from('RIFF1234WEBP');
 const singles={id:'pt-141',image:'/assets/yeezy-products/pt-141.webp',variants:[{size:'10mg'}]};
 assert.equal(verifiedArtwork(singles,()=>webp).get('10mg'),'https://getpurelabs.com/assets/yeezy-products/pt-141.webp');
 assert.throws(()=>verifiedArtwork(singles,()=>Buffer.from('RIFF1234PNG!')),/Artwork is not WebP/);
 const multiple={id:'bpc-157',variants:[{size:'5mg'},{size:'10mg'}]};
 const expected=verifiedArtwork(multiple,()=>webp);
 assert.equal(expected.get('10mg'),'https://getpurelabs.com/assets/pure-variants/bpc-157-1.webp');
 const {JSDOM}=require('jsdom');
 for(const [product,map,wanted] of [
  [{ '@type':'Product',size:'10mg',image:'/merchant.png' },verifiedArtwork(singles,()=>webp),'10mg'],
  [{ '@type':'ProductGroup',hasVariant:[{size:'5mg',image:'/old.svg'},{size:'10mg',image:'/merchant.png'}] },expected,'10mg']
 ]){
  const {window}=new JSDOM('<meta property="og:image"><meta name="twitter:image"><script type="application/ld+json">'+JSON.stringify(product)+'</script><main data-detail-product><h1>Product</h1><select id="detail-size"><option selected>'+wanted+'</option></select></main>');
  try{
   const doc=window.document;
   publishArtwork(doc,'/product/example',map);
   const result=JSON.parse(doc.querySelector('script').textContent);
   assert.equal(result.image,map.get(wanted));
   assert.equal(doc.querySelector('meta[property="og:image"]').content,map.get(wanted));
   for(const row of result.hasVariant||[result])assert.equal(row.image,map.get(row.size));
   assert.throws(()=>publishArtwork(doc,'/product/example',new Map([...map,['invalid-size','x']])),/Incomplete structured offers/);
  }finally{window.close();}
 }
});

test('pinned mirror contains every USD size, viewer and lot path before catchalls',()=>{
 const {assertMirror,viewerHeader,directHeader,lotRewrite}=require('../scripts/shared-product-rollout.cjs');
 const pass={source:'/product/example',destination:'/__pure_design/pages/product/example/index.html'};
 const ca={source:'/ca/product/example',destination:'/__pure_design/pages/ca/product/example/index.html'};
 const view={source:'/product/example/view',destination:'/__pure_viewer/example.html'};
 const wildcard={source:'/product/:slug',destination:'/product/:slug.html'};
 const config={rewrites:[lotRewrite,pass,view,wildcard,ca],headers:[viewerHeader,directHeader]};
 assert.equal(assertMirror(config).size,1);
 assert.throws(()=>assertMirror({...config,rewrites:[wildcard,pass,view,ca,lotRewrite]}),/shadowed/);
 assert.throws(()=>assertMirror({...config,headers:[viewerHeader]}),/noindex header/);
 assert.throws(()=>assertMirror({...config,rewrites:[pass,view,wildcard,ca]}),/Exact lot path/);
});
