'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');

const origin='https://getpurelabs.com';
const cold='/guides/cold-chain', storage='/research-documentation/storage-records-for-research-peptides';
const french='/fr/guides/cold-chain';
const routes=Object.freeze({
  [cold]:storage,
  '/collections/peptide-blends':'/shop/blends',
  '/collections/metabolic-signalling':'/shop/metabolic-research',
  '/skin-research':'/shop/skin-research',
});
const aliases=new Map(Object.entries(routes).flatMap(([from,to])=>[from,from+'/',from+'.html'].map(alias=>[alias,to])));
const safeURL=(raw,base=origin)=>{try{return new URL(raw,base);}catch{return null;}};

function moveHref(value){
  if(typeof value!=='string'||!value.startsWith('/')&&!value.startsWith(origin+'/'))return value;
  const url=safeURL(value);
  const target=url?.origin===origin&&aliases.get(url.pathname);
  return target ? (value.startsWith(origin)?origin:'')+target+url.search+url.hash : value;
}

function configure(config){
  const added=[...aliases].map(([source,destination])=>({source,destination,statusCode:301}));
  config.redirects=[...added,...(config.redirects||[]).filter(rule=>!aliases.has(rule.source)).map(rule=>({...rule,destination:moveHref(rule.destination)}))];
  config.rewrites=config.rewrites.filter(rule=>!aliases.has(rule.source));
  return config;
}

