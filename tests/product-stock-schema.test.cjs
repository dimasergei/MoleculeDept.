'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {productMarkup}=require('../nextzy-app/lib/product-markup.ts');
const pack={id:'fixture-vial',code:'FIX',image:'/assets/example.webp',name:'Fixture',description:'Fixture description'};

test('only priced, active viewer variants publish an InStock offer',()=>{
 const product={...pack,variants:[{size:'5mg',priceUSD:30},{size:'10mg',priceUSD:45},{size:'scheduled',priceUSD:0}]};
 for(const [currency,factor] of [['USD',1],['CAD',1.3]]){
   const variants=JSON.parse(productMarkup(product,currency,p=>p*factor)).hasVariant;
   assert.deepEqual(variants.slice(0,2).map(v=>[v.offers.priceCurrency,v.offers.availability]),Array(2).fill([currency,'https://schema.org/InStock']));
   assert.equal(variants[0].offers.price,(30*factor).toFixed(2));
   assert.equal(variants[2].offers,undefined);
 }
 const invalid=JSON.parse(productMarkup({...pack,variants:[{size:'5mg',priceUSD:30}]},'unavailable',p=>p));
 assert.equal(invalid.offers,undefined);
});
