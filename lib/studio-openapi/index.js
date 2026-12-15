'use strict';

const {randomUUID}=require('node:crypto');
const vault=require('../studio-crypto');
const network=require('../studio-network');
const schema=require('./schema');
const actions=['openapi_discover','openapi_authorize','openapi_test','openapi_enable'];
const week=604800000;
const limit=1024*1024;
const approved=(ok,msg='Review the selected read operation and confirm the service is free to use.')=>{
  if(!ok)throw network.problem('OPENAPI_REVIEW_REQUIRED',msg);
};
function freshness(value,now=Date.now()) {
  const t=Date.parse(value.last_successful_check_at);
  return Boolean(value.openapi&&['tested','connected'].includes(value.state)&&Number.isFinite(t)&&t<=now&&t>now-week);
}
function active(value){
  return value.state==='connected'&&value.cost_kind==='free'&&value.allow_writes===false&&freshness(value);
}
function publicStatus(value) {
  const spec=value.openapi;
  const enabled=active(value),fresh=freshness(value);
  return {transport:'openapi',state:enabled?'connected':value.state==='error'?'error':fresh?'tested':'authorized',
    tool_count:enabled?1:0,openapi:{format:spec.format,version:spec.version,sha256:spec.sha256,path:spec.path,
      name:spec.name,parameters:spec.parameters,output:spec.output,auth:spec.auth,
      authorized_at:spec.authorized_at,enabled,tested:fresh,
      expires_at:value.last_successful_check_at?new Date(Date.parse(value.last_successful_check_at)+week).toISOString():null}};
}
const issue=(code='OPENAPI_RESPONSE_INVALID')=>network.problem(code,'The service did not return the reviewed JSON fields. Check the account, schema and sample values.',502);
async function request(url,options,deps) {
  try{
    const response=await (deps.openApiRequest||network.request)(url,{
      method:'GET',accept:'application/json',timeoutMs:12000,signal:deps.signal,...options
    },deps);
    if(response.status===401||response.status===403)throw network.problem('CONNECTION_AUTH_REQUIRED','Reauthorize this OpenAPI service with the correct account.',409);
    if(response.status!==200||response.partial||!/^application\/(?:[a-z0-9_.+-]+\+)?json(?:;|$)/i.test(response.headers['content-type'])||
      response.body.length>options.maxBytes||response.url&&response.url!==url)throw issue();
    return new TextDecoder('utf-8',{fatal:true}).decode(response.body);
  }catch(error){
    if(error.studioSafe&&['STOPPED','CONNECTION_AUTH_REQUIRED','PRIVATE_ADDRESS','RESPONSE_TOO_LARGE','CONNECTION_TIMEOUT'].includes(error.code))throw error;
    throw issue();
  }
}
async function document(url,deps){
  return request(url,{maxBytes:limit,headers:{Accept:'application/json, application/vnd.oai.openapi+json'}},deps);
}
function envelope(deps){
  return deps.actor.owner_hash+':openapi-discovery:v1';
}
async function discover(body,deps) {
  const base=schema.endpoint(body.base);
  const url=body.source_url?schema.endpoint(body.source_url):null;
  approved(!url||new URL(url).origin===new URL(base).origin&&body.public_read===true,
    'Confirm a public JSON documentation URL on the same HTTPS origin.');
  approved(url?body.document===undefined:typeof body.document==='string'&&Buffer.byteLength(body.document)<=limit,
    'Choose a single OpenAPI JSON document up to 1 MiB.');
  const source=url?await document(url,deps):body.document;
  const {format,version,sha256,operations,omitted}=schema.discover(source,base);
  const expires=Date.now()+600000;
  const proposals=operations.map(spec=>{
    const proposal={id:randomUUID(),base,url,spec:{format,version,sha256,...spec},expires};
    return {...spec,proof:vault.seal(proposal,envelope(deps),deps.env)};
  });
  return {base,format,version,sha256,expires_at:new Date(expires).toISOString(),omitted,operations:proposals};
}
function authorize(body,deps,services) {
  let proposal;
  try{proposal=vault.open(body.proof,envelope(deps),deps.env);}catch{ /* Re-discover below. */ }
  approved(proposal?.expires>Date.now()&&proposal.base===body.base&&proposal.spec.name===body.operation,
    'Discover the specification again and select the exact service and operation.');
  const {id,base,spec,url}=proposal;
  const token=body.credential;
  approved(body.free_read===true&&body.authorize===true&&body.auth===spec.auth&&
    schema.plain(body.name)&&body.name.trim()&&body.name.length<=90);
  if(spec.auth==='none')approved(!token,'This operation uses public access.');
  else approved(typeof token==='string'&&/^[\x21-\x7e]{8,4096}$/.test(token)&&
    ![body.name,base,JSON.stringify(spec)].some(item=>item.includes(token)),'Enter a separate credential for this exact host.');
  const selected=body.output_fields;
  approved(Array.isArray(selected)&&selected.length>=1&&selected.length<=16&&new Set(selected).size===selected.length&&
    selected.every(name=>spec.output.fields.some(f=>f.name===name)),'Choose 1 to 16 returned fields.');
  const output={...spec.output,fields:spec.output.fields.filter(f=>selected.includes(f.name))};
  const openapi={...spec,source_url:url,output,authorized_at:new Date().toISOString()};
  const value={name:body.name.trim(),endpoint:base,openapi,authorization_id:randomUUID(),auth_type:spec.auth,
    state:'authorized',tool_count:0,cost_kind:'free',allow_writes:false,confirm_writes:true,allowed_tools:[spec.name],
    secret:token?vault.seal({access_token:token},services.context(id,deps),deps.env):null};
  return services.storage(deps).recordPut({namespace:'connection',key:id,version:null,value});
}
function project(raw,spec,token){
  let parsed;
  try{parsed=JSON.parse(raw);}catch{throw issue();}
  const list=spec.output.list?parsed:[parsed];
  if(!Array.isArray(list)||list.length>1000)throw issue();
  const blocked=token?[token,encodeURIComponent(token),Buffer.from(token).toString('base64'),Buffer.from(token).toString('base64url')]:[];
  const items=list.slice(0,40).map(row=>{
    if(!schema.object(row))throw issue();
    return Object.fromEntries(spec.output.fields.map(({name,type})=>{
      const value=row[name];
      if(!Object.hasOwn(row,name)||!schema.scalar(value,type)||typeof value==='string'&&
        (value.length>2048||blocked.some(v=>value.includes(v))))throw issue();
      return [name,value];
    }));
  });
  if(Buffer.byteLength(JSON.stringify(items))>24000)throw issue();
  return {data:spec.output.list?items:items[0],truncated:list.length>items.length};
}
async function read(config,args,deps) {
  const {openapi:spec,access_token:token}=config;
  const url=schema.address(config.endpoint,spec,args);
  const headers={};
  if(spec.auth!=='none') {
    if(!token||url.includes(token))throw network.problem('CONNECTION_AUTH_REQUIRED','Review this credential and the request values.',409);
    if(spec.auth==='bearer')headers.Authorization='Bearer '+token;
    else if(spec.auth==='x-api-key')headers['X-API-Key']=token;
    else throw issue();
  }
  const raw=await request(url,{headers,maxBytes:512*1024},deps);
  return project(raw,spec,token);
}
function listTools(config) {
  return {tools:[schema.tool(config.openapi)]};
}
async function callTool(config,name,args,deps) {
  if(name!==config.openapi.name)throw issue();
  const result=await read(config,args,deps);
  return {isError:false,untrusted:true,source:'OpenAPI',...result};
}
async function handle(action,body,deps,services){
  const {fields,storage,get,configFrom,context,publicRecord}=services;
  if(action==='openapi_discover'){
    fields(body,['base','source_url','document','public_read']);
    return discover(body,deps);
  }
  if(action==='openapi_authorize'){
    fields(body,['base','name','proof','operation','output_fields','free_read','authorize','auth','credential']);
    return {connection:publicRecord(await authorize(body,deps,services))};
  }
  const testing=action==='openapi_test';
  fields(body,testing?['id','version','args','approve_read']:['id','version','enabled']);
  const record=await get(body.id,deps),v=record.value;
  if(!v.openapi||record.version!==body.version)throw network.problem('CONFLICT','Refresh the imported operation before continuing.',409);
  const update=async value=>publicRecord(await storage(deps).recordPut({namespace:'connection',key:record.key,version:record.version,value}));
  if(!testing){
    approved(typeof body.enabled==='boolean'&&(!body.enabled||freshness(v)),
      'Test this operation successfully before enabling it.');
    const state=body.enabled?'connected':freshness(v)?'tested':'authorized';
    return {connection:await update({...v,state,tool_count:body.enabled?1:0})};
  }
  approved(body.approve_read===true,'Confirm the sample GET request.');
  schema.address(v.endpoint,v.openapi,body.args);
  const secret=v.secret?vault.open(v.secret,context(record.key,deps),deps.env):{};
  const config=configFrom(record,secret);
  let error=null;
  try{
    if(v.openapi.source_url){
      const source=await document(v.openapi.source_url,deps);
      if(vault.digest(source)!==v.openapi.sha256)throw network.problem('OPENAPI_CHANGED','The source specification changed. Review a new import before use.',409);
    }
    const result=await read(config,body.args,deps);
    if(v.openapi.output.list&&!result.data.length)throw issue();
  }catch(caught){
    error=caught.studioSafe?caught.message:issue().message;
  }
  const checked_at=new Date().toISOString();
  // Test samples, response values and backend errors are never persisted.
  const connection=await update({...v,checked_at,error,state:error?'error':'tested',tool_count:0,
    last_successful_check_at:error?v.last_successful_check_at||null:checked_at});
  return {connection};
}
module.exports={actions,limit,handle,active,publicStatus,callTool,listTools,address:schema.address};
