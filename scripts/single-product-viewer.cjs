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
   const headSelectors='title,meta[name="description"],meta[name="robots"],meta[name="googlebot"],meta[property^="og:"],meta[name^="twitter:"],link[rel="canonical"],link[rel="alternate"][hreflang]';
   for(const n of [...d.head.querySelectorAll(headSelectors)])n.remove();
   for(const n of source.head.querySelectorAll(headSelectors))d.head.append(d.importNode(n,true));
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
  const unique=[...new Set(selected)];
  for(const n of unique)if(!unique.some(other=>other!==n&&other.contains(n)))clean(d,t.content,n);
  assert(t.content.textContent.trim(),'Missing product information content: '+id);
  d.body.append(t);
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
