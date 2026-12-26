'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const adapter=require('../lib/studio-google-reporting');
const connections=require('../lib/studio-connections');
const vault=require('../lib/studio-crypto');
const {ownerHash}=require('../lib/admin-auth');
const ANALYTICS='https://analyticsdata.googleapis.com/mcp/v1', SEARCH='https://searchconsole.googleapis.com/mcp', GMAIL='https://gmailmcp.googleapis.com/mcp/v1';
const AUTH='https://accounts.google.com/o/oauth2/v2/auth',TOKEN='https://oauth2.googleapis.com/token';
const GA_SCOPE='https://www.googleapis.com/auth/analytics.readonly',SC_SCOPE='https://www.googleapis.com/auth/webmasters.readonly';
const GA_EDIT='https://www.googleapis.com/auth/analytics.edit',SC_WRITE='https://www.googleapis.com/auth/webmasters';
const env={SITE_URL:'https://www.moleculedept.com',ADMIN_AUTH_SIGNING_SECRET:'test-admin-secret-for-oauth-reporting',ADMIN_AUTH_EMAIL:'owner@example.com',STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64url')};
const owner=ownerHash(env);
const actor={method:'session',role:'ADMIN',actor_role:'ADMIN',owner_hash:owner};
const gmailSecret={client_id:'123-fixture.apps.googleusercontent.com',client_secret:'fixture-app-secret',access_token:'gmail-access-only',refresh_token:'gmail-refresh-only',token_endpoint:TOKEN};
const fakeReport={dimensionHeaders:[],metricHeaders:[{name:'activeUsers',type:'TYPE_INTEGER'}],rows:[{metricValues:[{value:'7'}]}],rowCount:1};
function fixture(){
  const rows=new Map(),calls=[];const key=a=>a.namespace+':'+a.key;
  const store={recordList:async a=>Array.from(rows.entries()).filter(([k])=>k.startsWith(a.namespace+':')).map(([,row])=>structuredClone(row)),
    recordGet:async a=>structuredClone(rows.get(key(a))||null),
    recordPut:async a=>{const k=key(a),old=rows.get(k);assert.equal(a.version??null,old?.version??null);const row={key:a.key,value:structuredClone(a.value),version:(old?.version||0)+1};rows.set(k,row);return structuredClone(row);},
    recordTake:async a=>{const k=key(a),r=rows.get(k);rows.delete(k);return structuredClone(r);}};
  const deps={env,actor,store,json:async(url,options)=>{calls.push({url,options});throw Error('Unexpected network request: '+url);}};
  const open=row=>vault.open(row.value.secret,owner+':connection:'+row.key,env);
  const saveConnection=(endpoint,patch={})=>connections.save({name:'Test',endpoint,auth_type:'oauth',cost_kind:'free',allow_writes:false,...patch},deps);
  async function gmail(endpoint=GMAIL,app={}){
    const id=randomUUID();await store.recordPut({namespace:'connection',key:id,version:null,value:{name:'Gmail',endpoint,auth_type:'oauth',cost_kind:'free',state:'connected',oauth_client_configured:true,secret:vault.seal({...gmailSecret,...app},owner+':connection:'+id,env)}});return id;
  }
  async function call(action,body={},cookie=''){
    const result={headers:{},status(n){this.code=n;return this;},json(data){this.data=data;return this;},setHeader(name,value){this.headers[name.toLowerCase()]=value;},end(){return this;}};
    const isCallback=action==='oauth_callback',params=new URLSearchParams({studio:action,...(isCallback?body:{})});
    await connections.handle({method:isCallback?'GET':'POST',body,headers:{'content-type':'application/json',cookie}},result,params,deps);return result;
  }
  return {store,deps,rows,calls,gmail,open,saveConnection,call};
}
test('existing reporting endpoints have fixed provider identities and remain read-only unless explicitly granted write scopes',()=>{
  for(const endpoint of [ANALYTICS,SEARCH]){
    assert.deepEqual(adapter.byEndpoint(endpoint).auth_type,'oauth');
    assert.equal(adapter.byEndpoint(endpoint).allow_writes,false);
    assert.equal(adapter.byEndpoint(endpoint).supports_writes,true);
    assert.equal(adapter.byEndpoint(endpoint).cost_kind,'free');
    const result=adapter.listTools({endpoint,access_token:'test-token'});
    assert.ok(result.tools.length>0&&result.tools.every(t=>t.read_only===true&&t.destructive===false));
    assert.throws(()=>adapter.listTools({endpoint}));
    assert.equal(adapter.byEndpoint(endpoint+'?x=y'),undefined);
  }
});
test('GA4 proof reads real report shape through a fixed PURE property',async()=>{
  const config={endpoint:ANALYTICS,access_token:'test-token'};
  let calls=0;
  const deps={json:async(url,opts)=>{calls++;assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/567971585:runReport');assert.equal(opts.method,'POST');assert.equal(opts.headers.Authorization,'Bearer test-token');assert.ok(JSON.parse(opts.body).metrics.length);return {status:200,data:fakeReport};}};
  assert.equal((await adapter.test(config,deps)).tools.length,2);
  const args={start_date:'2026-12-01',end_date:'2026-12-17',metrics:['activeUsers'],limit:3};
  assert.equal((await adapter.callTool(config,'run_report',args,deps)).structuredContent.rows[0].metrics[0],'7');
  await assert.rejects(adapter.callTool(config,'run_report',{...args,start_date:'2026-02-31'},deps));
  await assert.rejects(adapter.callTool(config,'run_report',{...args,property:'properties/another'},deps));
  assert.equal(calls,2);
  await assert.rejects(adapter.test(config,{json:async()=>({status:403,data:{error:'permission'}})}),{code:'CONNECTION_AUTH_REQUIRED'});
  await assert.rejects(adapter.test(config,{json:async()=>({status:200,data:{unrelated:true}})}),{code:'INVALID_RESPONSE'});
});
test('Search Console proof requires PURE verified property, rejects foreign sites and URLs',async()=>{
  const config={endpoint:SEARCH,access_token:'test-token'}, requests=[];
  const deps={json:async(url,opts)=>{requests.push(url);assert.equal(opts.headers.Authorization,'Bearer test-token');if(url.endsWith('/sites'))return {status:200,data:{siteEntry:[{siteUrl:'https://private.example/',permissionLevel:'siteOwner'},{siteUrl:'https://www.moleculedept.com/',permissionLevel:'siteOwner'}]}};
    assert.ok(url.startsWith('https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.moleculedept.com%2F/'));
    return {status:200,data:{rows:[{keys:['pure'],clicks:1,impressions:2,ctr:0.5,position:3}]}};}};
  assert.equal((await adapter.test(config,deps)).tools.length,4);
  assert.deepEqual((await adapter.callTool(config,'list_pure_sites',{},deps)).structuredContent.sites,[{site_url:'https://www.moleculedept.com/',permission:'siteOwner'}]);
  const args={start_date:'2026-12-01',end_date:'2026-12-17',dimensions:['query']};
  assert.equal((await adapter.callTool(config,'query_search_analytics',args,deps)).structuredContent.rows[0].clicks,1);
  await assert.rejects(adapter.callTool(config,'query_search_analytics',{...args,site_url:'https://private.example/'},deps));
  await assert.rejects(adapter.callTool(config,'inspect_indexed_url',{url:'https://www.moleculedept.com.evil.example/'},deps));
  await assert.rejects(adapter.callTool(config,'inspect_indexed_url',{url:'https://www.moleculedept.com/?secret=foo'},deps));
  assert.equal(requests.length,4);
  await assert.rejects(adapter.test(config,{json:async()=>({status:200,data:{siteEntry:[{siteUrl:'https://www.moleculedept.com/',permissionLevel:'siteUnverifiedUser'}]}})}),{code:'CONNECTION_AUTH_REQUIRED'});
});
test('new saved OAuth records need authorization and never start a provider probe before consent',async()=>{
  const f=fixture();
  const saved=await f.saveConnection(ANALYTICS);
  assert.equal(saved.state,'needs_authorization');assert.equal(saved.transport,'rest');assert.equal(saved.tool_count,0);
  assert.equal(f.calls.length,0);
  const writable=await f.saveConnection(SEARCH,{allow_writes:true});
  assert.equal(writable.state,'needs_authorization');assert.equal(writable.tool_count,0);
  assert.equal(writable.confirm_writes,true);assert.equal(f.calls.length,0);
  await assert.rejects(f.saveConnection(SEARCH,{cost_kind:'paid'}),{code:'INVALID_CONNECTION'});
  await assert.rejects(f.saveConnection(ANALYTICS),{code:'CONNECTION_EXISTS'});
  assert.equal((await f.call('connection_authorize',{id:saved.id,version:saved.version})).data.code,'OAUTH_REGISTRATION_UNAVAILABLE');
});
test('reuse requires explicit owner request and copies only Gmail application registration',async()=>{
  const f=fixture();const gmail=await f.gmail(), saved=await f.saveConnection(SEARCH,{reuse_google_oauth_client:true});
  const row=await f.store.recordGet({namespace:'connection',key:saved.id});
  assert.deepEqual(f.open(row),{client_id:gmailSecret.client_id,client_secret:gmailSecret.client_secret});
  assert.equal(saved.oauth_client_configured,true);assert.equal(saved.state,'needs_authorization');assert.ok(!JSON.stringify(saved).includes('fixture-app-secret'));
  assert.deepEqual(f.open(await f.store.recordGet({namespace:'connection',key:gmail})),gmailSecret);
  await assert.rejects(f.saveConnection('https://untrusted.example.com/mcp',{reuse_google_oauth_client:true}),{code:'INVALID_OAUTH_CLIENT'});
  await assert.rejects(f.saveConnection(ANALYTICS,{reuse_google_oauth_client:true,oauth_client_id:'unrelated'}),{code:'INVALID_OAUTH_CLIENT'});
  // Two mailboxes with one application leave no doubt. A different ID or secret does.
  await f.gmail(GMAIL,{access_token:'second-mailbox-access'});
  const analytics=await f.saveConnection(ANALYTICS,{reuse_google_oauth_client:true});
  assert.deepEqual(f.open(await f.store.recordGet({namespace:'connection',key:analytics.id})),{client_id:gmailSecret.client_id,client_secret:gmailSecret.client_secret});
  for(const app of [{client_secret:'another-app-secret'},{client_id:'456-other.apps.googleusercontent.com'},{client_secret:undefined}]){
    const other=await f.gmail(GMAIL,app),before=f.rows.size;
    await assert.rejects(f.saveConnection(GMAIL,{reuse_google_oauth_client:true}),{code:'INVALID_OAUTH_CLIENT'});
    assert.equal(f.rows.size,before);f.rows.delete('connection:'+other);
  }
  assert.equal(f.calls.length,0);
});
test('Google authorization and callback bind fixed endpoints and scopes and separate access tokens',async()=>{
  for(const [endpoint,scope] of [[ANALYTICS,GA_SCOPE],[SEARCH,SC_SCOPE]]){
    const f=fixture();const gmail=await f.gmail(),saved=await f.saveConnection(endpoint,{reuse_google_oauth_client:true});
    const result=await f.call('connection_authorize',{id:saved.id,version:saved.version});
    assert.equal(result.code,200);const url=new URL(result.data.authorization_url);
    assert.equal(url.origin+url.pathname,AUTH);assert.equal(url.searchParams.get('scope'),scope);
    assert.equal(url.searchParams.get('include_granted_scopes'),'false');assert.equal(url.searchParams.get('access_type'),'offline');
    assert.equal(url.searchParams.get('resource'),null);assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    let tokenCalls=0;
    f.deps.json=async(u,opts)=>{
      if(u===TOKEN){tokenCalls++;const form=new URLSearchParams(opts.body);assert.equal(form.get('resource'),null);assert.equal(form.get('client_secret'),gmailSecret.client_secret);assert.equal(form.get('grant_type'),'authorization_code');assert.equal(form.get('code_verifier').length,43);return{status:200,data:{access_token:'separate-google-token',refresh_token:'separate-google-refresh',scope,expires_in:3600}};}
      assert.equal(opts.headers.Authorization,'Bearer separate-google-token');
      return endpoint===ANALYTICS?{status:200,data:fakeReport}:u.endsWith('/sites')?{status:200,data:{siteEntry:[{siteUrl:'sc-domain:moleculedept.com',permissionLevel:'siteOwner'}]}}:{status:200,data:{rows:[]}};
    };
    const cookie=result.headers['set-cookie'].split(';')[0],params={state:url.searchParams.get('state'),code:'test-code'};
    assert.equal((await f.call('oauth_callback',params,'invalid')).code,403);assert.equal(tokenCalls,0);
    const finish=await f.call('oauth_callback',params,cookie);assert.equal(finish.code,303);assert.equal(tokenCalls,1);
    const row=await f.store.recordGet({namespace:'connection',key:saved.id});
    assert.equal(row.value.state,'connected');assert.ok(row.value.tool_count>0);assert.equal(f.open(row).refresh_token,'separate-google-refresh');
    assert.deepEqual(f.open(await f.store.recordGet({namespace:'connection',key:gmail})),gmailSecret);
    assert.equal((await f.call('oauth_callback',params,cookie)).code,409);assert.equal(tokenCalls,1);
  }
});
test('scope mismatch or missing Google permission never becomes connected',async()=>{
  for(const scenario of ['scope mismatch','provider denied','write grant narrowed']){
    const f=fixture();await f.gmail();const saved=await f.saveConnection(SEARCH,{reuse_google_oauth_client:true,allow_writes:scenario==='write grant narrowed'}),started=await f.call('connection_authorize',{id:saved.id,version:saved.version});
    const url=new URL(started.data.authorization_url);
    f.deps.json=async(u)=>u===TOKEN?{status:200,data:{access_token:'separate-google-token',scope:scenario==='scope mismatch'?GA_SCOPE:SC_SCOPE,expires_in:3600}}:{status:403,data:{}};
    await f.call('oauth_callback',{code:'code',state:url.searchParams.get('state')},started.headers['set-cookie'].split(';')[0]);
    const row=await f.store.recordGet({namespace:'connection',key:saved.id});
    assert.notEqual(row.value.state,'connected');assert.equal(row.value.tool_count,0);
  }
});
test('Search Console and GA4 reporting redact credential-bearing results',async()=>{
  const page='https://www.moleculedept.com/guide?secret=abc#private';
  const sc=await adapter.callTool({endpoint:SEARCH,access_token:'secret-test-token'},'query_search_analytics',
    {start_date:'2026-12-01',end_date:'2026-12-17',dimensions:['page','query']},
    {json:async()=>({status:200,data:{rows:[{keys:[page,'secret-test-token'],clicks:1}]}})});
  assert.deepEqual(sc.structuredContent.rows[0].keys,['https://www.moleculedept.com/guide','[redacted]']);
  const ga=await adapter.callTool({endpoint:ANALYTICS,access_token:'secret-test-token'},'run_report',
    {start_date:'yesterday',end_date:'yesterday',dimensions:['pagePath'],metrics:['activeUsers']},
    {json:async()=>({status:200,data:{...fakeReport,dimensionHeaders:[{name:'pagePath'}],rows:[{dimensionValues:[{value:'/guide?secret=abc'}],metricValues:[{value:'1'}]}]}})});
  assert.deepEqual(ga.structuredContent.rows[0].dimensions,['/guide']);
});
test('expired reporting tokens refresh only at the fixed Google token endpoint and verify quota',async()=>{
  const f=fixture();await f.gmail();const saved=await f.saveConnection(ANALYTICS,{reuse_google_oauth_client:true});
  const row=await f.store.recordGet({namespace:'connection',key:saved.id});
  const expired={...f.open(row),token_endpoint:TOKEN,access_token:'old-ga-token',refresh_token:'ga-refresh-only',expires_at:new Date(0).toISOString()};
  await f.store.recordPut({namespace:'connection',key:saved.id,version:row.version,value:{...row.value,secret:vault.seal(expired,owner+':connection:'+row.key,env)}});
  let calls=0;
  f.deps.json=async(url,options)=>{
    calls++;
    if(url===TOKEN){
      const form=new URLSearchParams(options.body);assert.equal(form.get('grant_type'),'refresh_token');assert.equal(form.get('resource'),null);assert.equal(form.get('refresh_token'),'ga-refresh-only');
      return {status:200,data:{access_token:'new-ga-token',scope:GA_SCOPE,expires_in:3600}};
    }
    assert.equal(options.headers.Authorization,'Bearer new-ga-token');return {status:200,data:fakeReport};
  };
  assert.equal((await connections.test(saved.id,f.deps)).state,'connected');assert.equal(calls,2);
});


test('write tools are property-scoped, authenticated, and individually confirmed',async()=>{
  const sc={endpoint:SEARCH,access_token:'test-token',allow_writes:true,granted_scopes:[SC_WRITE]};
  const ga={endpoint:ANALYTICS,access_token:'test-token',allow_writes:true,granted_scopes:[GA_SCOPE,GA_EDIT]};
  const scTools=adapter.listTools(sc).tools, gaTools=adapter.listTools(ga).tools;
  assert.deepEqual(scTools.filter(t=>!t.read_only).map(t=>t.name).sort(),['delete_sitemap','submit_sitemap']);
  assert.deepEqual(gaTools.filter(t=>!t.read_only).map(t=>t.name),['update_property']);
  for(const t of [...scTools,...gaTools].filter(t=>!t.read_only))assert.equal(t.requires_approval,true);
  assert.equal(scTools.find(t=>t.name==='delete_sitemap').destructive,true);
  const calls=[];
  const deps={approved:true,connection_approval:{id:'test-binding'},json:async(url,opts)=>{
    calls.push({url,method:opts.method,body:opts.body&&JSON.parse(opts.body)});
    assert.equal(opts.headers.Authorization,'Bearer test-token');
    if(opts.method==='PATCH')return{status:200,data:{name:'properties/567971585',displayName:'PURE Reporting'}};
    return{status:204,data:null};
  }};
  const sitemap_url='https://www.moleculedept.com/sitemap.xml';
  await assert.rejects(adapter.callTool(sc,'submit_sitemap',{sitemap_url},{...deps,approved:false,connection_approval:undefined}),{code:'PLUGIN_APPROVAL_REQUIRED'});
  await assert.rejects(adapter.callTool({...sc,allow_writes:false},'submit_sitemap',{sitemap_url},deps));
  await assert.rejects(adapter.callTool({...sc,granted_scopes:[SC_SCOPE]},'submit_sitemap',{sitemap_url},deps));
  for(const bad of ['https://other.example/sitemap.xml','https://www.moleculedept.com.evil.example/sitemap.xml','https://www.moleculedept.com/sitemap.xml?secret=x','https://www.moleculedept.com/sitemap.xml#hidden','http://moleculedept.com/sitemap.xml'])
    await assert.rejects(adapter.callTool(sc,'submit_sitemap',{sitemap_url:bad},deps));
  await assert.rejects(adapter.callTool(sc,'submit_sitemap',{site_url:'sc-domain:other.example',sitemap_url},deps));
  await assert.rejects(adapter.callTool(ga,'update_property',{property:'properties/other',display_name:'PURE Reporting'},deps));
  await assert.rejects(adapter.callTool(ga,'update_property',{},deps));
  assert.equal(calls.length,0);
  await adapter.callTool(sc,'submit_sitemap',{sitemap_url},deps);
  await adapter.callTool(sc,'delete_sitemap',{sitemap_url},deps);
  await adapter.callTool(ga,'update_property',{display_name:'PURE Reporting'},deps);
  const sitemapTarget='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent('https://www.moleculedept.com/')+'/sitemaps/'+encodeURIComponent(sitemap_url);
  assert.deepEqual(calls.slice(0,2),[
    {url:sitemapTarget,method:'PUT',body:undefined},
    {url:sitemapTarget,method:'DELETE',body:undefined}
  ]);
  const target=new URL(calls[2].url);
  assert.equal(target.origin+target.pathname,'https://analyticsadmin.googleapis.com/v1beta/properties/567971585');
  assert.equal(target.searchParams.get('updateMask'),'display_name');
  assert.equal(calls[2].method,'PATCH');assert.deepEqual(calls[2].body,{displayName:'PURE Reporting'});
});

test('independent Google write consent flows can complete in the same browser without clobbering, and replay is rejected',async()=>{
  const f=fixture();await f.gmail();
  const ga=await f.saveConnection(ANALYTICS,{reuse_google_oauth_client:true,allow_writes:true});
  const sc=await f.saveConnection(SEARCH,{reuse_google_oauth_client:true,allow_writes:true});
  const first=await f.call('connection_authorize',{id:ga.id,version:ga.version});
  const second=await f.call('connection_authorize',{id:sc.id,version:sc.version});
  assert.equal(first.code,200);assert.equal(second.code,200);
  const ag=new URL(first.data.authorization_url), sg=new URL(second.data.authorization_url);
  assert.deepEqual(ag.searchParams.get('scope').split(/\s+/).sort(),[GA_SCOPE,GA_EDIT].sort());
  assert.equal(sg.searchParams.get('scope'),SC_WRITE);
  const ac=first.headers['set-cookie'].split(';')[0], bc=second.headers['set-cookie'].split(';')[0];
  assert.notEqual(ac.split('=')[0],bc.split('=')[0]);
  assert.match(ac,/^__Host-pure_studio_oauth_[a-f0-9]{64}=[a-f0-9]{64}$/);
  const cookie=ac+'; '+bc, tokenCalls=[];
  f.deps.json=async(u,opts)=>{
    if(u===TOKEN){
      const code=new URLSearchParams(opts.body).get('code');tokenCalls.push(code);
      return {status:200,data:{access_token:'write-'+code,refresh_token:'refresh-'+code,scope:code==='ga-code'?GA_SCOPE+' '+GA_EDIT:SC_WRITE,expires_in:3600}};
    }
    assert.ok(!['PUT','DELETE','PATCH'].includes(opts.method),'OAuth connection tests must not perform account mutations');
    if(u.startsWith('https://analyticsdata.googleapis.com/'))return {status:200,data:fakeReport};
    if(u.startsWith('https://analyticsadmin.googleapis.com/'))return {status:200,data:{name:'properties/567971585',displayName:'PURE',industryCategory:'OTHER'}};
    return u.endsWith('/sites')?{status:200,data:{siteEntry:[{siteUrl:'https://www.moleculedept.com/',permissionLevel:'siteOwner'}]}}:{status:200,data:{rows:[]}};
  };
  const gaParams={state:ag.searchParams.get('state'),code:'ga-code'};
  const scParams={state:sg.searchParams.get('state'),code:'sc-code'};
  assert.equal((await f.call('oauth_callback',gaParams,bc)).code,403);
  const agFinish=await f.call('oauth_callback',gaParams,cookie);
  assert.equal(agFinish.code,303);
  assert.equal((await f.call('oauth_callback',scParams,bc)).code,303);
  assert.equal((await f.call('oauth_callback',gaParams,ac)).code,409);
  assert.deepEqual(tokenCalls,['ga-code','sc-code']);
  for(const saved of [ga,sc]){
    const row=await f.store.recordGet({namespace:'connection',key:saved.id});
    assert.equal(row.value.state,'connected');assert.equal(row.value.allow_writes,true);
    assert.equal(row.value.confirm_writes,true);assert.ok(row.value.tool_count>0);
  }
  const scTool=await connections.approvalFor(sc.id,'submit_sitemap',f.deps);
  assert.ok(scTool);
  const count=tokenCalls.length;
  // Both services are plugins. A change needs the owner's approval of that exact
  // action, on the account it was approved for, and is then sent once.
  const args = {sitemap_url:'https://www.moleculedept.com/sitemap.xml'}, sent=[];
  const json=async(url,opts)=>{sent.push(opts.method+' '+url);return {status:200,data:{}};};
  for (const deps of [f.deps, {...f.deps,approved:true}, {...f.deps,connection_approval:scTool},
    {...f.deps,json,reportingOnly:{id:sc.id,tool:'submit_sitemap',endpoint:SEARCH},approved:true,connection_approval:scTool}]) {
    await assert.rejects(connections.invoke(sc.id,'submit_sitemap',args,{...deps,json}),
      deps.reportingOnly?{code:'TOOL_NOT_ALLOWED'}:{code:'PLUGIN_APPROVAL_REQUIRED'});
  }
  assert.deepEqual(sent,[]);
  const done=await connections.invoke(sc.id,'submit_sitemap',args,{...f.deps,json,request:json,approved:true,connection_approval:scTool});
  assert.match(JSON.stringify(done.content),/submitted/);
  assert.deepEqual(sent,['PUT https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.moleculedept.com%2F/sitemaps/https%3A%2F%2Fwww.moleculedept.com%2Fsitemap.xml']);
  assert.equal(tokenCalls.length,count);
});
