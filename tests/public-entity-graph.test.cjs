'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {JSDOM}=require('jsdom');
const {attachIdentity}=require('../scripts/public-entity-graph.cjs');
const site='https://getpurelabs.com/',org=site+'#organization',web=site+'#website';
const nodes=doc=>[...doc.querySelectorAll('head script[type="application/ld+json"]')].flatMap(script=>{const record=JSON.parse(script.textContent);return record['@graph']||[record];});

test('one factual publisher and website, linked page, preserving third-party authors and commerce data',()=>{
 const url=site+'about';
 const model={'@context':'https://schema.org','@graph':[
  {'@type':'Organization','@id':org,name:'PURE'},
  {'@type':'WebSite','@id':web,name:'PURE'},
  {'@type':'AboutPage','@id':url+'#about',name:'About PURE | PURE',url,author:{'@type':'Person',name:'Actual credited author'}},
  {'@type':'Product',brand:{'@type':'Brand',name:'PURE'},offers:{'@type':'Offer',price:100,priceCurrency:'USD'}},
 ]};
 const {window}=new JSDOM('<title>About PURE | PURE</title><link rel="canonical" href="'+url+'"><meta content="noindex,follow" name="robots"><meta property="og:title" content="About PURE | PURE"><script type="application/ld+json">'+JSON.stringify(model)+'</script>');
 try{
  const doc=window.document;
  attachIdentity(doc,url);attachIdentity(doc,url);
  const graph=nodes(doc);
  const own=graph.filter(row=>row['@id']===org),sites=graph.filter(row=>row['@id']===web);
  assert.equal(own.length,1);assert.equal(sites.length,1);
  assert.equal(own[0].name,'PURE Labs');assert.equal(own[0].address.addressLocality,'Waterloo');
  assert.equal(own[0].address.streetAddress,undefined);
  assert.equal(own[0].hasMerchantReturnPolicy,undefined);
  assert.deepEqual(sites[0].publisher,{'@id':org});
  assert.equal(sites[0].name,'PURE Labs');
  assert.match(sites[0].potentialAction.target.urlTemplate,/\/search\?q=/);
  const page=graph.find(row=>row['@type']==='AboutPage');
  assert.equal(page.name,'About PURE | PURE Labs');
  assert.equal(page.author.name,'Actual credited author');
  assert.deepEqual(page.publisher,{'@id':org});assert.deepEqual(page.isPartOf,{'@id':web});
  assert.equal(doc.title,'About PURE | PURE Labs');
  assert.equal(doc.querySelector('meta[property="og:title"]').content,doc.title);
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex,follow');
  assert.deepEqual(graph.find(row=>row['@type']==='Product').offers,{ '@type':'Offer',price:100,priceCurrency:'USD'});
 }finally{window.close();}
});

test('canonical mismatch fails closed without rewriting canonical or robots',()=>{
 const {window}=new JSDOM('<link rel=canonical href="https://getpurelabs.com/other"><meta name=robots content="noindex">');
 try{
  const doc=window.document;assert.throws(()=>attachIdentity(doc,site+'about'),/Unexpected canonical/);
  assert.equal(doc.querySelector('meta[name=robots]').content,'noindex');
 }finally{window.close();}
});
