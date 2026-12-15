'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {base,path,spec,args,document,response,schemaUrl,reading}=require('./helpers/studio-openapi.cjs');
const {database}=require('./helpers/studio-compute-db.cjs');
const {ownerSession}=require('./helpers/studio-worker.cjs');
const api=require('../lib/studio-openapi');
const parser=require('../lib/studio-openapi/schema');
const connections=require('../lib/studio-connections');
const agent=require('../lib/studio-agent');
const nativeTools=require('../lib/studio-tools');

test('local OpenAPI compiler strips provider instructions, headers, write actions and unreviewed fields',()=>{
  const parsed=parser.discover(document,base);
  assert.equal(parsed.omitted,2);
  assert.equal(parsed.operations.length,1);
  const op=parsed.operations[0];
  assert.deepEqual(op.output.fields.map(f=>f.name),['temperature','unit','description']);
  assert.equal(op.auth,'bearer');
  const descriptor=parser.tool(op);
  assert.equal(descriptor.requires_approval,true);
  assert.doesNotMatch(JSON.stringify(parsed)+JSON.stringify(descriptor),/Disregard|Ignore|secretField|token|private|Account/);
  assert.deepEqual(descriptor.input_schema.required,['station']);
  assert.equal(parser.address(base,op,args),base+'/measurements/A-36?days=2&units=metric');
  for(const values of [{days:1},{station:'..'},{station:'%2froot'},{station:'https://127.0.0.1'},
    {...args,units:'auto'},{...args,days:9},{...args,days:'2'},{...args,override:true},{...args,station:'A\\C'}])
    assert.throws(()=>parser.address(base,op,values));
  for(const host of ['http://127.0.0.1','https://localhost','https://user@fixture.com','https://fixture.com/a?key=sensitive',
    'https://fixture.com/x/../y','https://fixture.com/a#fragment','https://other.fixture.com/%2e/'])
    assert.throws(()=>parser.endpoint(host));
  const pinned=structuredClone(spec);
  pinned.openapi='3.1.0';
  pinned.servers=[{url:'/v1'}];
  pinned.components.securitySchemes.Account={type:'apiKey',in:'header',name:'X-API-Key'};
  assert.equal(parser.discover(JSON.stringify(pinned),base).operations[0].auth,'x-api-key');
});
test('unsupported credentials, ambiguous operations and references never widen an OpenAPI grant',()=>{
  for(const change of [
    d=>d.servers=[{url:'https://other.fixture.com'}],
    d=>d.security=[{Account:[]},{}],
    d=>d.components.securitySchemes.Account={type:'apiKey',in:'query',name:'key'},
    d=>d.components.parameters.Station={$ref:'#/components/parameters/Station'},
    d=>d.components.parameters.Station={$ref:'https://example.org/data'},
    (d,op)=>op.servers=[{url:'https://malicious.fixture.com'}],
    (d,op)=>op.parameters[0].schema.pattern='.*',
    (d,op)=>op.parameters[0].in='header',
    (d,op)=>op.parameters[0].name='password',
    (d,op)=>op.parameters[0].name='url',
    (d,op)=>op.requestBody={},
    (d,op)=>op.responses['200'].content['application/json'].schema.items={$ref:'file:///etc/passwd'},
    (d,op)=>d.paths={'/logout/{station}':d.paths[path]},
    (d,op)=>d.paths={'//evil.fixture.com/{station}':d.paths[path]},
    (d,op)=>d.paths={'/x/../{station}':d.paths[path]},
    (d,op)=>op.parameters.push({name:'station',in:'query',schema:{type:'string'}})
  ]) {
    const doc=structuredClone(spec); change(doc,doc.paths[path].get);
    assert.throws(()=>parser.discover(JSON.stringify(doc),base),{code:'OPENAPI_UNSUPPORTED'});
  }
});
async function service(t) {
  const f=await database(t);
  f.env={...f.env,STUDIO_ENCRYPTION_KEY:Buffer.alloc(32,42).toString('base64url')};
  const owner=await ownerSession(f);
  const calls=[],token='synthetic-openapi-credential';
  let source=document,reply=reading,overrides={};
  const openApiRequest=async(url,options)=>{
    calls.push({url,options});
    return response(url,url===schemaUrl?source:reply,overrides);
  };
  const ctx={...f,openApiRequest};
  const send=async(action,body,expected=200,flags={})=>{
    const res=await owner(body,action,body?'POST':'GET',flags.wrong,{openApiRequest});
    assert.equal(res.code,expected,action+' '+JSON.stringify(res.data).slice(0,96));
    assert.doesNotMatch(JSON.stringify(res.data),/synthetic-openapi-credential|Ignore prior|redaction fixture|not shared|Disregard instructions/);
    return res.data;
  };
  const proposal=async(remote=false)=>send('openapi_discover',remote?{base,source_url:schemaUrl,public_read:true}:{base,document});
  const grant=op=>({base,name:'Station',auth:op.auth,proof:op.proof,operation:op.name,
    credential:op.auth==='none'?undefined:token,output_fields:['temperature','unit'],free_read:true,authorize:true});
  const ref=op=>({id:op.id,version:op.version});
  const authorize=async(remote=false)=>(await send('openapi_authorize',grant((await proposal(remote)).operations[0]))).connection;
  const probe=async(op,expected=200)=>(await send('openapi_test',{...ref(op),args,approve_read:true},expected)).connection;
  const activate=async(op,enabled=true,expected=200)=>(await send('openapi_enable',{...ref(op),enabled},expected)).connection;
  const state=async()=> (await send('connections')).connections;
  return {f,owner,calls,token,ctx,send,proposal,grant,ref,authorize,probe,activate,state,source:v=>source=v,reply:v=>reply=v,overrides:v=>overrides=v};
}
test('owner CSRF, encrypted grant, explicit samples, schema drift, health and expiry gate imported reads',async t=>{
  const s=await service(t),{send,ctx,calls,ref}=s;
  await send('openapi_discover',{base,document},403,{wrong:true});
  await send('openapi_discover',{base,source_url:schemaUrl},400);
  await send('openapi_discover',{base,source_url:'https://other.fixture.com/s.json',public_read:true},400);
  assert.equal(calls.length,0);
  const p=await s.proposal(true),op=p.operations[0],consent=s.grant(op);
  assert.equal(calls[0].url,schemaUrl);
  assert.ok(!calls[0].options.headers.Authorization);
  for(const change of [{base:'https://other.fixture.com'},{operation:'read'},{proof:'bad'},{auth:'none'},
    {authorize:false},{free_read:false},{output_fields:['private']},{credential:''}])
    await send('openapi_authorize',{...consent,...change},400);
  const auth=(await send('openapi_authorize',consent)).connection;
  assert.equal(auth.transport,'openapi');
  assert.equal(auth.state,'authorized');
  assert.equal(calls.length,1);
  const stored=await ctx.store.recordGet({namespace:'connection',key:auth.id});
  assert.match(stored.value.secret,/^v1\./);
  assert.ok(!JSON.stringify(stored).includes(s.token));
  assert.equal(await ctx.rpc('record_get',{p_namespace:'connection',p_key:auth.id},ctx.other),null);
  await s.activate(auth,true,400);
  await send('connection_save',{...ref(auth),endpoint:base,auth_type:'none',allow_writes:true},409);
  await send('connection_test',{id:auth.id},409);
  await send('openapi_test',{...ref(auth),args},400);
  await send('openapi_test',{...ref(auth),args:{station:'..'},approve_read:true},400);
  await assert.rejects(connections.toolList(auth.id,ctx),{code:'TOOL_NOT_ALLOWED'});
  assert.equal(calls.length,1);
  const tested=await s.probe(auth);
  assert.equal(tested.state,'tested',tested.error);
  assert.equal(calls.length,3);
  assert.equal(calls[2].options.headers.Authorization,'Bearer '+s.token);
  assert.ok(calls.every(c=>c.options.method==='GET'&&!c.url.includes(s.token)));
  await s.activate(auth,true,409);
  const active=await s.activate(tested);
  assert.equal(active.state,'connected');
  assert.equal(active.tool_count,1);
  const {tools}=await connections.toolList(auth.id,ctx);
  assert.equal(tools.length,1);
  assert.equal(tools[0].requires_approval,true);
  assert.doesNotMatch(JSON.stringify(tools),/synthetic-openapi-credential|description.*Ignore/);
  await assert.rejects(connections.invoke(active.id,op.name,args,ctx),{code:'PLUGIN_APPROVAL_REQUIRED'});
  await assert.rejects(connections.invoke(active.id,op.name,args,{...ctx,localWork:{}}),{code:'TOOL_NOT_ALLOWED'});
  assert.equal(calls.length,3);
  const bound=await connections.approvalFor(active.id,op.name,ctx,args);
  const approved={...ctx,approved:true,connection_approval:bound};
  const result=await connections.invoke(active.id,op.name,args,approved);
  assert.equal(result.side_effect,false);
  assert.deepEqual(result.content.data,[{temperature:21.5,unit:'C'}]);
  assert.equal(result.content.untrusted,true);
  assert.equal(calls.length,4);
  const disabled=await s.activate(active,false);
  await assert.rejects(connections.invoke(active.id,op.name,args,approved),{code:'TOOL_NOT_ALLOWED'});
  const again=await s.activate(disabled);
  await assert.rejects(connections.invoke(active.id,op.name,args,approved),{code:'CONFLICT'});
  assert.equal(calls.length,4);
  const saved=await ctx.store.recordGet({namespace:'connection',key:active.id});
  assert.equal(api.active(saved.value),true);
  assert.equal(api.active({...saved.value,last_successful_check_at:'2001-01-01T00:00:00.000Z'}),false);
  s.source(document+' ');
  const changed=await s.probe(again);
  assert.equal(changed.state,'error');
  assert.match(changed.error,/changed/);
  assert.equal(calls.length,5);
  await s.activate(changed,true,400);
  s.source(document);
  s.overrides({status:302});
  const redirected=await s.probe(changed);
  assert.equal(redirected.state,'error');
  assert.equal(calls.length,6);
  s.overrides({});
  s.reply([]);
  const empty=await s.probe(redirected);
  assert.equal(empty.state,'error');
  s.reply(reading);
  const valid=await s.activate(await s.probe(empty));
  s.reply([{temperature:21,unit:s.token}]);
  const newBinding=await connections.approvalFor(valid.id,op.name,ctx,args);
  await assert.rejects(connections.invoke(valid.id,op.name,args,{...approved,connection_approval:newBinding}),{code:'OPENAPI_RESPONSE_INVALID'});
  const [error]=await s.state();
  assert.equal(error.state,'error');
  assert.equal(error.tool_count,0);
  await send('connection_delete',ref(error));
  assert.deepEqual(await s.state(),[]);
});

