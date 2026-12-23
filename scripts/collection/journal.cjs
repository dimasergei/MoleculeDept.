'use strict';
const {JSDOM}=require('jsdom');
const articles=require('../series/articles.json');
const origin='https://getpurelabs.com';
const esc=value=>String(value).replace(/[&"<>]/g,c=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'}[c]));
const image=slug=>'/images/carousel/'+slug+'.webp';
const arrow='<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const guides={
 'reading-coa':'/research-documentation/reading-a-coa',
 'cold-chain':'/research-documentation/storage-records-for-research-peptides'
};
// Titles for the shelves describe the question in each published story.
function story(slug,topic,title){
 const {dek,sections}=articles[slug];
 const minutes=Math.ceil([dek,...sections.map(section=>section.body)].join(' ').split(/\s+/).length/210);
 return {slug,topic,title,href:guides[slug]||'/guides/'+slug,minutes,dek};
}
const research=[
 story('cellular-longevity','Copper peptides','How do you measure a change in skin?'),
 story('recovery-protocol','BPC-157','Which day counts as recovery?'),
 story('focus-stack','Semax and Selank','Can a brain scan measure focus?'),
 story('gut-inflammation','Gut research','From a dish of cells to a human study'),
 story('metabolic-architecture','Metabolic research','Two receptors or three?')
];
const notes=[
 story('cold-chain','Storage records','The missing hours in a temperature log'),
 story('micro-dosing','Measurement','Can you be precise and still be wrong?'),
 story('winter-edit','Reading list','The winter edit'),
 story('reading-coa','Documentation','How to read a certificate of analysis')
];
const stories=[...research,...notes];
const features=[
 ['reading-coa','Reading a COA.','The report says 99% pure. How much peptide is in the vial?','Read the guide'],
 ['cellular-longevity','A closer look at skin.','A camera and a questionnaire tell two stories about copper peptides.','Read the story'],
 ['winter-edit','The winter edit.','One snowstorm. Two lost nights. Follow the missing hours through three records.','Explore the reading list']
];
// Newest first. IDs are permanent so links to a particular release keep working.
const news=[
 {id:'compare-formats',art:'vials',date:'2026-12-20',title:'Compare formats with a single link',
  body:'Choose up to three products to see their formats and pack sizes side by side. Copy the comparison link to share those choices with a colleague or reopen them later.',
  label:'Compare the GLP-1 lineup',url:'/series/glp-1?compare=retatrutide,tirzepatide,semaglutide'},
 {id:'accessories',art:'parcel',date:'2026-12-20',title:'Lab supplies have a new home in Accessories',
  body:'Looking for a vial organizer, spare caps or an insulated pouch? The new Accessories page brings storage and lab supplies together. Open an item to check the pack size before adding it to your bag.',
  label:'Explore Accessories',url:'/series/accessories'},
 {id:'report-labels',art:'barcode',date:'2026-12-20',title:'Start a report check with the label',
  body:'Use the product name and size to narrow your search in the certificate archive. Then compare the lot number on the label with the one in the report. Two packs of the same size can come from different lots.',
  label:'Find a report',url:'/coas'}
];
const tools=[
 ['Unit conversion','Convert between units of mass and volume.','/research-tools/unit-conversion','<path d="M5 11h30M29 5l6 6-6 6M35 29H5m6 6-6-6 6-6"/>'],
 ['Molar concentration','Work with volume, mass and molecular weight.','/research-tools/molar-concentration','<path d="M13 4h14M16 4v12L5 32q-2 4 3 4h24q5 0 3-4L24 16V4M12 23h16"/><circle cx="19" cy="30" r="1"/><circle cx="24" cy="27" r=".5"/>'],
 ['Report traceability','Follow a sample from its lot number to a lab report.','/research-documentation/report-traceability','<path d="M21 36H7V4h17l8 8v6M23 4v9h9M13 14h5m-5 6h7m-7 6h4"/><circle cx="28" cy="27" r="6"/><path d="m33 32 5 5"/>']
];
function photo(slug,priority=false){
 return '<img width="1600" height="900" src="'+image(slug)+'" alt="" '+(priority?'fetchpriority="high"':'loading="lazy" decoding="async"')+'>';
}
function covers(){
 return `<section id="featured" class="pj-cover" aria-label="Featured stories" aria-roledescription="carousel">
 <div class="pj-stage">${features.map(([slug,title,dek,action],i)=>`
  <article class="pj-feature" data-cover="${slug}"${i?' aria-hidden="true" inert':''}>
   <div class="pj-optics">${photo(slug,!i)}</div>
   <div class="pj-feature-copy"><p class="pj-eyebrow">${esc(stories.find(s=>s.slug===slug).topic)}</p><h2>${esc(title)}</h2>
    <p>${esc(dek)}</p><a href="${stories.find(s=>s.slug===slug).href}">${esc(action)}</a>
   </div>
  </article>`).join('')}</div>
 <div class="pj-transport" hidden><div class="pj-dots" role="group" aria-label="Choose a story">${features.map(([,title],i)=>`<button type="button" aria-label="Show ${esc(title)}" aria-current="${!i}"><span></span></button>`).join('')}</div>
 <button type="button" class="pj-play" aria-label="Play featured stories"><svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><path d="M6 5Q6 3 8 4L20 11Q22 12 20 13L8 20Q6 21 6 19Z"/><path d="M5 4h5v16H5zM14 4h5v16h-5z"/></svg></button></div>
 <div class="pj-arrows" hidden><button type="button" aria-label="Previous featured story">${arrow}</button><button type="button" aria-label="Next featured story">${arrow}</button></div>
 <span class="pj-sr" role="status"></span>
 </section>`;
}
function shelf(id,title,items){
 return `<section id="${id}" class="pj-shelf pj-block" aria-labelledby="pj-${id}">
 <div class="pj-row"><h2 id="pj-${id}">${title}</h2><div class="pj-arrows" hidden><button type="button" aria-label="Previous ${title.toLowerCase()}">${arrow}</button><button type="button" aria-label="Next ${title.toLowerCase()}">${arrow}</button></div></div>
 <div class="pj-rail">${items.map(s=>`<a class="pj-card" href="${s.href}"><div class="pj-photo">${photo(s.slug)}</div>
   <div class="pj-caption"><p class="pj-eyebrow">${esc(s.topic)}</p><h3>${esc(s.title)}</h3></div>
   <span class="pj-hint" aria-hidden="true">${arrow}</span></a>`).join('')}</div>
 </section>`;
}
function posts(){
 return `<section id="news" class="pj-block" aria-labelledby="pj-news"><div class="pj-news-art" aria-hidden="true">
 ${news.map(({art},i)=>`<img src="/images/editorial/${art}.webp" width="1600" height="1200" alt="" loading="lazy" decoding="async"${i?'':' class="pj-current"'}>`).join('')}
 </div>
 <div class="pj-news-copy"><h2 id="pj-news">Pure News</h2>
 ${news.map(p=>`<details id="news-${esc(p.id)}"><summary><span>${esc(p.title)}</span><span aria-hidden="true"></span></summary>
 <div><time datetime="${esc(p.date)}">${new Date(p.date).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})}</time><p>${esc(p.body)}</p><a class="pj-link" href="${esc(p.url)}">${esc(p.label)} ${arrow}</a></div></details>`).join('')}
 </div></section>`;
}
function resources(){
 return `<section id="tools" class="pj-block" aria-labelledby="pj-tools"><div class="pj-row"><h2 id="pj-tools">Tools and guides</h2><a class="pj-link" href="/research-tools">All tools ${arrow}</a></div>
 <div class="pj-tool-grid">${tools.map(([title,copy,href,icon])=>`<a href="${href}"><svg width="44" height="44" viewBox="0 0 40 40" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${icon}</svg><h3>${title}</h3><p>${copy}</p>${arrow}</a>`).join('')}</div></section>`;
}
function archive(){
 return `<section id="archive" class="pj-block" aria-labelledby="pj-archive"><div class="pj-bounds">
 <h2 id="pj-archive">All articles</h2>
 <div class="pj-filters" hidden><div role="group" aria-label="Filter by section">${['All','Research','Field notes'].map((label,i)=>`<button type="button" aria-pressed="${!i}" data-section="${i}">${label}</button>`).join('')}<button hidden type="button" data-section="3">Latest</button></div>
 <label><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input type="search" aria-label="Search articles" placeholder="Search articles" autocomplete="off"></label></div>
 <div class="pj-count" role="status"></div>
 <ul>${stories.map(s=>`<li data-kind="${research.includes(s)?1:2}" data-terms="${esc(s.slug.replace(/-/g,' '))}"><a href="${s.href}">${photo(s.slug)}<div><p class="pj-eyebrow">${esc(s.topic)}${guides[s.slug]?'':` · ${s.minutes} min read`}</p><h3>${esc(s.title)}</h3></div>${arrow}</a></li>`).join('')}</ul>
 <button hidden type="button" class="pj-reset">Show all articles</button></div></section>`;
}
function generate(home,assets=''){
 const dom=new JSDOM(home);
 try{
  const doc=dom.window.document;
  const main=doc.querySelector('#main');
  main.className='journal-page';
  main.innerHTML=`<div class="pj-local"><div><h1><a href="#featured">Pure Journal</a></h1>
   <button type="button" hidden aria-controls="pj-nav" aria-label="Journal sections" aria-expanded="false">${arrow}</button>
   <nav id="pj-nav" aria-label="Journal"><a href="#latest" hidden>Latest</a><a href="#research">Research</a><a href="#field-notes">Field notes</a><a href="#news">Pure News</a><a href="#tools">Tools and guides</a></nav>
   <a class="pj-all" href="#archive">All articles</a></div></div>
   ${covers()}
   <section id="latest" class="pj-block pj-shelf" aria-labelledby="pj-latest" hidden>
    <div class="pj-row"><h2 id="pj-latest">Latest from Pure</h2><div class="pj-arrows" hidden><button type="button" aria-label="Previous posts">${arrow}</button><button type="button" aria-label="Next posts">${arrow}</button></div></div>
    <div class="pj-rail"></div>
   </section>
   <dialog class="pj-reader" aria-labelledby="pj-reader-title">
    <div class="pj-reader-bar"><span>Pure Journal</span>
     <button type="button" aria-label="Close article" autofocus><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
     <div class="pj-progress" aria-hidden="true"></div>
    </div><article></article>
   </dialog>
   ${shelf('research','Research stories',research)}${shelf('field-notes','Field notes',notes)}${posts()}${resources()}${archive()}`;
  doc.querySelector('#series .brand').href='/';
  for(const a of doc.querySelectorAll('a[href="#catalog"]'))a.href='/#catalog';
  for(const el of doc.querySelectorAll('link[rel="preload"][as="image"],link[hreflang],script[type="application/ld+json"]'))el.remove();
  const target=origin+'/journal';
  const description='Read research stories, field notes and news from Pure. Explore lab calculators, documentation guides and the complete article archive.';
  doc.title='Pure Journal | Peptide Research Guides & Lab Notes';
  doc.querySelector('link[rel="canonical"]').href=target;
  for(const [key,content] of Object.entries({'description':description,'og:description':description,'twitter:description':description,'og:title':doc.title,'twitter:title':doc.title,'og:url':target,'og:image':origin+image(features[0][0]),'twitter:image':origin+image(features[0][0])})){
   const attr=key.startsWith('og:')?'property':'name';
   const meta=doc.head.querySelector(`meta[${attr}="${key}"]`)||doc.createElement('meta');
   meta.setAttribute(attr,key);meta.content=content;
   if(!meta.parentElement)doc.head.append(meta);
  }
  const script=doc.createElement('script');script.type='application/ld+json';
  script.textContent=JSON.stringify({'@context':'https://schema.org','@type':'CollectionPage',name:doc.title,url:target,description,mainEntity:{'@type':'ItemList',itemListElement:stories.map((s,i)=>({'@type':'ListItem',position:i+1,name:s.title,url:origin+s.href}))}}).replace(/</g,'\\u003c');
  doc.head.append(script);
  return dom.serialize().replace('</head>',()=>assets+'</head>');
 }finally{dom.window.close()}
}
module.exports={generate};
