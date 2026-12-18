'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

const origin='https://getpurelabs.com';
const guide='/research-documentation/reading-a-coa';
const scorecard='/research-documentation/supplier-checklist#12-check-supplier-rubric';
const worksheet='/downloads/research/supplier-comparison-worksheet.html';
const topics=Object.freeze({
 '/coas':{title:'COA Lookup By Lot or Report Number | PURE Labs',heading:'Find a lab report',description:'Search supplier certificates of analysis by printed lot, report ID, compound, or size. Open the original and check which sample was tested.',type:'Reference',keywords:'coa lookup certificate of analysis supplier report printed lot number report id'},
 [guide]:{title:'How to Read a Certificate of Analysis (COA) | PURE Labs',heading:'How to Read a Certificate of Analysis',description:'Use a worked lab COA and a printable worksheet to check the sample, lot, test method, units and whether the result meets the stated specification.',type:'Guide',keywords:'how to read a coa certificate of analysis test result sample lot specification method worksheet'},
 '/shop/supplies':{title:'Lab Supplies: Vial Cases & Storage | PURE Labs',heading:'Laboratory supplies',description:'Compare laboratory vial organizers, storage cases and handling accessories. Open a listing to check its specifications, pack size and current price.',type:'Collection',keywords:'laboratory supplies lab storage equipment vial organizer laboratory vial case handling accessories'},
});

function exactLink(parent,href){
 return [...parent.querySelectorAll('a[href]')].find(node=>node.getAttribute('href')===href);
}

function refine(doc,url){
 const data=topics[url];
 const main=doc.querySelector('main');
 const canonical=doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
 if(!data||canonical!==origin+url||!main||main.querySelector('h1')?.textContent.trim()!==data.heading)
  throw Error('Unexpected signed-off public snippet route: '+url);
 const meta=doc.querySelector('meta[name="description"]');
 if(!meta)throw Error('Missing existing public description '+url);
 doc.title=data.title;
 meta.content=data.description;
 for(const node of doc.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]'))node.content=data.title;
 for(const node of doc.querySelectorAll('meta[property="og:description"],meta[name="twitter:description"]'))node.content=data.description;
 if(url==='/coas'){
  const lead=main.querySelector('.page-intro .lede');
  const shortcuts=main.querySelector('.report-shortcuts');
  const existing=shortcuts&&exactLink(shortcuts,guide);
  if(!lead||!existing||!main.querySelector('#report-search'))throw Error('Supplier lookup controls changed');
  lead.textContent='Look up a supplier certificate of analysis (COA) by printed lot number, report ID, or compound. Open the original and compare its sample name, size and lot. A matching report describes the submitted sample, not the lot stocked or supplied by PURE.';
  existing.textContent='How to read a COA →';
  for(const [href,label] of [[scorecard,'Supplier verification scorecard →'],[worksheet,'Printable supplier comparison worksheet →']]){
   if(exactLink(main,href))continue;
   const anchor=doc.createElement('a');anchor.href=href;anchor.textContent=label;shortcuts.append(anchor);
  }
 }else if(url===guide){
  const lead=main.querySelector('.guide-lead');
  const link=[...main.querySelectorAll('a[href="/coas"]')].find(node=>node.textContent.trim()==='Testing library');
  if(!lead||!main.querySelector('#report-example')||!main.querySelector('a[href="/downloads/research/coa-review-worksheet.html"]'))
   throw Error('Worked COA example or worksheet missing');
  lead.textContent='A certificate of analysis (COA) reports tests on the sample named on it. Confirm the sample and lot first. Then compare the result, units and method against the stated specification. If the certificate does not report a value, record it as unknown.';
  if(link)link.textContent='Look up a supplier COA';
 }else{
  const intro=main.querySelector('.shop-intro h1 + p');
  if(!intro||!main.querySelector('a[href="/product/vial-organizer"]'))throw Error('Supplies page no longer offers the verified organizer listing');
  intro.textContent='Compare lab storage and handling supplies by capacity, pack size and design. Open an individual listing to check its exact specification and current price.';
 }
 return {url,title:data.heading,description:data.description,type:data.type,keywords:data.keywords};
}

function publishSnippet(out,url,config){
 if(!Object.hasOwn(topics,url))return null;
 const rule=config.rewrites.find(row=>row.source===url&&!row.has?.length&&!row.missing?.length);
 const expected='/__pure_design/pages'+url+'/index.html';
 if(rule?.destination!==expected)throw Error('Expected public route artifact '+url);
 const file=path.join(out,expected);
 const dom=new JSDOM(fs.readFileSync(file,'utf8'));
 try{
  const result=refine(dom.window.document,url);
  fs.writeFileSync(file,dom.serialize());
  return result;
 }finally{dom.window.close();}
}

module.exports={refine,publishSnippet,topics};
