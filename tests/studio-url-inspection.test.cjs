'use strict';
// Real owner route, native adapter and sealed grant. No external network.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {ownerHash}=require('../lib/admin-auth');
const router=require('../lib/studio-connections');
const vault=require('../lib/studio-crypto');
const SC='https://searchconsole.googleapis.com/mcp';
const SITE='https://www.moleculedept.com/';
const DOMAIN='sc-domain:moleculedept.com';
const PAGE=SITE+'research-documentation/report-traceability';
const LIST='https://www.googleapis.com/webmasters/v3/sites';
const INSPECT='https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const env={SITE_URL:SITE, ADMIN_AUTH_EMAIL:'fixture@example.test',
  ADMIN_AUTH_SIGNING_SECRET:'synthetic-signing-'.repeat(3), STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,73).toString('base64url')};
const actor={method:'session',role:'ADMIN',actor_role:'ADMIN',owner_hash:ownerHash(env),impersonating:false};
const now=Date.parse('2026-12-21T14:00:00Z');
const status={verdict:'PASS',coverageState:'Submitted and indexed',robotsTxtState:'ALLOWED',indexingState:'INDEXING_ALLOWED',
  lastCrawlTime:'2026-12-21T13:23:01.012345678Z',pageFetchState:'SUCCESSFUL',googleCanonical:PAGE,userCanonical:PAGE,
  referringUrls:['https://example.org/private'],sitemap:['https://example.org/secret']};
function grant(write=false) {
  const key=randomUUID(), scopes=write?{granted_scopes:['https://www.googleapis.com/auth/webmasters']}:{};
  const secret=vault.seal({access_token:'fixture-grant',token_endpoint:'https://oauth2.googleapis.com/token',...scopes},actor.owner_hash+':connection:'+key,env);
  return {key,version:1,value:{endpoint:SC,auth_type:'oauth',allow_writes:write,confirm_writes:true,cost_kind:'free',state:'connected',secret,authorization_id:randomUUID()}};
}

async function run(options={}) {
  const rows=options.rows??[grant()];
  const reads=[],writes=[],calls=[];
  const store={
    recordList:async input=>{reads.push(input);return structuredClone(rows);},
    recordGet:async input=>{
      reads.push(input);
      return input.namespace==='oauth'?options.bucket:structuredClone(rows.find(r=>r.key===input.key));
    },
    recordPut:async input=>{
      writes.push(input);
      if(options.conflicts>=writes.length) throw Object.assign(Error('fixture-grant'),{code:'CONFLICT'});
      if(options.storageError) throw Error('fixture-grant');
      return {...input,version:(input.version||0)+1};
    }
  };
  const deps={env,actor,store,now,...options.deps,json:async (url,input)=>{
    calls.push({url,input});
    if(url===LIST) {
      if(options.mutate) options.mutate(rows);
      return {status:200,data:{siteEntry:options.sites??[{siteUrl:SITE,permissionLevel:'siteOwner'}]}};
    }
    if(url===INSPECT) return options.reply??{status:200,data:{inspectionResult:{indexStatusResult:options.status??status}}};
    throw Error('Unexpected transport');
  }};
  const req={method:options.method||'POST',headers:{'content-type':options.type||'application/json'},
    body:options.body??{inspection:PAGE}};
  const res={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},
    status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
  await router.handle(req,res,new URLSearchParams({studio:'suite_performance'}),deps);
  assert.match(res.headers['cache-control'],/private, no-store/);
  assert.equal(res.headers['referrer-policy'],'no-referrer');
  for(const secret of ['fixture-grant',env.STUDIO_ENCRYPTION_KEY,actor.owner_hash,'example.org',...rows.map(r=>r.key)])
    assert.ok(!JSON.stringify(res).includes(secret));
  return {...res,reads,writes,calls};
}

