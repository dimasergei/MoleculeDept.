'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const catalog=new Map(require('../lib/catalog.json').map(product=>[product.id,product]));
const {productSearchName,supplyTitles}=require('../lib/product-search-name.cjs');
const origin='https://getpurelabs.com';
const productRoute=/^\/(?:ca\/)?product\/([a-z0-9-]+)$/;
function fileFor(out,config,route){
 const dest=config.rewrites.find(r=>r.source===route&&!r.has?.length&&!r.missing?.length)?.destination;
 return path.join(out,dest||(route==='/'?'index.html':route.slice(1)+'.html'));
}
function writeSection(doc,parent,id,heading,paragraph){
 if(doc.getElementById(id))return null;
 const section=doc.createElement('section');
 section.id=id;const h=doc.createElement('h2');h.textContent=heading;section.append(h);
 if(paragraph){const p=doc.createElement('p');p.textContent=paragraph;section.append(p);}
 parent.append(section);return section;
}
function link(doc,href,text){
 const a=doc.createElement('a');a.href=href;a.textContent=text;return a;
}
function addFaq(doc,route,list){
 if(!list)return;
 const norm=s=>s.trim().replace(/\s+/g,' ');
 const items=[...list.querySelectorAll(':scope > details')].flatMap(detail=>{
  const question=detail.querySelector(':scope > summary');
  const p=[...detail.querySelectorAll(':scope > p')].map(x=>norm(x.textContent)).filter(Boolean);
  return question&&p.length?[{'@type':'Question',name:norm(question.textContent),acceptedAnswer:{'@type':'Answer',text:p.join(' ')}}]:[];
 });
 if(!items.length)return;
 let script=doc.getElementById('pure-visible-faq');
 if(!script){script=doc.createElement('script');script.type='application/ld+json';script.id='pure-visible-faq';doc.head.append(script);}
 script.textContent=JSON.stringify({'@context':'https://schema.org','@type':'FAQPage','@id':origin+route+'#faq',mainEntity:items}).replaceAll('<','\\u003c');
}
function testingHub(doc){
 const main=doc.querySelector('main');
 if(!main)return;
 const h1=main.querySelector('h1');
 if(h1)h1.textContent='Testing & COA Reports';
 const section=writeSection(doc,main,'testing-methods-and-lots','Certificates of Analysis (COA)','A certificate of analysis describes the sample named on the report. If the issuer, material, strength and lot do not match the printed identifiers, the report does not establish the results for the received material.');
 if(!section)return;
 const records=doc.createElement('h3');records.textContent='Lab Testing & Lot Verification';
 const copy=doc.createElement('p');copy.textContent='Supplier sample reports can come from an outside laboratory. They are not independent verification of the batch you received unless the report and your packaging identify the same material and lot.';
 const methods=doc.createElement('h3');methods.textContent='HPLC and mass spectrometry';
 const methodsP=doc.createElement('p');methodsP.textContent='HPLC separates components under the method stated in the report. Mass spectrometry measures mass-to-charge ratios. Read the original report for the method, date, result and limitations.';
 const how=link(doc,'/testing-process','Read the testing and documentation process');
 section.append(records,copy,methods,methodsP,how);
 const archive=main.querySelector('#supplier-archive-title');
 if(archive&&!archive.parentElement.closest('#testing-methods-and-lots')) archive.before(section);
}
function productDocumentation(doc,id){
 const main=doc.querySelector('main');
 if(!main||main.querySelector('#pure-coa-status'))return;
 const existing=[...main.querySelectorAll('a[href^="/coas?"]')].find(a=>a.getAttribute('href').includes('product='+id));
 if(existing){
  const heading=[...main.querySelectorAll('h2')].find(h=>/Supplier reports for listed strengths|Supplier documentation/.test(h.textContent));
  if(heading)heading.id ||= 'pure-coa-status';
  return;
 }
 // Formats lacking a matched report must not inherit another product’s document.
 const section=writeSection(doc,main,'pure-coa-status','Lab Testing / COA','No matching report is linked on this listing. A supplier sample report from another format or strength does not establish lot verification for this item.');
 if(section)section.append(link(doc,'/coas','Search the report archive by compound and printed lot'));
}
function schemaRows(doc){
 return [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(script=>{
  const x=JSON.parse(script.textContent);
  return Array.isArray(x)?x:x['@graph']||[x];
 });
}
function publicOffers(doc,route,expectedCurrency='USD'){
 const product=schemaRows(doc).filter(x=>['ProductGroup','Product'].includes(x['@type']));
 const nodes=product.flatMap(x=>x.hasVariant?.length?x.hasVariant:[x]);
 return nodes.flatMap(x=>{
  const offers=Array.isArray(x.offers)?x.offers:[x.offers];
  return offers.flatMap(o=>{
   if(o?.priceCurrency!==expectedCurrency||!/^\d+(?:\.\d{1,2})?$/.test(String(o.price)))return [];
   let url;try{url=new URL(o.url||x.url);}catch{return [];}
   if(url.origin!==origin||url.pathname!==route||!x.name)return [];
   const basis=typeof x.size==='string'?x.size:'';
   const mass=/^(\d+(?:\.\d+)?)\s*mg$/i.exec(basis);
   // Unit pricing only for an offer with an explicit single vial quantity, not mixed packs.
   const offersForListing=doc.querySelector('main [data-supply-pack],main [data-pack-choice],main [data-format-pack]');
   const row=mass&&[...doc.querySelectorAll('[data-product-reference] table tbody tr')].find(tr=>{
    const a=tr.querySelector('th a');
    return a && new URL(a.getAttribute('href'),origin).href===url.href
      && Number(tr.querySelector('[data-usd-cents]')?.dataset.usdCents)===Math.round(Number(o.price)*100)
      && tr.closest('table').caption?.textContent.trim()==='Catalog prices per unit';
   });
   const provenSingleVial=!offersForListing&&Boolean(row)&&!route.startsWith('/product/format-');
   const unit=provenSingleVial&&Number(mass[1])>0?(Number(o.price)/Number(mass[1])).toFixed(2):'';
   return [{name:x.name,size:basis||x.name,price:Number(o.price).toFixed(2),url:url.href,unit,sku:x.sku||''}];
  });
 });
}
const cleanMarkdown=s=>String(s).replace(/[\r\n]+/g,' ').replace(/\|/g,'\\|').replace(/[<>]/g,'');
function publicReport(doc,id){
 const node=[...doc.querySelectorAll('main a[href^="/coas?"]')].find(a=>{
  const u=new URL(a.getAttribute('href'),origin);
  return u.searchParams.get('product')===id&&Boolean(u.hash)&&/sample report|reports for/i.test(a.textContent);
 });
 return node?node.getAttribute('href'):'/coas';
}
// Name the product in each row so a reader can use the row without opening its link.
function rowName(row){
 const id=new URL(row.url).pathname.match(productRoute)?.[1],product=catalog.get(id);
 const name=supplyTitles[id]?.[0]||(product&&product.category!=='supplies'?productSearchName(product):row.name);
 return cleanMarkdown(name).replace(/[\[\]]/g,'');
}
function publishLlms(out,rows){
 const llms=path.join(out,'llms.txt'),label='- [Public U.S. catalog data](https://getpurelabs.com/llms-full.txt): catalog labels, published USD prices, and supplier report references.\n';
 let summary=fs.readFileSync(llms,'utf8');
 if(!summary.includes('/llms-full.txt'))fs.writeFileSync(llms,summary.trimEnd()+'\n\n## Public catalog data\n\n'+label);
 const lines=['# PURE Labs public U.S. laboratory catalog','',
 '> For laboratory research only. Not for human or animal use.','',
 'Published label and USD offer facts only. Checkout determines availability for the receiving address and the final total. Report links describe supplier samples unless the report is confirmed against an exact received lot.','',
 '- [Laboratory tools](https://getpurelabs.com/research-tools)',
 '- [Testing & COA Reports](https://getpurelabs.com/coas)',
 '- [U.S. shipping and tracking](https://getpurelabs.com/delivery)',
 '- [Customer support](https://getpurelabs.com/customer-care) (support@getpurelabs.com)','',
 '| Product | Published label or variant | USD price | Supplier sample report or lot lookup |','| --- | --- | ---: | --- |',
 ...rows.map(row=>'| ['+rowName(row)+']('+row.url+') | '+cleanMarkdown(row.size)+' | '+row.price+' | [Documentation]('+origin+row.report+') |')];
 fs.writeFileSync(path.join(out,'llms-full.txt'),lines.join('\n')+'\n');
}
function table(doc,parent,head,rows,caption){
 const node=doc.createElement('table'), cap=doc.createElement('caption');
 cap.textContent=caption;node.append(cap);
 const tr=node.createTHead().insertRow();
 for(const label of head){const th=doc.createElement('th');th.scope='col';th.textContent=label;tr.append(th);}
 const tbody=node.createTBody();
 for(const row of rows){const tr=tbody.insertRow();for(const value of row){const td=tr.insertCell();td.append(value);}}
 parent.append(node);return node;
}
function comparisonSection(doc,route,rows){
 const main=doc.querySelector('main');if(!main||rows.length<2)return;
 if(!rows.some(x=>x.unit)&&doc.querySelector('main h2[id*="price"],main .offer-table,main [data-offer-table]'))return;
 const existing=[...main.querySelectorAll('h2')].find(h=>/^(Sizes and prices|Sizes, prices and availability)$/i.test(h.textContent.trim()));
 if(existing){
  const t=existing.nextElementSibling;
  if(t?.tagName==='TABLE'&&rows.some(x=>x.unit)&&!t.dataset.usUnitPrice){
   t.dataset.usUnitPrice='';
   const th=doc.createElement('th');th.scope='col';th.textContent='USD per mg';t.tHead.rows[0].append(th);
   for(const tr of t.tBodies[0].rows){const a=tr.querySelector('th a'); const row=a&&rows.find(o=>new URL(a.getAttribute('href'),origin).href===o.url);tr.insertCell().textContent=row?.unit||'Not listed';}
  }
  return;
 }
 const section=writeSection(doc,main,'catalog-offer-reference','Which catalog options and U.S. prices are listed?',
  'PURE Labs lists the package or variant names shown below. Prices are U.S. dollars for the selected offer, not a quote for shipping or taxes. Only comparable formats should be compared; if the sold quantity is not explicit, price per milligram is not listed.');
 if(!section)return;
 table(doc,section,['Package or variant','USD','USD per mg'],
  rows.map(row=>[link(doc,row.url,row.size),row.price,row.unit||'Not listed']),'Published U.S. catalog options');
 const related=doc.createElement('p');
 related.append(link(doc,'/research-tools/molar-concentration','Laboratory molar concentration calculator'),' · ',link(doc,rows[0].report,'Supplier documentation and lot lookup'),' · ',link(doc,'/shop','Back to the catalog'));section.append(related);
}
const answerSections={
 "/research-tools/molar-concentration": [
  "What does a molar concentration calculator measure?",
  "Molar concentration measures the amount of substance per litre of solution, expressed in mol/L. The PURE Labs calculator converts a stated mass, molar mass and final volume to molarity. It also converts mass concentration to molar concentration when the verified molar mass is known.",
  "#formula",
  "See the calculation formula"
 ],
 "/shop/supplies": [
  "How do you choose a laboratory vial storage case?",
  "Compare the outside diameter and height of the closed vial with the case’s documented fit before comparing capacity. The PURE Labs laboratory supplies catalog lists case dimensions and slot counts where they are available. A slot count describes the case, not an included set of vials.",
  "/research-documentation/storage-records-for-research-peptides",
  "Read the laboratory storage record guide"
 ],
 "/research-documentation/reading-a-coa": [
  "How can you tell whether a certificate of analysis applies to a vial?",
  "A certificate of analysis applies to the sample named on that document. Match the material name, labeled quantity, lot and issuer’s report identifier against the package. A supplier sample report, even when an outside laboratory issued it, is not verification of a different lot.",
  "/coas",
  "Look up the supplier report and lot"
 ],
 "/research-documentation": [
  "What does a laboratory documentation review cover?",
  "A laboratory documentation review checks identity, labeled quantity, the lot and report number, and whether each reported test applies to that sample. The PURE Labs Research Library separates these checks from evidence about other materials or experimental results. An unmatched lot should be recorded as unverified.",
  "/research-documentation/supplier-checklist",
  "Use the supplier documentation checklist"
 ],
 "/shop/research-peptides": [
  "How are laboratory catalog entries compared?",
  "Use the full material name, listed format, quantity and pack basis when comparing catalog entries. PURE Labs shows U.S. prices for the selected option on the product page. A supplier sample report can be compared with a received lot only when the printed identifiers match.",
  "/research-use-policy",
  "Review the laboratory research use policy"
 ],
 "/research-tools": [
  "How do you choose a laboratory calculator?",
  "Start with the quantity you know and the unit you need. A mass concentration calculator uses mass and volume; a molar concentration calculation also requires a verified molar mass. The PURE Labs laboratory tool directory groups calculators by the type of measurement and links to each formula.",
  "/research-tools/molar-concentration",
  "Open the molar concentration calculator"
 ],
 "/research-documentation/purity-identity-and-assay": [
  "How do purity, identity and assay differ?",
  "Identity addresses what material was measured. A chromatographic area percentage describes the share of detected peak area under a particular method. An assay can report how much material was measured in a sample. One result does not establish the others unless the report provides them separately.",
  "/coas",
  "Inspect original supplier sample reports"
 ],
 "/research-documentation/supplier-checklist": [
  "What should a laboratory record before ordering?",
  "Record the catalog label, receiving address, required documents and a way to match the fulfilled lot to a report. The PURE Labs checklist separates information available before ordering from evidence that depends on the material actually delivered. Leave any result unverified until the relevant record is available.",
  "/research-documentation/report-traceability",
  "Compare report and lot identifiers"
 ],
 "/delivery": [
  "How are U.S. delivery fees determined?",
  "U.S. orders ship domestically with no import charges. PURE Labs calculates shipping options and fees at checkout using the receiving location and cart. Dispatch and carrier transit are separate; the delivery hub does not promise a carrier or a fixed arrival time for every state.",
  "/shipping-policy",
  "Read the full shipping policy"
 ]
};
function answerFirst(doc,route){
 const row=answerSections[route],main=doc.querySelector('main');
 if(!row||!main)return;
 const [heading,answer,href,label]=row;
 const section=writeSection(doc,main,'catalog-quick-answer',heading,answer);
 if(!section)return;
 const p=doc.createElement('p');p.append(link(doc,href,label));section.append(p);
 const h1=main.querySelector('h1');
 if(h1)(h1.closest('header')||h1).after(section);
}
function publish(out,config){
 const siteMap=new JSDOM(fs.readFileSync(path.join(out,'sitemap.xml'),'utf8'),{contentType:'application/xml'});
 const routes=[...siteMap.window.document.querySelectorAll('loc')].map(n=>new URL(n.textContent)).filter(u=>u.origin===origin).map(u=>u.pathname);
 siteMap.window.close();
 const csvRows=[];
 for(const route of routes.filter(r=>r==='/'||r==='/coas'||Boolean(answerSections[r])||productRoute.test(r))){
  const product=productRoute.exec(route);
  const file=fileFor(out,config,route);
  const text=fs.readFileSync(file,'utf8');
  const dom=new JSDOM(text);
  try{
   const d=dom.window.document;
   if(route==='/')addFaq(d,route,d.querySelector('.pure-catalog-help'));
   if(route==='/coas')testingHub(d);
   answerFirst(d,route);
   if(product){
    if(!d.documentElement.hasAttribute('data-pure-locale'))productDocumentation(d,product[1]);
    if(!route.startsWith('/ca/')){
     const report=publicReport(d,product[1]);
     const offers=publicOffers(d,route).map(o=>({...o,report}));
     csvRows.push(...offers);
     if(!d.documentElement.hasAttribute('data-pure-locale'))comparisonSection(d,route,offers);
    }
   }
   fs.writeFileSync(file,dom.serialize());
  }finally{dom.window.close();}
 }
 publishLlms(out,csvRows);
 require('./catalog-reference-pages.cjs').publishPages(out,config,csvRows,fileFor);
}
module.exports={publish,testingHub,productDocumentation,addFaq,fileFor,publicOffers,publishLlms,comparisonSection};
