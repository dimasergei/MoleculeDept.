'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const taskId = '10000000-0000-4000-8000-000000000001';
const threadId = '20000000-0000-4000-8000-000000000002';
const device = '30000000-0000-4000-8000-000000000003';
const connection = '40000000-0000-4000-8000-000000000004';
const chrome = {id:device,state:'online',platform:'Chrome MV3',transport:'chrome_extension',allowed_operations:['browser_open']};
const action = (action,args={}) => JSON.stringify({action,arguments:JSON.stringify(args)});
function studio({steps=[], api, now=Date, timers={}}={}) {
  const window = {}, calls = [], prompts = [], activity = [];
  const context = vm.createContext({window, TextEncoder, TextDecoder, URL, AbortController, Date:now, setTimeout, clearTimeout, ...timers});
  for (const file of ['admin-studio-plugins.js','admin-studio-local-work.js']) {
    vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),context);
  }
  const service = window.PureStudioOllama = {
    async chat(_,request) {
      prompts.push(request);
      return request.format ? steps.shift() || action('finish') : '391';
    }
  };
  const work = window.PureStudioLocalWork;
  return {work,calls,prompts,activity,run:(text,opts={})=>work.run({id:'local'},{
    text, contextLength:4096, signal:new AbortController().signal
  },{
    service, taskId, threadId, onActivity:event=>activity.push(event),
    api:async(op,body)=>{ assert.equal(op,'local_work'); calls.push(body); return api(body); }, ...opts
  })};
}

test('an explicit no-tools question receives a single, ordinary local completion',async()=>{
  const f = studio(), request = 'Calculate 17 times 23. Reply with the number only, no tools.';
  assert.equal(f.work.skipsRecall(request),true);
  assert.equal(await f.run(request),'391');
  assert.equal(f.prompts.length,1);
  assert.equal(f.prompts[0].format,undefined);
  assert.equal(f.calls.length,0);
  assert.match(await f.run('Open a Chrome tab without using any tools.'),/No tools used/);
  assert.equal(f.calls.length,0);
});

test('calculator aliases obey the actual server schema and duplicate effects are suppressed',async()=>{
  const f = studio({steps:[
    action('calculate',{operation:'multiply',values:[17,23]}),
    action('calculate',{operation:'product',values:[17,23]})
  ],api:body=>{assert.equal(body.args.operation,'product');return {content:{result:391}};}});
  await f.run('Calculate 17 times 23.');
  assert.match(f.prompts[0].system,/sum\/product/);
  assert.equal(f.calls.length,1);
});

test('visible Chrome reports only a verified title, with no planner and no raw device data in activity',async()=>{
  for (const url of ['https://example.com/','https://www.example.org/legal/index.html']) {
    const f=studio({api:body=>{
      if(body.tool==='list_computers')return {content:[chrome,{id:connection,state:'online',platform:'darwin arm64',name:'private machine'}]};
      assert.equal(body.args.args.url,url);
      assert.equal(body.visible,true);
      return {receipt:{task_id:taskId,thread_id:threadId,device_id:device,step:2,tool:'computer_action',operation:'browser_open',completed_at:new Date().toISOString()},
        content:{title:'Example Domain',transport:'chrome_extension',active:true,visible:true,focused:true,verified:true,opened:true,url}};
    }});
    const prompt='Open '+url+' in a new visible Chrome tab on my paired Mac. Report its page title only.';
    assert.ok(f.work.skipsRecall(prompt));
    assert.equal(await f.run(prompt),'Example Domain');
    assert.equal(f.prompts.length,0);
    assert.equal(f.calls.length,2);
    assert.ok(f.activity.some(row=>row.state==='completed' && row.chromeOnline && row.macOnline && row.totalDevices===2));
    assert.ok(f.activity.some(row=>row.app==='chrome' && row.operation==='browser_open'));
    assert.doesNotMatch(JSON.stringify(f.activity),/private machine|example|https|30000000/);
  }
});

