'use strict';
// Exercise the actual connection router, adapters and vault, with local fixture storage and no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {ownerHash} = require('../lib/admin-auth');
const router = require('../lib/studio-connections');
const vault = require('../lib/studio-crypto');

const SC = 'https://searchconsole.googleapis.com/mcp';
const SITE = 'https://www.moleculedept.com/';
const env = {SITE_URL:SITE, ADMIN_AUTH_EMAIL:'fixture@example.test',
  ADMIN_AUTH_SIGNING_SECRET:'synthetic-signing-'.repeat(3), STUDIO_ENCRYPTION_KEY:Buffer.alloc(32, 73).toString('base64url')};
const actor = {method:'session',role:'ADMIN',actor_role:'ADMIN',owner_hash:ownerHash(env),impersonating:false};

async function run(options={}) {
  const result = {headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},
    status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
  const reads=[], calls=[];
  const store = {
    recordList:async input=>{reads.push(input);return structuredClone(options.rows||[]);},
    recordGet:async input=>structuredClone(options.rows?.find(row=>row.key===input.key))
  };
  const req = {method:options.method||'POST',body:options.body??{},headers:{'content-type':options.type||'application/json'}};
  const deps = {env,actor,store,now:Date.parse('2026-12-21T14:00:00Z'),...options.deps,
    json:async(url,input)=>{calls.push({url,input});return options.reply(url,input);}};
  await router.handle(req,result,new URLSearchParams({studio:'suite_performance'}),deps);
  assert.match(result.headers['cache-control'],/\bno-store\b/);
  assert.equal(result.headers['referrer-policy'],'no-referrer');
  for (const secret of ['fixture-secret',env.STUDIO_ENCRYPTION_KEY,actor.owner_hash])
    assert.ok(!JSON.stringify(result).includes(secret));
  return {...result,reads,calls};
}

test('suite performance is a private owner-session POST and denies impersonation before storage',async()=>{
  assert.ok(router.ACTIONS.has('suite_performance'));
  assert.ok(!router.PUBLIC_ACTIONS.has('suite_performance'));
  for(const user of [undefined,{...actor,method:'header'},{...actor,impersonating:{account_id:randomUUID()}},
    {...actor,role:'TEAM'},{...actor,actor_role:'TEAM'},{...actor,owner_hash:'other'}]) {
    const res=await run({deps:{actor:user}});
    assert.equal(res.code,403);
    assert.deepEqual(res.reads,[]);
    assert.deepEqual(res.calls,[]);
  }
  assert.equal((await run({method:'GET'})).code,405);
  assert.equal((await run({type:'text/plain'})).code,415);
});

test('suite performance rejects caller-selected accounts, sites, properties, dates and tools',async()=>{
  for(const body of [{id:randomUUID()},{site_url:SITE},{property:'properties/123'},
      {start_date:'2024-01-01'},{tool:'submit_sitemap'},{owner_hash:actor.owner_hash},
      {access_token:'fixture-secret'},[], '{bad']) {
    const res=await run({body});
    assert.equal(res.code,400);
    assert.deepEqual(res.reads,[]);
    assert.deepEqual(res.calls,[]);
  }
});

test('an empty or ineligible grant list cannot trigger a Google request or create totals',async()=>{
  for(const rows of [[],[{key:randomUUID(),value:{endpoint:SC,cost_kind:'paid',auth_type:'oauth',
    state:'connected',secret:'fixture-secret'}}]]) {
    const res=await run({rows});
    assert.equal(res.code,200);
    assert.deepEqual(res.reads,[{namespace:'connection',prefix:'',limit:200}]);
    assert.deepEqual(res.calls,[]);
    for (const provider of ['gsc','ga4']) {
      assert.equal(res.data.report[provider].status,'disconnected');
      assert.equal(res.data.report[provider].current,null);
      assert.equal(res.data.report[provider].previous,null);
    }
  }
});

function grant(endpoint=SC) {
  const key=randomUUID();
  const secret=vault.seal({access_token:'fixture-secret',token_endpoint:'https://oauth2.googleapis.com/token'},
    actor.owner_hash+':connection:'+key,env);
  return {key,version:1,value:{endpoint,auth_type:'oauth',allow_writes:false,cost_kind:'free',state:'connected',secret}};
}

test('eligible owner reads use the real Search Console adapter and route only approved queries',async()=>{
  const row=grant();
  const res=await run({rows:[row],reply:(url,options)=>{
    if(url.endsWith('/sites'))return {status:200,data:{siteEntry:[{siteUrl:SITE,permissionLevel:'siteOwner'}]}};
    const payload=JSON.parse(options.body);
    const keys=payload.dimensions.map(d=>d==='page'?SITE+'research-documentation':'research records');
    return {status:200,data:{rows:[{keys,clicks:5,impressions:50,ctr:0.1,position:4}]}};
  }});
  assert.equal(res.code,200);
  assert.equal(res.data.report.gsc.status,'ok');
  assert.equal(res.data.report.gsc.current.clicks,5);
  assert.equal(res.data.report.ga4.status,'disconnected');
  assert.equal(res.calls.length,7);
  assert.equal(res.calls.filter(c=>c.url.endsWith('/searchAnalytics/query')).length,6);
  assert.ok(!JSON.stringify(res.data).includes(row.key));
});

