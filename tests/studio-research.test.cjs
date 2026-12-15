'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const {policy,directives,glob}=require('../lib/studio-research/robots');
const {safeUrl,html,sitemap,dataset}=require('../lib/studio-research/extract');
const {collect,validate}=require('../lib/studio-research/crawl');
const {api,work,refresh}=require('../lib/studio-research');
const {api:knowledge}=require('../lib/studio-knowledge');
const scheduler=require('../lib/studio-scheduler');
const site='https://catalog.example.org';
const page={name:'Release notes',type:'page',url:site+'/notes/',category:'product'};
const response=(text,mime='text/html',status=200,h={})=>({status,text,headers:{'content-type':mime,...h}});
const robots=response('User-agent: *\nDisallow: /blocked\nDisallow: /notes/skip','text/plain');
const post=body=>({method:'POST',headers:{'content-type':'application/json'},body});
const fixture=async t=>{
  const f=await database(t);
  f.env.STUDIO_WORKER_SECRET='t'.repeat(43);
  const hits=[];
  let observation=response('<title>Release</title><main>Acme Labs uses PostgreSQL. </main>');
  const researchRequest=async(url,init)=>{
    hits.push(url);
    assert.deepEqual(Object.keys(init.headers),['User-Agent','Accept-Language']);
    return url===site+'/robots.txt'?robots:observation;
  };
  // Simulate the passage of the per-origin delay without using wall time.
  const researchWait=async ms=>{assert.ok(ms>0&&ms<6010);await f.pg.query("update pure_admin.studio_research_hosts set available_at=now()-interval '1 second'");};
  const ctx={...f,researchRequest,researchWait};
  const call=(key,body)=>api('research_'+key,body?post(body):{method:'GET'},ctx);
  const register=(spec=page)=>call('register',{spec,id:randomUUID(),rights_confirmed:true,confirm:true});
  const run=async(p,req=randomUUID())=>call('refresh',{id:p.id,version:p.version,request_id:req,confirm:true});
  return {...ctx,call,register,run,set:v=>observation=v,hits};
};
test('robots groups, URI octets, delay, wildcard specificity, page restrictions and safe path rules',()=>{
  const url=path=>new URL(site+path);
  const p=policy('User-agent: *\nDisallow: /\nUser-agent: PureStudioResearch\nDisallow: /private/*\nAllow: /private/public$\nDisallow: /Café\nCrawl-delay: 4.2\nUser-agent: purestudioresearch\nDisallow: /other');
  assert.equal(p.allowed(url('/normal')),true);
  assert.equal(p.allowed(url('/priv%61te/a')),false);
  assert.equal(p.allowed(url('/private/public')),true);
  assert.equal(p.allowed(url('/private/public/')),false);
  assert.equal(p.allowed(url('/Caf%C3%A9')),false);
  assert.equal(p.allowed(url('/other')),false);
  assert.equal(p.delay,4200);
  assert.equal(glob('/a/1/b/2/c','/a/*/b/*/c$'),true);
  assert.equal(glob('/a','/a*a$'),false);
  assert.throws(()=>policy('<html><body>Access denied</body></html>'));
  for(const value of ['noarchive','noindex','nosnippet','none','noai','max-snippet:0','TDM-Reservation: 1'])assert.throws(()=>directives([value]));
  for(const path of ['/private','/login','/account/1234','/reset?email=test','/percent%252f','/path?a=1','/admin.html','/a%40b.com'])assert.throws(()=>safeUrl(site+path));
  for(const url of ['http://catalog.example.org','https://127.0.0.1/','https://username@catalog.example.org/','https://localhost/'])assert.throws(()=>safeUrl(url));
  assert.throws(()=>validate({...page,headers:{Authorization:'sensitive'}}));
});
test('structured observations extract publisher fields and avoid executable page data, forms and nonpublic paths',()=>{
  const source='<html><head><title>Museum</title><meta name="description" content="Events"><script type="application/ld+json">'+
    JSON.stringify({'@type':'Product',name:'Print',junk:'internal',offers:{price:'17.95',priceCurrency:'USD'}})+
    '</script></head><body><h1>Exhibit</h1><a href="/notes/print">Outdoor gallery</a><a href="/account/">Account</a>'+
    '<a href="/notes/other" rel="nofollow">Ignore link</a><form>private value</form><script>untrusted()</script><div hidden>hidden content</div></body></html>';
  const result=html(source,site);
  assert.deepEqual(result.links,[site+'/notes/print']);
  assert.equal(result.schema[0].listed_price,'17.95');
  assert.equal(result.schema[0].currency,'USD');
  assert.doesNotMatch(JSON.stringify(result),/internal|private value|untrusted\(\)|hidden content/);
  assert.deepEqual(html('<meta name="robots" content="nofollow">'+source,site).links,[]);
  assert.throws(()=>html('<meta name="robots" content="noarchive">'+source,site));
  assert.throws(()=>sitemap('<!DOCTYPE x [<!ENTITY x SYSTEM "http://localhost/">]><urlset></urlset>'));
  const data=dataset('name,city,details\r\n"R&D, Inc.",Boston,"quoted ""word"""\r\n"R&D, Inc.",Boston,"quoted ""word"""','csv',['name','details']);
  assert.equal(data.rows,2);assert.equal(data.unique_rows,1);
  assert.deepEqual(data.values,[{name:'R&D, Inc.',details:'quoted "word"'}]);
  for(const input of ['k,k\n1,2','k\n"a','k\n"one" two','k\ncontact@example.org'])assert.throws(()=>dataset(input,'csv',['k']));
  assert.throws(()=>dataset('[{"token":"private"}]','json',['token']));
});
test('crawl scope, sitemap boundaries, redirects, robots denial, retry-after and page directives fail closed',async()=>{
  const requests=[];
  const store={async researchSlot({hold,delay}){if(hold)requests.push(delay);return {granted:true};}};
  const ctx={store,researchRequest:async url=>{
    requests.push(url);
    if(url===site+'/robots.txt')return robots;
    if(url===site+'/sitemap.xml')return response('<urlset><url><loc>'+site+'/notes/</loc></url><url><loc>'+site+'/blocked</loc></url><url><loc>https://other.example.org/</loc></url></urlset>','text/xml');
    return response('<title>Press</title><main>Acme Labs is based in Montreal.</main>'+['/notes/a','/notes/a#x','/notes/skip','/also','/account/','https://other.example.org/'].map(s=>'<a href="'+s+'">go</a>').join(''));
  }};
  const result=await collect({...page,type:'crawl',pages:6},ctx);
  assert.equal(result.pages.length,2);
  assert.deepEqual(requests.splice(0),[site+'/robots.txt',page.url,page.url+'a']);
  assert.equal(result.edges[0].to,'Montreal');
  await collect({...page,type:'sitemap',url:site+'/sitemap.xml',pages:5},ctx);
  assert.deepEqual(requests.splice(0),[site+'/robots.txt',site+'/sitemap.xml',page.url]);
  await assert.rejects(collect({...page,url:site+'/blocked'},ctx),{code:'RESEARCH_RESTRICTED'});
  assert.deepEqual(requests.splice(0),[site+'/robots.txt']);
  for(const res of [response('','text/html',302,{location:site+'/blocked'}),response('private','text/html',200,{'x-robots-tag':'noarchive'}),
    response('private','text/html',200,{'cache-control':'private'}),response('','text/html',429,{'retry-after':'300'})]){
    await assert.rejects(collect(page,{...ctx,researchRequest:async url=>url.endsWith('/robots.txt')?robots:res}));
  }
  assert.deepEqual(requests,[300000]);
  await assert.rejects(collect(page,{...ctx,researchRequest:async()=>response('','text/html',403)}));
});