test('inspection sends only the selected guide and property through the native Google reader',async()=>{
  for(const write of [false,true]) {
    const res=await run({rows:[grant(write)]});
    assert.equal(res.code,200);
    assert.deepEqual(res.calls.map(c=>[c.url,c.input.method]),[[LIST,'GET'],[INSPECT,'POST']]);
    assert.deepEqual(JSON.parse(res.calls[1].input.body),{siteUrl:SITE,inspectionUrl:PAGE,languageCode:'en-US'});
    assert.deepEqual(res.data,{inspection:{url:PAGE,site:SITE,checked_at:'2026-12-21T14:00:00.000Z',verdict:'PASS',
      coverage_state:'Submitted and indexed',robots_txt_state:'ALLOWED',indexing_state:'INDEXING_ALLOWED',
      last_crawl_time:status.lastCrawlTime,page_fetch_state:'SUCCESSFUL',google_canonical:PAGE,user_canonical:PAGE}});
    assert.deepEqual(res.writes.map(w=>w.value),[{times:[now]}]);
    assert.ok(!JSON.stringify(res.writes).includes(PAGE));
  }
});
test('owner and content-type checks precede even the rate counter',async()=>{
  for(const user of [undefined,{...actor,method:'header'},{...actor,impersonating:{account_id:randomUUID()}},
    {...actor,role:'TEAM'},{...actor,actor_role:'TEAM'},{...actor,owner_hash:'other'}]) {
    const result=await run({deps:{actor:user}});
    assert.equal(result.code,403);
    assert.deepEqual([...result.calls,...result.reads,...result.writes],[]);
  }
  assert.equal((await run({method:'GET'})).code,405);
  assert.equal((await run({type:'text/plain'})).code,415);
});
test('exact homepage and research sections work, including a higher-privilege domain property',async()=>{
  for(const path of ['','research-documentation','research-glossary','research-tools','research-library/study-design',
    'research-documentation/measurement-uncertainty-and-detection-limits','research-tools/unit-conversion','peptides','lab-reports','lab-accounts','support','product/bpc-157']) {
    const res=await run({body:{inspection:SITE+path},sites:[{siteUrl:SITE,permissionLevel:'siteRestrictedUser'},
        {siteUrl:DOMAIN,permissionLevel:'siteOwner'}],status:{verdict:'NEUTRAL',coverageState:'URL is unknown to Google'}});
    assert.equal(res.code,200);
    assert.equal(res.data.inspection.site,DOMAIN);
    assert.equal(res.data.inspection.verdict,'NEUTRAL');
    assert.equal(res.data.inspection.last_crawl_time,null);
    assert.equal(res.data.inspection.page_fetch_state,null);
    assert.equal(res.data.inspection.google_canonical,null);
    assert.deepEqual(JSON.parse(res.calls[1].input.body),{siteUrl:DOMAIN,inspectionUrl:SITE+path,languageCode:'en-US'});
  }
});
test('private paths, other domains, normalization tricks and mixed operations are refused before storage',async()=>{
  for(const inspection of [false,0,{},null,[PAGE],'',PAGE+'?',PAGE+'#',PAGE+'?test=token',PAGE+'/',PAGE+'\n',
     'https://moleculedept.com/','https://getpurelabs.com/','https://www.moleculedept.com.evil.test/','https://other@moleculedept.com/',
     SITE+'admin-studio.html',SITE+'login',SITE+'checkout',SITE+'research-documentation/secret-guide',
     SITE+'research-tools/a/../b',SITE+'research-tools/abc123456',SITE+'research-glossary/%2f',
     SITE+'research-tools/abc-product',SITE+'research-glossary/cookie-notes',SITE+'research-tools/oauth',SITE+'research-documentation/private',SITE+'product',SITE+'product/bpc-157/edit',SITE+'product/BPC',SITE+'lab-accounts/status',PAGE+'-account']) {
    const res=await run({body:{inspection}});
    assert.equal(res.code,400,String(inspection));
    assert.deepEqual([...res.calls,...res.reads,...res.writes],[]);
  }
  for(const extra of [{segments:true},{site_url:SITE},{tool:'submit_sitemap'},{id:randomUUID()}]) {
    const res=await run({body:{inspection:PAGE,...extra}});
    assert.equal(res.code,400);
    assert.deepEqual([...res.calls,...res.reads,...res.writes],[]);
  }
});
test('denied grants and ambiguous connections never spend quota, replaced permissions stop after the site list',async()=>{
  for(const rows of [[],[grant(),grant()],...[{state:'pending'},{cost_kind:'paid'},{auth_type:'bearer'},
      {pending_endpoint:SC},{pending_allow_writes:false},{allowed_tools:['list_pure_sites','query_search_analytics']},
      {transport:'openapi'}].map(v=>{const row=grant();Object.assign(row.value,v);return [row];})]){
    const res=await run({rows});
    assert.equal(res.code,503);
    assert.deepEqual([...res.calls,...res.writes],[]);
  }
  for(const options of [{sites:[{siteUrl:SITE,permissionLevel:'siteUnverifiedUser'}]},
    {sites:[{siteUrl:'https://example.org/',permissionLevel:'siteFullUser'}]},
    {mutate:rows=>{rows[0].value.authorization_id=randomUUID();}},
    {mutate:rows=>{rows[0].value.allowed_tools=['list_pure_sites'];}}]) {
    const res=await run(options);
    assert.equal(res.code,503);
    assert.equal(res.calls.length,1);
  }
});
test('a missing or malformed verdict, invalid dates and conflicting provider errors never become a success',async()=>{
  for(const item of [{},{verdict:'unknown'},{...status,pageFetchState:'OK'},{...status,robotsTxtState:[]},
    {...status,lastCrawlTime:'2026-02-30T02:00:00Z'},{...status,lastCrawlTime:'2026-12-24T11:00:00Z'}]) {
    const res=await run({status:item});
    assert.equal(res.code,503);
    assert.equal(res.data.inspection,undefined);
  }
  assert.equal((await run({reply:{status:200,data:{error:{},inspectionResult:{indexStatusResult:status}}}})).code,503);
  assert.equal((await run({reply:{status:429,data:{message:'fixture-grant'}}})).code,429);
});
test('sensitive, foreign and transformed canonicals stay withheld and unknown states stay distinct',async()=>{
  for(const url of [PAGE+'?test=1',PAGE+'#fragment',SITE+'private',SITE+'research-tools/foo/../bar','https://example.org/private']){
    const res=await run({status:{verdict:'VERDICT_UNSPECIFIED',coverageState:'<img src=bad>',googleCanonical:url,userCanonical:url}});
    assert.equal(res.code,200);
    assert.equal(res.data.inspection.verdict,'VERDICT_UNSPECIFIED');
    for(const key of ['coverage_state','google_canonical','user_canonical']) assert.equal(res.data.inspection[key],null);
  }
});
test('shared rolling minute limit retries CAS conflicts but fails closed before external access',async()=>{
  const full={version:60,value:{times:Array(60).fill(now-1)}};
  for(const [config,code] of [[{bucket:full},429],[{conflicts:3},429],[{storageError:true},503]]){
    const res=await run(config);
    assert.equal(res.code,code);
    assert.deepEqual(res.calls,[]);
  }
  const bucket={version:60,value:{times:[now-60000,...Array(59).fill(now-1)]}};
  const res=await run({bucket,conflicts:1});
  assert.equal(res.code,200);
  assert.equal(res.writes.length,2);
  assert.equal(res.writes[1].value.times.length,60);
  assert.equal(res.writes[1].version,60);
});

test('unsupported coverage labels do not poison a batch saved to the Mac',async()=>{
  const res=await run({status:{...status,coverageState:'New coverage label',googleCanonical:SITE+'research-tools/credentials'}});
  assert.equal(res.code,200);
  assert.equal(res.data.inspection.verdict,'PASS');
  assert.equal(res.data.inspection.coverage_state,null);
  assert.equal(res.data.inspection.google_canonical,null);
  assert.equal(res.data.inspection.user_canonical,PAGE);
});
