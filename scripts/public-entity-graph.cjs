'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {organizationSchema}=require('../lib/business-profile.cjs');
const {site}=require('../config/site.ts');

const home=new URL('/',site.origin).href;
const orgId=home+'#organization', webId=home+'#website';
const pageTypes=new Set(['WebPage','AboutPage','ContactPage','CollectionPage','ItemPage','SearchResultsPage','FAQPage','Article','BlogPosting','TechArticle','MedicalWebPage']);
const canonicalBrand=title=>title.trim().replace(/(\|\s*)PURE$/,'$1PURE Labs');
const privateRoute=/^\/(?:(?:account|my-account|api|checkout|cart)(?:\/|$)|(?:admin|studio)(?:[.\/-]|$))/;
const stringify=value=>JSON.stringify(value).replace(/</g,'\\u003c');
const resolve=(url,base)=>{try{return new URL(url,base).href;}catch{return '';}};

function documentedIdentity(existing){
  const {description,hasMerchantReturnPolicy,...identity}=organizationSchema(site);
  return {...existing,...identity,description:'PURE Labs publishes a laboratory research materials catalog and supplier sample documentation at getpurelabs.com.'};
}

function attachIdentity(doc,url){
  const head=doc.head;
  const canonical=head.querySelector('link[rel="canonical"]');
  if(!canonical||resolve(canonical.getAttribute('href'),home)!==url)throw Error('Unexpected canonical for entity graph: '+url);
  const title=canonicalBrand(doc.title);
  if(title!==doc.title)doc.title=title;
  for(const tag of head.querySelectorAll('meta[property="og:title"],meta[name="twitter:title"]')){
    const normalized=canonicalBrand(tag.content);
    if(normalized!==tag.content)tag.content=normalized;
  }
  const social=head.querySelector('meta[property="og:site_name"]');
  if(social&&/^PURE(?: Labs)?$/.test(social.content))social.content='PURE Labs';
  let organization,website;
  function normalize(type) { return Array.isArray(type)?type:[type]; }
  function walk(node){
    if(!node||typeof node!=='object')return;
    if(Array.isArray(node)){for(const child of node)walk(child);return;}
    const types=normalize(node['@type']);
    if(node['@id']===orgId&&types.includes('Organization')&&typeof node.name==='string')node.name='PURE Labs';
    if(types.includes('Brand')&&/^PURE(?: Labs)?$/.test(node.name))node.name='PURE Labs';
    if(types.some(type=>pageTypes.has(type))&&(resolve(node.url,home)===url||(typeof node['@id']==='string'&&node['@id'].startsWith(url+'#')))){
      if(typeof node.name==='string')node.name=canonicalBrand(node.name);
      if(!node.publisher||node.publisher['@id']===orgId)node.publisher={'@id':orgId};
      if(!node.isPartOf||node.isPartOf['@id']===webId)node.isPartOf={'@id':webId};
    }
    for(const value of Object.values(node))walk(value);
  }
  const roots=head.querySelectorAll('script[type="application/ld+json"]');
  for(const script of roots){
    const record=JSON.parse(script.textContent);
    const graph=Array.isArray(record)?record:record['@graph']||[record];
    const keep=[];
    for(const node of graph){
      if(node['@id']===orgId&&normalize(node['@type']).includes('Organization')){organization={...organization,...node};continue;}
      if(node['@id']===webId&&normalize(node['@type']).includes('WebSite')){website={...website,...node};continue;}
      walk(node);
      keep.push(node);
    }
    if(!keep.length){script.remove();continue;}
    script.textContent=stringify(Array.isArray(record)?keep:record['@graph']?{...record,'@graph':keep}:keep[0]);
  }
  const script=doc.createElement('script');
  script.type='application/ld+json';
  script.id='pure-entity-graph';
  script.textContent=stringify({'@context':'https://schema.org','@graph':[
    documentedIdentity(organization),
    {...website,'@type':'WebSite','@id':webId,name:'PURE Labs',alternateName:['PURE','getpurelabs.com'],url:home,publisher:{'@id':orgId},
      potentialAction:{'@type':'SearchAction',target:{'@type':'EntryPoint',urlTemplate:home+'search?q={search_term_string}'},'query-input':'required name=search_term_string'}},
  ]});
  head.append(script);
}

function publish(out,config){
  const sitemap=new JSDOM(fs.readFileSync(path.join(out,'sitemap.xml'),'utf8'),{contentType:'application/xml'});
  const urls=[...sitemap.window.document.querySelectorAll('loc')].map(node=>new URL(node.textContent.trim()));
  sitemap.window.close();
  const seen=new Set();
  for(const url of urls){
    if(url.origin!==site.origin||privateRoute.test(url.pathname))continue;
    const rules=config.rewrites.filter(rule=>rule.source===url.pathname);
    const plain=rules.find(rule=>!rule.has?.length&&!rule.missing?.length);
    const fallback=url.pathname==='/'?'index.html':url.pathname.slice(1)+'.html';
    const sizes=rules.filter(rule=>rule.has?.some(row=>row.type==='query'&&row.key==='size')).map(rule=>rule.destination);
    for(const location of [plain?.destination||fallback,...sizes]){
      if(!/^[a-zA-Z0-9_/.%-]+\.html$/.test(location)||location.includes('..'))continue;
      const destination=path.join(out,location);
      if(seen.has(destination))continue;
      const source=fs.readFileSync(destination,'utf8');
      const updated=source.replace(/(<head(?:\s[^>]*)?>)([\s\S]*?)(<\/head>)/i,(_,open,inner,close)=>{
        const dom=new JSDOM('<!doctype html><html><head>'+inner+'</head><body></body></html>');
        try{
          attachIdentity(dom.window.document,url.href);
          return open+dom.window.document.head.innerHTML+close;
        }finally{dom.window.close();}
      });
      if(updated===source&&!source.includes('id="pure-entity-graph"'))throw Error('Cannot attach public entity metadata to '+destination);
      fs.writeFileSync(destination,updated);
      seen.add(destination);
    }
  }
  console.log('Verified public PURE Labs entity metadata on '+seen.size+' canonical and size documents.');
}

module.exports={attachIdentity,publish};
