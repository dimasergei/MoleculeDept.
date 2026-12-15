'use strict';
const parse5=require('parse5');
const {SaxesParser}=require('saxes');
const {publicUrl,problem}=require('../studio-network');
const {privateData,graph,checkText,clean,clip}=require('../studio-knowledge/extract');
const {directives,denied,product}=require('./robots');
const {hash}=require('../studio-compute/protocol');
const invalid=()=>problem('RESEARCH_FORMAT','Choose a supported public page, sitemap, text file or structured dataset.');
const safe=(s,n=180)=>typeof s==='string'&&!privateData(s)?clip(clean(s),n):'';
const blocked=/^(?:authorization|api[_-]?key|session|auth|credentials?|address|phone|email|password|customers?|bearer|cookies?|tokens?|secrets?|payment|billing|raw|account[_-]?id|private|user[_-]?id|personal[_-]?id)$/i;

function safeUrl(value) {
  const url=publicUrl(value);
  if(url.href.length>1600||url.search||/%(?![0-9a-f]{2})|%(?:25|00|2f|5c|0[ad]|3f|23|40)/i.test(url.pathname)||
    /(?:^|\/)(?:sign-?in|logout|log-?in|oauth|auth|private|customer|account|admin|dashboard|session|reset|checkout|cart|billing|subscribe|unsubscribe|delete|confirm|token|payments?)(?:[./_-]|$)/i.test(decode(url.pathname))||
    privateData(decode(url.pathname))||/[a-z\d_-]{32,}\.[a-z\d_-]{16,}\./i.test(url.pathname))throw denied();
  return url;
}
function decode(s){try{return decodeURIComponent(s);}catch{throw invalid();}}
const link=(s,root)=>{
  try{
    if(!s||s.length>2048||s.startsWith('#'))return null;
    const u=new URL(s,root);u.hash='';
    return safeUrl(u.href).href;
  }catch{return null;}
};
const ignored=new Set(['script','noscript','svg','style','template','nav','form','input','textarea','button','select','option','iframe','object','footer','aside','dialog','canvas']);
const breaks=new Set(['br','h1','h2','h3','li','tr','section','div','article','p','blockquote','pre','main']);
function html(raw,url) {
  if(Buffer.byteLength(raw)>1048576)throw invalid();
  const stack=[parse5.parse(raw)],texts=[],links=[],headings=[],meta=[],schema=[],extra={};
  let title='',description='',main=false,words=0,count=0,base=false;
  // Iterative traversal also bounds adversarially deep documents. Scripts,
  // styles, form controls and embedded pages never run or enter the index.
  while(stack.length){
    const el=stack.pop();
    if(++count>60000)throw invalid();
    if(el.nodeName==='#text'){if(words<200000) {texts.push(el.value);words+=el.value.length;}continue;}
    const tag=el.tagName;
    const attrs=Object.fromEntries((el.attrs||[]).map(x=>[x.name,x.value]));
    const first=()=>el.childNodes?.find(x=>x.nodeName==='#text')?.value?.trim()||'';
    if(tag==='meta'){
      const name=String(attrs.name||attrs.property||'').toLowerCase();
      if(['robots',product.toLowerCase(),'googlebot','bingbot','tdm-reservation'].includes(name))
        meta.push(name==='tdm-reservation'?'tdm-reservation:'+attrs.content:attrs.content);
      if(name==='description'||name==='og:description')description=safe(attrs.content,300)||description;
      if(['article:published_time','article:modified_time','og:type','og:site_name'].includes(name))extra[name]=safe(attrs.content,100);
      if((attrs['http-equiv']||'').toLowerCase()==='refresh')throw denied();
    }
    if(tag==='title'){title=safe(first());continue;}
    if(tag==='input'&&(attrs.type||'').toLowerCase()==='password')throw denied();
    if(tag==='base'&&attrs.href)base=true;
    if(tag==='script'&&attrs.type==='application/ld+json'&&schema.length<5){
      const text=first();
      if(text&&text.length<=32768)try{
        const parsed=JSON.parse(text);
        for(const doc of [parsed].flat().slice(0,5)){
          const fields={};
          for(const k of ['@type','name','headline','datePublished','dateModified','license','category','sku']) {
            const value=safe(doc?.[k],120);
            if(value)fields[k]=value;
          }
          if(doc?.offers&&/^(?:\d{1,9})(?:\.\d{1,4})?$/.test(String(doc.offers.price))&&/^[A-Z]{3}$/.test(doc.offers.priceCurrency)){
            fields.listed_price=String(doc.offers.price);fields.currency=doc.offers.priceCurrency;
          }
          if(fields['@type']&&schema.length<5)schema.push(fields);
        }
      }catch{/* Ignore malformed structured metadata. */}
    }
    if(tag==='form'){
      const check=[...el.childNodes];
      while(check.length){
        const next=check.pop();
        if(++count>60000||next.tagName==='input'&&next.attrs?.some(a=>a.name==='type'&&a.value.toLowerCase()==='password'))throw denied();
        for(const child of next.childNodes||[])check.push(child);
      }
    }
    if(ignored.has(tag)||Object.hasOwn(attrs,'hidden')||attrs['aria-hidden']==='true'||
      /\b(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.style||''))continue;
    if(tag==='main'||tag==='article')main=true;
    if(breaks.has(tag))texts.push('\n');
    if(['h1','h2','h3'].includes(tag)&&headings.length<10&&safe(first()))headings.push(safe(first()));
    if(tag==='a'&&links.length<100&&!/(?:^|\s)(?:nofollow|ugc|sponsored)(?:\s|$)/i.test(attrs.rel||'')){
      const target=link(attrs.href,url);
      if(target&&!links.includes(target))links.push(target);
    }
    const children=el.childNodes||[];
    for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
  }
  const rules=directives(meta);
  const text=clean(texts.join(' '));
  if(!title)title=headings[0]||'';
  if(!text&&!title&&!description&&!schema.length)throw invalid();
  const snippets=text.split(/\n/).map(s=>s.trim()).filter(s=>s&&!privateData(s));
  return {title,description,headings,schema,metadata:extra,main,
    excerpt:clip(snippets.join('\n'),480),links:rules.follow&&!base?links:[],follow:rules.follow&&!base};
}