test('review, durable exact-once checks, historical comparison, work authorization, opt-in indexing and cascade erasure',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.call('register',{spec:page,id:randomUUID(),confirm:true,rights_confirmed:false}));
  const p=await f.register();
  assert.equal(f.hits.length,0);
  const key=randomUUID();
  const first=await f.run(p,key);
  assert.equal(first.state,'changed',JSON.stringify(first));
  assert.equal(first.requests,2);
  assert.equal((await f.run(p,key)).snapshot_id,first.snapshot_id);
  assert.equal(f.hits.length,2);
  const same=await f.run(p);
  assert.equal(same.state,'unchanged');
  assert.equal(same.snapshot_id,first.snapshot_id);
  f.set(response('<h1>New release</h1>Acme Labs uses TypeScript.'));
  const second=await f.run(p);
  assert.equal(second.state,'changed');assert.notEqual(first.snapshot_id,second.snapshot_id);
  const list=await f.call('list');
  assert.equal(list.pipelines[0].checks.length,3);
  assert.equal(list.pipelines[0].snapshots.length,2);
  assert.deepEqual(await f.rpc('research_list',{p_due:false},f.other),[]);
  await assert.rejects(f.rpc('research_snapshot',{p_id:first.snapshot_id},f.other),{code:'P0002'});
  await assert.rejects(f.rpc('research_list',{p_due:false},f.team),{code:'42501'});
  assert.equal((await f.pg.query("select has_table_privilege('authenticated','pure_admin.studio_research_snapshots','select') s")).rows[0].s,false);
  const ctx={...f,run:{mode:'work',routing:{model_id:'authorized'},id:randomUUID(),thread_id:randomUUID()},
    args:{operation:'snapshot',id:first.snapshot_id}};
  await assert.rejects(work(ctx),{code:'APPROVAL_REQUIRED'});
  const old=await work({...ctx,approved:true});
  assert.match(old.content.text,/PostgreSQL/);assert.doesNotMatch(old.content.text,/TypeScript/);
  assert.equal(old.content.untrusted,true);
  const source={kind:'snapshot',source_id:first.snapshot_id};
  const preview=await knowledge('knowledge_preview',post(source),f);
  assert.deepEqual((await f.store.knowledgeLibrary()).entries,[]);
  const entry=await knowledge('knowledge_save',post({...source,confirm:true,digest:preview.digest}),f);
  assert.equal(entry.source_id,first.snapshot_id);
  assert.equal(entry.scope,'workspace');
  await f.call('manage',{id:p.id,version:p.version,action:'delete',confirm:true});
  assert.deepEqual((await f.store.knowledgeLibrary()).entries,[]);
  await assert.rejects(f.store.researchSnapshot(first.snapshot_id),{code:'NOT_FOUND'});
});

