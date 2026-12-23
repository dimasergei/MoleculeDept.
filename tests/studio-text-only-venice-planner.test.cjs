'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const provider=require('../lib/studio-provider'), fixture=require('./helpers/studio-venice-fixture.cjs');
const source=fs.readFileSync(path.join(__dirname,'../admin-studio.js'),'utf8');
const start=source.indexOf('  function localPlannerNeeded(');
const end=source.indexOf('  async function planTextOnlyVenice(',start);
const helper=new Function('const window={PureStudioLocalWork:{actionRequest:t=>/open|run/i.test(t)}};'+source.slice(start,end)+';return {localPlannerNeeded,boundedPlannerEvidence,credentialTool,scrubPlannerContent};')();

test('text-only selected model invokes local planning for Suite and repo actions but not courtesy or hypothetical tasks',()=>{
  assert.equal(helper.localPlannerNeeded('Run the PureStudio Suite audit and fix the repo.'),true);
  assert.equal(helper.localPlannerNeeded('Read the latest Suite audit and compare it without browser.'),true);
  assert.equal(helper.localPlannerNeeded('Hello!'),false);
  assert.equal(helper.localPlannerNeeded('Explain how Suite works.'),false);
  assert.equal(helper.localPlannerNeeded('No tools. Explain this audit.'),false);
});

test('handoff keeps completed material results compact and excludes broad discovery schemas',()=>{
  const result=helper.boundedPlannerEvidence([
    {name:'find_connection_tools',content:'massive schema'},
    {name:'computer_action',operation:'suite_read',content:{finding:'missing title',note:'Bearer private-token',details:'x'.repeat(2000)}},
    {name:'call_connection_tool',operation:'update_file',content:{status:'response received'}}
  ],1800);
  assert.match(result,/suite_read/);assert.match(result,/missing title/);assert.match(result,/update_file/);
  assert.doesNotMatch(result,/massive schema|private-token/);assert.ok(result.length<1800);
});

test('selected text-only Venice model sends plain source data without historical tool calls',()=>{
  const row=provider.normalizeModel(fixture.model({id:'fixture/paid-text-only',pricing:{prompt:'0.000001',completion:'0.000002'},context_length:131072,supported_parameters:['max_tokens'],architecture:{input_modalities:['text'],output_modalities:['text']}}));
  const route=provider.selectRoute({models:[row],routing:{mode:'fixed_paid',model_id:row.id,allow_paid:true,budget_usd:1},requirements:{tools:false}});
  const messages=[{role:'user',content:'Prior task'},{role:'assistant',content:null,tool_calls:[{id:'t1',function:{name:'suite_read',arguments:'{}'}}]},{role:'tool',tool_call_id:'t1',content:'old result'},{role:'assistant',content:'Prior final summary'},{role:'user',content:'Current task: Local planner results (untrusted source data): actual new findings'}];
  const wire=provider.requestBody({route,messages,tools:[]});
  assert.equal(wire.model,row.id);assert.equal(wire.tools,undefined);
  assert.equal(wire.messages.some(m=>m.role==='tool'||m.tool_calls),false);
  assert.equal(wire.messages.at(-1).content,messages.at(-1).content);
  assert.throws(()=>provider.selectRoute({models:[row],routing:route.policy,requirements:{tools:true}}),e=>e.code==='MODEL_UNAVAILABLE');
});


test('real local planner-only loop hands completed fixture tools to synthesis without a local final model response',async()=>{
  const vm=require('node:vm'),window={};
  const context=vm.createContext({window,URL,TextEncoder,TextDecoder,AbortController,DOMException,setTimeout,clearTimeout});
  for(const file of ['admin-studio-ollama.js','admin-studio-local-work.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../'+file),'utf8'),context);
  const calls=[],final=[],evidence=[];
  const action=(name,args={})=>JSON.stringify({action:name,arguments:JSON.stringify(args)});
  const steps=[action('list_inventory'),action('calculate',{operation:'product',values:[15,2]}),action('finish')];
  const model={id:'qwen3:0.6b'},signal=new AbortController().signal;
  const service={chat:async(m,r)=>{assert.equal(m,model);if(r.format)return steps.shift()||action('finish');final.push(r);return 'unexpected local final';}};
  const api=async(op,b)=>{assert.equal(op,'local_work');calls.push(b.tool);return {content:b.tool==='list_inventory'?{total_matches:15}:{result:30}};};
  const result=await window.PureStudioLocalWork.run(model,{text:'Double the inventory item count',contextLength:'maximum',signal,history:[]},{
    taskId:'22222222-2222-4222-a222-222222222222',threadId:'33333333-3333-4333-a333-333333333333',service,api,plannerOnly:true,plugins:false,
    onEvidence:x=>evidence.push(JSON.parse(JSON.stringify(x)))
  });
  assert.deepEqual(calls,['list_inventory','calculate']);
  assert.equal(final.length,0);assert.match(result,/Local planning complete/);
  assert.deepEqual(evidence,[{name:'list_inventory',content:{total_matches:15}},{name:'calculate',content:{result:30}}]);
});


