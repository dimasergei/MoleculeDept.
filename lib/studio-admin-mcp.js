'use strict';
const brand = require('../config/brand.json');

// Owner-authorized, narrowly scoped MCP resource server. No browser sessions
// are impersonated, no provider secrets are returned, and no generic SQL or
// external provider tool execution is exposed.
const {randomBytes, randomUUID, createHash, timingSafeEqual} = require('node:crypto');
const {assertAdmin, ownerHash} = require('./admin-auth');
const connections = require('./studio-connections');
const {createStudioStore} = require('./studio-store');
const network = require('./studio-network');
const CLIENT = 'https://chatgpt.com/oauth/client.json';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const SCOPE = 'studio.integrations.admin';
const ACCESS_SECONDS = 3600, REFRESH_SECONDS = 30 * 86400;
const TOKEN = /^[A-Za-z0-9_-]{43}$/, VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROTOCOLS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const GRANT_KEY = 'chatgpt';
const digest = s => createHash('sha256').update(s).digest('hex');
const challenge = s => createHash('sha256').update(s).digest('base64url');
const token = () => randomBytes(32).toString('base64url');
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' &&
  timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
const problem = (message, status=400, code='INVALID_REQUEST') => Object.assign(new Error(message),{status,code,studioSafe:true});
const now = d => (d.now || Date.now)();
function endpoints(env) {
  const site = require('./checkout-security').currentOrigin(network.publicUrl(env.SITE_URL || brand.origin).origin);
  return {site, resource:site+'/api/studio-admin-mcp',issuer:site+'/studio-admin-oauth',
    resourceMetadata:site+'/.well-known/oauth-protected-resource/api/studio-admin-mcp',
    authorize:site+'/studio-admin-oauth/authorize',token:site+'/studio-admin-oauth/token',
    manage:site+'/studio-admin-oauth/manage',provider:site+'/studio-admin-oauth/provider'};
}
function storage(deps) {
  return deps.store || createStudioStore({db:deps.db || require('./inventory-db').inventoryDb(),ownerHash:ownerHash(deps.env || process.env)});
}
function binding(deps) {
  return {...deps, actor:{method:'studio-admin-mcp',owner_hash:ownerHash(deps.env || process.env)},store:storage(deps)};
}
function object(value) { return !!value && typeof value==='object' && !Array.isArray(value); }
function exact(value,keys) {
  if (!object(value) || Object.keys(value).some(k=>!keys.includes(k))) throw problem('Unsupported request fields.');
  return value;
}
function uuid(id) { if (typeof id!=='string'||!UUID.test(id)) throw problem('Choose a valid connection ID.');return id.toLowerCase(); }
function version(v) { if (!Number.isSafeInteger(v)||v<1||v>2147483646) throw problem('Refresh the connection version.');return v; }
function jsonBody(req) {
  if(!/^application\/json(?:;|$)/i.test(req.headers?.['content-type']||'')) throw problem('Send JSON.',415);
  const s=typeof req.body==='string'?req.body:JSON.stringify(req.body||{});
  if(Buffer.byteLength(s)>65536) throw problem('Request too large.',413);
  let v; try {v=JSON.parse(s);} catch {throw problem('Invalid JSON.');}
  if(!object(v)) throw problem('Invalid JSON request.');return v;
}
function formBody(req) {
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers?.['content-type']||'')) throw problem('Send form-encoded OAuth parameters.',415);
  let input;
  if(typeof req.body==='string') {
    if(Buffer.byteLength(req.body)>16384) throw problem('Request too large.',413);
    const p=new URLSearchParams(req.body); input={}; for(const [k,v] of p) { if(Object.hasOwn(input,k)) throw problem('Duplicate OAuth parameter.'); Object.defineProperty(input,k,{value:v,enumerable:true}); }
  } else input=req.body;
  if(!object(input)||Buffer.byteLength(JSON.stringify(input))>16384||Object.values(input).some(v=>typeof v!=='string')) throw problem('Invalid OAuth request.');
  return input;
}
function validateAuthorization(params,e) {
  if(params.client_id!==CLIENT||params.redirect_uri!==REDIRECT||params.resource!==e.resource||params.response_type!=='code'||
    params.code_challenge_method!=='S256'||!TOKEN.test(params.code_challenge||'')||
    (params.scope!==undefined&&params.scope!==null&&params.scope!==SCOPE)||
    typeof params.state!=='string'||!params.state||params.state.length>2048) throw problem('Unsupported OAuth client, redirect, resource, scope or PKCE request.');
  return {client_id:CLIENT,redirect_uri:REDIRECT,resource:e.resource,response_type:'code',scope:SCOPE,
    state:params.state,code_challenge:params.code_challenge,code_challenge_method:'S256'};
}
async function validateClient(deps) {
  const r=await (deps.json||network.json)(CLIENT,{maxBytes:65536,timeoutMs:10000},deps);
  const c=r.data;
  if(r.status!==200||c?.client_id!==CLIENT||!Array.isArray(c.redirect_uris)||!c.redirect_uris.includes(REDIRECT)||
     !Array.isArray(c.token_endpoint_auth_methods_supported)||!c.token_endpoint_auth_methods_supported.includes('none')) throw problem('ChatGPT OAuth client metadata could not be verified.',503);
}
async function owner(req,deps) {
  const env=deps.env||process.env,a=await (deps.assertAdmin||assertAdmin)(req,deps);
  if(a.method!=='session'||a.role!=='ADMIN'||a.actor_role!=='ADMIN'||a.impersonating||a.owner_hash!==ownerHash(env)) throw problem('Sign in as the actual PURE ADMIN owner.',403);
  return a;
}
async function issueCode(args,deps) {
  const code=token(),store=storage(deps),previous=await store.recordGet({namespace:'mcp_grant',key:GRANT_KEY});
  // Store the single pending code beside the active grant so one CAS can
  // consume it and revocation can invalidate both without a race.
  const pending={code_digest:digest(code),resource:args.resource,client_id:CLIENT,redirect_uri:REDIRECT,challenge:args.code_challenge,scope:SCOPE,expires:now(deps)+300000};
  await store.recordPut({namespace:'mcp_grant',key:GRANT_KEY,version:previous?.version??null,value:{...previous?.value,pending},expiresAt:null});
  const u=new URL(REDIRECT);u.searchParams.set('code',code);u.searchParams.set('state',args.state);u.searchParams.set('iss',endpoints(deps.env||process.env).issuer);return u.href;
}
async function makeGrant(store,deps,previous,keepPending=false) {
  const access=token(),refresh=token(),t=now(deps);
  const value={client_id:CLIENT,resource:endpoints(deps.env||process.env).resource,scope:SCOPE,
    access_digest:digest(access),refresh_digest:digest(refresh),access_expires:t+ACCESS_SECONDS*1000,refresh_expires:t+REFRESH_SECONDS*1000,
    ...(keepPending&&previous?.value?.pending ? {pending:previous.value.pending} : {})};
  await store.recordPut({namespace:'mcp_grant',key:GRANT_KEY,version:previous?.version??null,value,expiresAt:null});
  return {access_token:access,refresh_token:refresh,token_type:'Bearer',expires_in:ACCESS_SECONDS,scope:SCOPE};
}
async function exchange(p,deps) {
  const e=endpoints(deps.env||process.env),store=storage(deps);
  const invalid=()=>problem('Invalid or expired OAuth grant.',400,'invalid_grant');
  if(p.client_id!==CLIENT||p.resource!==e.resource||p.client_secret!==undefined) throw problem('Invalid OAuth client or resource.',400,'invalid_client');
  if(p.grant_type==='authorization_code') {
    if(p.redirect_uri!==REDIRECT||!TOKEN.test(p.code||'')||!VERIFIER.test(p.code_verifier||'')) throw invalid();
    const row=await store.recordGet({namespace:'mcp_grant',key:GRANT_KEY}),v=row?.value?.pending;
    if(!v||v.client_id!==CLIENT||v.resource!==e.resource||v.redirect_uri!==REDIRECT||v.scope!==SCOPE||
       !Number.isFinite(v.expires)||v.expires<=now(deps)||!equal(v.code_digest,digest(p.code))||
       !equal(v.challenge,challenge(p.code_verifier))) throw invalid();
    // Versioned replacement consumes the code exactly once, even if refresh
    // or revocation is racing. A revoked row is retained as a tombstone.
    return makeGrant(store,deps,row);
  }
  if(p.grant_type==='refresh_token') {
    const row=await store.recordGet({namespace:'mcp_grant',key:GRANT_KEY}),v=row?.value;
    if((p.scope!==undefined&&p.scope!==SCOPE)||!TOKEN.test(p.refresh_token||'')||!v||v.client_id!==CLIENT||v.resource!==e.resource||v.scope!==SCOPE||!Number.isFinite(v.refresh_expires)||v.refresh_expires<=now(deps)||!equal(v.refresh_digest,digest(p.refresh_token))) throw invalid();
    return makeGrant(store,deps,row,true);
  }
  throw problem('Unsupported OAuth grant type.',400,'unsupported_grant_type');
}
async function authenticate(req,deps) {
  const m=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers?.authorization||'');
  if(!m) throw problem('Connect your PURE Studio account.',401,'invalid_token');
  const v=(await storage(deps).recordGet({namespace:'mcp_grant',key:GRANT_KEY}))?.value;
  if(!v||v.client_id!==CLIENT||v.resource!==endpoints(deps.env||process.env).resource||v.scope!==SCOPE||
     !Number.isFinite(v.access_expires)||v.access_expires<=now(deps)||!equal(v.access_digest,digest(m[1]))) throw problem('Connect your PURE Studio account.',401,'invalid_token');
}
function publicConnection(record) {
  const v=connections.publicRecord(record);
  // Deliberately omit all URL query strings, provider error bodies and secrets.
  const u=new URL(v.endpoint);u.search='';u.hash='';
  return {id:v.id,name:v.name,endpoint:u.href,auth_type:v.auth_type,state:v.state,tool_count:v.tool_count,
    allow_writes:v.allow_writes,confirm_writes:v.confirm_writes,cost_kind:v.cost_kind,
    provider_id:v.provider_id||null,authorization_pending:v.authorization_pending,
    requested_allow_writes:v.requested_allow_writes,oauth_client_configured:v.oauth_client_configured,
    last_successful_check_at:v.last_successful_check_at,version:v.version};
}
const str={type:'string'}, id={type:'string',format:'uuid'}, ver={type:'integer',minimum:1}, bool={type:'boolean'};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
function descriptor(name,description,inputSchema,readOnlyHint) {
  const auth=[{type:'oauth2',scopes:[SCOPE]}];
  return {name,title:name.replaceAll('_',' '),description,inputSchema,
    annotations:{readOnlyHint,destructiveHint:false,openWorldHint:true},securitySchemes:auth,_meta:{securitySchemes:auth}};
}
const TOOLS=[
  descriptor('studio_list_connections','List PURE Studio provider connections and whether they are enabled for Work. This is stored status, not a fresh provider probe.',schema({}),true),
  descriptor('studio_test_connection','Test a saved provider connection using Studio’s actual connector and record the result.',schema({id},['id']),false),
  descriptor('studio_list_connection_tools','Discover usable tool names and read/write classifications without invoking provider tools.',schema({id},['id']),true),
  descriptor('studio_create_connection','Create an OAuth or documented anonymous provider connection. For API keys or custom OAuth credentials, use the owner setup page. Does not fabricate authorization or duplicate an existing named connection.',schema({name:str,endpoint:str,auth_type:{type:'string',enum:['oauth','none']},cost_kind:{type:'string',enum:['free','paid','unknown']},allow_writes:bool},['name','endpoint','auth_type','cost_kind','allow_writes']),false),
  descriptor('studio_set_connection_access','Update a saved connection’s access and confirmation policy without exposing or replacing credentials. Provider consent may still be required.',schema({id,version:ver,allow_writes:bool,confirm_writes:bool},['id','version','allow_writes','confirm_writes']),false),
  descriptor('studio_provider_authorization_link','Obtain the owner-browser link for a saved OAuth connection. The owner opens it to start the provider’s normal consent flow; it is not an authorization bypass.',schema({id,version:ver},['id','version']),true),
  descriptor('studio_set_work_enabled','Enable or disable a connection in Work. Only successfully tested free connections may be newly enabled; preserves other selected connections and the existing cost policy.',schema({id,enabled:bool},['id','enabled']),false),
  descriptor('studio_audit_log','Read recent administrative MCP mutation audit entries. No provider credentials or request bodies are recorded.',schema({}),true)
];
async function getRow(store,id) {
  const row=await store.recordGet({namespace:'connection',key:uuid(id)});
  if(!row)throw problem('Connection not found.',404,'CONNECTION_NOT_FOUND');return row;
}
async function setWork(store,args) {
  exact(args,['id','enabled']);const key=uuid(args.id);
  if(typeof args.enabled!=='boolean')throw problem('Specify whether to enable the connection.');
  const row=await getRow(store,key);
  if(args.enabled&&(row.value.state!=='connected'||row.value.cost_kind!=='free'||!(row.value.tool_count>0)||!row.value.last_successful_check_at&&!row.value.checked_at))throw problem('Connect and test this provider, and verify free tool execution, before enabling Work.',409);
  const settings=await store.getSettings(),selected=new Set(Array.isArray(settings.value?.enabled_connection_ids)?settings.value.enabled_connection_ids:[]);
  if(args.enabled)selected.add(key);else selected.delete(key);
  const saved=await store.saveSettings({version:settings.version,value:{...settings.value,enabled_connection_ids:[...selected]}});
  return {id:key,enabled:(saved.value?.enabled_connection_ids||[]).includes(key),settings_version:saved.version};
}
async function runTool(name,args,deps) {
  const d=binding(deps),store=d.store,e=endpoints(deps.env||process.env);
  if(name==='studio_list_connections') {
    exact(args,[]);const [rows,s]=await Promise.all([store.recordList({namespace:'connection',limit:200}),store.getSettings()]);
    const enabled=new Set(s.value?.enabled_connection_ids||[]);
    return {connections:rows.map(row=>({...publicConnection(row),enabled_for_work:enabled.has(row.key)})),setup_url:e.site+'/admin-studio.html#connections',manage_access_url:e.manage};
  }
  if(name==='studio_test_connection') {
    exact(args,['id']);const r=await connections.test(uuid(args.id),d);return {id:r.id,state:r.state,tool_count:r.tool_count,version:r.version,last_successful_check_at:r.last_successful_check_at};
  }
  if(name==='studio_list_connection_tools') {
    exact(args,['id']);const r=await connections.toolList(uuid(args.id),d);
    return {tools:r.tools.map(t=>({name:t.name,read_only:t.read_only===true,requires_approval:t.requires_approval===true}))};
  }
  if(name==='studio_create_connection') {
    exact(args,['name','endpoint','auth_type','cost_kind','allow_writes']);
    if(typeof args.name!=='string'||!args.name.trim()||args.name.length>100||!['oauth','none'].includes(args.auth_type)||!['free','paid','unknown'].includes(args.cost_kind)||typeof args.allow_writes!=='boolean')throw problem('Invalid connection details.');
    const u=network.publicUrl(args.endpoint);
    // Credentials belong in the existing encrypted owner setup flow. No query
    // parameters are accepted here, including disguised API keys.
    if(u.search)throw problem('Use the owner setup page for credential-bearing or custom URLs.');
    const rows=await store.recordList({namespace:'connection',limit:200});
    if(rows.some(r=>r.value.name.toLowerCase()===args.name.trim().toLowerCase()||r.value.endpoint.replace(/\/$/,'')===u.href.replace(/\/$/,'')))throw problem('Connection already exists. Use the saved connection.',409,'CONNECTION_EXISTS');
    if(args.allow_writes)throw problem('Use the owner setup page to grant write access.',403);
    const r=await connections.save({...args,endpoint:u.href,confirm_writes:true},d);
    return {connection:publicConnection(await getRow(store,r.id)),setup_url:e.site+'/admin-studio.html#connections'};
  }
  if(name==='studio_set_connection_access') {
    exact(args,['id','version','allow_writes','confirm_writes']);
    const row=await getRow(store,args.id),v=row.value;
    if(row.version!==version(args.version)||typeof args.allow_writes!=='boolean'||typeof args.confirm_writes!=='boolean')throw problem('Refresh the connection and supply explicit access settings.',409);
    if((v.confirm_writes!==false&&!args.confirm_writes)||(!v.allow_writes&&args.allow_writes))
      throw problem('Use the owner setup page to broaden write access or remove confirmations.',403);
    const r=await connections.save({id:row.key,version:row.version,name:v.name,endpoint:v.endpoint,auth_type:v.auth_type,cost_kind:v.cost_kind,
      allow_writes:args.allow_writes,confirm_writes:args.confirm_writes,allowed_tools:v.allowed_tools??null},d);
    return {connection:publicConnection(await getRow(store,r.id))};
  }
  if(name==='studio_provider_authorization_link') {
    exact(args,['id','version']);const row=await getRow(store,args.id);
    if(row.version!==version(args.version)||row.value.auth_type!=='oauth')throw problem('Choose the current OAuth connection.',409);
    const url=new URL(e.provider);url.searchParams.set('id',row.key);url.searchParams.set('version',String(row.version));
    return {authorization_url:url.href,requires_owner_browser:true};
  }
  if(name==='studio_set_work_enabled')return setWork(store,args);
  if(name==='studio_audit_log') {
    exact(args,[]);return {events:(await store.recordList({namespace:'mcp_audit',limit:100})).map(r=>r.value)};
  }
  throw problem('Unknown MCP tool.',404);
}
async function auditTool(tool,args,deps) {
  if(tool.annotations.readOnlyHint)return runTool(tool.name,args,deps);
  const store=storage(deps);
  // Keep a bounded, owner-scoped audit journal. Fail closed before a write if
  // its intent cannot be recorded. Record only operation and a validated ID.
  const existing=await store.recordList({namespace:'mcp_audit',limit:200});
  for(const old of existing.slice(149))await store.recordDelete({namespace:'mcp_audit',key:old.key,version:old.version});
  const key=randomUUID(),v={operation:tool.name,connection_id:UUID.test(args.id||'')?args.id:null,at:new Date(now(deps)).toISOString(),outcome:'started'};
  const row=await store.recordPut({namespace:'mcp_audit',key,value:v});
  let result;
  try {result=await runTool(tool.name,args,deps);}
  catch(err) {
    await store.recordPut({namespace:'mcp_audit',key,version:row.version,value:{...v,outcome:'failed',code:err.studioSafe?err.code:'UNAVAILABLE'}});throw err;
  }
  await store.recordPut({namespace:'mcp_audit',key,version:row.version,value:{...v,outcome:'completed'}});
  return result;
}
function rpcResult(res,id,result){return res.status(200).json({jsonrpc:'2.0',id,result});}
function rpcError(res,id,code,message){return res.status(200).json({jsonrpc:'2.0',id,error:{code,message}});}
async function mcp(req,res,deps) {
  const origin=req.headers?.origin;
  if(origin&&origin!=='https://chatgpt.com')throw problem('Origin not permitted.',403);
  await authenticate(req,deps);
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).end();}
  const b=jsonBody(req);
  const requestId=typeof b.id==='string'||typeof b.id==='number'?b.id:null;
  if(b.jsonrpc!=='2.0'||typeof b.method!=='string')return rpcError(res,requestId,-32600,'Invalid request');
  if(requestId===null){if(b.method.startsWith('notifications/'))return res.status(202).end();return rpcError(res,null,-32600,'Request ID required');}
  if(b.method==='initialize')return rpcResult(res,requestId,{protocolVersion:PROTOCOLS.includes(b.params?.protocolVersion)?b.params.protocolVersion:PROTOCOLS.at(-1),capabilities:{tools:{listChanged:false}},serverInfo:{name:'PURE Studio Admin',version:'1.0.0'}});
  if(b.method==='ping')return rpcResult(res,requestId,{});
  if(b.method==='tools/list')return rpcResult(res,requestId,{tools:TOOLS});
  if(b.method==='tools/call') {
    const tool=TOOLS.find(t=>t.name===b.params?.name),args=b.params?.arguments??{};
    if(!tool||!object(args))return rpcError(res,requestId,-32602,'Unknown tool or invalid arguments');
    try {const v=await auditTool(tool,args,deps);return rpcResult(res,requestId,{content:[{type:'text',text:JSON.stringify(v)}],structuredContent:v});}
    catch(err){return rpcResult(res,requestId,{isError:true,content:[{type:'text',text:err.studioSafe?err.message:'Studio operation failed. Refresh before retrying.'}]});}
  }
  return rpcError(res,requestId,-32601,'Method not found');
}
function page(res,action,payload,title,copy,button) {
  const nonce=token(),data=JSON.stringify(payload).replace(/</g,'\\u003c');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader('Content-Type','text/html; charset=utf-8');
  return res.status(200).end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+brand.name+' Studio access</title><style>body{background:#000;color:#fff;font:16px system-ui;max-width:560px;margin:10vh auto;padding:24px;line-height:1.55}button,a{color:inherit}button{background:#fff;color:#000;padding:14px 22px;font:inherit;border:0;border-radius:6px}p{color:#c4c4c4}</style><h1>'+title+'</h1><p>'+copy+'</p><p><a href="/admin-studio.html" target="_blank" rel="noopener noreferrer">Sign in to '+brand.name+' Studio if needed</a></p><button id="approve">'+button+'</button><p id="status" role="status"></p><script nonce="'+nonce+'">const data='+data+';const status=document.getElementById("status"),button=document.getElementById("approve");button.onclick=async()=>{button.disabled=true;try{const auth=await fetch("/api/customer-config?admin_auth=session",{cache:"no-store",credentials:"same-origin"}).then(r=>r.json());if(!auth.authenticated||auth.role!=="ADMIN"||auth.impersonating||!auth.csrf_token)throw Error("Sign in to the actual ADMIN account in the other tab, then retry.");const r=await fetch(location.pathname,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-Pure-Admin-CSRF":auth.csrf_token},body:JSON.stringify(data)});const v=await r.json();if(!r.ok)throw Error(v.error||"Request failed.");if(v.redirect)location.assign(v.redirect);else status.textContent="Access revoked.";}catch(e){status.textContent=e.message;button.disabled=false;}};</script></html>');
}
async function handle(req,res,params,deps={}) {
  const env=deps.env||process.env,e=endpoints(env),action=params.get('studio_admin_mcp');
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Robots-Tag','noindex, nofollow');
  try {
    if(action==='resource_metadata'&&req.method==='GET')return res.status(200).json({resource:e.resource,authorization_servers:[e.issuer],scopes_supported:[SCOPE],bearer_methods_supported:['header']});
    if(action==='issuer_metadata'&&req.method==='GET')return res.status(200).json({issuer:e.issuer,authorization_endpoint:e.authorize,token_endpoint:e.token,scopes_supported:[SCOPE],response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],client_id_metadata_document_supported:true,authorization_response_iss_parameter_supported:true});
    if(action==='authorize') {
      if(req.method==='GET') {
        const args=validateAuthorization(Object.fromEntries(params),e);
        return page(res,action,args,'Authorize ChatGPT for '+brand.name+' Studio','Allow ChatGPT to administer Studio integrations and Work selection. It cannot read provider secrets, administer infrastructure, or skip provider consent. This grant can be revoked.','Authorize ChatGPT');
      }
      if(req.method==='POST') {
        await owner(req,deps);const args=validateAuthorization(jsonBody(req),e);
        await validateClient(deps);return res.status(200).json({redirect:await issueCode(args,deps)});
      }
    }
    if(action==='manage') {
      if(req.method==='GET')return page(res,action,{},'Revoke ChatGPT access','This invalidates the administrative MCP access and refresh token. Existing Studio provider connections are not affected.','Revoke access');
      if(req.method==='POST') {
        await owner(req,deps);exact(jsonBody(req),[]);const store=storage(deps),row=await store.recordGet({namespace:'mcp_grant',key:GRANT_KEY});
        // Keep the version monotonic so a stale exchange cannot revive a revoked grant.
        await store.recordPut({namespace:'mcp_grant',key:GRANT_KEY,version:row?.version??null,value:{revoked_at:now(deps)},expiresAt:null});
        return res.status(200).json({revoked:true});
      }
    }
    if(action==='provider') {
      if(req.method==='GET')return page(res,action,{id:uuid(params.get('id')),version:version(Number(params.get('version')))},'Authorize the provider','Continue to the saved provider’s own authorization and consent screen. Existing Studio authorization remains protected.','Continue to provider');
      if(req.method==='POST') {
        const actor=await owner(req,deps),args=exact(jsonBody(req),['id','version']);
        // Invoke the existing authenticated browser flow with the real session
        // and let it set its OAuth state cookie on this very browser response.
        const original=res.json.bind(res);res.json=v=>original(v?.authorization_url?{redirect:v.authorization_url}:v);
        // IncomingMessage.headers is inherited. Spreading req loses the
        // original content type and causes valid owner requests to fail with 415.
        const providerRequest={method:req.method,headers:req.headers,body:{id:uuid(args.id),version:version(args.version)}};
        return connections.handle(providerRequest,res,new URLSearchParams({studio:'connection_authorize'}),{...deps,actor});
      }
    }
    if(action==='token'&&req.method==='POST')return res.status(200).json(await exchange(formBody(req),deps));
    if(action==='mcp')return await mcp(req,res,deps);
    res.setHeader('Allow','GET, POST');return res.status(405).end();
  }catch(err) {
    if(action==='mcp'&&err.status===401)res.setHeader('WWW-Authenticate','Bearer resource_metadata="'+e.resourceMetadata+'", scope="'+SCOPE+'"');
    const status=Number.isInteger(err.status)&&err.status>=400&&err.status<600?err.status:503;
    const safe=err.studioSafe;
    if(action==='token')return res.status(status).json({error:safe&&/^[a-z_]+$/.test(err.code)?err.code:'invalid_request'});
    return res.status(status).json({error:safe?err.message:'Studio access unavailable.'});
  }
}
module.exports={handle,endpoints,validateAuthorization,issueCode,exchange,authenticate,setWork,TOOLS};
