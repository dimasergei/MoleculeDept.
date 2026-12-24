'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const m=require('../lib/studio-admin-mcp');
const env={SITE_URL:'https://www.moleculedept.com'};
const e=m.endpoints(env),client='https://chatgpt.com/oauth/client.json',redirect='https://chatgpt.com/connector_platform_oauth_redirect';
const verifier='a'.repeat(43),challenge=createHash('sha256').update(verifier).digest('base64url');
const request={client_id:client,redirect_uri:redirect,resource:e.resource,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',state:'test-state'};
function fake(){
  const rows=new Map();let settings={version:1,value:{enabled_connection_ids:['other'],unrelated:true}};
  const key=(namespace,key)=>namespace+':'+key;
  return {rows,recordGet:async a=>rows.get(key(a.namespace,a.key))||null,
    recordPut:async a=>{const k=key(a.namespace,a.key),old=rows.get(k);assert.equal(a.version??null,old?.version??null);const v={key:a.key,value:a.value,version:(old?.version||0)+1};rows.set(k,v);return v;},
    recordTake:async a=>{const k=key(a.namespace,a.key),v=rows.get(k);rows.delete(k);return v||null;},
    getSettings:async()=>settings,saveSettings:async a=>{assert.equal(a.version,settings.version);settings={version:a.version+1,value:a.value};return settings;}};
}
test('OAuth binds exact ChatGPT client, redirect, resource and PKCE',()=>{
  assert.equal(m.validateAuthorization(request,e).scope,'studio.integrations.admin');
  for(const patch of [{client_id:'https://evil.example/client.json'},{redirect_uri:'https://evil.example'},{resource:'https://evil.example'},{code_challenge_method:'plain'},{scope:'root'}])assert.throws(()=>m.validateAuthorization({...request,...patch},e));
});
test('authorization code is single use; refresh rotates and revocation invalidates access',async()=>{
  const store=fake(),d={env,store,now:()=>1700000000000};
  const url=new URL(await m.issueCode(m.validateAuthorization(request,e),d));
  assert.equal(url.origin,'https://chatgpt.com');assert.equal(url.searchParams.get('iss'),e.issuer);
  const p={client_id:client,resource:e.resource,grant_type:'authorization_code',code:url.searchParams.get('code'),redirect_uri:redirect,code_verifier:verifier};
  const t=await m.exchange(p,d);await m.authenticate({headers:{authorization:'Bearer '+t.access_token}},d);
  await assert.rejects(m.exchange(p,d));const old=t.refresh_token;
  const fresh=await m.exchange({client_id:client,resource:e.resource,grant_type:'refresh_token',refresh_token:old},d);
  await assert.rejects(m.authenticate({headers:{authorization:'Bearer '+t.access_token}},d));
  await assert.rejects(m.exchange({client_id:client,resource:e.resource,grant_type:'refresh_token',refresh_token:old},d));
  await m.authenticate({headers:{authorization:'Bearer '+fresh.access_token}},d);
  assert.ok(!JSON.stringify([...store.rows.values()]).includes(fresh.access_token));
  const pending=new URL(await m.issueCode(m.validateAuthorization(request,e),d));
  const pendingParams={...p,code:pending.searchParams.get('code')};
  const row=await store.recordGet({namespace:'mcp_grant',key:'chatgpt'});
  await store.recordPut({namespace:'mcp_grant',key:'chatgpt',version:row.version,value:{revoked_at:d.now()}});
  await assert.rejects(m.authenticate({headers:{authorization:'Bearer '+fresh.access_token}},d));
  await assert.rejects(m.exchange(pendingParams,d));
});
test('Work selection preserves preferences and rejects untested or paid providers',async()=>{
  const store=fake(),id='11111111-1111-4111-8111-111111111111';
  store.rows.set('connection:'+id,{key:id,version:1,value:{state:'needs_authorization',cost_kind:'free'}});
  await assert.rejects(m.setWork(store,{id,enabled:true}));
  store.rows.get('connection:'+id).value={state:'connected',cost_kind:'paid',checked_at:'2026-12-14',tool_count:2};
  await assert.rejects(m.setWork(store,{id,enabled:true}));
  store.rows.get('connection:'+id).value.cost_kind='free';
  store.rows.get('connection:'+id).value.tool_count=0;
  await assert.rejects(m.setWork(store,{id,enabled:true}));
  store.rows.get('connection:'+id).value.tool_count=2;
  await m.setWork(store,{id,enabled:true});assert.deepEqual((await store.getSettings()).value,{enabled_connection_ids:['other',id],unrelated:true});
  await m.setWork(store,{id,enabled:false});assert.deepEqual((await store.getSettings()).value.enabled_connection_ids,['other']);
});
test('MCP descriptors require scoped OAuth and do not expose secrets or generic execution',()=>{
  assert.equal(m.TOOLS.length,8);
  for(const t of m.TOOLS){assert.equal(t.securitySchemes[0].type,'oauth2');assert.ok(!/secret|token|sql|invoke/.test(t.name));assert.equal(t.inputSchema.additionalProperties,false);}
});
test('provider consent preserves IncomingMessage headers and validates the owner request before discovery',async()=>{
  const {IncomingMessage}=require('node:http'),auth=require('../lib/admin-auth');
  const config={...env,ADMIN_AUTH_EMAIL:'owner@example.test',ADMIN_AUTH_SIGNING_SECRET:'test-only-'.repeat(5),
    STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,31).toString('base64url')};
  const id='11111111-1111-4111-8111-111111111111',store=fake();
  const endpoint='https://tools.fixture.com/mcp',issuer='https://auth.fixture.com';
  store.rows.set('connection:'+id,{key:id,version:3,value:{endpoint,auth_type:'oauth',allow_writes:false}});
  let probes=0;
  const deps={env:config,store,
    db:{rpc:async name=>{
      assert.equal(name,'pure_admin_resolve_workspace_session');
      return {data:{role:'ADMIN',username:'owner',owner_hash:auth.ownerHash(config),expires_at:new Date(Date.now()+60000).toISOString()}};
    }},
    mcp:{listTools:async()=>{probes++;return {tools:[]};}},
    json:async url=>({status:200,data:url.includes('/.well-known/oauth-protected-resource')
      ? {resource:endpoint,authorization_servers:[issuer]}
      : {issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',
        code_challenge_methods_supported:['S256'],client_id_metadata_document_supported:true}})};
  function response(){
    return {headers:{},setHeader(name,value){this.headers[name.toLowerCase()]=value;},
      status(code){this.code=code;return this;},json(value){this.body=value;return this;}};
  }
  const cookie=auth.COOKIE+'='+'c'.repeat(43),session=response();
  await auth.handle({method:'GET',url:'/api/customer-config?admin_auth=session',headers:{cookie}},session,deps);
  assert.ok(session.body.csrf_token);
  async function post(headers={},fields={}){
    const req=new IncomingMessage(null),res=response();
    req.method='POST';
    req.headers={cookie,origin:config.SITE_URL,'x-pure-admin-csrf':session.body.csrf_token,
      'content-type':'application/json; charset=utf-8',...headers};
    req.body={id,version:3,...fields};
    await m.handle(req,res,new URLSearchParams({studio_admin_mcp:'provider'}),deps);
    return res;
  }
  assert.equal((await post({cookie:''})).code,401);
  assert.equal((await post({'x-pure-admin-csrf':'invalid'})).code,403);
  assert.equal((await post({origin:'https://foreign.example'})).code,403);
  assert.equal((await post({'content-type':'text/plain'})).code,415);
  assert.equal((await post({},{endpoint})).code,400);
  assert.equal((await post({},{version:2})).code,409);
  assert.equal(probes,0);
  const res=await post();
  assert.equal(res.code,200);
  assert.equal(probes,1);
  assert.deepEqual(Object.keys(res.body),['redirect']);
  const url=new URL(res.body.redirect);
  assert.equal(url.origin+url.pathname,issuer+'/authorize');
  assert.equal(url.searchParams.get('resource'),endpoint);
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  const digest=createHash('sha256').update(url.searchParams.get('state')).digest('hex');
  assert.equal(store.rows.get('oauth:'+digest).value.connection_id,id);
  assert.equal(res.headers['set-cookie'],'__Host-pure_studio_oauth_'+digest+'='+digest+'; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax');
});

