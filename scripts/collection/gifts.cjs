'use strict';
const assert=require('node:assert/strict');
const origin='https://getpurelabs.com';
const esc=value=>String(value).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const json=data=>JSON.stringify(data).replace(/</g,'\\u003c');
// The first product in each edit opens the holiday rail. All images, pack
// choices and localized prices come from the same snapshot as the family pages.
const families={
 Peptides:['mots-c','bpc-157','tb-500','nad','kpv'],
 'GLP-1':['semaglutide','retatrutide','tirzepatide'],
 BluCu:['ghk-cu','glow','klow'],
 CoreStack:['bpc-tb-500','cjc-ipamorelin','tesa-ipa','semax-selank'],
 NeuroMist:['semax-nasal-spray','selank-nasal-spray','glow-nasal-spray','bpc-157-nasal-spray'],
 BioCaps:['bpc-157-capsules','kpv-capsules','bpc-157-kpv-capsules','dihexa-capsules'],
 HydraVeil:['ghk-cu-face-cream-snap-8','ghk-cu-face-cream'],
 Accessories:['vial-organizer','insulated-travel-pouch','silicone-vial-caps','portable-peptide-fridge'],
 Pen:['tirzepatide-pen','retatrutide-pen','glow-pen','mots-c-pen']
};
const order=['HydraVeil','NeuroMist','BluCu','Pen','BioCaps','CoreStack','Accessories','GLP-1','Peptides'];
const numeric=s=>Number(s.replace(/[^\d.]/g,''));
const mark='<svg viewBox="0 0 30 27" aria-hidden="true"><use href="#PureMark"/></svg>';
const icon=d=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" aria-hidden="true"><path d="'+d+'"/></svg>';
const box=icon('M3 7h18v5H3zM5 12v9h14v-9M12 7v14M12 7C7 7 5 6 5 4a2 2 0 0 1 4-1zM12 7c5 0 7-1 7-3a2 2 0 0 0-4-1z');
function controls(id){
 return '<div class="gg-actions" hidden><button type="button" aria-controls="'+id+'" aria-label="Previous products">'+icon('M15 5l-7 7 7 7')+'</button><button type="button" aria-controls="'+id+'" aria-label="Next products">'+icon('M9 5l7 7-7 7')+'</button></div>';
}
function short(p){
 if(p.id==='ghk-cu-face-cream-snap-8')return 'HydraVeil⁸';
 if(p.id==='ghk-cu-face-cream')return 'HydraVeil';
 if(p.id==='vial-organizer')return 'Vial Organizer';
 return p.name.replace(/ (Nasal Spray|Capsules|Premixed Pen)$/i,'');
}
function generate(doc,set,routes,assets){
 const pages=new Map(routes.filter(([family])=>family!=='Shop'));
 assert.deepEqual([...pages.keys()].sort(),Object.keys(families).sort(),'One gift selection per family');
 assert.deepEqual([...order].sort(),[...pages.keys()].sort());
 const products=new Map(),offers={};
 for(const family of order)for(const id of families[family]){
  const p=set.cards.get(id);
  assert(p?.pic && p.choices.length && !products.has(id),'Missing or duplicate gift '+id);
  const options=p.choices.map(({size,label,usd,cad})=>({size,label,usd,cad}));
  assert(options.every(v=>v.size&&numeric(v.usd)>0&&numeric(v.cad)>0),'Missing pricing for '+id);
  options.sort((a,b)=>numeric(a.usd)-numeric(b.usd));
  products.set(id,{...p,family});
  offers[id]={name:p.name,code:p.code,options};
 }
 // The same vial is photographed for both single-size and variant paths.
 // Keep the silhouette with the product, including when Quick Look clones it.
 const vials=new Set(['Peptides','GLP-1','BluCu','CoreStack']);
 function picture(p){
  const cut=vials.has(p.family)?'vial':p.family==='Accessories'?p.id:'';
  return '<span class="gg-photo"'+(cut?' data-cut="'+esc(cut)+'"':'')+' aria-hidden="true">'+p.pic+'</span>';
 }
 const nav=[...pages].map(([family,url])=>'<a href="'+url+'" data-choose="'+family+'" aria-controls="gift-picks">'+picture(products.get(families[family][0]))+'<span>'+family+'</span></a>').join('');
 function tile(p,feature){
  const choice=offers[p.id].options[0],first=families[p.family][0]===p.id;
  const price='<span class="gg-price" data-usd="'+esc(choice.usd)+'" data-cad="'+esc(choice.cad)+'">'+esc(choice.usd)+'</span>';
  return '<article data-product="'+p.id+'" data-line="'+p.family+'"'+(first?' data-pick=""':'')+(feature&&!first?' hidden':'')+'>'+
   '<a href="'+p.url+'">'+picture(p)+'<div class="gg-copy"><p>'+p.family+'</p><h3>'+esc(short(p))+'</h3>'+
   '<div>'+(p.choices.length>1?'<span>From</span> ':'')+price+'</div></div></a>'+
   '<button hidden type="button" aria-haspopup="dialog" class="gg-more" aria-label="Quick look at '+esc(short(p))+'">'+icon('M5 12h14M12 5v14')+'</button></article>';
 }
 const byPrice=[...products.values()].sort((a,b)=>numeric(offers[a.id].options[0].usd)-numeric(offers[b.id].options[0].usd));
 const main=doc.querySelector('#main');
 main.className='gift-guide';
 main.removeAttribute('data-family');
 main.innerHTML=`
 <p class="gg-notice">For laboratory research only. Not for human or animal use.</p>
 <div class="gg-intro gg-wrap">
  <h1>Shop gifts.</h1>
  <img src="/images/studio/gifts.webp" width="1800" height="1450" fetchpriority="high" alt="">
  <div><h2>Something for<br>every lab.</h2><a href="#gift-picks">Holiday picks <span aria-hidden="true">↓</span></a>
   <a href="#gift-card">Pure Gift Card <span aria-hidden="true">↓</span></a></div>
 </div>
 <section class="gg-collection" id="gift-picks" aria-labelledby="gg-head">
  <div class="gg-index"><nav class="gg-families" aria-label="Shop gifts by family">
   <a data-choose="all" href="/gifts" aria-current="true" aria-controls="gift-picks"><span class="gg-symbol">${box}</span><span>All gifts</span></a>${nav}
  </nav>${controls('gift-families')}</div>
  <div class="gg-row gg-wrap"><h2 id="gg-head" aria-live="polite"><strong>Holiday picks.</strong> <span>One from every family.</span></h2>
  <a class="gg-visit" href="/series/shop">Shop all <span aria-hidden="true">›</span></a></div>
  <div id="gift-rail" class="gg-track gg-featured" tabindex="0" role="region" aria-labelledby="gg-head">
   ${[...products.values()].map(p=>tile(p,true)).join('')}
  </div>${controls('gift-rail')}
 </section>
 <section class="gg-budget" id="by-price" aria-labelledby="gg-prices">
  <div class="gg-wrap gg-row"><h2 id="gg-prices"><strong>Shop by price.</strong> <span>Find your range.</span></h2>
   <div role="group" class="gg-bands" aria-label="Starting price" hidden>
    <button type="button" aria-pressed="true">Under $50</button><button type="button" aria-pressed="false">$50 – $100</button><button type="button" aria-pressed="false">Over $100</button>
   </div>
  </div>
  <div id="gift-budget" class="gg-track gg-small" tabindex="0" role="region" aria-labelledby="gg-prices">${byPrice.map(p=>tile(p,false)).join('')}</div>
  <span class="sr" role="status" id="gg-count"></span>${controls('gift-budget')}
 </section>
 <section class="gg-wrap gg-card" id="gift-card">
  <div><p>Pure Gift Card</p><h2>Let them choose.</h2><a class="pill" href="/gift-cards">Explore gift cards</a></div>
  <div class="gg-credit" aria-hidden="true"><i></i><i></i><i>${mark}</i></div>
 </section>
 <nav class="gg-wrap gg-links" aria-label="Shopping help"><h2>Quick links</h2>
  <a href="/shipping-policy">Shipping</a><a href="/coas">Lab reports</a><a href="/customer-care">Contact support</a><a href="/series/shop">Shop all products</a>
 </nav>
 <dialog id="gg-dialog" aria-labelledby="gg-title">
  <button type="button" class="gg-close" aria-label="Close quick look" autofocus>${icon('M6 6l12 12M6 18L18 6')}</button>
  <div class="gg-detail"><div class="gg-object"><div class="gg-canvas"></div><input aria-label="Rotate product" type="range" min="-180" max="180" step="1" value="0"></div>
   <div class="gg-options"><p id="gg-kind"></p><h2 id="gg-title"></h2><p class="gg-total" aria-live="polite"></p>
   <label><span>Choose a size</span><select></select></label>
   <a href="/series/shop" class="pill">View product</a><small>Illustrative rendering. For laboratory research only. Not for human or animal use.</small></div>
  </div>
 </dialog>
 <script type="application/json" id="gg-data">${json(offers)}</script>`;
 main.querySelector('.gg-families').id='gift-families';
 const url=origin+'/gifts';
 doc.title='Shop Gifts | Pure';
 doc.querySelector('link[rel="canonical"]').href=url;
 const desc='Explore holiday picks across all nine Pure collections, compare starting prices and browse gift cards. For laboratory research only. Not for human or animal use.';
 for(const [key,content] of Object.entries({description:desc,'og:description':desc,'twitter:description':desc,'og:title':doc.title,'twitter:title':doc.title,'og:url':url,'og:image':origin+'/images/studio/gifts.webp','twitter:image':origin+'/images/studio/gifts.webp'})){
  const attr=key.startsWith('og:')?'property':'name';
  const meta=doc.head.querySelector('meta['+attr+'="'+key+'"]')||doc.createElement('meta');
  meta.setAttribute(attr,key);meta.content=content;
  if(!meta.parentElement)doc.head.append(meta);
 }
 doc.head.querySelector('script[type="application/ld+json"]').textContent=json({'@context':'https://schema.org','@type':'CollectionPage',name:doc.title,url,description:desc,
  mainEntity:{'@type':'ItemList',itemListElement:order.map((family,i)=>({'@type':'ListItem',position:i+1,url:origin+products.get(families[family][0]).url}))}});
 return '<!DOCTYPE html>'+doc.documentElement.outerHTML.replace('</head>',()=>assets+'</head>');
}
module.exports={generate,families};