test('owner GA4 reads are limited to the pinned property and four free report queries',async()=>{
  const row=grant('https://analyticsdata.googleapis.com/mcp/v1');
  const res=await run({rows:[row],reply:(url,input)=>{
    const {dimensions,metrics}=JSON.parse(input.body);
    return {status:200,data:{dimensionHeaders:dimensions,metricHeaders:metrics,rowCount:1,
      rows:[{dimensionValues:dimensions.map(()=>({value:'Organic Search'})),
        metricValues:['17','13','10','1.5'].map(value=>({value}))}]}};
  }});
  assert.equal(res.code,200);
  assert.equal(res.data.report.ga4.status,'ok');
  assert.equal(res.data.report.ga4.current.sessions,17);
  assert.equal(res.data.report.ga4.previous.keyEvents,1.5);
  assert.equal(res.data.report.ga4.channels[0].channel,'Organic Search');
  assert.equal(res.data.report.gsc.status,'disconnected');
  assert.equal(res.calls.length,4);
  for(const {url,input} of res.calls) {
    assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/567971585:runReport');
    assert.equal(input.method,'POST');
    assert.deepEqual(JSON.parse(input.body).metrics.map(m=>m.name),['sessions','activeUsers','engagedSessions','keyEvents']);
  }
});

test('fixed reporting grants cannot dispatch writes, unrelated tools or changed endpoints',async()=>{
  const row=grant();
  let requests=0;
  const deps={env,actor,store:{recordGet:async()=>structuredClone(row)},
    json:async()=>{requests++;throw Error('Unexpected network request');}};
  for(const [tool,endpoint] of [['submit_sitemap',SC],['list_sitemaps',SC],['list_pure_sites','https://other.example/']]){
    const reportingOnly={id:row.key,tool,endpoint};
    await assert.rejects(router.invoke(row.key,tool,{},{...deps,reportingOnly}),{code:'TOOL_NOT_ALLOWED'});
  }
  assert.equal(requests,0);
});

test('provider quota and private storage exceptions stay out of public error responses',async()=>{
  const result=await run({rows:[grant()],reply:()=>({status:429,data:{message:'fixture-secret'}})});
  assert.equal(result.data.report.gsc.status,'unavailable');
  assert.equal(result.data.report.gsc.current,null);
  assert.equal(result.calls.length,1);
  const failure=await run({deps:{store:{recordList:async()=>{throw Error('fixture-secret');}}}});
  assert.equal(failure.code,503);
  assert.equal(failure.calls.length,0);
});

test('segments require an exact owner request, never accept filters and never contact a paid account',async()=>{
  for (const body of [{segments:false},{segments:1},{segments:'true'},{segments:true,limit:200},{segments:true,site_url:SITE}]) {
    const res=await run({body,rows:[grant()]});
    assert.equal(res.code,400);
    assert.deepEqual(res.reads,[]);
  }
  const body={segments:true};
  const denied=await run({body,deps:{actor:{...actor,role:'TEAM'}}});
  assert.equal(denied.code,403);
  assert.deepEqual(denied.reads,[]);
  const paid=grant(); paid.value.cost_kind='paid';
  const res=await run({body,rows:[paid]});
  assert.equal(res.code,503);
  assert.deepEqual(res.calls,[]);
  assert.doesNotMatch(JSON.stringify(res.data),/access_token|https:/);
});

test('breakdown dates and dimensions pass through the real Search Console adapter only',async()=>{
  const keys={date:'2026-12-11',device:'MOBILE',country:'can',query:'research records',page:SITE+'research-tools'};
  const res=await run({body:{segments:true},rows:[grant(),grant('https://analyticsdata.googleapis.com/mcp/v1')],reply:(url,options)=>{
    if(url.endsWith('/sites'))return {status:200,data:{siteEntry:[{siteUrl:SITE,permissionLevel:'siteOwner'}]}};
    const payload=JSON.parse(options.body);
    return {status:200,data:{rows:[{keys:payload.dimensions.map(k=>keys[k]),clicks:4,impressions:40,ctr:0.1,position:5}]}};
  }});
  assert.equal(res.code,200);
  assert.deepEqual(Object.keys(res.data),['segments']);
  assert.equal(res.calls.length,7);
  const sub=res.calls.filter(c=>c.url.endsWith('/searchAnalytics/query'));
  assert.equal(sub.length,6);
  for(const {input} of sub) {
    const args=JSON.parse(input.body);
    assert.ok(args.rowLimit<=100);
    assert.equal(args.type,'web');
  }
  const {days,devices,countries,overlaps}=res.data.segments;
  assert.equal(days[0].date,'2026-12-11');
  assert.equal(devices[0].previous.impressions,40);
  assert.equal(countries[0].country,'CAN');
  assert.equal(overlaps[0].page,keys.page);
});
