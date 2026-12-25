'use strict';
const brand = require('../config/brand.json');

// Only the authenticated Studio owner can reach this report. All requests go
// through the existing, pinned Google reporting adapter and its OAuth vault.
const {problem} = require('./studio-network');
const SEARCH='https://searchconsole.googleapis.com/mcp';
const HOME=brand.origin+'/';
const SITES=[HOME,'sc-domain:'+new URL(brand.origin).host.replace(/^www\./,'')];
const TOOLS=['list_pure_sites','inspect_indexed_url'];
const ACCESS=['siteOwner','siteFullUser','siteRestrictedUser'];
const EXCLUDED=/(?:^|[-/])(?:products?|catalog|shop|buy|sale|pricing|offers?|downloads?|internal|secret|keys?|protected|unlisted|members?|profiles?|billing|drafts?|private|preview|admin|tokens?|sessions?|password|accounts?|auth|customers?|orders?|checkout|email|reset|login|logout|bearer|cookie|oauth|credentials)(?:-|$)/;
function eligible(value) {
  if(typeof value!=='string'||!value.startsWith(HOME)||value.length>400) return false;
  const path=value.slice(HOME.length);
  if(!path || path==='research-library/study-design' || /^(?:peptides|lab-reports|lab-accounts|support|product\/[a-z0-9]{1,24}(?:-[a-z0-9]{1,24}){0,3})$/.test(path)) return true;
  return /^research-(?:documentation|tools|glossary)(?:\/[a-z][a-z0-9]{0,31}(?:-[a-z0-9]{1,32})*)?$/.test(path) &&
    !/\d{6}|[a-z0-9]{24}/.test(path) && !EXCLUDED.test(path);
}
function permitted(row) {
  return row?.endpoint===SEARCH && row.state==='connected' && row.cost_kind==='free' &&
    row.auth_type==='oauth' && !row.openapi && row.transport!=='openapi' && !row.pending_endpoint &&
    typeof row.pending_allow_writes!=='boolean' &&
    (row.allowed_tools==null || (Array.isArray(row.allowed_tools) && TOOLS.every(t=>row.allowed_tools.includes(t))));
}
// Called on each fresh grant before dispatch, including after token renewal.
function bound(row, fixed, name, args) {
  if(!permitted(row) || !eligible(fixed.inspection) || fixed.grant!==row.authorization_id) return false;
  if(name==='list_pure_sites') return Object.keys(args).length===0;
  return name==='inspect_indexed_url' && args.url===fixed.inspection && SITES.includes(args.site_url);
}
function unavailable() {
  return problem('INSPECTION_UNAVAILABLE','Google URL Inspection is unavailable. Check the Search Console connection and property access.',503);
}
function limited() {
  return problem('INSPECTION_RATE_LIMITED','URL Inspection is rate limited. Wait before checking another page.',429);
}
// One expiring, owner-scoped record across instances. Short-lived OAuth locks
// and Mac messages use separate keys in this namespace. Store only timestamps.
async function reserve(store,now) {
  const ref={namespace:'oauth',key:'suite-gsc-inspection-rate-v1'};
  for(let attempt=0;attempt<3;attempt++) {
    const prior=await store.recordGet(ref);
    const stamps=prior?prior.value?.times:[];
    if(!Array.isArray(stamps) || stamps.length>60 || stamps.some(t=>!Number.isSafeInteger(t)) ||
       (prior && !Number.isSafeInteger(prior.version))) throw unavailable();
    const times=stamps.filter(t=>t>now-60000);
    if(times.length>=60) throw limited();
    times.push(now);
    try {
      await store.recordPut({...ref,version:prior?.version??null,value:{times},
        expiresAt:new Date(now+120000).toISOString()});
      return;
    } catch (e) {
      if(e?.code!=='CONFLICT') throw unavailable();
    }
  }
  throw limited();
}

// https://developers.google.com/webmaster-tools/v1/urlInspection.index/UrlInspectionResult
const VERDICTS=['PASS','PARTIAL','FAIL','NEUTRAL','VERDICT_UNSPECIFIED'];
const ROBOTS=['ALLOWED','DISALLOWED','ROBOTS_TXT_STATE_UNSPECIFIED'];
const INDEX=['INDEXING_ALLOWED','BLOCKED_BY_META_TAG','BLOCKED_BY_HTTP_HEADER','BLOCKED_BY_ROBOTS_TXT','INDEXING_STATE_UNSPECIFIED'];
const FETCH=['SUCCESSFUL','SOFT_404','BLOCKED_ROBOTS_TXT','NOT_FOUND','ACCESS_DENIED','SERVER_ERROR','REDIRECT_ERROR',
  'ACCESS_FORBIDDEN','BLOCKED_4XX','INTERNAL_CRAWL_ERROR','INVALID_URL','PAGE_FETCH_STATE_UNSPECIFIED'];
