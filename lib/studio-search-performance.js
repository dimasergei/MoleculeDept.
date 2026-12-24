'use strict';
const storeBrand = require('../config/brand.json');

// Private, owner-authorized report. The existing native adapters own all
// credentials, permissions and network I/O. No arbitrary connection or query.
const SEARCH = 'https://searchconsole.googleapis.com/mcp';
const ANALYTICS = 'https://analyticsdata.googleapis.com/mcp/v1';
const SITES = [storeBrand.origin+'/', 'sc-domain:'+new URL(storeBrand.origin).host.replace(/^www\./,'')];
const PROPERTY = 'properties/567971585'; // pinned by studio-google-reporting
const METRICS = ['sessions', 'activeUsers', 'engagedSessions', 'keyEvents'];
const GROUP = 'sessionDefaultChannelGroup';
const TOOLS = new Map([[SEARCH, ['list_pure_sites', 'query_search_analytics']], [ANALYTICS, ['run_report']]]);
const CHANNELS = new Set(['Direct','Cross-network','Paid Shopping','Paid Search','Paid Social','Paid Video',
  'Display','Paid Other','Organic Shopping','Organic Social','Organic Video','Organic Search','Referral',
  'Email','Affiliates','Audio','SMS','Mobile Push Notifications','Unassigned','(other)','(not set)']);
const DAY = 86400000;

function windows(now) {
  const date = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Los_Angeles', year:'numeric',month:'2-digit',day:'2-digit'});
  const parts = Object.fromEntries(date.formatToParts(now).map(p=>[p.type,p.value]));
  const today = Date.UTC(+parts.year, +parts.month-1, +parts.day);
  const ago = n=>new Date(today-n*DAY).toISOString().slice(0,10);
  return {current:{start:ago(31),end:ago(4)},previous:{start:ago(59),end:ago(32)}};
}

function connection(rows, endpoint) {
  const matches = rows.filter(r=>r?.value?.endpoint===endpoint && !r.value.openapi);
  if(matches.length!==1) return null;
  const {key, value:v} = matches[0];
  if(typeof key!=='string' || !key || v.state!=='connected' || v.auth_type!=='oauth' || v.cost_kind!=='free' ||
     v.pending_endpoint || typeof v.pending_allow_writes==='boolean' ||
     (v.allowed_tools!=null && (!Array.isArray(v.allowed_tools) || !TOOLS.get(endpoint).every(t=>v.allowed_tools.includes(t))))) return null;
  return key;
}

function invalid() { throw Error('Invalid reporting response'); }
async function call(deps, invoke, id, endpoint, name, args) {
  if(!TOOLS.get(endpoint).includes(name)) invalid();
  const result = await invoke(id, name, args, {...deps, reportingOnly:{id,endpoint,tool:name}});
  const data = result?.content?.structuredContent;
  if(result?.denied || result?.side_effect || result?.input_required || result?.receipt?.is_error ||
     result?.content?.isError || !data || typeof data!=='object' || Array.isArray(data)) invalid();
  return data;
}

function number(raw, integer=false) {
  if(raw===undefined || raw===null || raw==='') return null;
  if(typeof raw==='string' && /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) raw = Number(raw);
  if(!Number.isFinite(raw) || raw<0 || raw>Number.MAX_SAFE_INTEGER || (integer && !Number.isSafeInteger(raw))) invalid();
  return raw;
}

function searchMetrics(row) {
  const clicks=number(row.clicks,true), impressions=number(row.impressions,true);
  const ctr=number(row.ctr), position=number(row.position);
  if(ctr>1 || (clicks!==null && impressions!==null && clicks>impressions)) invalid();
  return {clicks,impressions,ctr,position};
}

