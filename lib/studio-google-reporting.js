'use strict';

// The saved MCP-style addresses identify two built-in reporting adapters.
// They are never sent a credential or contacted. Every request below uses a
// fixed, documented Google REST API origin. Keep the scope of the workspace
// limited to PURE's property and Search Console site.
const network = require('./studio-network');

const ANALYTICS = 'https://analyticsdata.googleapis.com/mcp/v1';
const SEARCH = 'https://searchconsole.googleapis.com/mcp';
const PROPERTY = 'https://analyticsdata.googleapis.com/v1beta/properties/567971585';
const WEBMASTERS = 'https://www.googleapis.com/webmasters/v3/sites';
const SITES = ['https://getpurelabs.com/', 'sc-domain:getpurelabs.com'];
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const TOKEN = /^[\x21-\x7e]{1,16000}$/;
const DATE = { type:'string', pattern:'^\\d{4}-\\d{2}-\\d{2}$' };
const GA_DATE = { type:'string', minLength:5, maxLength:12 };
const COUNT = { type:'integer', minimum:1, maximum:100 };
const OFFSET = { type:'integer', minimum:0, maximum:50000 };
const SITE = { type:'string', enum:SITES };
const dimensionNames = ['date','dateHour','country','city','deviceCategory','sessionDefaultChannelGroup','sessionSource','sessionMedium','sessionCampaignName','pagePath','eventName','browser','operatingSystem','language'];
const metricNames = ['activeUsers','totalUsers','newUsers','sessions','engagedSessions','engagementRate','bounceRate','averageSessionDuration','screenPageViews','eventCount','keyEvents','totalRevenue','ecommercePurchases','userEngagementDuration'];
const dimensions = (names,maxItems) => ({ type:'array', maxItems, items:{type:'string',enum:names} });
const schema = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const sitePath = args => WEBMASTERS + '/' + encodeURIComponent(args.site_url || SITES[0]);
const invalid = () => network.problem('INVALID_RESPONSE','Google returned an invalid reporting response.',502);
function descriptor(name,title,description,properties,required,request,select) {
  return { tool:{name,title,description,input_schema:schema(properties,required),read_only:true,destructive:false,idempotent:true}, request,select };
}
function gaDate(value) {
  if (/^(today|yesterday|[1-9][0-9]{0,2}daysAgo)$/.test(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value) return value;
  throw network.problem('INVALID_TOOL_ARGUMENTS','Enter a valid date, today, yesterday, or a relative date through 999daysAgo.');
}
function searchDate(value) {
  const date=gaDate(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw network.problem('INVALID_TOOL_ARGUMENTS','Use Search Console dates in YYYY-MM-DD format.');
  return date;
}
function safePage(value) {
  if(typeof value!=='string')return undefined;
  try { const u=new URL(value); return u.protocol==='https:' && !u.username&&!u.password ? (u.origin+u.pathname).slice(0,1000) : undefined; }
  catch { return value.startsWith('/') ? value.split(/[?#]/)[0].slice(0,1000) : undefined; }
}
function plainReport(data, limit) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.metricHeaders)) throw invalid();
  const values=Array.isArray(data.rows)?data.rows.slice(0,limit):[];
  if (data.rows !== undefined && !Array.isArray(data.rows)) throw invalid();
  return { dimension_headers:(data.dimensionHeaders||[]).map(h=>String(h.name||'').slice(0,150)),
    metric_headers:data.metricHeaders.map(h=>({name:String(h.name||'').slice(0,150),type:h.type})),
    rows:values.map(row=>({dimensions:(row.dimensionValues||[]).map((v,i)=>data.dimensionHeaders?.[i]?.name==='pagePath'?(safePage(v.value)||''):String(v.value||'').slice(0,1000)),
      metrics:(row.metricValues||[]).map(v=>String(v.value||'').slice(0,100))})),
    ...(Number.isSafeInteger(data.rowCount)?{row_count:data.rowCount}:{}),
    ...(data.metadata?.timeZone?{time_zone:data.metadata.timeZone}:{}),
    ...(data.metadata?.currencyCode?{currency:data.metadata.currencyCode}:{}) };
}
const report = descriptor('run_report','Google Analytics 4 report','Read PURE website traffic, events, sources and conversions for a date range.',
  {start_date:GA_DATE,end_date:GA_DATE,dimensions:dimensions(dimensionNames,4),metrics:{...dimensions(metricNames,8),minItems:1},limit:COUNT,offset:OFFSET},['start_date','end_date','metrics'],
  a=>({url:PROPERTY+':runReport',body:{dateRanges:[{startDate:gaDate(a.start_date),endDate:gaDate(a.end_date)}],dimensions:(a.dimensions||[]).map(name=>({name})),metrics:a.metrics.map(name=>({name})),limit:String(a.limit||50),offset:String(a.offset||0)}}),
  (d,a)=>plainReport(d,a.limit||50));
const realTime = descriptor('run_realtime_report','Google Analytics 4 realtime report','Read the currently active users, realtime events and screens for PURE.',
  {dimensions:dimensions(['country','city','deviceCategory','eventName','minutesAgo','platform','streamId','unifiedScreenName'],3),metrics:{...dimensions(['activeUsers','eventCount','screenPageViews','keyEvents'],4),minItems:1},limit:COUNT},['metrics'],
  a=>({url:PROPERTY+':runRealtimeReport',body:{dimensions:(a.dimensions||[]).map(name=>({name})),metrics:a.metrics.map(name=>({name})),limit:String(a.limit||25)}}),
  (d,a)=>plainReport(d,a.limit||25));
const listSites = descriptor('list_pure_sites','Google Search Console sites','List the PURE Search Console properties available to this Google account.',
  {},[],()=>({url:WEBMASTERS}),d=>{
    if (!d || typeof d !== 'object' || Array.isArray(d) || (d.siteEntry!==undefined&&!Array.isArray(d.siteEntry))) throw invalid();
    return {sites:(d.siteEntry||[]).filter(s=>SITES.includes(s?.siteUrl)).map(s=>({site_url:s.siteUrl,permission:s.permissionLevel}))};
  });
const query = descriptor('query_search_analytics','Search Console performance report','Read clicks, impressions, CTR and position by date, query, page, country or device.',
  {site_url:SITE,start_date:DATE,end_date:DATE,dimensions:dimensions(['date','query','page','country','device','searchAppearance'],4),search_type:{type:'string',enum:['web','image','video','news','discover','googleNews']},limit:COUNT,offset:OFFSET},['start_date','end_date'],
  a=>({url:sitePath(a)+'/searchAnalytics/query',body:{startDate:searchDate(a.start_date),endDate:searchDate(a.end_date),dimensions:a.dimensions||[],type:a.search_type||'web',rowLimit:a.limit||50,startRow:a.offset||0}}),
  (d,a)=>{
    if (!d || typeof d !== 'object'||Array.isArray(d)||d.rows!==undefined&&!Array.isArray(d.rows)) throw invalid();
    return {aggregation_type:d.responseAggregationType||null,rows:(d.rows||[]).slice(0,a.limit||50).map(r=>({
      keys:(r.keys||[]).map((k,i)=>a.dimensions?.[i]==='page'?(safePage(k)||''):String(k).slice(0,1000)),clicks:r.clicks,impressions:r.impressions,ctr:r.ctr,position:r.position}))};
  });
const sitemaps = descriptor('list_sitemaps','Search Console sitemaps','Read submitted sitemap metadata for PURE.',
  {site_url:SITE},[],a=>({url:sitePath(a)+'/sitemaps'}),d=>{
    if (!d||typeof d!=='object'||Array.isArray(d)||d.sitemap!==undefined&&!Array.isArray(d.sitemap)) throw invalid();
    return {sitemaps:(d.sitemap||[]).slice(0,100).map(s=>({path:safePage(s.path),last_submitted:s.lastSubmitted,last_downloaded:s.lastDownloaded,pending:s.isPending,errors:s.errors,warnings:s.warnings}))};
  });
const inspect = descriptor('inspect_indexed_url','Search Console URL inspection','Read Google’s recorded index status for a public PURE URL. Does not request indexing or run a live test.',
  {site_url:SITE,url:{type:'string',maxLength:1024}},['url'],a=>{
    let u; try{u=new URL(a.url);}catch{throw network.problem('INVALID_TOOL_ARGUMENTS','Enter a valid PURE website URL.');}
    if(u.origin!=='https://getpurelabs.com'||u.username||u.password||u.search||u.hash)throw network.problem('INVALID_TOOL_ARGUMENTS','Choose a public PURE HTTPS page without a query string or fragment.');
    return {url:INSPECT,body:{inspectionUrl:u.href,siteUrl:a.site_url||SITES[0],languageCode:'en-US'}};
  },d=>{
    const r=d?.inspectionResult?.indexStatusResult;if(!r)throw invalid();
    return {verdict:r.verdict,coverage_state:r.coverageState,robots_txt_state:r.robotsTxtState,indexing_state:r.indexingState,last_crawl_time:r.lastCrawlTime,page_fetch_state:r.pageFetchState,google_canonical:safePage(r.googleCanonical),user_canonical:safePage(r.userCanonical)};
  });
const providers=new Map([
  [ANALYTICS,{id:'google-analytics-4',name:'Google Analytics 4',scope:'https://www.googleapis.com/auth/analytics.readonly',tools:[report,realTime],probe:['run_report',{start_date:'yesterday',end_date:'yesterday',metrics:['activeUsers'],limit:1}]}],
  [SEARCH,{id:'google-search-console',name:'Google Search Console',scope:'https://www.googleapis.com/auth/webmasters.readonly',tools:[listSites,query,sitemaps,inspect],probe:['list_pure_sites',{}]}]
]);
function byEndpoint(endpoint){
  const p=providers.get(endpoint);
  return p&&Object.freeze({id:p.id,name:p.name,endpoint,auth_type:'oauth',cost_kind:'free',allow_writes:false});
}
function oauth(endpoint){
  const p=providers.get(endpoint);
  return p&&{metadata:{issuer:'https://accounts.google.com',authorization_endpoint:AUTH,token_endpoint:TOKEN_ENDPOINT,code_challenge_methods_supported:['S256']},resource:{scopes_supported:[p.scope]}};
}
function connected(config){
  const p=providers.get(config?.endpoint);
  if(!p)throw network.problem('INVALID_CONNECTION','Choose a supported Google reporting connection.');
  if(typeof config.access_token!=='string'||!TOKEN.test(config.access_token))throw network.problem('CONNECTION_AUTH_REQUIRED','Authorize this Google reporting account before using its tools.',409);
  return p;
}
function listTools(config){ const p=connected(config);return {server:{name:p.name},tools:p.tools.map(t=>structuredClone(t.tool))}; }
async function callTool(config,name,args,deps={}){
  const p=connected(config),op=p.tools.find(t=>t.tool.name===name);
  if(!op)throw network.problem('TOOL_NOT_ALLOWED','This Google reporting tool is unavailable.',403);
  require('./studio-agent').validateArgs(args,op.tool.input_schema);
  const {url,body}=op.request(args);
  const response=await (deps.json||network.json)(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+config.access_token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:deps.signal,maxBytes:1048576,timeoutMs:15000},deps);
  if([401,403].includes(response.status))throw network.problem('CONNECTION_AUTH_REQUIRED','Google rejected reporting access. Check API enablement, property permissions and authorization.',409);
  if(response.status===429)throw network.problem('PLUGIN_RATE_LIMITED','Google reporting quota is temporarily exhausted.',429);
  if(response.status!==200)throw network.problem('PLUGIN_UNAVAILABLE','Google could not complete this reporting read.',502);
  const selected=op.select(response.data,args);
  const clean=value=>typeof value==='string'?value.replaceAll(config.access_token,'[redacted]'):Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,val])=>[key,clean(val)])):value;
  const structuredContent=clean(selected);
  return {content:[{type:'text',text:JSON.stringify(structuredContent)}],structuredContent,isError:false};
}
async function test(config,deps={}){
  const p=connected(config);
  const data=await callTool(config,...p.probe,deps);
  if(config.endpoint===SEARCH){
    const site=data.structuredContent.sites.find(s=>['siteOwner','siteFullUser','siteRestrictedUser'].includes(s.permission));
    if(!site)throw network.problem('CONNECTION_AUTH_REQUIRED','The Google account does not have a verified PURE Search Console property.',409);
    const day=new Date(Date.now()-5*24*60*60*1000).toISOString().slice(0,10);
    await callTool(config,'query_search_analytics',{site_url:site.site_url,start_date:day,end_date:day,limit:1},deps);
  }
  return listTools(config);
}
module.exports={byEndpoint,oauth,listTools,callTool,test};
