'use strict';
const brand = require('../config/brand.json');

// The saved MCP-style addresses identify two built-in reporting adapters.
// They are never sent a credential or contacted. Every request below uses a
// fixed, documented Google REST API origin. Keep the scope of the workspace
// limited to PURE's property and Search Console site.
const network = require('./studio-network');

const ANALYTICS = 'https://analyticsdata.googleapis.com/mcp/v1';
const SEARCH = 'https://searchconsole.googleapis.com/mcp';
const PROPERTY = 'https://analyticsdata.googleapis.com/v1beta/properties/567971585';
const PROPERTY_NAME = 'properties/567971585';
const ADMIN_PROPERTY = 'https://analyticsadmin.googleapis.com/v1beta/'+PROPERTY_NAME;
const WEBMASTERS = 'https://www.googleapis.com/webmasters/v3/sites';
const SITES = [brand.origin+'/', 'sc-domain:'+new URL(brand.origin).host.replace(/^www\./,'')];
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const TOKEN = /^[\x21-\x7e]{1,16000}$/;
const DATE = { type:'string', pattern:'^\\d{4}-\\d{2}-\\d{2}$' };
const GA_DATE = { type:'string', minLength:5, maxLength:12 };
const COUNT = { type:'integer', minimum:1, maximum:100 };
const OFFSET = { type:'integer', minimum:0, maximum:50000 };
const SITE = { type:'string', enum:SITES };
const GA_READ='https://www.googleapis.com/auth/analytics.readonly', GA_EDIT='https://www.googleapis.com/auth/analytics.edit';
const SC_READ='https://www.googleapis.com/auth/webmasters.readonly', SC_EDIT='https://www.googleapis.com/auth/webmasters';
const INDUSTRIES=['INDUSTRY_CATEGORY_UNSPECIFIED','AUTOMOTIVE','BUSINESS_AND_INDUSTRIAL_MARKETS','FINANCE','HEALTHCARE','TECHNOLOGY','TRAVEL','OTHER','ARTS_AND_ENTERTAINMENT','BEAUTY_AND_FITNESS','BOOKS_AND_LITERATURE','FOOD_AND_DRINK','GAMES','HOBBIES_AND_LEISURE','HOME_AND_GARDEN','INTERNET_AND_TELECOM','LAW_AND_GOVERNMENT','NEWS','ONLINE_COMMUNITIES','PEOPLE_AND_SOCIETY','PETS_AND_ANIMALS','REAL_ESTATE','REFERENCE','SCIENCE','SPORTS','JOBS_AND_EDUCATION','SHOPPING'];
const dimensionNames = ['date','dateHour','country','city','deviceCategory','sessionDefaultChannelGroup','sessionSource','sessionMedium','sessionCampaignName','pagePath','eventName','browser','operatingSystem','language'];
const metricNames = ['activeUsers','totalUsers','newUsers','sessions','engagedSessions','engagementRate','bounceRate','averageSessionDuration','screenPageViews','eventCount','keyEvents','totalRevenue','ecommercePurchases','userEngagementDuration'];
const dimensions = (names,maxItems) => ({ type:'array', maxItems, items:{type:'string',enum:names} });
const schema = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const sitePath = args => WEBMASTERS + '/' + encodeURIComponent(args.site_url || SITES[0]);
const invalid = () => network.problem('INVALID_RESPONSE','Google returned an invalid reporting response.',502);
function descriptor(name,title,description,properties,required,request,select,flags={}) {
  return { tool:{name,title,description,input_schema:schema(properties,required),read_only:true,destructive:false,idempotent:true,...flags}, request,select };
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
function plainReport(data, limit, expectedKind='analyticsData#runReport') {
  const bad=()=>network.problem('INVALID_RESPONSE','Google Analytics Data API returned an invalid reporting response.',502);
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    (data.kind!==undefined&&data.kind!==expectedKind) ||
    (data.metadata!==undefined&&(!data.metadata||typeof data.metadata!=='object'||Array.isArray(data.metadata))) ||
    (data.dimensionHeaders!==undefined&&!Array.isArray(data.dimensionHeaders)) ||
    data.error!==undefined || (data.rows!==undefined&&!Array.isArray(data.rows)) ||
    (data.rowCount!==undefined&&(!Number.isSafeInteger(data.rowCount)||data.rowCount<0))) throw bad();
  // ProtoJSON may omit empty repeated fields and default rowCount. Accept a
  // header-free response only when it has recognizable report evidence and
  // no rows, positive count, aggregates, or error payload. Never invent data.
  if(data.metricHeaders===undefined){
    const recognized=data.kind===expectedKind||['timeZone','currencyCode','emptyReason'].some(k=>typeof data.metadata?.[k]==='string'&&data.metadata[k].length>0);
    if(!recognized||data.rows?.length||data.rowCount>0||data.dimensionHeaders?.length||data.totals?.length||data.maximums?.length||data.minimums?.length||data.error!==undefined)throw bad();
  }else if(!Array.isArray(data.metricHeaders))throw bad();
  const values=Array.isArray(data.rows)?data.rows.slice(0,limit):[];
  return { dimension_headers:(data.dimensionHeaders||[]).map(h=>String(h.name||'').slice(0,150)),
    metric_headers:(data.metricHeaders||[]).map(h=>({name:String(h.name||'').slice(0,150),type:h.type})),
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
  (d,a)=>plainReport(d,a.limit||25,'analyticsData#runRealtimeReport'));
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
    if(u.origin!==brand.origin||u.username||u.password||u.search||u.hash)throw network.problem('INVALID_TOOL_ARGUMENTS','Choose a public PURE HTTPS page without a query string or fragment.');
    return {url:INSPECT,body:{inspectionUrl:u.href,siteUrl:a.site_url||SITES[0],languageCode:'en-US'}};
  },(d,_args,deps)=>{
    const r=d?.inspectionResult?.indexStatusResult;
    if(!r || Array.isArray(r) || typeof r!=='object' || d.error!==undefined) throw invalid();
    // Preserve exact URLs for the owner report's allowlist. Removing a query
    // here could make two different canonicals appear to be identical.
    const canonical=deps?.reportingOnly?.inspection
      ? url=>typeof url==='string'&&safePage(url)===url?url:undefined
      : safePage;
    return {verdict:r.verdict,coverage_state:r.coverageState,robots_txt_state:r.robotsTxtState,indexing_state:r.indexingState,last_crawl_time:r.lastCrawlTime,page_fetch_state:r.pageFetchState,google_canonical:canonical(r.googleCanonical),user_canonical:canonical(r.userCanonical)};
  });