test('temporary Work cannot launch Chrome and missing receipts cannot supply a title',async()=>{
  const f=studio({api:body=>body.tool==='list_computers'?{content:[chrome]}:{content:{title:'Unverified private title'}}});
  assert.match(await f.run('Open example.org in Chrome',{temporary:true,threadId:null}),/saved conversation/);
  assert.equal(f.calls.length,0);
  const answer=await f.run('Open example.org in a visible Chrome tab and report the title only.');
  assert.match(answer,/did not confirm/);
  assert.doesNotMatch(answer,/Unverified/);
});

test('a named service stays discoverable with 4K context and uses a verified endpoint identity for activity',async()=>{
  const rows=Array.from({length:30},(_,i)=>({name:'Test account '+i,id:'50000000-0000-4000-8000-'+String(i).padStart(12,'0'),state:'connected',cost_kind:'free'}));
  rows.push({id:connection,name:'Work account',state:'connected',cost_kind:'free',plugin_id:'gmail'});
  const f=studio({steps:[
    action('call_connection_tool',{tool_name:'read',arguments:{query:'private phrase'}})
  ],api:body=>({content:body.tool==='list_connections'?rows:body.tool==='find_connection_tools'?{tools:[{name:'read',read_only:true}]}:{text:'private content'}})});
  await f.run('What is in my Gmail inbox?',{plugins:true});
  assert.deepEqual(f.calls.map(b=>b.tool),['list_connections','find_connection_tools','call_connection_tool']);
  assert.equal(f.calls[1].args.connection_id,connection);
  assert.equal(f.calls[2].args.connection_id,connection);
  assert.match(f.prompts[0].system,/Permitted reads/);
  assert.doesNotMatch(f.prompts[0].system,/Test account|40000000-/);
  assert.doesNotMatch(f.prompts[0].system,/browser_action/);
  assert.equal(f.activity.at(-1).app,'gmail');
  assert.doesNotMatch(JSON.stringify(f.activity),/private|account|40000000/);
});

test('named plugin reads do not guess accounts or invoke writes on a planner mistake',async()=>{
  for (const mode of ['multiple','write','wrongAccount','missing']) {
    const entry={id:connection,name:'Account 1',state:'connected',cost_kind:'free',plugin_id:'github'};
    const f=studio({steps:[action('call_connection_tool',{connection_id:mode==='wrongAccount'?device:connection,
      tool_name:mode==='write'?'delete':'read',arguments:{}})],api:body=>{
      if(body.tool==='list_connections')return {content:mode==='missing'?[]:mode==='multiple'?[entry,{...entry,name:'Account 2',id:device}]:[entry]};
      assert.equal(body.tool,'find_connection_tools');
      return {content:{tools:[{name:'read',read_only:true},{name:'delete',read_only:false}]}};
    }});
    await f.run('Use the GitHub plugin to read the latest issue.',{plugins:true});
    assert.equal(f.calls.some(b=>b.tool==='call_connection_tool'),false);
  }
});

test('GitHub commit subject comes from an exact discovered read and matching revision',async()=>{
  const sha='fc'.repeat(20);
  const f=studio({api:body=>{
    if(body.tool==='list_connections') return {content:[{id:connection,name:'Work',state:'connected',cost_kind:'free',plugin_id:'github'}]};
    if(body.tool==='find_connection_tools') {
      assert.equal(body.args.query,'get_commit');
      return {content:{tools:[{name:'get_commit',read_only:true,input_schema:{properties:{detail:{enum:['none','stats']}}}}]}};
    }
    assert.equal(body.tool,'call_connection_tool');
    assert.equal(body.args.connection_id,connection);
    assert.equal(body.args.tool_name,'get_commit');
    assert.deepEqual({...body.args.arguments},{owner:'org',repo:'project',sha,detail:'none'});
    return {content:{content:[{text:JSON.stringify({sha,commit:{message:'Example subject\n\nBody'}})}]}};
  }});
  assert.equal(await f.run('Use the enabled GitHub plugin to read commit '+sha+' in org/project. Return just the commit subject. Read only.',{plugins:true}),'Example subject');
  assert.equal(f.prompts.length,0);
  assert.equal(f.calls.length,3);
});

