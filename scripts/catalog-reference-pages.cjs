'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {publicHeader,publicFooter}=require('../lib/plain-shell.cjs');
const origin='https://getpurelabs.com';
const profiles={
 "bpc-157": [
  "BPC-157",
  "The catalog uses a product name and a separate mass label. Do not file a BPC-157/TB-500 blend report under the single-material record.",
  "Compare 5 mg and 10 mg only as separately listed single-vial offers, not as equivalent to a blend."
 ],
 "tirzepatide": [
  "Tirzepatide",
  "A vial label, a molecular-mass reference and an instrument result are separate fields. Keep the source of each field with the analytical worksheet.",
  "The listed sizes have separate offers. Calculate the cost from each offer rather than assuming that a size omitted from the catalog carries a proportional price."
 ],
 "retatrutide": [
  "Retatrutide",
  "Retatrutide may be indexed in research records by a code rather than its name. Compare the full material identifier on the catalog, worksheet and sample report.",
  "The 10 mg and 15 mg entries differ by 5 mg in declared label mass. Compare their rows directly rather than interpolating from another offer."
 ],
 "ghk-cu": [
  "GHK-Cu",
  "Keep the copper-bearing material identifier on the worksheet. Do not reuse a reference mass for an uncomplexed peptide without confirming the chemical form.",
  "The size label in this comparison applies to the listed vial. Other formats should not be compared as if their package contents used the same measurement basis."
 ],
 "kpv": [
  "KPV",
  "Record whether the source label and report describe KPV alone or a multicomponent material. A matching ingredient name is not a match for the finished sample.",
  "The larger listed size is not automatically cheaper per milligram. Compare the actual unit-price rows and use the listing total to estimate costs."
 ],
 "nad": [
  "NAD+",
  "Use the identifier NAD+ as recorded by the product listing and report. A different oxidation state or preparation does not share an analytical record automatically.",
  "Use the listed vial amount and price basis rather than a bundle or multi-container total. Any apparent equality after rounding should be checked against the original totals."
 ],
 "tb-500": [
  "TB-500",
  "Keep the complete name and any sequence or report identifier supplied by the issuer. Do not assume that similar catalog or research names identify the same sample.",
  "Compare these single-material offers separately from blends that list TB-500 together with another component."
 ],
 "cagrilintide": [
  "Cagrilintide",
  "A document for another amount is still a separate sample record. Confirm the issuer’s identifier and the exact printed lot before using it for a received vial.",
  "Compare both the amount and the total price. A smaller difference in listed price than in declared mass changes the price-per-milligram result."
 ],
 "mots-c": [
  "MOTS-c",
  "Use the same material identifier on the sample label and analytical worksheet. A larger catalog amount does not confirm an assay or concentration.",
  "Check all listed sizes. The lowest price per milligram need not belong to either the smallest or the largest vial."
 ],
 "ipamorelin": [
  "Ipamorelin",
  "Record the single-material label separately from combination listings. A document that names Ipamorelin as one component does not characterize a separate vial.",
  "Use the separately listed Ipamorelin offers. Do not divide the price of a CJC/Ipamorelin blend by one component’s declared amount and compare it here."
 ]
};
const esc=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const a=(href,label)=>'<a href="'+esc(href)+'">'+esc(label)+'</a>';
const group='/lab-catalog';
const table=(fields,rows,caption)=>'<table><caption>'+esc(caption)+'</caption><thead><tr>'+fields.map(s=>'<th scope="col">'+esc(s)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(([key,...cells])=>'<tr><th scope="row">'+esc(key)+'</th>'+cells.map(s=>'<td>'+esc(s)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
function publishPages(out,config,rows,resolveSource){
 const xmlPath=path.join(out,'sitemap.xml');
 let map=fs.readFileSync(xmlPath,'utf8');
 const listing=new Map();
 for(const [id,[name,measurement,pricing]] of Object.entries(profiles)){
  const product='/product/'+id;
  const choices=rows.filter(row=>new URL(row.url).pathname===product&&row.unit);
  if(choices.length<2)throw Error('Verified unit-price coverage missing for '+product);
  const routes={measurement:group+'/'+id+'/measurements',price:group+'/'+id+'/unit-prices'};
  listing.set(product,{name,routes});
  const coas=choices[0].report;
  for(const kind of ['measurement','price']){
   const route=routes[kind],usd=kind==='price';
   const title=name+(usd?' Vial Sizes and USD Unit Prices':' Vial Labels and Measurements');
   const desc=usd?'Compare the published U.S. prices and price per milligram for '+name+' laboratory catalog options.':
      'Read '+name+' catalog mass labels and keep declared mass, sample identity and analytical concentration distinct.';
   const breadcrumbs={'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:[
     {'@type':'ListItem',position:1,name:'Home',item:origin+'/'},
     {'@type':'ListItem',position:2,name:'Lab catalog',item:origin+'/shop'},
     {'@type':'ListItem',position:3,name,item:origin+product},
     {'@type':'ListItem',position:4,name:title,item:origin+route}
   ]};
   const headline=usd?'How do the U.S. unit prices compare?':'What does the labeled mass describe?';
   const answer=usd
    ?name+' has '+choices.length+' verified single-vial offers in the PURE Labs U.S. catalog. The table divides each listed USD item price by its declared milligrams and rounds to cents. It excludes taxes and shipping, and it does not compare measured assay or purity.'
    :name+' has '+choices.length+' listed vial sizes in this comparison. A label in milligrams describes declared mass, not concentration, solution volume or an assay result. Lab records should keep the complete material identifier, printed lot and source document next to the unit being reported.';
   const body=usd
    ?table(['Vial label','USD per vial','USD per mg'],choices.map(o=>[o.size,'$'+o.price,'$'+o.unit]),'Verified U.S. single-vial offers')
    :table(['Catalog label','Recorded quantity unit','Concentration stated by mass label'],choices.map(o=>[o.size,'mg','Not stated']),'Declared mass labels');
   const note=usd?pricing:measurement;
   const check=usd?'The prices are merchandise amounts for the specified offers. Confirm current availability and your location-based fees at checkout. The cost comparison does not establish product identity or testing status.':'For laboratory calculations, use verified inputs from the relevant reference or instrument record. The separate calculator shows relationships between mass, volume and molarity using an inert worked example. This reference does not specify a preparation procedure.';
   const refs=[a(product,'Open the '+name+' catalog listing'),a(usd?routes.measurement:'/research-tools/molar-concentration',usd?'Read the laboratory measurement reference':'Open the laboratory molarity calculator'),a(coas,'Supplier sample reports and lot lookup')];
   if(!usd)refs.push(a(routes.price,'Compare '+name+' U.S. unit prices'));
   const html='<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="'+esc(desc)+'"><title>'+esc(title)+' | PURE Labs</title><link rel="canonical" href="'+origin+route+'"><link rel="stylesheet" href="/assets/plain-store.css"><link rel="stylesheet" href="/assets/pure-light.css"><script defer src="/assets/plain-store.js"></script><script type="application/ld+json">'+JSON.stringify(breadcrumbs).replaceAll('<','\\u003c')+'</script></head><body>'+publicHeader+
    '<main class="plain-content pure-reading"><nav aria-label="Breadcrumb">'+a('/shop','Catalog')+' / '+a(product,name)+'</nav><h1>'+esc(title)+'</h1><p>For laboratory research only. Not for human or animal use.</p><section><h2>'+esc(headline)+'</h2><p>'+esc(answer)+'</p>'+body+'</section><section><h2>What should the record distinguish?</h2><p>'+esc(note)+'</p><p>'+esc(check)+'</p></section><section><h2>Catalog, calculator and reports</h2><ul>'+refs.map(x=>'<li>'+x+'</li>').join('')+'</ul></section></main>'+publicFooter+'</body></html>';
   const dest=route+'.html';
   const file=path.join(out,dest);
   fs.mkdirSync(path.dirname(file),{recursive:true});
   fs.writeFileSync(file,html);
   if(config.rewrites.some(r=>r.source===route&&r.destination!==dest))throw Error('Conflicting catalog route: '+route);
   if(!config.rewrites.some(r=>r.source===route))config.rewrites.push({source:route,destination:dest});
   if(!map.includes('<loc>'+origin+route+'</loc>'))map=map.replace('</urlset>','  <url><loc>'+origin+route+'</loc></url>\n</urlset>');
  }
 }
 fs.writeFileSync(xmlPath,map);
 // Product references move into an inert template during the viewer build.
 // Keep a native, crawlable directory on the canonical catalog page as well.
 const shop=resolveSource(out,config,'/shop');
 const catalog=fs.readFileSync(shop,'utf8');
 const entries=[...listing.values()].sort((a,b)=>a.name.localeCompare(b.name,'en')).map(({name,routes})=>
  '<p>'+a(routes.measurement,name+' vial labels')+' · '+a(routes.price,name+' U.S. unit prices')+'</p>');
 const directory='<details id="pure-lab-references" class="pl-guide"><summary>Vial labels and U.S. unit prices</summary>'+entries.join('')+'</details>';
 if(!catalog.includes('</main>'))throw Error('Missing catalog reference container on /shop');
 const updated=catalog.replace(/<details id="pure-lab-references"[^>]*>[\s\S]*?<\/details>/g,'');
 fs.writeFileSync(shop,updated.replace('</main>',()=>directory+'</main>'));
 for(const [product,{name,routes}] of listing){
  const file=resolveSource(out,config,product);
  const before=fs.readFileSync(file,'utf8');
  if(!before.includes('id="pure-lab-catalog-links"')){
   const links='<section id="pure-lab-catalog-links"><h2>Laboratory catalog reference</h2><p>'+a(routes.price,name+' U.S. unit-price comparison')+' · '+a(routes.measurement,name+' laboratory label reference')+'</p></section>';
   if(!before.includes('</main>'))throw Error('Missing product reference container: '+product);
   fs.writeFileSync(file,before.replace('</main>',()=>links+'</main>'));
  }
 }
 console.log('Verified '+listing.size*2+' source-backed public catalog reference pages.');
 return listing.size*2;
}
module.exports={publishPages};