// Mutations are absolute, narrow operations on fixed PURE resources. No
// arbitrary Admin API paths, other sites, property IDs, user access, or event data.
function sitemapUrl(value){
  let u; try{u=new URL(value);}catch{throw network.problem('INVALID_TOOL_ARGUMENTS','Enter a public PURE HTTPS sitemap URL.');}
  if(u.origin!==brand.origin||u.username||u.password||u.search||u.hash||!u.pathname.toLowerCase().endsWith('.xml'))
    throw network.problem('INVALID_TOOL_ARGUMENTS','Choose a PURE HTTPS XML sitemap without credentials, query string, or fragment.');
  return u.href;
}
const sitemapFields={site_url:SITE,sitemap_url:{type:'string',maxLength:1024}};
function sitemapRequest(method,a){return {url:sitePath(a)+'/sitemaps/'+encodeURIComponent(sitemapUrl(a.sitemap_url)),method,emptyResponse:true};}
const submitSitemap=descriptor('submit_sitemap','Submit PURE sitemap','Submit the explicitly selected PURE XML sitemap to Google Search Console. Requires owner approval.',sitemapFields,['sitemap_url'],
  a=>sitemapRequest('PUT',a),(_d,a)=>({submitted:true,site_url:a.site_url||SITES[0],sitemap_url:sitemapUrl(a.sitemap_url)}),{read_only:false,requires_approval:true});
const deleteSitemap=descriptor('delete_sitemap','Delete PURE sitemap submission','Remove this explicitly selected PURE sitemap submission from Search Console. Does not delete website files or remove indexed pages. Requires owner approval.',sitemapFields,['sitemap_url'],
  a=>sitemapRequest('DELETE',a),(_d,a)=>({deleted:true,site_url:a.site_url||SITES[0],sitemap_url:sitemapUrl(a.sitemap_url)}),{read_only:false,destructive:true,requires_approval:true});