// Free text can contain private searches. Keep a conservative vocabulary
// for the query table. Search Console totals are requested independently.
const TERMS = new Set(('a an the and or for of in at by on with to from is are which who where when can do does '+
  'what how why vs versus without as you your my it use using find free online examples example tools tool '+
  'pure labs lab purelabs getpurelabs moleculedept molecule dept department get data research researcher researchers scientific science technical '+
  'documentation documented document documents sample samples identifier identifiers tracking trace traceable '+
  'traceability record records handoff handoffs guide guides source sources tracing dataset datasets reporting '+
  'report reports results result check checks checking template templates worksheet worksheets audit verified '+
  'certificates certificate analysis coa coas read reading interpret interpreting compare comparing verify '+
  'verification scope accreditation accredited quality control assurance safety sheet sheets sds msds standard '+
  'standards uncertainty measurement measurements unit units conversion convert converter calculator formula '+
  'calculation metric concentration literacy provenance reproducibility transparent transparency glossary '+
  'supplier suppliers checklist mismatch mismatched batch lot number testing tests test third party independent '+
  'laboratory labelling documentation purity peptide peptides products product reviews review canada canadian '+
  'best official website site search brand education teaching classroom exercise exercises citation citations '+
  'meaning explain explained difference between limits detection limit value values less than decimal '+
  'mg mcg ug g l ml ppm ppb mass volume percent iso 17025 87 denominator').split(' '));
function publicQuery(value) {
  if(typeof value!=='string' || value.length>120 || !/^[a-zA-Z][a-zA-Z0-9 -]*$/.test(value)) return null;
  const text = value.trim().replace(/ +/g,' ');
  return text.toLowerCase().split(/[ -]+/).every(word=>TERMS.has(word)) ? text : null;
}

function publicPage(value) {
  if(typeof value!=='string' || value.length>500 || !/^https:\/\/(?:www\.)?moleculedept\.com\/[a-zA-Z0-9_/-]*$/.test(value)) return null;
  const path = new URL(value).pathname;
  if(path==='/' || /^\/(?:about|contact|faq|peptides|lab-reports|lab-accounts|support|blog|research|research-tools|research-documentation|research-glossary|guides|articles|resources|unit-converter)\/?$/.test(path)) return value;
  if(!/^\/(?:product|research-documentation|research-tools|guides|articles|blog|research|resources)\/[a-z0-9-]+\/?$/.test(path)) return null;
  if(/\d{6}|[a-z0-9]{24}|(?:^|[-/])(?:admin|account|private|preview|auth|profile|password|secret|order|token|checkout|customer|session|email|draft|reset|login)(?:[-/]|$)/i.test(path)) return null;
  return value;
}

// A page can occur multiple times after the adapter strips URL parameters.
// Discard ambiguous labels instead of combining rows or inventing positions.
function unique(rows, extract) {
  const values = new Map();
  for(const raw of rows) {
    const [key, metrics] = extract(raw);
    if(!key) continue;
    if(values.has(key) && JSON.stringify(values.get(key))!==JSON.stringify(metrics)) values.set(key,null);
    else values.set(key,metrics);
  }
  return values;
}

function pair(current, previous, field, sortBy) {
  const keys = new Set([...current.keys(), ...previous.keys()]);
  return [...keys].filter(key=>current.get(key)!==null && previous.get(key)!==null)
    .map(key=>({[field]:key, current:current.get(key)??null, previous:previous.get(key)??null}))
    .sort((a,b)=>(b.current?.[sortBy]??-1)-(a.current?.[sortBy]??-1) ||
      (b.previous?.[sortBy]??-1)-(a.previous?.[sortBy]??-1) || a[field].localeCompare(b[field]));
}

function checkedRows(data, limit) {
  if(!Array.isArray(data.rows) || data.rows.length>limit) invalid();
  return data.rows;
}

async function searchSite(request) {
  const {sites} = await request('list_pure_sites',{});
  if(!Array.isArray(sites)) invalid();
  const site=SITES.find(url=>sites.some(row=>row?.site_url===url &&
    ['siteOwner','siteFullUser','siteRestrictedUser'].includes(row.permission)));
  if(!site) invalid();
  return site;
}

async function search(request, dates) {
  const site=await searchSite(request);
  async function sample(period, dimension) {
    const limit=dimension?100:1;
    const data=await request('query_search_analytics',{site_url:site, start_date:period.start, end_date:period.end,
      dimensions:dimension?[dimension]:[], search_type:'web',limit});
    const rows=checkedRows(data,limit);
    if(!dimension) {
      if(rows[0]?.keys?.length) invalid();
      return rows.length ? searchMetrics(rows[0]) : null;
    }
    return unique(rows,row=>{
      if(!Array.isArray(row?.keys) || row.keys.length!==1) invalid();
      return [(dimension==='page'?publicPage:publicQuery)(row.keys[0]),searchMetrics(row)];
    });
  }
  const {current:c,previous:p}=dates;
  const [current,previous,cp,pp,cq,pq]=await Promise.all([
    sample(c),sample(p),sample(c,'page'),sample(p,'page'),sample(c,'query'),sample(p,'query')]);
  return {site,current,previous,pages:pair(cp,pp,'page','clicks'),queries:pair(cq,pq,'query','clicks')};
}