function sitemap(xml){
  if(!xml.trim()||Buffer.byteLength(xml)>1048576||/<!DOCTYPE|<!ENTITY/i.test(xml))throw invalid();
  const parser=new SaxesParser({xmlns:true});
  const nodes=[],links=[];
  let type='',current='';
  parser.on('opentag',tag=>{
    if(!nodes.length) {
      if(!['urlset','sitemapindex'].includes(tag.local))throw invalid();
      type=tag.local;
    }
    nodes.push(tag.local);if(nodes.length>12)throw invalid();
    if(tag.local==='loc')current='';
  });
  const text=s=>{if(nodes.at(-1)==='loc'&&current.length<4096)current+=s;};
  parser.on('text',text);parser.on('cdata',text);
  parser.on('closetag',tag=>{
    if(tag.local==='loc'&&nodes.length===3&&nodes[1]===(type==='urlset'?'url':'sitemap')&&links.length<1500)
      links.push(current.trim());
    nodes.pop();
  });
  try{parser.write(xml).close();}catch{throw invalid();}
  if(!type||!links.length)throw invalid();
  return {type,links};
}

function csv(text){
  const rows=[];
  const source=text.replace(/^\uFEFF/,'');
  let row=[],word='',quoted=false,after=false;
  for(let i=0;i<=source.length;i++){
    const c=source[i];
    if(quoted){
      if(c==null)throw invalid();
      if(c==='"'&&source[i+1]==='"'){word+='"';i++;}
      else if(c==='"'){quoted=false;after=true;}
      else word+=c;
    }else if(c===','||c==='\n'||c==='\r'||c==null){
      row.push(word);word='';after=false;
      if(c!==','){
        if(c==='\r'&&source[i+1]==='\n')i++;
        if(row.length>1||row[0]!=='')rows.push(row);
        row=[];
      }
    }else if(c==='"'&&!word&&!after)quoted=true;
    else if(c==='"'||after)throw invalid();
    else word+=c;
    if(row.length>100||word.length>8192||rows.length>10000)throw invalid();
  }
  const keys=rows.shift()?.map(x=>x.trim());
  if(!keys?.length||new Set(keys).size!==keys.length||keys.some(k=>!k)||rows.some(r=>r.length!==keys.length))throw invalid();
  return rows.map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));
}
function dataset(text,format,fields){
  if(Buffer.byteLength(text)>1048576||!fields?.length||fields.length>8||fields.some(k=>!/^[a-zA-Z][\w. _-]{0,62}$/.test(k)||blocked.test(k)))throw invalid();
  let rows;
  try{rows=format==='csv'?csv(text):JSON.parse(text);}
  catch{throw invalid();}
  if(!Array.isArray(rows)||!rows.length||rows.length>10000)throw invalid();
  const values=[],seen=new Set();
  for(const row of rows){
    if(!row||typeof row!=='object'||Array.isArray(row))throw invalid();
    const result={};
    for(const key of fields){
      const item=row[key];
      if(!Object.hasOwn(row,key)||item!==null&&!['string','number','boolean'].includes(typeof item)||typeof item==='number'&&!Number.isFinite(item))throw invalid();
      if(typeof item==='string') {
        if(item.length>160)throw invalid();
        checkText(item);
      }
      result[key]=item;
    }
    seen.add(JSON.stringify(result));
    if(values.length<40&&seen.size>values.length)values.push(result);
  }
  return {fields,rows:rows.length,unique_rows:seen.size,values,truncated:seen.size>values.length};
}
function receipt(source,page,raw,kind){
  return {source,kind,...page,source_sha256:hash(raw),retrieved_at:new Date().toISOString(),untrusted:true};
}
function describe(pages){
  const text=pages.map(p=>[p.title,p.description,p.headings?.join('. '),p.excerpt,
    p.schema?.length?JSON.stringify(p.schema):'',p.dataset?JSON.stringify(p.dataset.values):''].filter(Boolean).join('\n')).join('\n\n');
  checkText(text);
  const {entities,edges}=graph(text);
  return {text,entities,edges};
}
module.exports={safeUrl,invalid,safe,link,html,sitemap,csv,dataset,receipt,describe,blocked};