function propertyResult(d){
  if(!d||typeof d!=='object'||Array.isArray(d)||d.name!==PROPERTY_NAME)throw network.problem('INVALID_RESPONSE','Google Analytics Admin API did not return the expected PURE property.',502);
  return {property:d.name,...(typeof d.displayName==='string'?{display_name:d.displayName}:{}),...(INDUSTRIES.includes(d.industryCategory)?{industry_category:d.industryCategory}:{})};
}
const getProperty=descriptor('get_property','Read PURE Analytics property','Read the display name and industry category of the fixed PURE Analytics property.',{},[],()=>({url:ADMIN_PROPERTY}),propertyResult);
const updateProperty=descriptor('update_property','Update PURE Analytics property metadata','Change only the fixed PURE property display name and/or industry category. No reporting timezone, currency, accounts, users or event settings may be changed. Requires owner approval.',
  {display_name:{type:'string',minLength:1,maxLength:100},industry_category:{type:'string',enum:INDUSTRIES}},[],a=>{
    const body={},mask=[];
    if(Object.hasOwn(a,'display_name')){
      if(typeof a.display_name!=='string'||!a.display_name.trim()||a.display_name.length>100||/[\x00-\x1f\x7f]/.test(a.display_name))throw network.problem('INVALID_TOOL_ARGUMENTS','Enter a valid property display name (1-100 UTF-16 code units).');
      body.displayName=a.display_name;mask.push('display_name');
    }
    if(Object.hasOwn(a,'industry_category')){body.industryCategory=a.industry_category;mask.push('industry_category');}
    if(!mask.length)throw network.problem('INVALID_TOOL_ARGUMENTS','Specify a display name or industry category to update.');
    const url=new URL(ADMIN_PROPERTY);url.searchParams.set('updateMask',mask.join(','));
    return {url:url.href,method:'PATCH',body};
  },(d,a)=>{
    const result=propertyResult(d);
    if((Object.hasOwn(a,'display_name')&&result.display_name!==a.display_name)||(Object.hasOwn(a,'industry_category')&&result.industry_category!==a.industry_category))throw invalid();
    return {...result,updated:true};
  },{read_only:false,requires_approval:true});