async function analytics(request, dates) {
  async function sample(period, split=false) {
    const limit=split?100:1;
    const data=await request('run_report',{start_date:period.start,end_date:period.end,
      dimensions:split?[GROUP]:[], metrics:[...METRICS],limit});
    const rows=checkedRows(data,limit);
    if(!rows.length) return split?new Map():null;
    const headers=data.metric_headers?.map(h=>h.name);
    if(headers?.length!==METRICS.length || METRICS.some(k=>!headers.includes(k)) ||
       data.dimension_headers?.length!==(split?1:0) || (split && data.dimension_headers[0]!==GROUP)) invalid();
    function metrics(row) {
      if(!Array.isArray(row.metrics) || row.metrics.length!==METRICS.length ||
          !Array.isArray(row.dimensions) || row.dimensions.length!==(split?1:0)) invalid();
      return Object.fromEntries(METRICS.map(key=>[key,number(row.metrics[headers.indexOf(key)], key!=='keyEvents')]));
    }
    if(!split) return metrics(rows[0]);
    return unique(rows,row=>[CHANNELS.has(row.dimensions[0])?row.dimensions[0]:null,metrics(row)]);
  }
  // Resolve the initial adapter read before parallel calls on this grant.
  const current=await sample(dates.current);
  const [previous,c,p]=await Promise.all([sample(dates.previous),sample(dates.current,true),sample(dates.previous,true)]);
  return {current,previous,channels:pair(c,p,'channel','sessions')};
}

async function read(deps, invoke, rows) {
  const dates=windows(deps.now??Date.now());
  async function provider(endpoint, loader, fields) {
    const base={...fields,current:null,previous:null};
    const id=connection(Array.isArray(rows)?rows:[],endpoint);
    if(!id) return {...base,status:'disconnected',reason:'No eligible connected Google reporting grant.'};
    try {
      const data=await loader((tool,args)=>call(deps,invoke,id,endpoint,tool,args),dates);
      const missing=!data.current || !data.previous;
      return {...base,...data,status:'ok',reason:missing?'One or both periods have no reported total.':''};
    } catch {
      return {...base,status:'unavailable',reason:'Google reporting is unavailable for this property.'};
    }
  }
  const [gsc,ga4]=await Promise.all([
    provider(SEARCH,search,{site:null,pages:[],queries:[]}),
    provider(ANALYTICS,analytics,{property:PROPERTY,channels:[]})]);
  return {...dates,gsc,ga4};
}

// A separate owner-requested sample. The existing report and its request
// budget are unchanged. Search Console uses Pacific dates for both windows.
const DEVICES = new Set(['DESKTOP','MOBILE','TABLET']);
// ISO 3166-1 alpha-3. Exclude unknown-region placeholders and free text.
const COUNTRIES = new Set(`
  ABW AFG AGO AIA ALA ALB AND ARE ARG ARM ASM ATA ATF ATG AUS AUT AZE BDI BEL BEN BES BFA BGD BGR
  BHR BHS BIH BLM BLR BLZ BMU BOL BRA BRB BRN BTN BVT BWA CAF CAN CCK CHE CHL CHN CIV CMR COD COG
  COK COL COM CPV CRI CUB CUW CXR CYM CYP CZE DEU DJI DMA DNK DOM DZA ECU EGY ERI ESH ESP EST ETH
  FIN FJI FLK FRA FRO FSM GAB GBR GEO GGY GHA GIB GIN GLP GMB GNB GNQ GRC GRD GRL GTM GUF GUM GUY
  HKG HMD HND HRV HTI HUN IDN IMN IND IOT IRL IRN IRQ ISL ISR ITA JAM JEY JOR JPN KAZ KEN KGZ KHM
  KIR KNA KOR KWT LAO LBN LBR LBY LCA LIE LKA LSO LTU LUX LVA MAC MAF MAR MCO MDA MDG MDV MEX MHL
  MKD MLI MLT MMR MNE MNG MNP MOZ MRT MSR MTQ MUS MWI MYS MYT NAM NCL NER NFK NGA NIC NIU NLD NOR
  NPL NRU NZL OMN PAK PAN PCN PER PHL PLW PNG POL PRI PRK PRT PRY PSE PYF QAT REU ROU RUS RWA SAU
  SDN SEN SGP SGS SHN SJM SLB SLE SLV SMR SOM SPM SRB SSD STP SUR SVK SVN SWE SWZ SXM SYC SYR TCA
  TCD TGO THA TJK TKL TKM TLS TON TTO TUN TUR TUV TWN TZA UGA UKR UMI URY USA UZB VAT VCT VEN VGB
  VIR VNM VUT WLF WSM YEM ZAF ZMB ZWE
`.trim().split(/\s+/));

