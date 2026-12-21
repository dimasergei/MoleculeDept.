'use strict';
const {publicHeader}=require('../../lib/plain-shell.cjs');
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
// Each break pairs the chapter heading with an original still life. The
// illustration is decorative, leaving the study text and citations intact.
const cuts={
 'recovery-protocol':'vials',
 'cellular-longevity':'blue',
 'metabolic-architecture':'chart',
 'focus-stack':'layers',
 'cold-chain':'transit',
 'reading-coa':'serial',
 'gut-inflammation':'cells',
 'micro-dosing':'prism',
 'winter-edit':'parcel'
};
const icon=(path)=>'<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9"><path d="'+path+'"/></svg>';
const back=icon('M10 4 4 10l6 6M5 10h10a5 5 0 0 1 0 10h-2');
const down=icon('M5 9l7 7 7-7');
const arrow=icon('M5 12h14m-6-6 6 6-6 6');
const num=n=>String(n).padStart(2,'0');
function renderIssue(issues,index,style,fr,script){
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
 const overview=fr?'Introduction':'Overview';
 const chapter=fr?'Chapitre':'Chapter';
 const menu=fr?'Sommaire':'Contents';
 const chapters=[['intro',overview],...sections.map((s,n)=>['chapter-'+(n+1),s.title]),['sources','Sources']];
 const contents=chapters.map(([id,heading],i)=>'<a href="#'+id+'"><span aria-hidden="true">'+(i>0&&i<=sections.length?num(i):'')+'</span>'+escape(heading)+'</a>').join('');
 const firstRef=new Map();
 const body=sections.map(({title,body,refs},i)=>{
  const citations=refs.map(n=>{
   assert(Number.isInteger(n)&&sources[n-1],'Invalid source number in '+slug);
   const id='citation-'+(i+1)+'-'+n;
   if(!firstRef.has(n))firstRef.set(n,id);
   return '<a id="'+id+'" href="#source-'+n+'" aria-label="Source '+n+'" title="'+escape(sources[n-1].title)+'">'+n+'</a>';
  }).join(', ');
  const plate=i===1&&cuts[slug];
  const heading='<p class="chapter-number">'+chapter+' '+num(i+1)+'</p><h2 id="title-'+(i+1)+'">'+escape(title)+'</h2>';
  const text='<p>'+escape(body).split(/\n\n/).join('</p><p>')+'<sup>'+citations+'</sup></p>';
  const visual=plate?'<div class="cut"><img src="/images/editorial/'+plate+'.webp" width="1600" height="1200" alt="" loading="lazy" decoding="async"></div>':'';
  return '<section class="chapter'+(plate?' interlude':'')+'" id="chapter-'+(i+1)+'" aria-labelledby="title-'+(i+1)+'">'+visual+'<div class="chapter-text">'+heading+text+'</div></section>';
 }).join('\n');
 const bibliography=sources.map(({title,url},i)=>{
  assert.equal(new URL(url).protocol,'https:');
  const previous=firstRef.get(i+1);
  const returnToText=previous?'<a class="cite-back" href="#'+previous+'" aria-label="'+(fr?'Revenir à la référence ':'Return to citation ')+(i+1)+'">'+back+'</a>':'';
  return '<li id="source-'+(i+1)+'"><a href="'+escape(url)+'">'+escape(title)+'</a>'+returnToText+'</li>';
 }).join('\n');
 const related=[1,2].map(offset=>{
  const next=issues[(index+offset)%issues.length];
  return '<a class="up-next" data-cover="'+next[0]+'" href="'+prefix+next[5]+'"><img loading="lazy" decoding="async" src="/images/carousel/'+next[0]+'.webp" width="1600" height="900" alt=""><div><small>'+escape(fr?topics[next[2]]:next[2])+'</small><strong>'+escape(nameOf(next,fr))+'</strong></div><span>'+arrow+'</span></a>';
 }).join('');
 return `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Pure Journal</title>
<meta name="description" content="${summary}">
<link rel="canonical" href="${origin+prefix+href}">
<link rel="alternate" hreflang="en" href="${origin+href}">
<link rel="alternate" hreflang="fr-CA" href="${origin}/fr${href}">
<meta property="og:type" content="article"><meta property="og:title" content="${title} | Pure Journal">
<meta property="og:url" content="${origin+prefix+href}"><meta property="og:description" content="${summary}">
<meta property="og:image" content="${origin+art}"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/assets/pure-light.css">
<link rel="stylesheet" href="${style}">
<script defer src="${script}"></script>
</head><body>
${fr?publicHeader.replace('<header ','<header lang="en" '):publicHeader}
<main class="issue">
<div class="issue-local">
 <div class="local-inner">
  <a class="issue-masthead" href="/journal">Pure Journal</a>
  <details class="contents">
   <summary>${menu} ${down}</summary>
   <nav aria-label="${menu}">${contents}</nav>
  </details>
  <a class="journal-language" hreflang="${alt}" lang="${alt}" href="${alternate}">${fr?'English':'Français'}</a>
 </div>
 <span class="reading-line" aria-hidden="true"></span>
</div>
<article>
 <div class="issue-hero" data-story="${slug}">
  <div class="issue-optics" data-cover="${slug}"><img class="feature" fetchpriority="high" width="1600" height="900" src="${art}" alt=""></div>
  <div class="title-card wide">
   <small>${topic} <span aria-hidden="true">·</span> ${fr?minutes+' min de lecture':minutes+' min read'}</small>
   <h1>${title}</h1>
   <a class="begin" href="#intro">${fr?'Lire l’article':'Read article'} ${down}</a>
  </div>
 </div>
 <div class="story">
  <p class="intro" id="intro">${summary}</p>
  ${body}
  ${slug==='reading-coa'?'<div class="verify"><a class="pill" href="/coas">'+verify+'</a></div>':''}
  <section class="sources" id="sources"><h2>Sources</h2><ol>${bibliography}</ol></section>
 </div>
</article>
<aside class="wide"><div class="line"><h2>${fr?'À lire aussi':'More from Pure Journal'}</h2><a href="${fr?home+'#showcase':'/journal#archive'}">${all} ${arrow}</a></div><div class="more">${related}</div></aside>
</main>
<footer class="issue-end"><div class="wide">
<p>${fr?'Produits destinés uniquement à la recherche en laboratoire. Ne pas utiliser chez les humains ni les animaux.':'Products are for laboratory research only. Not for human or animal use.'} <a href="/research-use-policy">${fr?'Politique de recherche':'Research use policy'}</a></p>
<nav aria-label="Pure"><span>Copyright © 2026 Pure. ${fr?'Tous droits réservés.':'All rights reserved.'}</span><a href="/coas">${verify}</a><a href="/customer-care">${fr?'Service à la clientèle':'Customer care'}</a><a href="/privacy-policy">${fr?'Confidentialité':'Privacy'}</a></nav>
</div></footer></body></html>`;
}