test('a pending device cannot indefinitely renew its deadline',async()=>{
  let time=0;
  const f=studio({now:{now:()=>time},timers:{
    setTimeout(fn,ms){if(ms===1000){time+=61000;queueMicrotask(fn);}return 0;},clearTimeout(){}
  },api:body=>{
    if(body.tool==='list_computers') return {content:[chrome]};
    if(time>120000)assert.fail('An expired operation was polled again.');
    return {pending:true,content:{status:'queued'}};
  }});
  await assert.rejects(f.run('Open example.org in Chrome'),/within two minutes/);
  assert.equal(f.calls.length,3);
  assert.equal(f.calls[1],f.calls[2]);
});

test('paired device status does not send a command, use inference, or disclose names or paths',async()=>{
  const f=studio({api:body=>{
    assert.equal(body.tool,'list_computers');
    return {content:[chrome,{id:connection,platform:'darwin arm64',state:'offline',name:'private name',roots:['/private/path']}]};
  }});
  assert.equal(await f.run('List my paired computers and report which are online.'),'Chrome · online\nMac · offline');
  assert.equal(f.calls.length,1);
  assert.equal(f.prompts.length,0);
});

test('a device command stays blocked in read-only mode, and only matching receipts report metadata',async()=>{
  const command=action('computer_action',{operation:'run_command',args:{command:'pwd'},device_id:device});
  const denied=studio({steps:[command]});
  await assert.rejects(denied.run('Run a command on my Mac in read-only mode.'),/read-only/);
  assert.equal(denied.calls.length,0);
  for (const verified of [true,false]) {
    const f=studio({steps:[command],api:body=>({
      receipt:{task_id:taskId,thread_id:threadId,device_id:verified?device:connection,step:body.step,
        tool:'computer_action',operation:'run_command',completed_at:new Date().toISOString()},
      content:{exit_code:0,output:'/private/path'}
    })});
    const answer=await f.run('Run pwd on my Mac.');
    assert.equal(answer.includes('exited with code 0'),verified);
    assert.doesNotMatch(answer,/private/);
    assert.equal(f.calls.length,1);
  }
});

test('file listing reports the verified entry count only',async()=>{
  const f=studio({steps:[action('computer_action',{operation:'list_files',args:{path:'.'},device_id:device})],
    api:body=>({receipt:{task_id:taskId,thread_id:threadId,device_id:device,step:body.step,tool:'computer_action',
      operation:'list_files',completed_at:new Date().toISOString()},content:{entries:[{name:'private'}, {name:'secret'}]}})});
  assert.equal(await f.run('Count files in my paired work folder.'),'Folder returned 2 entries.');
});

test('explicit paired Mac diagnostics only return a receipt-backed, bounded system identifier',async()=>{
  const mac={id:connection, state:'online',platform:'darwin arm64',capabilities:['shell']};
  const request='On my paired MacBook Air, run only the command uname -s and return its exact output.';
  for (const [devices,matched,output,expected] of [
    [[chrome,mac],true,'Darwin\n','Darwin'],
    [[mac],false,'Darwin','Could not verify the Mac command result.'],
    [[mac],true,'Darwin\nprivate text','Command exited with code 0.'],
    [[{...mac,capabilities:['files']}],true,'','Commands are disabled on this Mac.'],
    [[chrome],true,'','No paired Mac is online.'],
  ]) {
    const f=studio({api:body=>{
      if (body.tool==='list_computers') return {content:devices};
      assert.equal(body.tool,'computer_action');
      assert.equal(body.args.device_id,connection);
      assert.equal(body.args.operation,'run_command');
      assert.equal(body.args.args.command,'uname -s');
      return {receipt:{task_id:taskId,thread_id:threadId,device_id:matched?connection:device,step:2,tool:'computer_action',operation:'run_command',completed_at:new Date().toISOString()},content:{exit_code:0,output}};
    }});
    assert.equal(await f.run(request),expected);
    assert.equal(f.prompts.length,0);
    assert.doesNotMatch(JSON.stringify(f.activity),/Darwin|private|uname/);
  }
  const temp=studio();
  assert.match(await temp.run(request,{temporary:true}),/saved/);
  assert.equal(temp.calls.length,0);
});

