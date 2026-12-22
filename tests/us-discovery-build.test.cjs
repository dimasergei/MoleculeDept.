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

test('the canonical shop exposes each catalog reference outside the viewer template',t=>{
 const fs=require('node:fs'), path=require('node:path');
 const {fileFor}=require('../scripts/us-discovery-build.cjs');
 const {publishPages}=require('../scripts/catalog-reference-pages.cjs');
 const out=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'catalog-guides-'));
 t.after(()=>fs.rmSync(out,{force:true,recursive:true}));
 const config={rewrites:[{source:'/shop',destination:'/published/shop/index.html'}]};
 const shop=fileFor(out,config,'/shop'), origin='https://getpurelabs.com';
 fs.mkdirSync(path.dirname(shop),{recursive:true});
 fs.writeFileSync(shop,'<main><h1>Catalog</h1><div id="catalog-results"></div></main>');
 fs.writeFileSync(path.join(out,'sitemap.xml'),'<urlset><url><loc>'+origin+'/shop</loc></url></urlset>');
 fs.mkdirSync(path.join(out,'product'));
 const ids=['bpc-157','tirzepatide','retatrutide','ghk-cu','kpv','nad','tb-500','cagrilintide','mots-c','ipamorelin'];
 const rows=ids.flatMap(id=>{
  const url=origin+'/product/'+id;
  fs.writeFileSync(fileFor(out,config,'/product/'+id),'<main><h1>'+id+'</h1></main>');
  return [1,2].map(n=>({url,size:n+' mg',price:String(n*10),unit:'10.00',report:'/coas'}));
 });
 for(let i=0;i<2;i++)assert.equal(publishPages(out,config,rows,fileFor),20);
 const doc=new JSDOM(fs.readFileSync(shop,'utf8')).window.document;
 assert.ok(doc.querySelector('#catalog-results'));
 assert.equal(doc.querySelectorAll('main #pure-lab-references').length,1);
 const links=[...doc.querySelectorAll('#pure-lab-references a[href]')];
 assert.equal(links.length,20);
 const sitemap=fs.readFileSync(path.join(out,'sitemap.xml'),'utf8');
 for(const id of ids){
  const base='/lab-catalog/'+id+'/';
  for(const [slug,other] of [['measurements','unit-prices'],['unit-prices','measurements']]){
   const route=base+slug;
   assert.ok(links.some(a=>a.getAttribute('href')===route&&a.textContent.trim()));
   assert.equal(sitemap.split('<loc>'+origin+route+'</loc>').length,2);
   const ref=new JSDOM(fs.readFileSync(fileFor(out,config,route),'utf8')).window.document;
   assert.ok(ref.title.length>0&&ref.title.length<=60,ref.title);
   assert.equal(ref.querySelector('link[rel=canonical]').href,origin+route);
   assert.ok(ref.querySelector('main a[href="'+base+other+'"]'));
   ref.defaultView.close();
  }
 }
 doc.defaultView.close();
});