const providers=new Map([
  [ANALYTICS,{id:'google-analytics-4',name:'Google Analytics 4',readScopes:[GA_READ],writeScopes:[GA_READ,GA_EDIT],tools:[report,realTime],writeTools:[getProperty,updateProperty],probe:['run_report',{start_date:'yesterday',end_date:'yesterday',metrics:['activeUsers'],limit:1}]}],
  [SEARCH,{id:'google-search-console',name:'Google Search Console',readScopes:[SC_READ],writeScopes:[SC_EDIT],tools:[listSites,query,sitemaps,inspect],writeTools:[submitSitemap,deleteSitemap],probe:['list_pure_sites',{}]}]
]);
function byEndpoint(endpoint){
  const p=providers.get(endpoint);
  return p&&Object.freeze({id:p.id,name:p.name,endpoint,auth_type:'oauth',cost_kind:'free',allow_writes:false,supports_writes:true});
}
function oauth(endpoint,allowWrites=false){
  const p=providers.get(endpoint);
  return p&&{metadata:{issuer:'https://accounts.google.com',authorization_endpoint:AUTH,token_endpoint:TOKEN_ENDPOINT,code_challenge_methods_supported:['S256']},resource:{scopes_supported:[...(allowWrites?p.writeScopes:p.readScopes)]}};
}
function connected(config){
  const p=providers.get(config?.endpoint);
  if(!p)throw network.problem('INVALID_CONNECTION','Choose a supported Google reporting connection.');
  if(typeof config.access_token!=='string'||!TOKEN.test(config.access_token))throw network.problem('CONNECTION_AUTH_REQUIRED','Authorize this Google reporting account before using its tools.',409);
  if(config.allow_writes===true&&(!Array.isArray(config.granted_scopes)||config.granted_scopes.length!==p.writeScopes.length||p.writeScopes.some(scope=>!config.granted_scopes.includes(scope))))
    throw network.problem('CONNECTION_AUTH_REQUIRED','Authorize the requested Google read and write scopes before using these tools.',409);
  return p;
}
function availableTools(p,config){return config.allow_writes===true?[...p.tools,...p.writeTools]:p.tools;}
function listTools(config){ const p=connected(config);return {server:{name:p.name},tools:availableTools(p,config).map(t=>structuredClone(t.tool))}; }
function accessError(response,url){
  // Interpret only known machine reasons. Never retain or echo Google's raw
  // message, project identifier, client details, request body or credentials.
  let data=response.data;
  if(!data&&typeof response.text==='string'&&response.text.length<=1048576){try{data=JSON.parse(response.text);}catch{}}
  const failure=data?.error;
  const reasons=new Set([failure?.status,...(Array.isArray(failure?.details)?failure.details.slice(0,20).map(d=>d?.reason):[]),...(Array.isArray(failure?.errors)?failure.errors.slice(0,20).map(d=>d?.reason):[])]);
  const host=new URL(url).hostname,api=host==='analyticsadmin.googleapis.com'?'Google Analytics Admin API':host==='analyticsdata.googleapis.com'?'Google Analytics Data API':'Google Search Console API';
  let message='Google rejected reporting access. Check API enablement, property permissions and authorization.';
  if(reasons.has('SERVICE_DISABLED')||reasons.has('accessNotConfigured'))message='Enable the '+api+' in the Google Cloud project that owns Studio’s OAuth client, then test again.';
  else if(reasons.has('ACCESS_TOKEN_SCOPE_INSUFFICIENT')||reasons.has('insufficientPermissions'))message='Google rejected the granted OAuth scope. Reauthorize this connection with its requested permissions.';
  else if(response.status===401||reasons.has('UNAUTHENTICATED'))message='Google did not accept the account authorization. Reauthorize this connection.';
  else if(reasons.has('PERMISSION_DENIED'))message='Google denied access to the PURE property. Verify that the consenting Google account has the required property role.';
  return network.problem('CONNECTION_AUTH_REQUIRED',message,409);
}
async function callTool(config,name,args,deps={}){
  const p=connected(config),op=availableTools(p,config).find(t=>t.tool.name===name);
  if(!op)throw network.problem('TOOL_NOT_ALLOWED','This Google reporting tool is unavailable.',403);
  require('./studio-agent').validateArgs(args,op.tool.input_schema);
  if(op.tool.read_only!==true&&(deps.localWork||deps.approved!==true||!deps.connection_approval))throw Object.assign(network.problem('PLUGIN_APPROVAL_REQUIRED','Confirm this exact Google account change in Studio Work.',403),{effect_not_started:true});
  const {url,body,method,emptyResponse}=op.request(args);
  // Google sitemap PUT/DELETE may return no JSON entity (including HTTP 204).
  // Use the same pinned HTTPS network layer, without requiring JSON on those responses.
  const transport=deps.json||(emptyResponse?network.request:network.json);
  const response=await transport(url,{method:method||(body?'POST':'GET'),headers:{Authorization:'Bearer '+config.access_token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:deps.signal,maxBytes:1048576,timeoutMs:15000},deps);
  if([401,403].includes(response.status))throw accessError(response,url);
  if(response.status===429)throw network.problem('PLUGIN_RATE_LIMITED','Google reporting quota is temporarily exhausted.',429);
  if(response.status!==200&&!(emptyResponse&&response.status===204))throw network.problem('PLUGIN_UNAVAILABLE',op.tool.read_only===true?'Google could not complete this reporting read.':'Google could not confirm this account change.',502);
  const selected=op.select(response.data,args,deps);
  const clean=value=>typeof value==='string'?value.replaceAll(config.access_token,'[redacted]'):Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,val])=>[key,clean(val)])):value;
  const structuredContent=clean(selected);
  return {content:[{type:'text',text:JSON.stringify(structuredContent)}],structuredContent,isError:false};
}
async function test(config,deps={}){
  const p=connected(config);
  const data=await callTool(config,...p.probe,deps);
  if(config.endpoint===SEARCH){
    const permitted=config.allow_writes===true?['siteOwner','siteFullUser']:['siteOwner','siteFullUser','siteRestrictedUser'];
    const site=data.structuredContent.sites.find(s=>permitted.includes(s.permission));
    if(!site)throw network.problem('CONNECTION_AUTH_REQUIRED','The Google account does not have a verified PURE Search Console property.',409);
    const day=new Date(Date.now()-5*24*60*60*1000).toISOString().slice(0,10);
    await callTool(config,'query_search_analytics',{site_url:site.site_url,start_date:day,end_date:day,limit:1},deps);
  }
  if(config.endpoint===ANALYTICS&&config.allow_writes===true)await callTool(config,'get_property',{},deps);
  return listTools(config);
}
module.exports={byEndpoint,oauth,listTools,callTool,test};


