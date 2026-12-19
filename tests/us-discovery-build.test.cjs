'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {addFaq,testingHub,productDocumentation,publicOffers,comparisonSection}=require('../scripts/us-discovery-build.cjs');
test('FAQ text comes only from published questions and visible paragraphs',()=>{
 const d=new JSDOM('<main><section><details><summary>What does it show?</summary><p>A <a href="/coas">sample report</a>.</p></details></section></main>').window.document;
 addFaq(d,'/',d.querySelector('section'));
 const data=JSON.parse(d.querySelector('#pure-visible-faq').textContent);
 assert.equal(data.mainEntity[0].acceptedAnswer.text,'A sample report.');
});
test('testing hub is crawlable and absent item documents are not guessed',()=>{
 const d=new JSDOM('<main><h1>Find a report</h1><h2 id="supplier-archive-title">Archive</h2></main>').window.document;
 testingHub(d);testingHub(d);productDocumentation(d,'test-record');
 assert.equal(d.querySelectorAll('#testing-methods-and-lots').length,1);
 assert.match(d.querySelector('h1').textContent,/Testing & COA/);
 assert.equal(d.querySelector('#pure-coa-status a').getAttribute('href'),'/coas');
 assert.match(d.querySelector('#pure-coa-status').textContent,/No matching report/);
});
test('published data filters wrong market and unit price requires verified per-unit row',()=>{
 const v={name:'Example 5 mg',size:'5 mg',sku:'example-5-mg',offers:{priceCurrency:'USD',price:'10.00',url:'https://getpurelabs.com/product/example?size=5mg'}};
 const schema={'@type':'ProductGroup',hasVariant:[v,{...v,offers:{...v.offers,priceCurrency:'CAD'}}]};
 const d=new JSDOM('<main><section data-product-reference><h2>Sizes and prices</h2><table><caption>Catalog prices per unit</caption><thead><tr><th>Size</th><th>Price</th></tr></thead><tbody><tr><th><a href="/product/example?size=5mg">5 mg</a></th><td data-usd-cents="1000">$10</td></tr></tbody></table></section></main><script type="application/ld+json">'+JSON.stringify(schema)+'</script>').window.document;
 const offers=publicOffers(d,'/product/example');
 assert.equal(offers.length,1);
 assert.equal(offers[0].unit,'2.00');
 comparisonSection(d,'/product/example',[...offers,offers[0]]);
 assert.equal(d.querySelector('tbody tr').lastElementChild.textContent,'2.00');
});