function destination(config,url){
  const row=config.rewrites.find(rule=>rule.source===url&&!rule.has?.length&&!rule.missing?.length);
  return row?.destination||(url==='/'?'/index.html':url+'.html');
}
function attachAlternates(doc){
  for(const prev of doc.head.querySelectorAll('link[rel="alternate"][hreflang]')) {
    const href=safeURL(prev.getAttribute('href'))?.pathname;
    if([cold,storage,french].includes(href))prev.remove();
  }
  for(const [lang,url] of [['en',storage],['fr-CA',french]]){
    const node=doc.createElement('link');
    node.rel='alternate';node.hreflang=lang;node.href=origin+url;doc.head.append(node);
  }
}
function mergeCold(target,original){
  const doc=target;
  if(doc.getElementById('cold-chain-records'))return;
  const moved=original.querySelector('.story');
  if(!moved||moved.querySelectorAll(':scope > section').length!==5)throw Error('Cold-chain article structure changed');
  const section=doc.createElement('section');
  section.id='cold-chain-records';
  const heading=doc.createElement('h2');heading.textContent='Cold chain and receiving records';section.append(heading);
  for(const child of moved.querySelectorAll(':scope > section')){
    const copy=doc.importNode(child,true);
    for(const title of copy.querySelectorAll('h2')){
      const derived=doc.createElement('h3');derived.append(...title.childNodes);title.replaceWith(derived);
    }
    section.append(copy);
  }
  for(const a of section.querySelectorAll('a[href^="#source-"]')){
    const id=a.getAttribute('href').slice(1);
    if(!section.querySelector('[id="'+id+'"]'))throw Error('Missing consolidated cold-chain citation '+id);
    if(!doc.getElementById(id))continue;
    section.querySelector('[id="'+id+'"]').id='cold-chain-'+id;
    for(const link of section.querySelectorAll('a[href="#'+id+'"]'))link.href='#cold-chain-'+id;
  }
  const fr=doc.createElement('a');fr.href=french;fr.hreflang='fr-CA';fr.lang='fr-CA';fr.textContent='Lire en français';
  section.append(fr);
  (doc.querySelector('main article')||doc.querySelector('main')).append(section);
  attachAlternates(doc);
}
function mergeSkin(target,original){
  if(target.getElementById('skin-label-records'))return;
  const heading=[...original.querySelectorAll('main h2')].find(node=>node.textContent.trim()==='Reading copper peptide and blend labels');
  const previous=heading?.closest('section');
  if(!previous||previous.querySelectorAll('p').length<3)throw Error('Missing existing skin-label documentation');
  const section=target.importNode(previous,true);section.id='skin-label-records';
  target.querySelector('main').append(section);
}
function mergeBlends(target,original){
  if(target.getElementById('blend-label-records'))return;
  const copy=[...original.querySelectorAll('main p')].find(node=>node.textContent.startsWith('Wolverine, CJC/Ipamorelin'));
  if(!copy)throw Error('Missing existing blend mass/label documentation');
  const section=target.createElement('section');section.id='blend-label-records';
  const h=target.createElement('h2');h.textContent='Reading blend labels';
  section.append(h,target.importNode(copy,true));target.querySelector('main').append(section);
}
function transfer(out,config,from,merge){
  const srcPath=path.join(out,destination(config,from)),targetPath=path.join(out,destination(config,routes[from]));
  const src=new JSDOM(fs.readFileSync(srcPath,'utf8')),target=new JSDOM(fs.readFileSync(targetPath,'utf8'));
  try{
    const doc=target.window.document;
    if(doc.querySelector('link[rel="canonical"]')?.href!==origin+routes[from])throw Error('Unexpected consolidation target '+routes[from]);
    merge(doc,src.window.document);
    fs.writeFileSync(targetPath,target.serialize());
  }finally{src.window.close();target.window.close();}
}
function rewriteFrench(out,config){
  const file=path.join(out,destination(config,french));
  const doc=new JSDOM(fs.readFileSync(file,'utf8'));
  try{
    const page=doc.window.document;
    if(page.querySelector('link[rel="canonical"]')?.href!==origin+french)throw Error('French cold-chain must remain self-canonical');
    attachAlternates(page);
    const english=page.querySelector('a[hreflang="en"]');
    if(!english)throw Error('Missing English counterpart link on French cold-chain article');
    english.setAttribute('href',storage);
    fs.writeFileSync(file,doc.serialize());
  }finally{doc.window.close();}
}
const hrefPattern=/(<a\b[^>]*?\shref=)(["'])([^"']+)\2/gi;

function restoreDiscovery(out){
  const file=path.join(out,'sitemap.xml');
  const doc=new JSDOM(fs.readFileSync(file,'utf8'),{contentType:'application/xml'});
  const publicUrls=new Set();
  try{
    const tree=doc.window.document;
    let count=0;
    for(const entry of tree.querySelectorAll('url')){
      const loc=entry.querySelector('loc')?.textContent.trim();
      const parsed=loc&&safeURL(loc);
      if(parsed?.origin!==origin)continue;
      const url=parsed.pathname;
      if(aliases.has(url)){entry.remove();continue;}
      publicUrls.add(url);
      if(url!==storage&&url!==french)continue;
      for(const node of [...entry.children]){
        if(node.localName==='link'&&[cold,storage,french].includes(safeURL(node.getAttribute('href'))?.pathname))node.remove();
      }
      for(const [lang,route] of [['en',storage],['fr-CA',french]]){
        const link=tree.createElementNS('http://www.w3.org/1999/xhtml','xhtml:link');
        link.setAttribute('rel','alternate');link.setAttribute('hreflang',lang);link.setAttribute('href',origin+route);entry.append(link);
      }
      count++;
    }
    if(count!==2||!Object.values(routes).every(url=>publicUrls.has(url)))throw Error('A public consolidation target is absent from the sitemap');
    fs.writeFileSync(file,doc.serialize());
  }finally{doc.window.close();}
  const index=path.join(out,'assets/pure-design/search-index.json');
  const rows=JSON.parse(fs.readFileSync(index,'utf8'));
  fs.writeFileSync(index,JSON.stringify(rows.filter(row=>!aliases.has(row.url)))+'\n');
  return publicUrls;
}

function publish(out,config){
  transfer(out,config,cold,mergeCold);
  transfer(out,config,'/skin-research',mergeSkin);
  transfer(out,config,'/collections/peptide-blends',mergeBlends);
  rewriteFrench(out,config);
  const publicUrls=restoreDiscovery(out);
  for(const route of publicUrls){
    const filename=path.join(out,destination(config,route));
    const previous=fs.readFileSync(filename,'utf8');
    const next=previous.replace(hrefPattern,(match,prefix,quote,href)=>prefix+quote+moveHref(href)+quote);
    if(next!==previous)fs.writeFileSync(filename,next);
  }
  configure(config);
  console.log('Validated '+Object.keys(routes).length+' duplicate-public-route redirects and reciprocal storage guide alternates.');
}

module.exports={routes,moveHref,configure,publish};