test('paired computer prompts cannot drift into calculator or arbitrary workspace lookups',async()=>{
  const f=studio({steps:[action('calculate',{operation:'sum',values:[1,2]}),action('order_details',{id:'bad'})],api:body=>{
    assert.equal(body.tool,'list_computers');
    return {content:[{id:connection,state:'online',platform:'darwin arm64',capabilities:['files']}]};
  }});
  await f.run('Check my paired Mac for files.');
  assert.equal(f.calls.length,1);
  assert.deepEqual(Array.from(f.prompts[0].format.properties.action.enum),['finish','computer_action']);
});

test('enabled plugin list uses live selected providers and never exposes arbitrary account labels',async()=>{
  const f=studio({api:body=>{
    assert.equal(body.tool,'list_connections');
    return {content:['shopify','shopify','github'].map((plugin_id,i)=>({id:String(i),name:'private',state:'connected',cost_kind:'free',plugin_id}))};
  }});
  assert.equal(await f.run('List my enabled Work plugins.',{plugins:true}),'GitHub, Shopify');
  assert.equal(f.calls.length,1);
  assert.equal(f.prompts.length,0);
});

test('one read for several fields finishes once and keeps discovery out of the answer',async()=>{
  const f=studio({steps:[action('call_connection_tool',{tool_name:'lookup',arguments:{}})],api:body=>({content:
    body.tool==='list_connections'?[{id:connection,name:'Account',state:'connected',cost_kind:'free',plugin_id:'gmail'}]:
    body.tool==='find_connection_tools'?{tools:[{name:'lookup',read_only:true}]}:{text:'verified result'}})});
  assert.equal(await f.run('Use Gmail to read the last message once. Return subject and sender.',{plugins:true}),'391');
  assert.equal(f.prompts.length,2);
  assert.match(f.prompts.at(-1).system,/verified result/);
  assert.doesNotMatch(f.prompts.at(-1).system,/Available reads/);
});

test('an invalid follow-up cannot discard a completed read or make a second request',async()=>{
  const bad=action('call_connection_tool',{tool_name:'write',arguments:{}});
  const f=studio({steps:[action('call_connection_tool',{tool_name:'lookup',arguments:{}}),bad,bad],api:body=>({content:
    body.tool==='list_connections'?[{id:connection,name:'Account',state:'connected',cost_kind:'free',plugin_id:'gmail'}]:
    body.tool==='find_connection_tools'?{tools:[{name:'lookup',read_only:true}]}:{text:'verified result'}})});
  assert.equal(await f.run('Use Gmail to compare my two latest messages.',{plugins:true}),'391');
  assert.equal(f.calls.filter(x=>x.tool==='call_connection_tool').length,1);
  assert.match(f.prompts.at(-1).system,/verified result/);
  assert.match(f.prompts.at(-1).system,/follow-up read could not be verified/);
});

test('a requested Supermetrics license check uses only the actual permitted account read',async()=>{
  for (const read_only of [true,false]){
    const f=studio({api:body=>{
      if(body.tool==='list_connections')return {content:[{id:connection,name:'Account',state:'connected',cost_kind:'free',plugin_id:'supermetrics'}]};
      if(body.tool==='find_connection_tools')return {content:{tools:[{name:'get_user_and_team',read_only}]}};
      assert.equal(read_only,true);
      assert.equal(body.args.tool_name,'get_user_and_team');
      assert.equal(body.args.arguments.action,'get_info');
      return {content:{structuredContent:{data:{license:{error:{code:'LICENSE_NOT_FOUND'}},team:{email:'secret'}}}}};
    }});
    const answer=await f.run('Check Supermetrics license via get_user_and_team action get_info once. Return status and expiration.',{plugins:true});
    if(read_only)assert.equal(answer,'LICENSE_NOT_FOUND');
    else assert.match(answer,/No matching read/);
    assert.equal(f.prompts.length,0);
    assert.equal(f.calls.filter(x=>x.tool==='call_connection_tool').length,Number(read_only));
  }
});