// One small deferred enhancement for the entire issue archive. Each
// destination has a real fragment link when scripts are unavailable.
function enhanceReader(){
 const reader=document.querySelector('.issue');
 if(!reader)return;
 const local=reader.querySelector('.issue-local');
 const toggle=local.querySelector('.contents');
 const line=local.querySelector('.reading-line');
 const links=Array.from(toggle.querySelectorAll('nav a'));
 const targets=links.map(link=>document.getElementById(link.hash.slice(1)));
 const media=reader.querySelector('.cut');
 const story=reader.querySelector('.story');
 const citations=story.querySelectorAll('sup a');
 const dismiss=event=>{
  if(toggle.open&&!toggle.contains(event.target))toggle.open=false;
 };
 document.addEventListener('pointerdown',dismiss);
 document.addEventListener('focusin',dismiss);
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&toggle.open){
   toggle.open=false;
   toggle.querySelector('summary').focus({preventScroll:true});
  }
 });
 toggle.addEventListener('click',event=>{
  if(event.target.closest('nav a'))toggle.open=false;
 });
 // Repeated references to one source should return to the passage the
 // reader actually left, even halfway through a later chapter.
 for(const cite of citations)cite.addEventListener('click',()=>{
  const link=reader.querySelector(cite.hash+' .cite-back');
  if(link)link.href='#'+cite.id;
 });
 let frame=0,current=-1;
 function measure(){
  frame=0;
  const rect=story.getBoundingClientRect(),top=local.getBoundingClientRect().bottom;
  const room=Math.max(1,innerHeight-top);
  const t=Math.max(0,Math.min(1,(top-rect.top)/Math.max(1,rect.height-room)));
  const scan=top+room*.33;
  let next=-1;
  for(let i=0;i<targets.length;i++)if(targets[i].getBoundingClientRect().top<=scan)next=i;
  if(t===1)next=targets.length-1;
  if(next!==current){
   links[current]?.removeAttribute('aria-current');
   links[next]?.setAttribute('aria-current','location');
   current=next;
  }
  line.style.transform='scaleX('+t.toFixed(5)+')';
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(measure)}
 if(media&&window.IntersectionObserver){
  const observe=new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)){
    media.classList.add('in-view');
    observe.disconnect();
   }
  },{rootMargin:'0px 0px -4% 0px'});
  observe.observe(media);
 }
 reader.classList.add('enhanced');
 document.addEventListener('scroll',schedule,{passive:true});
 window.addEventListener('resize',schedule);
 window.addEventListener('pageshow',schedule);
 if(window.ResizeObserver)new ResizeObserver(schedule).observe(story);
 schedule();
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
     type:'Guide',keywords:'Pure Journal '+(fr?topics[category]:category)+' '+slug.replaceAll('-',' ')});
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
function publishIssues(out,issues,style){
 const code=require('esbuild').transformSync('('+enhanceReader.toString()+')();',{loader:'js',minify:true,target:'es2020'}).code;
 const hash=require('node:crypto').createHash('sha256').update(code).digest('hex').slice(0,12);
 const script='/assets/series/'+hash+'-issue.js';
 fs.mkdirSync(path.join(out,'assets','series'),{recursive:true});
 fs.writeFileSync(path.join(out,script),code);
 for(const fr of [false,true]){
  const dir=path.join(out,fr?'fr':'','guides');
  fs.mkdirSync(dir,{recursive:true});
  issues.forEach(([slug,,,,,href],i)=>{
   assert.equal(href,'/guides/'+slug);
   if(slug==='reading-coa'&&!fr)return;
   assert.deepEqual(english[slug].sources.map(s=>s.url),french[slug].sources.map(s=>s.url));
   fs.writeFileSync(path.join(dir,slug+'.html'),renderIssue(issues,i,style,fr,script));
  });
 }
 publishDiscovery(out,issues);
}
module.exports={publishIssues};
