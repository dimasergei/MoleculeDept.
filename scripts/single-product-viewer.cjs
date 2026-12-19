'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const sections='[data-product-reference],#panel-documents,#pure-coa-status,#reviews,#supply-shipping,#supply-documents';
const skip='h1,script,style,form,button,input,select,textarea,iframe,object,embed,svg,video,[hidden],[aria-hidden="true"],a[href$="/view"],[data-product-rating],nav';
const tags=new Set('SECTION ARTICLE DIV MAIN H2 H3 H4 P SPAN A UL OL LI DL DT DD TABLE CAPTION THEAD TBODY TFOOT TR TH TD STRONG EM B I SMALL ABBR BR BLOCKQUOTE SUP SUB DETAILS SUMMARY'.split(' '));
function clean(doc,parent,node){
 if(node.nodeType===3){parent.append(doc.createTextNode(node.textContent));return;}
 if(node.nodeType!==1||node.matches(skip))return;
 const el=tags.has(node.tagName)?doc.createElement(node.localName):parent;
 if(el!==parent){
  if(el.localName==='a'){
   const raw=node.getAttribute('href')||'';
   if(/^(?:https:\/\/|\/(?!\/))/.test(raw)&&!/^\/(?:cart|checkout|api)(?:\/|\?|$)/.test(raw))el.setAttribute('href',raw);
  }
  for(const attr of ['scope','colspan','rowspan','title'])if(node.hasAttribute(attr))el.setAttribute(attr,node.getAttribute(attr));
  parent.append(el);
 }
 for(const child of node.childNodes)clean(doc,el,child);
}

