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
const openings={Shop:'carton',Peptides:'glass','GLP-1':'glp1',BluCu:'blucu',Stack:'stack',Mist:'mist',Caps:'caps',Veil:'jar',Accessories:'case',Pen:'pen'};
const profiles = {
 Shop:['Explore the collection.','Research materials and laboratory supplies.','retatrutide ghk-cu semax-nasal-spray bpc-157-capsules ghk-cu-face-cream retatrutide-pen vial-organizer'],
 Peptides:['Explore the lineup.','Individual compounds and blends, by vial size.','retatrutide tirzepatide semaglutide ghk-cu bpc-157 mots-c tb-500 nad','Vials'],
 'GLP-1':['Explore the lineup.','Retatrutide, Tirzepatide and Semaglutide. Compare vial sizes side by side.','retatrutide tirzepatide semaglutide'],
 BluCu:['Explore the copper collection.','See GHK-Cu on its own and in blends.','ghk-cu glow klow'],
 Stack:['Explore the lineup.','Single compounds and blends, side by side.','bpc-tb-500 glow klow mots-c tb-500 cjc-ipamorelin tesa-ipa semax-selank'],
 Mist:['Explore the sprays.','Semax, Selank and more in spray form.','semax-nasal-spray selank-nasal-spray glow-nasal-spray bpc-157-nasal-spray','Nasal sprays'],
 Caps:['Explore the capsules.','Individual compounds and blends in capsules.','bpc-157-capsules kpv-capsules bpc-157-kpv-capsules','Capsules'],
 Veil:['Two formulas, side by side.','GHK-Cu face creams with and without Snap-8.','ghk-cu-face-cream ghk-cu-face-cream-snap-8','Creams'],
 Accessories:['Explore the essentials.','Storage, organization and laboratory supplies.','vial-organizer insulated-travel-pouch silicone-vial-caps portable-peptide-fridge bac-3 bac-10','Supplies'],
 Pen:['Explore the pens.','Explore the premixed pen collection.','retatrutide-pen tirzepatide-pen glow-pen mots-c-pen','Pens']
};
const searchTitles={
 Shop:'Shop Research Peptides & Lab Supplies',
 Peptides:'Research Peptide Vials by Compound & Size',
 'GLP-1':'Retatrutide, Tirzepatide & Semaglutide Peptides',
 BluCu:'GHK-Cu Peptide, GLOW & KLOW Blends',
 Stack:'Research Peptide Blends & Stacks',
 Mist:'Peptide Nasal Sprays for Research',
 Caps:'Peptide Capsules for Research',
 Veil:'GHK-Cu Creams With & Without Snap-8',
 Accessories:'Peptide Vial Storage & Lab Supplies',
 Pen:'Premixed Peptide Pens for Research'
};
const families={Vials:'Peptides','Nasal sprays':'Mist',Capsules:'Caps',Creams:'Veil',Pens:'Pen',Supplies:'Accessories'};
const arrow=dir=>'<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20"><path d="'+(dir<0?'M15 5L8 12L15 19':'M9 5L16 12L9 19')+'" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg>';
function packageOptions(products) {
 // The main product viewer accepts a strength key. Standalone pack pages
 // accept the full pack string instead, including its printed unit count.
 const {formatUsdCents}=require('../../display-pricing.js');
 const {packDisplay}=require('../../nextzy-app/lib/supply-prices.ts');
 const {productImage}=require('../../nextzy-app/lib/product-markup.ts');
 const reports=require('../../data/supplier-coas.json').reports.filter(require('../../supplier-coas.js').validReport);
 const data=new Map(products.map(p=>[p.id,p.variants.map(v=>{
  const cents=Math.round((v.priceUSD??v.price)*100);
  return {size:v.size,label:v.sizeLabel||v.size,image:productImage(p,v.size),
   usd:formatUsdCents(cents),cad:formatUsdCents(cents,{currency:'CAD'}),
   report:reports.some(r=>r.product_id===p.id&&r.size===v.size)||undefined};
 })]));
 for(const type of ['vials','nasal-sprays','capsules','creams','pens','supplies']){
  for(const row of require('../../nextzy-app/lib/variants/'+type+'.json')){
   const id='format-'+(type==='vials'?'products':type)+'-'+encodeURIComponent(row.name);
   const native=data.get(row.productId);
   const choices=native||[];
   for(const key of row.variants){
    const [amount,count]=key.split(' / ');
    if(native&&count&&!/^1 (Vial|Bottle)$/.test(count))continue;
    const size=native?amount:key;
    const usd=packDisplay(id,key,'USD'),cad=packDisplay(id,key,'CAD');
    if(!usd||!cad||choices.some(v=>v.size===size))continue;
    choices.push({size,label:size,usd,cad,scheduled:!!native});
   }
   if(!native&&choices.length){
     data.set(row.name,choices);
     // Commercial format keys retain the exact formulation in the price file.
     if(type==='creams')data.set(row.name.includes('Snap-8')?'ghk-cu-face-cream-snap-8':'ghk-cu-face-cream',choices);
    }
  }
 }
 const natural=new Intl.Collator('en',{numeric:true});
 for(const choices of data.values()){
  choices.sort((a,b)=>natural.compare(a.label,b.label));
  for(const v of choices)v.label=v.label.replace(/(\d)\s*(mg|mcg|ml|iu)\b/ig,
   (_,n,u)=>n+'\u00a0'+({ml:'mL',iu:'IU'}[u.toLowerCase()]||u.toLowerCase()));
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
  const choices=options.get(id)||options.get(name)||[];
  const label=[...new Set(choices.map(v=>v.label.split(' / ')[0]))].join(' · ');
  const code=products.find(p=>p.id===id)?.code;
  cards.set(id,{id,type:blends.includes(id)?'Blends':type,name,pic,prices,label,choices,code,url:'/product/'+id});
 }
 const film=doc.querySelector('#corestack video[src]');
 const photos={Mist:doc.querySelector('#tiles .nasal .hand-shot')?.outerHTML,Pen:doc.querySelector('#tiles .pen .hand-shot')?.outerHTML};
 return {cards,catalog,photos,film:film&&{src:film.getAttribute('src'),poster:film.dataset.still||film.getAttribute('poster')}};
}
function collectionMarkup(name,set) {
 const [heading,deck,priority,type]=profiles[name];
 const ids=new Set(priority.split(' '));
 for(const [category,,id] of set.catalog)if(category===type||name==='Shop')ids.add(id);
 const list=[...ids].map(id=>{const item=set.cards.get(id);assert(item,'Missing featured item '+id);return item;});
 const first=list[0];
 const strip=name==='Shop'?routes.slice(1).map(([family,url])=>({...set.cards.get(profiles[family][2].split(' ')[0]),name:family,url})):list.slice(0,8);
 // Keep the published label and its packshot together at every scale.
 const shorthand=p=>p.name.replace(/ (Nasal Spray|Capsules|Premixed Pen)$/,'')
  .replace('GHK-Cu Face Cream (w/ Hyaluronic Acid & Snap-8)','Veil⁸')
  .replace('GHK-Cu Face Cream (w/ Hyaluronic Acid)','Veil')
  .replace('Clear Plastic Multi-Vial Case','Vial Case');
 const rail=strip.map(p=>'<a href="'+p.url+'">'+p.pic+'<span>'+html(shorthand(p))+'</span></a>').join('');
 const groupNames=[...new Set(list.map(p=>p.type))];
 const filters=groupNames.length>1?'<div class="family-filter" role="group" aria-label="Filter products">'+['All',...groupNames].map((f,i)=>'<button type="button" data-type="'+html(f)+'" aria-pressed="'+(!i)+'">'+html(f)+'</button>').join('')+'</div>':'';
 const lineup=list.map(p=>{
  const formula=p.id==='ghk-cu-face-cream-snap-8'?'With Snap-8':p.id==='ghk-cu-face-cream'?'Original':'';
  const status=p.choices.some(x=>x.report)?'Supplier reports by size':p.type==='Supplies'?'Product support':'No report listed';
  return `<article data-item="${p.id}" data-group="${html(p.type)}">
  <a class="family-art" aria-label="View ${html(p.name)}" href="${p.url}">${p.pic}</a>
  <button type="button" data-pair="${p.id}" aria-label="Compare ${html(p.name)}" title="Compare ${html(p.name)}"><svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="4" width="7" height="16" rx="2"/><rect x="14" y="4" width="7" height="16" rx="2"/></svg></button>
  <h3><a href="${p.url}">${html(p.name)}</a></h3>
  <p class="family-spec">${formula?formula+' · ':''}${html(p.label||p.type)}</p>
  ${p.prices}
  <small class="family-record">${status}</small>
  <div class="family-links"><a href="${p.url}" class="pill">Learn more<span class="sr">: ${html(p.name)}</span></a><a href="${p.url}#configure">Choose ${arrow(1)}</a></div></article>`;
 }).join('');
 const tabs=list.slice(0,4).map((p,i)=>'<button data-feature="'+p.id+'" type="button" aria-pressed="'+(!i)+'">'+html(shorthand(p))+'</button>').join('');
 const portraitIDs={
  Shop:['ghk-cu','semax-nasal-spray','bpc-157-capsules'],
  Peptides:['ghk-cu','mots-c','bpc-157'],
  Stack:['bpc-tb-500','tb-500','mots-c'],
  Pen:['retatrutide-pen','tirzepatide-pen'],
  Accessories:['vial-organizer','insulated-travel-pouch']
 };
 const models=portraitIDs[name]?.map(id=>set.cards.get(id))||list.slice(0,3);
 const portrait=models.map((p,i)=>'<div>'+p.pic.replace(/loading="lazy"/g,'loading="eager"'+(!i?' fetchpriority="high"':''))+'</div>').join('');
 const choices=Object.fromEntries(list.map(p=>[p.id,{options:p.choices,code:p.code}]));
 const related=routes.filter(([key])=>key!==name&&key!=='Shop').sort(([a],[b])=>Number(b===families[first.type])-Number(a===families[first.type]));
 const featured=name==='Shop'?['Peptides','Mist','Veil']:name==='GLP-1'?['Peptides','Pen','Accessories']:name==='BluCu'?['Veil','Stack','Peptides']:name==='Accessories'?['Peptides','Pen','Stack']:['Accessories','Peptides','BluCu','Stack'].filter(x=>x!==name).slice(0,3);
 const more=featured.map(key=>{const [,url]=related.find(([k])=>k===key);return '<a href="'+url+'">'+set.cards.get(profiles[key][2].split(' ')[0]).pic+'<span>'+key+arrow(1)+'</span></a>';}).join('');
 // Vary the chapter by the decision a family actually requires.
 const study={
  Shop:['One name. Three formats.','Semax appears in three parts of the catalog. Start with the container to find the right listing.','reading-peptide-names-and-suffixes','Reading names and suffixes','focus-stack','Reading neuropeptide studies',
   [['semax','Vial','Compare amounts per vial.'],['semax-nasal-spray','Spray','Check the label on each bottle.'],['semax-pen','Pen','Compare the number of pens in each pack.']]],
  Peptides:['What’s in a vial?','A plus sign can mean a blend in one vial or a set of separate vials. Check how the components are packaged.','single-materials-and-blends','Single materials and blends','recovery-protocol','Reading recovery studies',
   [['bpc-157','One compound','BPC-157 comes in a single vial.'],['bpc-tb-500','One blend','Wolverine lists two amounts for BPC-157 and TB-500 in one vial.'],['bpc-157-tb-500-kpv','Three vials','This set keeps BPC-157, TB-500 and KPV in separate vials.']]],
  'GLP-1':['Find a size in common.','Choose a labeled quantity to see which vials share it. Each entry opens at the selected size.','semaglutide-tirzepatide-retatrutide-comparison','Compare the three compounds','metabolic-architecture','Receptor signaling in research'],
  BluCu:['Count the components.','GHK-Cu appears on its own and in two blends. The amount shown for each blend is the total mass per vial.','glow-vs-klow','What changes from Glow to KLOW?','cellular-longevity','Reading copper peptide studies',
   [['ghk-cu','GHK-Cu','One compound. Two vial sizes.','1'],['glow','Glow','Three components in one 70 mg vial.','3'],['klow','KLOW','Four components in one 80 mg vial.','4']]],
  Stack:['Read the two labels.','Glow lists 70 mg for the entire blend. Wolverine lists 5 mg / 5 mg for its two components, BPC-157 and TB-500.','bpc-157-vs-tb-500','Compare BPC-157 and TB-500','recovery-protocol','Reading recovery studies'],
  Mist:['What’s in a pack?','The Semax and Selank spray labels show different amounts per bottle. Both listings offer packs of 1, 3, 5 or 10 bottles.','selank-and-semax-research-records','Semax and Selank records','focus-stack','Reading neuropeptide studies'],
  Caps:['Count the capsules.','For BPC-157, the first number on the label counts capsules in one bottle. The second counts bottles in the pack.','batch-numbers-and-lot-labels','Reading batch and lot labels','micro-dosing','Measurement precision'],
  Veil:['What does the 8 mean?','Both creams pair GHK-Cu with hyaluronic acid. The raised 8 identifies the formula with Snap-8.','investigating-mismatched-peptide-records','Checking mismatched records','cellular-longevity','Reading copper peptide studies',
   [['ghk-cu-face-cream','Veil','Original. Available in 30 mL and 60 mL jars.'],['ghk-cu-face-cream-snap-8','Veil⁸','With Snap-8. Available in 60 mL jars.']]],
  Accessories:['Which case fits?','Count the slots and check the vial size. Vials are sold separately.','storage-records-for-research-peptides','Storage records for research materials','cold-chain','Reading a temperature record',
   [['vial-organizer','10 slots','A clear case for ten 3 mL vials. The exterior measures 67 × 46 × 41 mm.'],['insulated-travel-pouch','9 slots','A zippered case with space for six 3 mL vials and three 10 mL vials.']]],
  Pen:['One pen or a pack?','Reta pens carry a 16 mg or 40 mg label. Tirzepatide pens carry a 40 mg label. Both come in packs of 1, 3, 5 or 10.','reading-peptide-names-and-suffixes','Reading product names and suffixes','micro-dosing','Measurement precision']
 }[name];
 const [topic,context,slug,reading,issue,issueTitle,comparisons]=study;
 const studyText='<div class="family-text"><h2 id="study-title">'+html(topic)+'</h2><p>'+html(context)+'</p><a href="/research-documentation/'+slug+'">'+html(reading)+arrow(1)+'</a></div>';
 let example='',mode='side';
 if(comparisons){
  mode='matrix';
  const cells=comparisons.map(([id,label,description,number])=>{
   const p=set.cards.get(id);
   const art=number?'<strong aria-hidden="true">'+number+'</strong>':p.pic;
   return '<a href="'+p.url+'">'+art+'<h3>'+html(label)+arrow(1)+'</h3><p>'+html(description)+'</p></a>';
  });
  example='<div class="family-examples" style="--examples:'+cells.length+'">'+cells.join('')+'</div>';
 }else if(name==='GLP-1'){
  const keys=Array.from(new Set(list.flatMap(p=>p.choices.map(v=>v.size)))).sort((a,b)=>parseFloat(a)-parseFloat(b));
  const controls=keys.map((key,i)=>'<button type="button" data-amount="'+html(key)+'" aria-pressed="'+(!i)+'">'+html(key.replace('mg',' mg'))+'</button>');
  example='<div class="family-sizes"><div role="group" aria-label="Amount per vial">'+controls.join('')+'</div><div aria-live="polite" class="family-matches"></div></div>';
 }else if(name==='Caps'){
  const packs=first.choices.map(v=>[v.size,parseInt(v.size,10),parseInt(v.size.split(' / ')[1],10)]);
  const counters=(key,label)=>'<label>'+label+'<select>'+[...new Set(packs.map(p=>p[key]))].map(n=>'<option>'+n+'</option>').join('')+'</select></label>';
  example='<div class="family-count" data-bottles="'+first.id+'">'+counters(1,'Capsules per bottle')+counters(2,'Bottles')+'<output aria-live="polite"></output><a href="'+first.url+'">View pack '+arrow(1)+'</a></div>';
 }else if(name==='Stack'&&set.film){
  mode='film';
  example='<video muted controls playsinline preload="none" width="1920" height="1080" src="'+html(set.film.src)+'" poster="'+html(set.film.poster)+'" aria-label="Glow 70 mg and Wolverine 5 mg / 5 mg packaging"></video>';
 }else if(set.photos[name]){
  mode='held '+(name==='Pen'?'pen':'nasal');
  example='<div class="family-hand">'+set.photos[name]+'</div>';
 }else example=first.pic;
 const chapter='<section class="family-study '+mode+'" id="field-guide" aria-labelledby="study-title"><div class="family-wrap">'+studyText+example+'</div></section>';
 const journal='<div class="family-wrap"><a class="family-reading" href="/guides/'+issue+'"><img src="/images/carousel/'+issue+'.webp" width="1600" height="900" alt="" loading="lazy" decoding="async"><div><p>From the Journal</p><h2>'+html(issueTitle)+'.</h2><span>Read the story '+arrow(1)+'</span></div></a></div>';
 const directory={
  Shop:['Inside the collection.','From glass vials to creams and sprays.'],
  Accessories:['In its place.','Ten individual slots in a clear case.'],
  Peptides:['Under the cap.','Compare the labels and amounts on individual vials.']
 }[name];
 const actions='<div><a href="#lineup" class="pill">Explore lineup</a><button type="button" class="family-compare">Compare '+arrow(1)+'</button></div>';
 const directoryHeader='<section class="family-directory family-wrap"><div><h1>'+name+'</h1><p>'+html(deck)+'</p></div>'+actions+'</section>';
 const opening=`<section class="family-head family-wrap px-opening" data-plate="${openings[name]}"${directory?' data-featured=""':''}>
 <div class="px-art" aria-hidden="true"><img alt="" width="2048" height="1320" fetchpriority="high" src="/images/studio/${openings[name]}-a.webp"></div>
 <div class="family-intro">${directory?'<h2>'+directory[0]+'</h2><p>'+directory[1]+'</p>':'<h1>'+name+'</h1><p>'+html(deck)+'</p>'}
 ${directory?'<div><a class="pill" href="#closer-look">A closer look</a></div>':actions}</div>
 <div class="family-portrait" aria-hidden="true">${portrait}</div>
 </section>`;
 return `<p class="family-notice">For laboratory research only. Not for human or animal use. <a href="/coas">Verify a lot ${arrow(1)}</a></p>
 ${directory?directoryHeader:opening}
 <nav aria-label="${name} shortcuts" class="family-shortcuts">${rail}</nav>
 <nav class="family-local" aria-label="${name} sections"><div class="family-wrap"><strong>${name}</strong><a href="#lineup">Lineup</a><a href="#closer-look">A closer look</a><a href="#field-guide">Guide</a><button type="button" class="family-compare">Compare ${arrow(1)}</button></div></nav>
 <section class="family-shelf" id="lineup" aria-labelledby="lineup-title">
 <div class="family-wrap family-row"><h2 id="lineup-title">${heading}</h2></div>
 ${filters}<div class="family-track" tabindex="0" aria-label="${name} lineup">${lineup}</div>
 <div class="family-wrap family-controls"><span role="status"></span><button type="button" aria-label="Previous products">${arrow(-1)}</button><button type="button" aria-label="Next products">${arrow(1)}</button></div></section>
 ${directory?opening:''}
 <section id="closer-look" class="family-wrap family-focus" aria-labelledby="look-title"><h2 id="look-title">A closer look.</h2>
 <div class="family-tabs" role="group" aria-label="Featured products">${tabs}</div>
 <div class="family-stage"><div class="family-subject">${first.pic}</div>
 <div class="family-caption"><p>${name}</p><h3>${html(first.name)}</h3>
 <div class="family-choice">${html(first.label||first.type)}</div>
 <div class="family-offer" aria-live="polite"><span></span><a href="/coas">Lab reports</a></div>
 <a class="pill" href="${first.url}#configure">Choose options</a></div></div></section>
 <script id="family-options" type="application/json">${JSON.stringify(choices).replace(/</g,'\\u003c')}</script>
 ${chapter}
 <section class="family-help"><div class="family-wrap"><h2>Product information.</h2>
 <details name="answers"><summary>What does the label show?</summary><p>Check the printed identity and quantity against the selected format. Package images are illustrative. <a href="/#catalog">Browse the catalog</a></p></details>
 <details name="answers"><summary>How can I check a report?</summary><p>Match the product, quantity and lot number to the record. Supplier reports apply to the sample tested. They do not verify an individual order. <a href="/coas">Find a report</a></p></details>
 <details name="answers"><summary>Where can I get help?</summary><p>For a missing record, a label discrepancy or a question about an order, <a href="/customer-care">contact Pure</a>.</p></details></div></section>
 ${journal}
 <section class="family-wrap family-related"><h2>More from Pure.</h2><div>${more}</div></section>
 <dialog class="family-modal" aria-labelledby="compare-title"><button aria-label="Close comparison" class="family-dismiss">×</button><h2 id="compare-title">Compare ${name}.</h2><div class="family-switch" role="group" aria-label="Visible products"><button type="button" aria-label="Show first two products">${arrow(-1)}</button><button type="button" aria-label="Show last two products">${arrow(1)}</button></div>
 <div class="family-pairs" aria-label="Compared products"></div>
 <p>Supplier reports describe tested samples. Check the lot on your label before relying on a report. <a href="/customer-care">Get help</a></p><p>For laboratory research only. Not for human or animal use.</p></dialog>`;
}
function generate(out,home,products,assets,giftAssets){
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
  assert(searchTitles[name],'Missing search title '+name);
  doc.title=searchTitles[name]+' | PURE Labs';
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
 if(giftAssets)files.set('/gifts',require('./gifts.cjs').generate(doc,set,routes,giftAssets));
 dom.window.close();
 return files;
}
function publish(out,config,products){
 const from=filename=>path.join(out,filename);
 const write=(filename,bytes)=>{fs.mkdirSync(path.dirname(from(filename)),{recursive:true});fs.writeFileSync(from(filename),bytes);};
 const block=name=>(['atmosphere','orbit','optics-reel'].includes(name)?['js']:['css','js']).map(ext=>{
  const filename=name+'.'+ext;
  let code=fs.readFileSync(path.join(__dirname,filename),'utf8');
  if(name==='account'){
   if(ext==='css')code+='\n'+fs.readFileSync(path.join(__dirname,'partner-account.css'),'utf8');
   else code=code.replace('identityMark()',()=>JSON.stringify(require('./identity-mark.js')()));
  }
  const min=require('esbuild').transformSync(ext==='js'?require('../pure-brand.cjs').javascript(code):code,{loader:ext,minify:true,target:'es2020',charset:'utf8',...(name==='account'&&ext==='css'?{supported:{nesting:false}}:{})}).code;
  const file='/assets/collection/'+createHash('sha256').update(min).digest('hex').slice(0,12)+'-'+filename;
  write(file,min);
  return ext==='css'?'<link rel="stylesheet" href="'+file+'">':'<script defer src="'+file+'"></script>';
 }).join('');
 const family=block('family'),chrome=block('chrome'),lineup=block('lineup'),detail=block('detail');
 const home=fs.readFileSync(from('index.html'),'utf8');
 const orbit=block('orbit'), turntable=block('turntable');
 const exposure=block('exposure');
 for(const name of new Set(Object.values(openings)))for(const pass of ['a','b','z']){
  const file='images/studio/'+name+'-'+pass+'.webp';
  write(file,fs.readFileSync(path.join(__dirname,'../..',file)));
 }
 write('images/studio/gifts.webp',fs.readFileSync(path.join(__dirname,'../../images/studio/gifts.webp')));
 const generated=generate(out,home,products,family+orbit+block('atmosphere')+block('cinema')+exposure,family+orbit+block('gifts')+block('card-art'));
 const lot=block('lot')+require('./lot.cjs').manifest(home,generated.get('/series/shop'));
 const reels=block('optics-reel')+block('reel');
 for(const {art} of require('./issues.json')){
  assert(/^[a-z]+$/.test(art));
  const file='images/editorial/'+art+'.webp';
  const bytes=fs.readFileSync(path.join(__dirname,'../..',file));
  assert.equal(bytes.toString('ascii',8,12),'WEBP');
  write(file,bytes);
 }
 const journal=require('./journal.cjs').generate(home,block('journal')+reels);
 assert(config.rewrites.some(r=>r.source==='/journal'&&r.destination==='/journal.html'));
 for(const id of ['featured','research','field-notes','tools','archive','news'])assert(journal.includes('id="'+id+'"'),'Missing Journal section '+id);
 write('journal.html',journal);
 for(const [route,page] of generated){
  assert(config.rewrites.some(r=>r.source===route&&r.destination===route+'.html'),'Missing family route '+route);
  write(route+'.html',page);
 }
 write('index.html',home.replace('</head>',family+reels+'</head>'));
 // Restrict each page to its own validated public sample records. The
 // two Recon volumes share a viewer, so keep both identities in that case.
 const records=require('../../data/supplier-coas.json').reports.filter(require('../../supplier-coas.js').validReport);
 function reportData(id){
  if(!id)return '';
  const ids=['bac-3','bac-10'].includes(id)?['bac-3','bac-10']:[id];
  const data=records.filter(row=>ids.includes(row.product_id)).map(
   ({product_id,size,lab_name,report_id,report_date,lot,document_url,document_pages})=>
   ({product_id,size,lab_name,report_id,report_date,lot,document_url,document_pages}));
  return '<script type="application/json" id="pure-matched-reports">'+JSON.stringify(data).replace(/</g,'\\u003c')+'</script>';
 }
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
  const catalog=/(?:^|\/)(?:shop|collections|collection-directory|assortment|coas)(?:\/|\.html$)/.test(file)||/(?:id="(?:catalog-results|report-results)"|class="[^"]*merch-page|data-pure-page="\/(?:collections?[-/]|shop|coas))/.test(content);
  const product=/class="pack-page|data-detail-product=|data-detail-product\s/.test(content);
  const id=content.match(/id="viewer-title-([a-z0-9-]+)"/)?.[1];
  const tags=(content.includes('class="issue-optics"')?reels:'')+(catalog?lineup:'')+(product?detail:'')+(id||product?orbit+turntable+exposure:'')+(id||product||catalog?lot:'')+chrome+reportData(id);
  assert(content.includes('</head>'),'Missing head '+file);
  write(file,content.replace('</head>',tags+'</head>'));
  covered.add(path.normalize(file).replace(/^\//,''));
 }
 for(const dir of ['product','__pure_viewer','__pure_design/pages/product','__pure_design/pages/ca/product','__pure_design/variants/product','__pure_design/variants/ca/product','__pure_design/pages/shop','__pure_design/pages/collections','__pure_design/pages/collection-directory','__pure_design/pages/coas','__pure_design/pages/assortment','__pure_design/pages/search','__pure_design/pages/ca/search'])visit(dir);
 for(const [slug] of require('../series/render.cjs').gallery){
  for(const prefix of ['','fr/'])dress(prefix+'guides/'+slug+'.html');
 }
 for(const file of ['search.html','customer-care.html','customer-care/index.html'])dress(file);
 for(const row of config.rewrites)if(/^\/(?:ca\/)?(?:product|shop|collections|collection-directory|assortment|search|coas|customer-care)(?:\/|$)/.test(row.source)&&row.destination.endsWith('.html')&&!row.destination.includes(':'))dress(row.destination);
 // Server-rendered catalog searches are assembled outside public-build.
 const shell=path.join(__dirname,'../../lib/public-catalog-shell.html');
 const html=fs.readFileSync(shell,'utf8').replace(/<!-- collection assets -->[\s\S]*?<!-- end collection assets -->/g,'');
 assert(html.includes('<!-- public-catalog-results -->')&&html.includes('</head>'));
 const {productImage}=require('../../nextzy-app/lib/product-markup.ts');
 const thumbnails=products.map(p=>({id:p.id,name:p.name,variants:p.variants.map(v=>({size:v.size,image:productImage(p,v.size)}))}));
 const images='<script type="application/json" id="pure-commerce-data">'+JSON.stringify({products:thumbnails}).replace(/</g,'\\u003c')+'</script>';
 fs.writeFileSync(shell,html.replace('</head>','<!-- collection assets -->'+images+lineup+lot+chrome+'<!-- end collection assets --></head>'));
 require('./verify.cjs').publish({out,config,home,family,lot,lineup,chrome,verify:block('verify'),shell});
 for(const color of ['ocean','iris','ruby','graphite']){
  const file='images/studio/gift-'+color+'.jpg';
  write(file,fs.readFileSync(path.join(__dirname,'../..',file)));
 }
 write('gift-cards.html',require('./gift-card.cjs').generate(home,family+block('card-art')+block('gift-card')));
 write('partner-program.html',require('./partner.cjs').generate(home,family+block('partner')));
 const identity=chrome+block('account');
 for(const file of ['account.html','monthly-orders.html']){
  if(!fs.existsSync(from(file)))continue;
  const page=fs.readFileSync(from(file),'utf8').replace(/<!-- account assets -->[\s\S]*?<!-- end account assets -->/g,'');
  write(file,page.replace('</head>','<!-- account assets -->'+identity+'<!-- end account assets --></head>'));
 }
 const sitemap=fs.readFileSync(from('sitemap.xml'),'utf8');
 const publicPages=[...sitemap.matchAll(/<loc>https:\/\/getpurelabs\.com(\/(?:ca\/)?(?:product|shop|collections|collection-directory|coas)(?:\/[^<]*)?)<\/loc>/g)].map(m=>m[1]);
 for(const route of publicPages){
  const rule=config.rewrites.find(r=>r.source===route&&!r.has?.length&&!r.missing?.length);
  const file=rule?rule.destination:route+'.html';
  assert(covered.has(file.replace(/^\//,'')),'Collection coverage missed '+route);
 }
 const missing=[...routes,['Journal','/journal'],['Gifts','/gifts']].filter(([,url])=>!sitemap.includes('<loc>'+origin+url+'</loc>'));
 write('sitemap.xml',sitemap.replace('</urlset>',missing.map(([,url])=>'<url><loc>'+origin+url+'</loc></url>').join('\n')+'\n</urlset>'));
 require('./check-coverage.cjs').check(out,config,products);
 console.log('Collection review:',routes.length,'family pages, gift guide,',publicPages.length,'mapped storefront routes,',covered.size,'published documents including variants.');
}
module.exports={publish,generate};
