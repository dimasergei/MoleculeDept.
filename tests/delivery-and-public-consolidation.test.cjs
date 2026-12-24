'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const config=require('../config/legacy-routes.json');
const {configure,routes}=require('../scripts/public-route-consolidation.cjs');

test('guarded delivery, exact lot lookup and duplicate redirects coexist without retargeting private paths',()=>{
 const next=configure(structuredClone(config));
 const base=next.rewrites.find(rule=>rule.source==='/delivery'&&!rule.has?.length&&!rule.missing?.length);
 assert.deepEqual(base,{source:'/delivery',destination:'/delivery.html'});
 for(const source of ['/delivery/','/delivery.html'])assert.equal(next.redirects.find(rule=>rule.source===source).destination,'/delivery');
 assert(!next.redirects.some(rule=>rule.source==='/buying-in-the-united-states'));
 const lot=next.rewrites.find(rule=>rule.source==='/coas');
 assert.equal(lot.destination,'/api/customer-config?catalog_view=coas&view=lot');
 assert.deepEqual(lot.has,[{type:'query',key:'product'},{type:'query',key:'lot'}]);
 for(const [source,destination] of Object.entries(routes)){
  assert.equal(next.redirects.find(rule=>rule.source===source).destination,destination);
  assert(!next.rewrites.some(rule=>rule.source===source));
 }
 assert.deepEqual(next.headers,config.headers);
});

test('delivery survives final publishing and canonical redirects precede search index and verifier',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../scripts/integrate-nextzy-storefront.cjs'),'utf8');
 const steps=["us-delivery-preview.cjs').verifyPublished","publish-home.cjs').publish","public-route-consolidation.cjs').publish","publish-search-index.cjs').publish","public-entity-graph.cjs').publish","check-catalog-export.cjs').check"];
 let previous=-1;
 for(const step of steps){const at=source.indexOf(step);assert(at>previous,'Invalid stage order: '+step);previous=at;}
});

test('both publishers and the final index work together on a disposable storefront',()=>{
 const os=require('node:os');
 const {publish:renderDelivery,verifyPublished}=require('../scripts/us-delivery-preview.cjs');
 const {publish:removeDuplicates}=require('../scripts/public-route-consolidation.cjs');
 const {publish:updateSearch}=require('../scripts/publish-search-index.cjs');
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'pure-delivery-consolidation-'));
 try{
  const origin='https://getpurelabs.com',fr='/fr/guides/cold-chain';
  const urls=[...Object.keys(routes),...Object.values(routes),fr];
  const contents={
   '/guides/cold-chain':'<div class="story">'+Array.from({length:4},()=>'<section><h2>Receiving record</h2><a href="#source-1">Source</a></section>').join('')+'<section><h2>Sources</h2><ol><li id="source-1">Original source</li></ol></section></div>',
   '/skin-research':'<section><h2>Reading copper peptide and blend labels</h2><p>A</p><p>B</p><p>C</p></section>',
   '/collections/peptide-blends':'<p>Wolverine, CJC/Ipamorelin describe per-component mass.</p>',
   [fr]:'<a hreflang="en" href="/guides/cold-chain">English</a>',
  };
  const put=(name,data)=>{const file=path.join(out,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);};
  for(const url of urls)put(url+'.html','<!doctype html><head><link rel="canonical" href="'+origin+url+'"></head><main>'+(contents[url]||'')+'</main>');
  put('sitemap.xml','<?xml version="1.0"?><urlset xmlns:xhtml="http://www.w3.org/1999/xhtml">'+urls.map(url=>'<url><loc>'+origin+url+'</loc></url>').join('')+'</urlset>');
  put('assets/pure-design/search-index.json',JSON.stringify(urls.map(url=>({url,title:url,type:'Guide',description:'Fixture route'}))));
  put('__pure_design/pages/search/index.html','<ol data-pure-full-results></ol><p data-pure-full-count></p>');
  const state={redirects:[],rewrites:[{source:'/delivery',destination:'/delivery.html'}]};
  renderDelivery(out);verifyPublished(out,state);
  removeDuplicates(out,state);
  updateSearch(out);
  verifyPublished(out,state);
  const index=JSON.parse(fs.readFileSync(path.join(out,'assets/pure-design/search-index.json'),'utf8'));
  assert(index.some(row=>row.url==='/delivery'&&row.type==='Support'));
  assert(index.some(row=>row.url===fr));
  assert(Object.values(routes).every(url=>index.some(row=>row.url===url)));
  assert(Object.keys(routes).every(url=>!index.some(row=>row.url===url)));
 }finally{fs.rmSync(out,{recursive:true,force:true});}
});
