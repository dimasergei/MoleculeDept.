'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {publishSnippet,refine,topics}=require('../scripts/priority-public-snippets.cjs');
const origin='https://getpurelabs.com';
const guide='/research-documentation/reading-a-coa';
const fixtures={
 '/coas':'<header class="page-intro"><h1>Find a lab report</h1><p class="lede">Old</p></header><div class="report-shortcuts"><a href="'+guide+'">Reading a certificate →</a></div><input id="report-search" type="search"><a href="#report-1">Open report</a>',
 [guide]:'<h1>How to Read a Certificate of Analysis</h1><p class="guide-lead">Old</p><a href="/coas">Testing library</a><section id="report-example"><a href="/downloads/research/coa-review-worksheet.html">Printable worksheet</a></section>',
 '/shop/supplies':'<section class="shop-intro"><h1>Laboratory supplies</h1><p>Old</p></section><section><h2>Other laboratory supplies</h2><a href="/product/vial-organizer">Existing organizer link</a> · <a href="/product/insulated-travel-pouch">Existing pouch link</a> · <a href="/product/sharps-container">Existing unrelated accessory link</a></section>'
};
const html=url=>'<!doctype html><head><title>Old</title><link rel="canonical" href="'+origin+url+'"><meta name="robots" content="index,follow"><meta name="description" content="Old"><meta property="og:title" content="Old"><meta property="og:description" content="Old"><script defer src="/marketing-analytics.js"></script></head><main>'+fixtures[url]+'</main>';
test('the three visible snippets preserve canonicals, price links, evidence and consent script',()=>{
 for(const [url,settings] of Object.entries(topics)){
  const {window}=new JSDOM(html(url));try{
   const doc=window.document,main=doc.querySelector('main'),before=main.querySelectorAll('a[href]').length;
   assert.equal(refine(doc,url).description,settings.description);
   const first=main.innerHTML;
   refine(doc,url);
   assert.equal(main.innerHTML,first);
   assert.equal(doc.title,settings.title);
   assert.equal(doc.querySelector('meta[property="og:description"]').content,settings.description);
   assert.equal(doc.querySelector('link[rel="canonical"]').href,origin+url);
   assert.equal(doc.querySelector('meta[name="robots"]').content,'index,follow');
   assert(doc.querySelector('script[src="/marketing-analytics.js"][defer]'));
   if(url==='/coas'){
    assert.equal(main.querySelectorAll('a[href="'+guide+'"]').length,1);
    assert.match(main.querySelector('.lede').textContent,/not the lot stocked or supplied/);
    assert.equal(main.querySelectorAll('a[href]').length,before+2);
    assert(main.querySelector('a[href="/research-documentation/supplier-checklist#12-check-supplier-rubric"]'));
    assert(main.querySelector('a[href="/downloads/research/supplier-comparison-worksheet.html"]'));
   }else{assert.equal(main.querySelectorAll('a[href]').length,before);}
  } finally{window.close();}
 }
});
test('publishing never uses the conditional COA endpoint or updates an unrelated route',t=>{
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'priority-snippets-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 const route='/coas',destination='/__pure_design/pages'+route+'/index.html',file=path.join(out,destination);
 fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,html(route));
 const config={rewrites:[{source:route,has:[{type:'query',key:'lot'}],destination:'/api/customer-config'},{source:route,destination}]};
 assert.equal(publishSnippet(out,'/admin-studio.html',config),null);
 assert.equal(publishSnippet(out,route,config).url,route);
 assert.match(fs.readFileSync(file,'utf8'),/COA Lookup By Lot or Report Number/);
 assert.throws(()=>publishSnippet(out,route,{rewrites:[config.rewrites[0]]}),/Expected public route artifact/);
});

test('final search publication reads priority descriptions from all three edited pages',t=>{
 const {publish}=require('../scripts/publish-search-index.cjs');
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'priority-snippet-search-'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 const put=(name,data)=>{const file=path.join(out,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);};
 const rewrites=Object.keys(topics).map(source=>({source,destination:'/__pure_design/pages'+source+'/index.html'}));
 for(const row of rewrites)put(row.destination,html(row.source));
 put('sitemap.xml','<urlset>'+rewrites.map(row=>'<url><loc>'+origin+row.source+'</loc></url>').join('')+'</urlset>');
 put('assets/pure-design/search-index.json','[]');
 put('__pure_design/pages/search/index.html','<ul data-pure-full-results></ul><p data-pure-full-count></p>');
 publish(out,{rewrites});
 const rows=JSON.parse(fs.readFileSync(path.join(out,'assets/pure-design/search-index.json'),'utf8'));
 assert.equal(rows.length,3);
 for(const row of rows)assert.equal(row.description,topics[row.url].description);
});

test('vial case comparison uses actual capacity and dimensions, preserving links and price markup',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../nextzy-app/lib/products.ts'),'utf8');
 assert.match(source,/vial-organizer[^\n]+Clear plastic case with ten slots and a removable lid\. 67 × 46 × 41 mm\. Vials sold separately\./);
 assert.match(source,/insulated-travel-pouch[^\n]+Zippered case with a mesh pocket and foam insert for six 3 mL vials and three 10 mL vials\./);
 const route='/shop/supplies';
 const {window}=new JSDOM(html(route).replace('</main>','<span data-usd-cents="2295">$22.95</span></main>'));
 try{
  const doc=window.document;
  const price=doc.querySelector('[data-usd-cents]').outerHTML;
  const links=[...doc.querySelectorAll('main a[href]')].map(node=>node.outerHTML).sort();
  refine(doc,route);refine(doc,route);
  const table=doc.querySelector('#vial-case-comparison table');
  assert(table);
  const rows=table.querySelectorAll('tbody tr');
  assert.equal(rows.length,2);
  assert.equal(rows[0].querySelector('th a').getAttribute('href'),'/product/vial-organizer');
  assert.match(rows[0].textContent,/10 slots.*67 × 46 × 41 mm.*Vials sold separately/);
  assert.equal(rows[1].querySelector('th a').getAttribute('href'),'/product/insulated-travel-pouch');
  assert.match(rows[1].textContent,/9 slots: six for 3 mL vials, three for 10 mL vials/);
  assert.match(rows[1].textContent,/dimensions are not published/);
  assert.match(table.parentElement.textContent,/clearance for capped vials and validated temperature-control performance are not specified/);
  assert.equal(doc.querySelector('[data-usd-cents]').outerHTML,price);
  assert.deepEqual([...doc.querySelectorAll('main a[href]')].map(node=>node.outerHTML).sort(),links);
 }finally{window.close();}
});
