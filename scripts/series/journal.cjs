'use strict';
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const english=require('./articles.json');
const french=require('./articles.fr.json');
const escape=str=>str.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const origin='https://getpurelabs.com';
const topics={
 Performance:'Performance',Cellular:'Cellulaire','Body Comp':'Composition corporelle',
 Cognitive:'Cognition',Hardware:'Matériel',Transparency:'Transparence',Daily:'Au quotidien',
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
 const lang=fr?'fr-CA':'en', prefix=fr?'/fr':'', home=fr?'/?lang=fr':'/';
 const title=escape(nameOf(issue,fr)),topic=escape(fr?topics[category]:category);
 const minutes=Math.ceil([dek,...sections.map(s=>s.body)].join(' ').split(/\s+/).length/210);
 const art='/images/carousel/'+slug+'.webp';
 const all=fr?'Tous les guides':'All guides';
 const verify=fr?'Voir les certificats':'View certificates';
 const summary=escape(dek);
 const alt=fr?'en':'fr-CA',alternate=(fr?'':'/fr')+href;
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
<link rel="alternate" hreflang="en" href="${origin+href}">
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
// Journal pages are emitted after both the main sitemap and the site search
// index. Register the same published pairs in each, including on repeat builds.
function publishDiscovery(out,issues){
 const mapPath=path.join(out,'sitemap.xml');
 const indexPath=path.join(out,'assets/pure-design/search-index.json');
 // Standalone article previews do not build the storefront indexes.
 if(!fs.existsSync(mapPath)&&!fs.existsSync(indexPath))return;
 const xml=fs.readFileSync(mapPath,'utf8');
 const rows=JSON.parse(fs.readFileSync(indexPath,'utf8'));
 const {JSDOM}=require('jsdom');
 const sitemap=new JSDOM(xml,{contentType:'application/xml'});
 const entries=[],articles=new Map();
 try{
  const doc=sitemap.window.document;
  assert.equal(doc.documentElement.localName,'urlset');
  assert.equal(doc.documentElement.lookupNamespaceURI('xhtml'),'http://www.w3.org/1999/xhtml');
  const existing=new Set([...doc.querySelectorAll('url > loc')].map(el=>el.textContent.trim()));
  for(const issue of issues){
   const [slug,,category,,,href]=issue;
   assert.match(slug,/^[a-z0-9-]+$/);
   const alternates='<xhtml:link rel="alternate" hreflang="en" href="'+origin+href+'"/>'+
    '<xhtml:link rel="alternate" hreflang="fr-CA" href="'+origin+'/fr'+href+'"/>';
   for(const fr of [false,true]){
    const url=(fr?'/fr':'')+href;
    assert(!articles.has(url),'Duplicate Journal page '+url);
    if(slug==='reading-coa'&&!fr)continue;
    if(!existing.has(origin+url))entries.push('  <url><loc>'+origin+url+'</loc>'+(slug==='reading-coa'?'':alternates)+'</url>');
    articles.set(url,{url,title:nameOf(issue,fr),description:(fr?french:english)[slug].dek,
     type:'Guide',keywords:'PURE Journal '+(fr?topics[category]:category)+' '+slug.replaceAll('-',' ')});
   }
  }
 }finally{sitemap.window.close();}
 // Refresh prior Journal alternates on incremental builds without changing
 // regional storefront links or unrelated sitemap entries.
 let nextXml=xml.replace(/<url>\s*<loc>https:\/\/getpurelabs\.com\/guides\/reading-coa<\/loc>(?:(?!<\/url>)[\s\S])*<\/url>\s*/g,'')
  .replace(/<xhtml:link\b(?=[^>]*\bhref="https:\/\/getpurelabs\.com\/guides\/reading-coa")[^>]*\/>/gi,'')
  .replace(/<xhtml:link\b[^>]*>/g,tag=>{
  const href=tag.match(/\bhref="([^"]+)"/)?.[1];
  if(!href?.startsWith(origin+'/guides/')||!articles.has(href.slice(origin.length)))return tag;
  return tag.replace('hreflang="en-CA"','hreflang="en"');
 });
 if(entries.length){
  assert.match(xml,/<\/urlset>\s*$/);
  nextXml=nextXml.replace(/<\/urlset>\s*$/,entries.join('\n')+'\n</urlset>\n');
 }
 if(nextXml!==xml)fs.writeFileSync(mapPath,nextXml);
 const next=rows.filter(row=>row.url!=='/guides/reading-coa'&&!articles.has(row.url)).concat([...articles.values()]);
 fs.writeFileSync(indexPath,JSON.stringify(next)+'\n');
}
function publishIssues(out,issues,mark,style){
 for(const fr of [false,true]){
  const dir=path.join(out,fr?'fr':'','guides');
  fs.mkdirSync(dir,{recursive:true});
  issues.forEach(([slug,,,,,href],i)=>{
   assert.equal(href,'/guides/'+slug);
   if(slug==='reading-coa'&&!fr)return;
   assert.deepEqual(english[slug].sources.map(s=>s.url),french[slug].sources.map(s=>s.url));
   fs.writeFileSync(path.join(dir,slug+'.html'),renderIssue(issues,i,mark,style,fr));
  });
 }
 publishDiscovery(out,issues);
}
module.exports={publishIssues};