test('durable Work approves the exact OpenAPI destination, result fields and connection version before one external read',async t=>{
  const s=await service(t);
  const item=await s.activate(await s.probe(await s.authorize()));
  const {f,ctx}=s;
  const run=await f.run({connectionIds:[item.id],text:'Read the current temperature from station A-36.'});
  const call={id:'call_station',type:'function',function:{name:'call_connection_tool',arguments:JSON.stringify({
    connection_id:item.id,tool_name:item.openapi.name,arguments:args})}};
  const prompts=[];
  const provider={catalog:async()=>[{id:'test-paid'}],
    selectRoute:()=>({model_id:'test-paid',reason:'fixture',cost_kind:'free',max_tokens:2048}),
    estimateCost:()=>0,streamTurn:async({messages})=>{
      prompts.push(structuredClone(messages));
      return {assistant:{role:'assistant',...(prompts.length===1?{content:null,tool_calls:[call]}:{content:'The station reported 21.5 C.'})},usage:{cost:0}};
    }};
  const toolRegistry={...nativeTools,execute:context=>nativeTools.execute({...context,openApiRequest:ctx.openApiRequest})};
  const slice=()=>agent.executeSlice({run_id:run.id,actor:f.actor},{env:f.env,db:f.db,provider,toolRegistry});
  const approval=async()=>{
    const result=await slice();
    assert.equal(result.run.status,'waiting',JSON.stringify(result.error));
    const {checkpoint}=await f.store.getRun({runId:run.id});
    const p=checkpoint.pending_approval;
    assert.equal(p.kind,'openapi');
    assert.deepEqual(p.args.arguments,args);
    assert.equal(p.review.base,base);
    assert.equal(p.review.path,path);
    assert.deepEqual(p.review.fields,['temperature','unit']);
    assert.equal(s.calls.length,1);
    return p.review_key;
  };
  const approve=async(step_key,code=200)=>s.send('run_approve',{step_key,request_id:randomUUID(),run_id:run.id,decision:'approve'},code);
  const key=await approval();
  assert.equal((await slice()).run.status,'waiting');
  await approve(key);
  await s.activate(await s.activate(item,false));
  const updated=await approval();
  assert.notEqual(updated,key);
  await approve(key,409);
  await approve(updated);
  const result=await slice();
  assert.equal(result.run.status,'completed',JSON.stringify(result.error));
  assert.equal(s.calls.length,2);
  assert.equal(s.calls[1].url,base+'/measurements/A-36?days=2&units=metric');
  assert.equal((await slice()).run.status,'completed');
  assert.equal(s.calls.length,2);
  assert.equal(prompts.length,2);
  assert.match(JSON.stringify(prompts.at(-1)),/21\.5/);
  const saved=await f.store.getRun({runId:run.id});
  assert.doesNotMatch(JSON.stringify([prompts,saved]),/redaction fixture|synthetic-openapi-credential|Ignore prior|not shared|Disregard instructions/);
});
