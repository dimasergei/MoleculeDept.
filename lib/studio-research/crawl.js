'use strict';
const {setTimeout:wait}=require('node:timers/promises');
const {problem,request}=require('../studio-network');
const {UUID}=require('../studio-compute/protocol');
const {digest}=require('../studio-compute/profiles');
const {safeUrl,invalid,safe,link,html,sitemap,dataset,receipt,describe,blocked}=require('./extract');
const {agent,policy,directives,denied}=require('./robots');
const {clip,checkText,clean}=require('../studio-knowledge/extract');

const remote=['page','crawl','sitemap','json','csv','browser'];
const types=[...remote,'document','file-json','file-csv'];
const categories=['seo','competitive','market','academic','product','business','content','trend'];
const uuid=s=>typeof s==='string'&&UUID.test(s);
const fields=(obj,allowed)=>{
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k)))throw invalid();
};
function validate(spec) {
  const {type,name,category,project_id}=spec;
  const data=['json','csv','file-json','file-csv'].includes(type);
  const multi=type==='crawl'||type==='sitemap';
  const web=remote.includes(type);
  fields(spec,['type','name','category','project_id',web?'url':'file_id',...(multi?['pages']:[]),
    ...(type==='browser'?['thread_id']:[]),...(data?['fields']:[])]);
  if(!types.includes(type)||!categories.includes(category)||typeof name!=='string'||!name.trim()||name.length>100||
      project_id!=null&&!uuid(project_id)||!web&&!uuid(spec.file_id)||type==='browser'&&!uuid(spec.thread_id)||
      multi&&(!Number.isInteger(spec.pages)||spec.pages<1||spec.pages>6))throw invalid();
  if(data&&(!Array.isArray(spec.fields)||!spec.fields.length||spec.fields.length>8||
    spec.fields.some(v=>typeof v!=='string'||!/^[a-zA-Z][\w. _-]{0,62}$/.test(v)||blocked.test(v))||
    (new Set(spec.fields)).size!==spec.fields.length))throw invalid();
  checkText(name);
  return {...spec,name:clean(name),project_id:project_id||null,...(web?{url:safeUrl(spec.url).href}:{})};
}
const unavailable=(code='SOURCE_UNAVAILABLE')=>problem(code,'The research source was unavailable. Review the address, access and publisher terms.',502);
const restrictedHeaders=h=>{
  if(h['www-authenticate']||/\b(private|no-store)\b/i.test(h['cache-control']||'')||/^\s*1\b/.test(h['tdm-reservation']||''))throw denied();
  return directives([h['x-robots-tag']]);
};
const delayError=()=>problem('SOURCE_RATE_LIMIT','This source is rate-limited. Try again after its published delay.',429);
async function slot(origin,delay,ctx) {
  for(let i=0;i<3;i++) {
    const result=await ctx.store.researchSlot({origin,delay,hold:false});
    if(result.granted===true)return;
    if(!(result.wait_ms>0&&result.wait_ms<=6000))throw delayError();
    await (ctx.researchWait||wait)(result.wait_ms+10,null,{signal:ctx.signal});
  }
  throw delayError();
}
async function fetchPage(url,delay,ctx,robots=false) {
  if(delay>6000)throw delayError();
  await slot(url.origin,delay,ctx);
  ctx.signal?.throwIfAborted();
  const response=await (ctx.researchRequest||request)(url.href,{maxBytes:robots?524288:1048576,timeoutMs:9000,
    signal:ctx.signal,headers:{'User-Agent':agent,'Accept-Language':'en,*;q=0.5'},
    accept:robots?'text/plain':'text/html, text/plain, application/xhtml+xml, application/xml, text/xml, application/json, text/csv'},ctx);
  const {status,headers:h}=response;
  if(status===429||status===503){
    const retry=h['retry-after']||'';
    const ms=/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
    await ctx.store.researchSlot({origin:url.origin,delay:Math.min(86400000,Math.max(60000,Math.ceil(ms)||0)),hold:true});
    throw delayError();
  }
  if(robots&&[404,410].includes(status))return {text:''};
  if(status!==200)throw [401,403,451].includes(status)||robots?denied():unavailable();
  if(h['content-encoding']&&h['content-encoding']!=='identity'||/charset=(?!["']?(?:utf-8|us-ascii)\b)/i.test(h['content-type']||''))throw invalid();
  const mime=String(h['content-type']||'').split(';')[0].trim().toLowerCase();
  if(robots&&mime!=='text/plain')throw denied();
  const {follow}=restrictedHeaders(h);
  if(response.text.includes('\0')||response.text.includes('\ufffd'))throw invalid();
  return {text:response.text,follow,mime};
}
async function collectWeb(spec,ctx) {
  const root=safeUrl(spec.url);
  const robot=await fetchPage(new URL('/robots.txt',root),1200,ctx,true);
  const rules=policy(robot.text);
  if(!rules.allowed(root))throw denied();
  if(rules.delay>1200)await ctx.store.researchSlot({origin:root.origin,delay:Math.min(rules.delay,86400000),hold:true});
  const budget=spec.pages||1;
  const pages=[],queue=[{url:root,depth:0,map:spec.type==='sitemap'}],seen=new Set([root.href]);
  const base=root.pathname.endsWith('/')?root.pathname:root.pathname+'/';
  const queuePage=(raw,parent,map=false)=>{
    const next=link(raw,parent.url);
    if(!next||seen.has(next)||seen.size>=100)return;
    const url=new URL(next);
    if(url.origin!==root.origin||!rules.allowed(url)||spec.type==='crawl'&&!url.pathname.startsWith(base))return;
    seen.add(next);queue.push({url,map,depth:parent.depth+1});
  };
  let requests=0,bytes=Buffer.byteLength(robot.text);
  while(queue.length&&pages.length<budget&&requests<budget+3){
    const item=queue.shift(),{url,depth,map}=item;
    if(!rules.allowed(url))throw denied();
    requests++;
    const page=await fetchPage(url,rules.delay,ctx);
    bytes+=Buffer.byteLength(page.text);
    if(bytes>5*1024*1024)throw invalid();
    if(map){
      if(!page.follow||!['text/xml','application/xml'].includes(page.mime))throw denied();
      const result=sitemap(page.text);
      if(result.type==='sitemapindex'&&depth>0)throw invalid();
      for(const next of result.links)queuePage(next,item,result.type==='sitemapindex');
      continue;
    }
    let content;
    if(['csv','json'].includes(spec.type)){
      if(!(spec.type==='csv'?['text/csv','text/plain']:['application/json','text/json']).includes(page.mime))throw invalid();
      content={title:spec.name,dataset:dataset(page.text,spec.type,spec.fields)};
    }else if(page.mime==='text/plain'){
      if(spec.type==='browser')throw invalid();
      content={title:spec.name,excerpt:safe(page.text,480)};
      if(!content.excerpt)throw denied();
    }else{
      if(!['text/html','application/xhtml+xml'].includes(page.mime))throw invalid();
      const parsed=html(page.text,url);
      const {links,follow,...meta}=parsed;
      content={...meta,link_count:links.length};
      if(spec.type==='crawl'&&depth<2&&page.follow&&follow)for(const next of links)queuePage(next,item);
      if(spec.type==='browser') {
        const browser=ctx.cloudBrowser||require('../studio-cloud-browser').createCloudBrowser(ctx);
        const visible=await browser.researchExcerpt({thread_id:spec.thread_id,url:url.href});
        checkText(visible.text);
        content.excerpt=clip(clean(visible.text),480);
        content.browser_captured_at=visible.captured_at;
        if(!content.excerpt)throw denied();
      }
    }
    pages.push(receipt(url.href,content,page.text,spec.type));
  }
  if(!pages.length)throw unavailable();
  return {pages,bytes,requests:requests+1,limit:budget,truncated:queue.length>0};
}
async function collectFile(spec,ctx){
  const file=await ctx.store.getFile({id:spec.file_id,withText:true});
  if(file.status!=='ready'||file.project_id!==spec.project_id||file.extraction?.status!=='ready'||file.extraction.truncated||
    !file.text?.trim())throw invalid();
  const name=safe(file.name,120);
  if(!name)throw denied();
  const content=spec.type==='document'?{title:name,excerpt:safe(file.text,2500)}:
    {title:name,dataset:dataset(file.text,spec.type.slice(5),spec.fields)};
  if(spec.type==='document'&&!content.excerpt)throw denied();
  return {pages:[receipt(file.id,content,file.text,spec.type)],requests:0,bytes:0,limit:1,
    truncated:spec.type==='document'&&file.text.length>2500};
}
async function collect(value,ctx) {
  const spec=validate(value);
  const result=remote.includes(spec.type)?await collectWeb(spec,ctx):await collectFile(spec,ctx);
  const values=describe(result.pages);
  if(!values.text.trim()||Buffer.byteLength(JSON.stringify(result))>131072)throw invalid();
  const fingerprint=digest(result.pages.map(({retrieved_at,browser_captured_at,source_sha256,...row})=>row));
  return {...result,...values,fingerprint};
}
module.exports={validate,collect,fetchPage,types,categories,fields,uuid,remote,slot};
