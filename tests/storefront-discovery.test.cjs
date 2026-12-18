'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {documentationPages}=require('../lib/research-guides.cjs');
const {toolPages}=require('../lib/research-tools.cjs');
const {glossary}=require('../lib/research-glossary.cjs');
const repo=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(repo,file),'utf8');

test('the live storefront search finds carrier shipping, blends and every published research guide',async t=>{
  const dom=new JSDOM('<!doctype html><html><body><main id="ap-main"></main><input id="ap-global-search"><div id="ap-search-results"></div></body></html>',{url:'https://getpurelabs.com/shop',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const w=dom.window,d=w.document;w.fetch=async()=>({ok:true,json:async()=>[]});
  const views=require('../reference-ui-functions.cjs').store;
  const source=read('storefront-v2.js').replace(' window.AltaStore=',Object.entries(views).map(([name,fn])=>'\n '+name+' = '+fn.toString()+';\n').join('')+' window.AltaStore=');
  w.eval(['display-pricing.js','products.js','product-images.js','quantity-pricing.js'].map(read).join('\n')+'\n'+source);
  await new Promise(resolve=>setTimeout(resolve,0));
  const queries=new Map([
    ['Cambridge shipping','/local'],['Kitchener shipping','/local'],['premixed blends','/collections/peptide-blends'],
    ['research guides','/research-documentation'],['read COA','/research-documentation/reading-a-coa'],
    ['purity assay','/research-documentation/purity-identity-and-assay'],['lot traceability','/research-documentation/report-traceability'],
    ['vial labels','/research-documentation/batch-numbers-and-lot-labels'],['supplier checklist','/research-documentation/supplier-checklist'],
    ['who can order','/research-documentation/research-use-only-and-who-can-order'],['what are peptides','/research-documentation/what-are-peptides'],
    ['BPC-157 vs TB-500','/research-documentation/bpc-157-vs-tb-500'],['GLOW vs KLOW','/research-documentation/glow-vs-klow'],
    ['Tirzepatide vs Retatrutide','/research-documentation/tirzepatide-vs-retatrutide'],
    ['measurement uncertainty','/research-documentation/measurement-uncertainty-and-detection-limits'],['check laboratory concentration units','/research-documentation/checking-lab-concentration-units'],['research studies','/research-documentation/reading-research-studies'],
    ['laboratory calculators','/research-tools'],['unit converter','/research-tools/unit-conversion'],['mass concentration','/research-tools/mass-concentration'],
    ['peptide molecular weight','/research-tools/peptide-molecular-weight'],['molar concentration','/research-tools/molar-concentration'],['dilution calculator','/research-tools/dilution'],['scientific glossary','/research-glossary'],
    ['learning questions','/faq#learning-questions'],['COA worksheet','/downloads/research/coa-review-worksheet.html'],['supplier worksheet','/downloads/research/supplier-comparison-worksheet.html']
  ]);
  for(const [query,route] of queries){
    const input=d.getElementById('ap-global-search');input.value=query;input.dispatchEvent(new w.Event('input',{bubbles:true}));
    assert.ok(d.querySelector('#ap-search-results a[href="'+route+'"]'),query+' resolves to '+route);
  }
  const indexed=new Set(queries.values());
  for(const page of [...documentationPages,...toolPages,glossary])assert.ok(indexed.has(page.route),'every existing guide has a tested discovery query: '+page.route);
  assert.equal(w.AltaStore.cart.length,0,'content discovery does not alter the cart');
});