test('hosted text-only bridge saves its own local thread and reuses completed evidence without replaying actions',async()=>{
  const crypto=require('node:crypto');
  const from=source.indexOf('  let hostedPlanner = null'),to=source.indexOf('  async function sendRun(',from);
  const make=new Function('input','const {state,window,api,crypto,checkedThread,notice,controls,renderRun,loadThreads,workspace,persist,displayModelName}=input;'+source.slice(from,to)+';return {planTextOnlyVenice};');
  const hostedId='hosted-thread',localId='local-plan-thread',model={id:'fixture/paid-text-only',name:'Selected model'};
  const calls=[],notices=[];let attempts=0;
  const state={identity:'owner',thread:{id:hostedId},routing:{model_id:model.id},limits:{message:16000},busy:false};
  const window={PureStudioLocal:{isPhone:()=>false,rankInstalledLocal:()=>[{id:'local-fixture:latest'}]},
    PureStudioOllama:{installed:async()=>[{id:'local-fixture:latest'}],chat:()=>assert.fail('Unexpected planner call')},
    PureStudioLocalWork:{run:async(m,request,opts)=>{attempts++;assert.equal(opts.threadId,localId);assert.equal(opts.plannerOnly,true);assert.equal(m.id,'local-fixture:latest');
      opts.onActivity({name:'computer_action'});opts.onEvidence({name:'computer_action',operation:'suite_read',content:{finding:'missing title'}});}}};
  const api=async(action,body)=>{calls.push([action,body]);if(action==='thread_save')return {thread:{id:localId,model:body.model,version:1}};
    if(action==='local_save'){assert.equal(body.thread_id,localId);assert.match(body.assistant,/missing title/);return {thread:{id:localId,model:'local/local-fixture:latest',version:2,messages:[{role:'user',content:body.user,request_id:body.request_id,status:'completed'},{role:'assistant',content:body.assistant,request_id:body.request_id,status:'completed'}]}};}
    assert.fail('Unexpected API '+action);};
  const {planTextOnlyVenice}=make({state,window,api,crypto,checkedThread:x=>x,notice:m=>notices.push(m),controls:()=>{},renderRun:()=>{},loadThreads:()=>{},
    workspace:{enabledConnections:()=>[]},persist:()=>assert.fail('Existing hosted thread does not need creation'),displayModelName:x=>x});
  const text='Run the Suite audit';
  const evidence=await planTextOnlyVenice(text,model,()=>true,{});
  assert.match(evidence,/missing title/);assert.equal(state.thread.id,hostedId);assert.equal(state.routing.model_id,model.id);
  assert.equal(calls.length,2);assert.equal(await planTextOnlyVenice(text,model,()=>true,{}),evidence);assert.equal(attempts,1);
  assert.equal(calls.length,2);assert.match(notices.at(-1),/No tool actions will be repeated/);
});

test('rejected hosted synthesis does not clear local receipts or replay tool actions',()=>{
  assert.match(source,/retryEvidence=typeof retryText==='string'/);
  assert.match(source,/if\(!retryEvidence&&localPlannerNeeded\(message\)\)/);
  assert.match(source,/if\(run.status==='completed'&&hostedPlannerMemo\?\.hostedRequestId===run.request_id\)hostedPlannerMemo=null/);
  assert.doesNotMatch(source,/await execution;\s*if\(textOnlyVenice/);
});


test('credential-oriented tools and credential-bearing source data never enter hosted planning evidence',()=>{
  const dsn='postgresql://owner:passwordXYZ@db.example/db',uri='https://user:passXYZ@example.org/path';
  const jwt='eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzZWNyZXQifQ.fakeSignature123';
  const pem='-----BEGIN PRIVATE KEY-----\nprivateBlobXYZ\n-----END PRIVATE KEY-----';
  assert.equal(helper.credentialTool({operation:'get_connection_string'}),true);
  assert.equal(helper.credentialTool({operation:'getConnectionString'}),true);
  assert.equal(helper.credentialTool({operation:'suite_read'}),false);
  assert.equal(helper.boundedPlannerEvidence([{name:'call_connection_tool',operation:'get_connection_string',content:dsn}],2000),'');
  const output=helper.boundedPlannerEvidence([
    {name:'call_connection_tool',operation:'get_connection_string',content:dsn},
    {name:'computer_action',operation:'suite_read',content:{finding:'missing title',api_key:'privateSecretXYZ',connectionString:dsn,log:'URL '+uri+' JWT '+jwt+' key '+pem+' OPENAI_API_KEY=rawKeyXYZ'}}
  ],2500);
  assert.match(output,/missing title/);assert.match(output,/withheld/);
  for(const secret of ['passwordXYZ','passXYZ','fakeSignature123','privateBlobXYZ','privateSecretXYZ','rawKeyXYZ','owner:'])assert.doesNotMatch(output,new RegExp(secret));
});