function state(value,allowed) {
  if(value==null) return null;
  if(!allowed.includes(value)) throw unavailable();
  return value;
}
function lastCrawl(value,now) {
  if(value==null) return null;
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value)) throw unavailable();
  const time=Date.parse(value);
  if(!Number.isFinite(time)||time>now+60000||new Date(time).toISOString().slice(0,19)!==value.slice(0,19)) throw unavailable();
  return value;
}
// Mac inspection imports accept these en-US labels. An unfamiliar description
// must not invalidate an otherwise complete batch or change its verdict.
const COVERAGE = new Set([
  "Alternate page with proper canonical tag",
  "Blocked by other 4xx issue",
  "Blocked by page removal tool",
  "Blocked by robots.txt",
  "Blocked due to access forbidden (403)",
  "Blocked due to unauthorized request (401)",
  "Crawled - currently not indexed",
  "Discovered - currently not indexed",
  "Duplicate without user-selected canonical",
  "Duplicate, Google chose different canonical than user",
  "Duplicate, submitted URL not selected as canonical",
  "Excluded by 'noindex' tag",
  "Excluded by ‘noindex’ tag",
  "Indexed",
  "Indexed without content",
  "Indexed, not submitted in any sitemap",
  "Indexed, not submitted in sitemap",
  "Indexed, though blocked by robots.txt",
  "Not found (404)",
  "Not indexed",
  "Page is indexed",
  "Page with redirect",
  "Redirect error",
  "Server error (5xx)",
  "Soft 404",
  "Submitted URL blocked by robots.txt",
  "Submitted URL has crawl issue",
  "Submitted URL marked 'noindex'",
  "Submitted URL not found (404)",
  "Submitted URL seems to be a Soft 404",
  "Submitted and indexed",
  "URL is not on Google",
  "URL is on Google",
  "URL is unknown to Google"
]);
function coverage(value) {
  return COVERAGE.has(value)?value:null;
}

function nowMs(deps) {
  return typeof deps.now==='function' ? deps.now() : deps.now??Date.now();
}
async function read(url, deps, store, invoke) {
  if(!eligible(url)) throw problem('INVALID_INSPECTION_URL','Choose the store’s home page or a public research guide without parameters.',400);
  try {
    const rows=await store.recordList({namespace:'connection',prefix:'',limit:200});
    const matches=rows.filter(r=>r?.value?.endpoint===SEARCH && !r.value.openapi);
    if(matches.length!==1 || !permitted(matches[0].value)) throw unavailable();
    const {key:id,value}=matches[0];
    await reserve(store,nowMs(deps));
    async function call(tool,args) {
      const reportingOnly={id,endpoint:SEARCH,tool,inspection:url,grant:value.authorization_id};
      const result=await invoke(id,tool,args,{...deps,store,reportingOnly});
      const data=result?.content?.structuredContent;
      if(result?.denied||result?.input_required||result?.side_effect||result?.receipt?.is_error||
         result?.content?.isError||!data||typeof data!=='object'||Array.isArray(data)) throw unavailable();
      return data;
    }
    const {sites}=await call('list_pure_sites',{});
    if(!Array.isArray(sites)) throw unavailable();
    const site=ACCESS.map(access=>SITES.find(s=>sites.some(r=>r?.site_url===s&&r.permission===access))).find(Boolean);
    if(!site) throw unavailable();
    const r=await call('inspect_indexed_url',{site_url:site,url});
    const now=nowMs(deps);
    if(!VERDICTS.includes(r.verdict)) throw unavailable();
    return {url,site,checked_at:new Date(now).toISOString(),verdict:r.verdict,coverage_state:coverage(r.coverage_state),
      robots_txt_state:state(r.robots_txt_state,ROBOTS),indexing_state:state(r.indexing_state,INDEX),
      last_crawl_time:lastCrawl(r.last_crawl_time,now),page_fetch_state:state(r.page_fetch_state,FETCH),
      google_canonical:eligible(r.google_canonical)?r.google_canonical:null,
      user_canonical:eligible(r.user_canonical)?r.user_canonical:null};
  } catch(e) {
    if(e?.code==='PLUGIN_RATE_LIMITED'||e?.code==='INSPECTION_RATE_LIMITED') throw limited();
    throw unavailable();
  }
}
module.exports={bound,read};
