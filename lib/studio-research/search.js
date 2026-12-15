'use strict';
const {problem,request}=require('../studio-network');
const {checkText}=require('../studio-knowledge/extract');
const {uuid,fields,slot}=require('./crawl');
const {safe,link,invalid}=require('./extract');
const {agent}=require('./robots');
const providers=['crossref','wikipedia','tavily'];
async function discover(body,ctx) {
  fields(body,['query','provider','connection_id']);
  const {provider,query,connection_id}=body;
  if(!providers.includes(provider)||typeof query!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} +,#'’()\-]{1,100}$/u.test(query)||
    /[\w-]{32,}/.test(query)||query.split(/\s+/).length>10||provider!=='tavily'&&connection_id!=null)throw invalid();
  checkText(query);
  if(provider==='tavily'){
    if(!uuid(connection_id)||ctx.run&&!ctx.run.connection_ids?.includes(connection_id))
      throw problem('CONNECTION_REQUIRED','Select the existing authorized free search connection.',403);
    const {sources}=await require('../studio-local-search').search(query,{...ctx,searchConnectionId:connection_id});
    return {provider,untrusted:true,sources,retrieved_at:new Date().toISOString()};
  }
  const cross=provider==='crossref';
  const url=new URL(cross?'https://api.crossref.org/works':'https://en.wikipedia.org/w/rest.php/v1/search/page');
  url.search=new URLSearchParams(cross?{query,rows:8,select:'DOI,title,published,publisher,URL,license'}:{q:query,limit:8});
  await slot(url.origin,1200,ctx);
  const res=await (ctx.researchRequest||request)(url.href,{maxBytes:524288,timeoutMs:12000,
    signal:ctx.signal,accept:'application/json',headers:{'User-Agent':agent+' (research metadata)'}},ctx);
  if(res.status===429||res.status===503)
    await ctx.store.researchSlot({origin:url.origin,hold:true,delay:Math.min(86400000,Math.max(60000,Number(res.headers['retry-after']||'0')*1000||60000))});
  if(res.status!==200)throw problem('SEARCH_UNAVAILABLE','This search provider could not complete the request.',502);
  let data;
  try{data=JSON.parse(res.text);}catch{throw invalid();}
  const rows=cross?data.message?.items:data.pages;
  if(!Array.isArray(rows))throw invalid();
  const sources=[];
  for(const x of rows.slice(0,8)){
    const title=safe(cross?x.title?.[0]:x.title);
    const target=cross&&/^10\.\d{4,9}\/[a-z0-9._()/-]{1,150}$/i.test(x.DOI||'')?'https://doi.org/'+x.DOI:
      !cross&&typeof x.key==='string'?'https://en.wikipedia.org/wiki/'+encodeURIComponent(x.key):'';
    const address=target&&link(target,url);
    if(!address||!title)continue;
    sources.push({title,url:address,source:cross?safe(x.publisher,120):'Wikipedia',
      ...(cross?{year:Number.isInteger(x.published?.['date-parts']?.[0]?.[0])?x.published['date-parts'][0][0]:null,
        license:safe(x.license?.[0]?.URL,160)||null}:{description:safe(x.description,160)})});
  }
  return {provider,untrusted:true,sources,retrieved_at:new Date().toISOString()};
}
module.exports={providers,discover};