const metadataSelector='title,meta[name="description"],meta[name="robots"],meta[name="googlebot"],meta[property^="og:"],meta[name^="twitter:"],link[rel="canonical"],link[rel="alternate"][hreflang]';
function isManagedMetadata(node){
 if(!Array.isArray(node))return false;
 const [marker,tag,,props]=node;
 return marker==='$'&&(tag==='title'||tag==='meta'&&(/^(?:(?:description|robots|googlebot)$|twitter:)/.test(props?.name||'')||props?.property?.startsWith('og:'))||
  tag==='link'&&(props?.rel==='canonical'||props?.rel==='alternate'&&props?.hrefLang));
}
const escapeFlightString=value=>value.startsWith('$')?'$'+value:value;
function syncViewerMetadata(doc,nodes,id){
 // Keep the React Flight metadata model aligned with the static published head.
 const replacement=nodes.map((node,i)=>{
  const props=node.localName==='title'?{children:escapeFlightString(node.textContent)}:
   Object.fromEntries([...node.attributes].map(({name,value})=>[name==='hreflang'?'hrefLang':name,escapeFlightString(value)]));
  return ['$',node.localName,'pure-published-meta-'+i,props];
 });
 const chunks=[];
 for(const script of doc.querySelectorAll('script:not([src])')){
  const match=/^self\.__next_f\.push\((\[.*\])\);?$/s.exec(script.textContent.trim());
  if(!match)continue;
  const row=JSON.parse(match[1]);
  if(row[0]===1&&typeof row[1]==='string')chunks.push({script,row});
 }
 // Fixture/non-Next viewer documents have no hydration copy.
 if(!chunks.length)return;
 const original=chunks.map(({row})=>row[1]).join('');
 let count=0, modifiedFrom=-1, modifiedTo=-1, replacementRow='';
 const match=/^([a-f0-9]+:)(\{"metadata":\[\["\$","title"[^\n]*)$/gm;
 for(const row of original.matchAll(match)){
  const model=JSON.parse(row[2]);
  if(!Array.isArray(model.metadata)||!model.metadata.some(isManagedMetadata))continue;
  model.metadata=[...model.metadata.filter(el=>!isManagedMetadata(el)),...replacement];
  count++; modifiedFrom=row.index; modifiedTo=row.index+row[0].length;
  replacementRow=row[1]+JSON.stringify(model);
 }
 assert.equal(count,1,'Expected one Next product metadata row for '+id);
 let offset=0;
 for(const {script,row} of chunks){
  const end=offset+row[1].length;
  if(offset<modifiedTo&&end>modifiedFrom){
   row[1]=original.slice(offset,Math.max(offset,modifiedFrom))+
     (offset<=modifiedFrom?replacementRow:'')+
     original.slice(Math.min(end,Math.max(offset,modifiedTo)),end);
   script.textContent='self.__next_f.push('+JSON.stringify(row).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')+')';
  }
  offset=end;
 }
}

function render(viewerHtml,detailHtml,id,{alias=false}={}){
 const viewer=new JSDOM(viewerHtml);
 const detail=new JSDOM(detailHtml);
 try {
  const d=viewer.window.document, source=detail.window.document;
  const shell=d.querySelector('.pure-viewer');
  assert(shell&&d.querySelector('#pure-product-information'),'Missing original product information control: '+id);
  assert.equal(d.querySelectorAll('.pure-viewer').length,1,'Multiple product viewers: '+id);
  for(const n of d.querySelectorAll('template[data-viewer-information]'))n.remove();
  if(!alias){
   d.documentElement.lang=source.documentElement.lang||d.documentElement.lang;
   const published=[...source.head.querySelectorAll(metadataSelector)];
   syncViewerMetadata(d,published,id);
   for(const n of d.head.querySelectorAll(metadataSelector))n.remove();
   for(const n of published)d.head.append(d.importNode(n,true));
   assert(d.querySelector('link[rel="canonical"]'),'Missing canonical: '+id);
  }
  const t=d.createElement('template');
  t.dataset.viewerInformation=id;
  const main=source.querySelector('main');
  assert(main,'Missing detail source: '+id);
  const selected=[...main.querySelectorAll(sections)].map(n=>n.matches('h2,h3')?n.closest('section')||n:n);
  // Keep detail sections plus explanatory paragraphs, without copying any purchase UI.
  for(const p of main.querySelectorAll('[data-detail-product] p, main > p, :scope > p, .pure-supply-product h1 + p, .pure-supply-spec')){
   if(!p.closest('fieldset,form,[data-product-rating],'+sections)&&!p.matches('.pure-supply-price')&&!p.querySelector('button,input,a[href$="/view"]'))selected.push(p);
  }
  // Retain labeled reference sections across the two source templates.
  for(const n of main.querySelectorAll('section,article')){
   if(n.querySelector(':scope > h2,:scope > h3')&&!n.querySelector('h1, button, input, select, form, [data-add-product]'))selected.push(n);
  }
  const unique=[...new Set(selected)].sort((a,b)=>(a.compareDocumentPosition(b)&2)?1:-1);
  for(const n of unique)if(!unique.some(other=>other!==n&&other.contains(n)))clean(d,t.content,n);
  if(t.content.textContent.trim())d.body.append(t);
  assert(![...d.querySelectorAll('a')].some(a=>a.textContent.trim()==='Open product viewer'),'Second viewer link survived: '+id);
  return viewer.serialize();
 } finally { viewer.window.close();detail.window.close(); }
}
function publish(out,plan,supplies){
 function read(f){return fs.readFileSync(path.join(out,f),'utf8');}
 function write(f,html){fs.writeFileSync(path.join(out,f),html);}
 for(const [id,{primary,variants,viewer}] of plan){
  const base=read(viewer.destination), details=read(primary.destination);
  for(const rule of [primary,...variants])write(rule.destination,render(base,read(rule.destination),id));
  write(viewer.destination,render(base,details,id,{alias:true}));
 }
 for(const id of supplies){
  const page='product/'+id+'.html', alias='product/'+id+'/view.html';
  const base=read(alias), details=read(page);
  write(page,render(base,details,id));
  write(alias,render(base,details,id,{alias:true}));
 }
}
module.exports={render,publish};