function segmentMetrics(row) {
  const values=searchMetrics(row);
  const {clicks,impressions,ctr,position}=values;
  if(Object.values(values).includes(null) ||
     (impressions===0 ? ctr!==0 || position!==0 : position<1 || Math.abs(clicks/impressions-ctr)>1e-6)) invalid();
  return values;
}

async function readSegments(deps,invoke,rows) {
  try {
    const id=connection(Array.isArray(rows)?rows:[],SEARCH);
    if(!id) invalid();
    const request=(name,args)=>call(deps,invoke,id,SEARCH,name,args);
    const {current,previous}=windows(deps.now??Date.now());
    const site=await searchSite(request);

    async function sample(period,dimensions,limit) {
      const data=await request('query_search_analytics',{site_url:site,start_date:period.start,
        end_date:period.end,dimensions,search_type:'web',limit});
      const values=checkedRows(data,limit);
      for(const row of values) {
        if(!Array.isArray(row?.keys) || row.keys.length!==dimensions.length ||
           row.keys.some(key=>typeof key!=='string')) invalid();
      }
      return values;
    }

    async function timeline() {
      const period={start:previous.start,end:current.end};
      const values=unique(await sample(period,['date'],56),row=>{
        const date=row.keys[0];
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || date<period.start || date>period.end ||
           new Date(date).toISOString().slice(0,10)!==date) invalid();
        return [date,segmentMetrics(row)];
      });
      if([...values.values()].includes(null)) invalid();
      return [...values].sort(([a],[b])=>a.localeCompare(b)).map(([date,metrics])=>({date,...metrics}));
    }

    async function groups(field,allowed) {
      async function collect(period) {
        const records=await sample(period,[field],Math.min(100,allowed.size));
        return unique(records,row=>{
          const raw=row.keys[0];
          const key=/^[a-zA-Z]{3,7}$/.test(raw)?raw.toUpperCase():'';
          if(!allowed.has(key)) return [null,null];
          return [key,segmentMetrics(row)];
        });
      }
      const [a,b]=await Promise.all([collect(current),collect(previous)]);
      return pair(a,b,field,'clicks');
    }

    async function keywordPages() {
      const records=await sample(current,['query','page'],100);
      const values=unique(records,row=>{
        const query=publicQuery(row.keys[0]), page=publicPage(row.keys[1]);
        if(!query || !page || (site===SITES[0] && !page.startsWith(site))) return [null,null];
        // More than one page per query is the signal of interest. Ambiguous
        // rows for the same filtered query/page pair must never be summed.
        return [JSON.stringify([query,page]),{query,page,...segmentMetrics(row)}];
      });
      return [...values.values()].filter(Boolean).sort((a,b)=>b.clicks-a.clicks ||
        b.impressions-a.impressions || a.query.localeCompare(b.query) || a.page.localeCompare(b.page));
    }

    // A failed read is distinct from an empty measurement. If either half
    // of a period pair fails, withhold the entire comparison.
    const available=operation=>operation.catch(()=>null);
    const [days,devices,countries,overlaps]=await Promise.all([
      available(timeline()), available(groups('device',DEVICES)),
      available(groups('country',COUNTRIES)), available(keywordPages())
    ]);
    if([days,devices,countries,overlaps].every(value=>value===null)) invalid();
    return {current,previous,site,days,devices,countries,overlaps};
  } catch {
    throw Error('Search Console segments are unavailable for this property.');
  }
}

module.exports={read,readSegments};
