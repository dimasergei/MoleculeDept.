'use strict';
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const english=require('./articles.json');
const french=require('./articles.fr.json');
const escape=str=>str.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const origin='https://getpurelabs.com';
const topics={
 Performance:'Performance','Skin & Hair':'Peau et cheveux','Body Comp':'Composition corporelle',
 Cognitive:'Cognition',Hardware:'Matériel',Transparency:'Transparence','Daily Wellness':'Bien-être quotidien',
 Delivery:'Administration',Curated:'Sélection'
};
function nameOf([slug,heading],fr){
 if(fr)return french[slug].title;
 if(slug==='reading-coa')return 'Reading a COA';
 return heading.toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
}
function renderIssue(issues,index,mark,style,fr){
 const issue=issues[index];
 const [slug,,category,,,href]=issue;
 const {sections,sources,dek}=(fr?french:english)[slug];
 const lang=fr?'fr-CA':'en-CA', prefix=fr?'/fr':'', home=fr?'/?lang=fr':'/';
 const title=escape(nameOf(issue,fr)),topic=escape(fr?topics[category]:category);
 const minutes=Math.ceil([dek,...sections.map(s=>s.body)].join(' ').split(/\s+/).length/210);
 const art='/images/carousel/'+slug+'.webp';
 const all=fr?'Tous les guides':'All guides';
 const verify=fr?'Voir les certificats':'View certificates';
 const summary=escape(dek);
 const alt=fr?'en-CA':'fr-CA',alternate=(fr?'':'/fr')+href;
 const body=sections.map(({title,body,refs})=>{
  const citations=refs.map(n=>{
   assert(Number.isInteger(n)&&sources[n-1],'Invalid source number in '+slug);
   return '<a href="#source-'+n+'" aria-label="Source '+n+'">'+n+'</a>';
  }).join(', ');
  return '<section><h2>'+escape(title)+'</h2><p>'+escape(body).split(/\n\n/).join('</p><p>')+'<sup>'+citations+'</sup></p></section>';
 }).join('\n');
 const bibliography=sources.map(({title,url},i)=>{
  assert.equal(new URL(url).protocol,'https:');
  return '<li id="source-'+(i+1)+'"><a href="'+escape(url)+'">'+escape(title)+'</a></li>';
 }).join('\n');
 const related=[1,2].map(offset=>{
  const next=issues[(index+offset)%issues.length];
  return '<a href="'+prefix+next[5]+'"><img loading="lazy" src="/images/carousel/'+next[0]+'.webp" width="1600" height="900" alt=""><small>'+escape(fr?topics[next[2]]:next[2])+'</small><strong>'+escape(nameOf(next,fr))+'</strong></a>';
 }).join('');
 return `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | PURE Journal</title>
<meta name="description" content="${summary}">
<link rel="canonical" href="${origin+prefix+href}">
<link rel="alternate" hreflang="en-CA" href="${origin+href}">
<link rel="alternate" hreflang="fr-CA" href="${origin}/fr${href}">
<meta property="og:type" content="article"><meta property="og:title" content="${title} | PURE Journal">
<meta property="og:url" content="${origin+prefix+href}"><meta property="og:description" content="${summary}">
<meta property="og:image" content="${origin+art}"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="${style}">
</head><body>
<header><nav class="wide" aria-label="Menu">
<a class="home" href="${home}" aria-label="${fr?'Accueil PURE':'PURE home'}"><svg viewBox="0 0 30 27" aria-hidden="true">${mark}</svg></a>
<a class="journal" href="${home}#showcase">PURE Journal</a>
<a class="index" href="${home}#showcase">${all}</a>
<a href="/coas">${fr?'Vérifier':'Verify'}</a>
<a href="${home}#catalog">${fr?'Boutique':'Shop'}</a>
<a hreflang="${alt}" lang="${alt}" href="${alternate}">${fr?'English':'Français'}</a>
</nav></header>
<main><article>
<div class="intro wide">
<small>${topic} <span>·</span> ${fr?minutes+' min de lecture':minutes+' min read'}</small>
<h1>${title}</h1><p>${summary}</p>
</div>
<img class="feature wide" fetchpriority="high" width="1600" height="900" src="${art}" alt="">
<div class="story">${body}
${slug==='reading-coa'?'<a class="pill" href="/coas">'+verify+'</a>':''}
<section class="sources"><h2>Sources</h2><ol>${bibliography}</ol></section>
</div></article>
<aside class="wide"><div class="line"><h2>${fr?'À lire aussi':'More from PURE Journal'}</h2><a href="${home}#showcase">${all} ›</a></div><div class="more">${related}</div></aside>
</main>
<footer><div class="wide">
<p>${fr?'Produits destinés uniquement à la recherche en laboratoire. Ne pas utiliser chez les humains ni les animaux.':'Products are for laboratory research only. Not for human or animal use.'} <a href="/research-use-policy">${fr?'Politique de recherche':'Research use policy'}</a></p>
<nav aria-label="PURE"><span>Copyright © 2026 PURE. ${fr?'Tous droits réservés.':'All rights reserved.'}</span><a href="/coas">${verify}</a><a href="/customer-care">${fr?'Service à la clientèle':'Customer care'}</a><a href="/privacy-policy">${fr?'Confidentialité':'Privacy'}</a></nav>
</div></footer></body></html>`;
}
function publishIssues(out,issues,mark,style){
 for(const fr of [false,true]){
  const dir=path.join(out,fr?'fr':'','guides');
  fs.mkdirSync(dir,{recursive:true});
  issues.forEach(([slug,,,,,href],i)=>{
   assert.equal(href,'/guides/'+slug);
   assert.deepEqual(english[slug].sources.map(s=>s.url),french[slug].sources.map(s=>s.url));
   fs.writeFileSync(path.join(dir,slug+'.html'),renderIssue(issues,i,mark,style,fr));
  });
 }
}
module.exports={publishIssues};
