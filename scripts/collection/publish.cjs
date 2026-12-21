'use strict';
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {JSDOM} = require('jsdom');
const navigation = require('../../nextzy-app/lib/public-navigation.json');
const routes = navigation.filter(([,url])=>url.startsWith('/series/'));
const html = s=>String(s).replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c]));
const origin = 'https://getpurelabs.com';
const profiles = {
 Shop:['Explore the collection.','Every format, from vials to laboratory supplies.','retatrutide ghk-cu semax-nasal-spray bpc-157-capsules ghk-cu-face-cream retatrutide-pen vial-organizer'],
 Peptides:['Explore the lineup.','Compare individual compounds and blends by their labeled quantities.','retatrutide tirzepatide bpc-157 ghk-cu mots-c tb-500 nad','Vials'],
 'GLP-1':['Two compounds. Multiple sizes.','Compare the labeled quantity of each vial.','retatrutide tirzepatide'],
 BluCu:['Explore the copper collection.','See GHK-Cu on its own and in blends.','ghk-cu glow klow'],
 CoreStack:['Explore the lineup.','See individual vials and compare the components of each blend.','bpc-tb-500 glow klow mots-c tb-500 cjc-ipamorelin tesa-ipa semax-selank'],
 NeuroMist:['Explore the sprays.','Compare the label and package options for each bottle.','semax-nasal-spray selank-nasal-spray glow-nasal-spray bpc-157-nasal-spray','Nasal sprays'],
 BioCaps:['Explore the capsules.','Compare capsule counts, labeled quantities and package formats.','bpc-157-capsules kpv-capsules bpc-157-kpv-capsules','Capsules'],
 HydraVeil:['Two formulas, side by side.','Compare the ingredients and jar volumes.','ghk-cu-face-cream ghk-cu-face-cream-snap-8','Creams'],
 PrepKit:['Explore the essentials.','Storage, organization and laboratory supplies.','vial-organizer insulated-travel-pouch silicone-vial-caps portable-peptide-fridge bac-3 bac-10','Supplies'],
 Pen:['Explore the pens.','View each pen format and its available pack sizes.','retatrutide-pen tirzepatide-pen glow-pen mots-c-pen','Pens']
};
const families={Vials:'Peptides','Nasal sprays':'NeuroMist',Capsules:'BioCaps',Creams:'HydraVeil',Pens:'Pen',Supplies:'PrepKit'};
const arrow=dir=>'<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20"><path d="'+(dir<0?'M15 5L8 12L15 19':'M9 5L16 12L9 19')+'" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>';
function packageOptions(products) {
 const data=new Map(products.map(p=>[p.id,p.variants.map(v=>v.sizeLabel||v.size)]));
 for(const type of ['vials','nasal-sprays','capsules','creams','pens','supplies']){
  for(const row of require('../../nextzy-app/lib/variants/'+type+'.json')){
   if(!row.productId)data.set(row.name,[...new Set(row.variants.map(v=>v.split(' / ')[0]))]);
  }
 }
 return data;
}
function indexCards(doc,products) {
 const {catalog,blends}=JSON.parse(doc.getElementById('series-data').textContent);
 const options=packageOptions(products);
 const cards=new Map();
 const links=new Map([...doc.querySelectorAll('#catalog a[href^="/product/"]')].map(a=>[a.getAttribute('href').slice(9),a]));
 for(const [type,name,id] of catalog) {
  const a=links.get(id);
  assert(a,'Missing native item '+id);
  const original=a.closest('article')||a;
  const photo=original.querySelector('.pure-catalog-photo')?.cloneNode(true);
  const amount=original.querySelector('[data-usd][data-cad]');
  let pic=photo?.outerHTML;
  if(!photo&&id==='bac-10')pic='<span class="pure-catalog-photo"><img src="/assets/yeezy-products/bac-10.webp" alt="" loading="lazy"></span>';
  assert(pic,'Missing product artwork '+id);
  // On the home page both Recon sizes share a single price. On a separate
  // 10 mL card the label must be calculated from the 10 mL variant itself.
  let quote=amount?.dataset;
  if(!quote&&id==='bac-10'){
   const variant=products.find(p=>p.id===id).variants[0];
   const cents=Math.round((variant.priceUSD??variant.price)*100);
   const {formatUsdCents}=require('../../display-pricing.js');
   quote={usd:formatUsdCents(cents),cad:formatUsdCents(cents,{currency:'CAD'})};
  }
  assert(quote?.usd&&quote.cad,'Missing price for '+id);
  const prices='<span class="family-price" data-usd="'+html(quote.usd)+'" data-cad="'+html(quote.cad)+'">'+html(quote.usd)+'</span>';
  const sizes=options.get(id)||options.get(name)||[];
  const label=sizes.map(s=>s.replace(/(\d)\s*(mg|mcg|mL|iu)\b/ig,'$1\u00a0$2')).join(' · ');
  cards.set(id,{id,type:blends.includes(id)?'Blends':type,name,pic,prices,label,url:'/product/'+id});
 }
 return {cards,catalog};
}
function collectionMarkup(name,set) {
 const [heading,deck,priority,type]=profiles[name];
 const ids=new Set(priority.split(' '));
 for(const [category,,id] of set.catalog)if(category===type||name==='Shop')ids.add(id);
 const list=[...ids].map(id=>{const item=set.cards.get(id);assert(item,'Missing featured item '+id);return item;});
 const first=list[0];
 const strip=name==='Shop'?routes.slice(1).map(([family,url])=>({...set.cards.get(profiles[family][2].split(' ')[0]),name:family,url})):list.slice(0,8);
 const rail=strip.map(p=>'<a href="'+p.url+'">'+p.pic+'<span>'+html(p.name.replace(/ (Nasal Spray|Capsules|Premixed Pen)$/,''))+'</span></a>').join('');
 const groupNames=[...new Set(list.map(p=>p.type))];
 const filters=groupNames.length>1?'<div class="family-filter" role="group" aria-label="Filter products">'+['All',...groupNames].map((f,i)=>'<button type="button" data-type="'+html(f)+'" aria-pressed="'+(!i)+'">'+html(f)+'</button>').join('')+'</div>':'';
 const lineup=list.map(p=>'<article data-item="'+p.id+'" data-group="'+html(p.type)+'"><a class="family-art" aria-label="View '+html(p.name)+'" href="'+p.url+'">'+p.pic+'</a><h3><a href="'+p.url+'">'+html(p.name)+'</a></h3><p class="family-spec">'+html(p.label||p.type)+'</p>'+p.prices+'<div class="family-links"><a href="'+p.url+'" class="pill">Learn more</a><button type="button" data-pair="'+p.id+'" aria-label="Compare '+html(p.name)+'">Compare '+arrow(1)+'</button></div></article>').join('');
 const tabs=list.slice(0,Math.min(4,list.length)).map((p,i)=>'<button data-feature="'+p.id+'" type="button" aria-pressed="'+(!i)+'">'+html(p.name.replace(/ (Nasal Spray|Capsules|Premixed Pen)$/,''))+'</button>').join('');
 const related=routes.filter(([key])=>key!==name&&key!=='Shop').sort(([a],[b])=>Number(b===families[first.type])-Number(a===families[first.type]));
 const featured=name==='Shop'?['Peptides','NeuroMist','HydraVeil']:name==='GLP-1'?['Peptides','Pen','PrepKit']:name==='BluCu'?['HydraVeil','CoreStack','Peptides']:name==='PrepKit'?['Peptides','Pen','CoreStack']:['PrepKit','Peptides','BluCu','CoreStack'].filter(x=>x!==name).slice(0,3);
 const more=featured.map(key=>{const [,url]=related.find(([k])=>k===key);return '<a href="'+url+'">'+set.cards.get(profiles[key][2].split(' ')[0]).pic+'<span>'+key+arrow(1)+'</span></a>';}).join('');
 return `<section class="family-head family-wrap"><h1>${name}</h1><p>${html(deck)}</p></section>
 <nav aria-label="${name} shortcuts" class="family-shortcuts">${rail}</nav>
 <section class="family-shelf" id="lineup" aria-labelledby="lineup-title">
 <div class="family-wrap family-row"><h2 id="lineup-title">${heading}</h2><button type="button" class="family-compare">Compare ${arrow(1)}</button></div>
 ${filters}<div class="family-track" tabindex="0" aria-label="${name} lineup">${lineup}</div>
 <div class="family-wrap family-controls"><span role="status"></span><button type="button" aria-label="Previous products">${arrow(-1)}</button><button type="button" aria-label="Next products">${arrow(1)}</button></div></section>
 <section class="family-wrap family-focus" aria-labelledby="look-title"><h2 id="look-title">A closer look.</h2>
 <div class="family-stage"><div class="family-subject">${first.pic}</div><div class="family-caption"><p>${name}</p><h3>${html(first.name)}</h3><span>${html(first.label||first.type)}</span><a class="pill" href="${first.url}">View product</a></div></div>
 <div class="family-tabs" role="group" aria-label="Featured products">${tabs}</div></section>
 <section class="family-help"><div class="family-wrap"><h2>Product information.</h2>
 <details name="answers"><summary>What does the label show?</summary><p>Check the printed identity and quantity against the selected format. Package images are illustrative. <a href="/#catalog">Browse the catalog</a></p></details>
 <details name="answers"><summary>How can I check a report?</summary><p>Match the product, quantity and lot number to the record. Supplier reports apply to the sample tested. They do not verify an individual order. <a href="/coas">Find a report</a></p></details>
 <details name="answers"><summary>Where can I get help?</summary><p>For a missing record, a label discrepancy or a question about an order, <a href="/customer-care">contact PURE</a>.</p></details></div></section>
 <section class="family-wrap family-related"><h2>More from PURE.</h2><div>${more}</div></section>
 <dialog class="family-modal" aria-labelledby="compare-title"><button aria-label="Close comparison" class="family-dismiss">×</button><h2 id="compare-title">Compare ${name}.</h2><div class="family-pairs"></div><p>For laboratory research only. Not for human or animal use.</p></dialog>`;
}
function generate(out,home,products,assets){
 const dom=new JSDOM(home);
 const doc=dom.window.document;
 const set=indexCards(doc,products);
 const main=doc.querySelector('#main');
 main.replaceChildren();
 for(const node of doc.querySelectorAll('link[rel="preload"][as="image"],link[hreflang],script[type="application/ld+json"]'))node.remove();
 doc.querySelector('#series .brand').href='/';
 for(const a of doc.querySelectorAll('a[href="#catalog"]'))a.href='/#catalog';
 const script=doc.createElement('script');script.type='application/ld+json';doc.head.append(script);
 const files=new Map();
 for(const [name,url] of routes){
  const target=origin+url;
  doc.title=name+' | PURE';
  const description=profiles[name][1]+' For laboratory research only. Not for human or animal use.';
  doc.querySelector('link[rel=canonical]').href=target;
  for(const meta of doc.head.querySelectorAll('meta[name=description],meta[property="og:description"],meta[name="twitter:description"]'))meta.content=description;
  for(const meta of doc.head.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]'))meta.content=doc.title;
  for(const meta of doc.head.querySelectorAll('meta[property="og:url"]'))meta.content=target;
  main.className='family-main';main.dataset.family=name;
  main.innerHTML=collectionMarkup(name,set);
  const cards=[...main.querySelectorAll('[data-item]')];
  assert(cards.length>=2&&main.querySelectorAll('h1').length===1,name);
  script.textContent=JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name,url:target,description,mainEntity:{'@type':'ItemList',itemListElement:cards.map((el,i)=>({'@type':'ListItem',position:i+1,url:origin+'/product/'+el.dataset.item}))}}).replace(/</g,'\\u003c');
  files.set(url,dom.serialize().replace('</head>',assets+'</head>'));
 }
 dom.window.close();
 return files;
}
function publish(out,config,products){
 const from=filename=>path.join(out,filename);
 const write=(filename,bytes)=>{fs.mkdirSync(path.dirname(from(filename)),{recursive:true});fs.writeFileSync(from(filename),bytes);};
 const block=name=>['css','js'].map(ext=>{
  const filename=name+'.'+ext;
  const code=fs.readFileSync(path.join(__dirname,filename),'utf8');
  const min=require('esbuild').transformSync(code,{loader:ext,minify:true,target:'es2020',charset:'utf8'}).code;
  const file='/assets/collection/'+createHash('sha256').update(min).digest('hex').slice(0,12)+'-'+filename;
  write(file,min);
  return ext==='css'?'<link rel="stylesheet" href="'+file+'">':'<script defer src="'+file+'"></script>';
 }).join('');
 const family=block('family'),chrome=block('chrome'),lineup=block('lineup'),detail=block('detail');
 const home=fs.readFileSync(from('index.html'),'utf8');
 const generated=generate(out,home,products,family);
 for(const [route,page] of generated){
  assert(config.rewrites.some(r=>r.source===route&&r.destination===route+'.html'),'Missing family route '+route);
  write(route+'.html',page);
 }
 write('index.html',home.replace('</head>',family+'</head>'));
 const covered=new Set();
 function visit(dir) {
  if(!fs.existsSync(from(dir)))return;
  for(const ent of fs.readdirSync(from(dir),{withFileTypes:true})){
   const file=path.join(dir,ent.name);
   if(ent.isDirectory()){visit(file);continue;}
   if(ent.isFile()&&file.endsWith('.html'))dress(file);
  }
 }
 function dress(file){
  if(!fs.existsSync(from(file))||covered.has(path.normalize(file).replace(/^\//,'')))return;
  const content=fs.readFileSync(from(file),'utf8');
  const catalog=/(?:id="(?:catalog-results|report-results)"|class="[^"]*merch-page|data-pure-page="\/(?:collections?[-/]|shop|coas))/.test(content);
  const product=/class="pack-page|data-detail-product=|data-detail-product\s/.test(content);
  const tags=(catalog?lineup:'')+(product?detail:'')+chrome;
  assert(content.includes('</head>'),'Missing head '+file);
  write(file,content.replace('</head>',tags+'</head>'));
  covered.add(path.normalize(file).replace(/^\//,''));
 }
 for(const dir of ['product','__pure_viewer','__pure_design/pages/product','__pure_design/pages/ca/product','__pure_design/variants/product','__pure_design/variants/ca/product','__pure_design/pages/shop','__pure_design/pages/collections','__pure_design/pages/collection-directory','__pure_design/pages/coas'])visit(dir);
 for(const file of ['customer-care.html','customer-care/index.html'])dress(file);
 for(const row of config.rewrites)if(/^\/(?:ca\/)?(?:product|shop|collections|collection-directory|coas|customer-care)(?:\/|$)/.test(row.source)&&row.destination.endsWith('.html')&&!row.destination.includes(':'))dress(row.destination);
 const sitemap=fs.readFileSync(from('sitemap.xml'),'utf8');
 const publicPages=[...sitemap.matchAll(/<loc>https:\/\/getpurelabs\.com(\/(?:ca\/)?(?:product|shop|collections|collection-directory|coas)(?:\/[^<]*)?)<\/loc>/g)].map(m=>m[1]);
 for(const route of publicPages){
  const rule=config.rewrites.find(r=>r.source===route&&!r.has?.length&&!r.missing?.length);
  const file=rule?rule.destination:route+'.html';
  assert(covered.has(file.replace(/^\//,'')),'Collection coverage missed '+route);
 }
 const missing=routes.filter(([,url])=>!sitemap.includes('<loc>'+origin+url+'</loc>'));
 write('sitemap.xml',sitemap.replace('</urlset>',missing.map(([,url])=>'<url><loc>'+origin+url+'</loc></url>').join('\n')+'\n</urlset>'));
 console.log('Collection review:',generated.size,'family pages,',publicPages.length,'mapped storefront routes,',covered.size,'published documents including variants.');
}
module.exports={publish,generate};