test('worker refresh leases, stale configuration, recovery after interruption and pause after three failures',async t=>{
  const f=await fixture(t);
  let p=await f.register();
  const configure=(action,minutes)=>f.call('manage',{id:p.id,version:p.version,action,minutes,confirm:true});
  await assert.rejects(configure('schedule',60));
  await f.run(p);
  p=await configure('schedule',60);
  const stamp=()=>f.pg.query("update pure_admin.studio_research set next_check=now()-interval '1 minute'");
  const tick=async()=>{
    const res={status(n){this.code=n;return this;},json(data){this.data=data;}};
    await scheduler.worker({method:'POST',headers:{authorization:'Bearer '+f.env.STUDIO_WORKER_SECRET}},res,f);
    assert.equal(res.code,200);
    return res.data.research;
  };
  assert.equal(await tick(),undefined);
  await stamp();
  const claim=await f.store.researchClaim({id:p.id,version:p.version,request_id:randomUUID(),scheduled:true});
  assert.ok(claim.execute);
  assert.equal(await tick(),undefined);
  await f.pg.query("update pure_admin.studio_research_checks set started_at=now()-interval '5 minutes' where state='started'");
  assert.equal((await tick()).state,'expired');
  await stamp();
  assert.equal((await tick()).state,'unchanged');
  f.set(response('restricted','text/html',403));
  for(let i=0;i<3;i++){await stamp();assert.equal((await tick()).state,'failed');}
  const [state]=await f.store.researchList();
  assert.equal(state.failures,3);
  assert.equal(state.next_check,null);
  assert.equal(state.last_error,'RESEARCH_RESTRICTED');
  assert.equal(await tick(),undefined);
  assert.deepEqual((await f.store.researchList(true)),[]);
  const stale=p;
  p=await configure('pause');
  await assert.rejects(f.run(stale),{code:'CONFLICT'});
  const id=randomUUID();
  await f.store.researchClaim({id:p.id,version:p.version,request_id:id});
  assert.equal((await refresh({id:p.id,version:p.version,request_id:id},f)).state,'started');
  await configure('pause');
  await assert.rejects(f.store.researchFinish({id:p.id,request_id:id,error:'FAILED'}),{code:'CONFLICT'});
});

test('selected fields from private datasets stay local and are erased with the source',async t=>{
  const f=await fixture(t);
  const text='city,count,email\nSeattle,3,hidden@example.org\nSeattle,3,hidden@example.org';
  const file=await f.store.reserveFile({requestId:randomUUID(),name:'markets.csv',mime:'text/csv',size:text.length});
  const ready=await f.store.completeFile({id:file.id,size:text.length,mime:'text/csv',sha256:'e'.repeat(64),text,extractionStatus:'ready'});
  const p=await f.register({type:'file-csv',file_id:file.id,fields:['city','count'],name:'Market report',category:'market'});
  const check=await f.run(p);
  assert.equal(check.requests,0);
  const result=await f.call('snapshot',{id:check.snapshot_id});
  assert.equal(result.evidence.pages[0].dataset.unique_rows,1);
  assert.doesNotMatch(JSON.stringify(result),/hidden@example|email/);
  assert.equal(f.hits.length,0);
  await assert.rejects(f.call('manage',{id:p.id,version:p.version,action:'schedule',minutes:60,confirm:true}));
  await f.store.deleteFile({id:file.id,version:ready.version});
  assert.deepEqual(await f.store.researchList(),[]);
});

test('public discovery enforces provider, destination and term constraints and does not switch accounts',async t=>{
  const f=await fixture(t);
  const query='weather sensors';
  const ctx={...f,researchRequest:async url=>{
    const u=new URL(url);assert.equal(u.hostname,'api.crossref.org');assert.equal(u.searchParams.get('query'),query);
    return response(JSON.stringify({message:{items:[{title:['Rain observation'],DOI:'10.1000/demo',published:{'date-parts':[[2025]]}},
      {title:['Arbitrary'],DOI:'https://evil.example.com'}]}}),'application/json');
  }};
  const result=await api('research_find',post({provider:'crossref',query}),ctx);
  assert.equal(result.sources.length,1);
  assert.equal(result.sources[0].url,'https://doi.org/10.1000/demo');
  for(const args of [{provider:'other',query},{provider:'crossref',query:'secret = credential1234'},
    {provider:'tavily',query,connection_id:randomUUID()},{provider:'wikipedia',query:'secret@example.org'}])
    await assert.rejects(api('research_find',post(args),ctx));
});
