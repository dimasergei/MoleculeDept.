'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
const agent = read('lib/studio-agent.js');
const ui = read('admin-studio.js');
const workspace = read('admin-studio-workspace.js');
assert.doesNotMatch(ui,/connectedWorkEnabled|pure-connected-work:/);
assert.match(ui,/if \(mode === 'work' && !workerRoute\) \{\s*if .*?\n\s*workContext = await workspace.prepareRun\(message\)/);
const select = Function('run','definitions','freeSelection','safeText',
  agent.match(/const CONNECTED_TOOLS = .*\nconst FREE_TOOLS = .*/)[0]+'\n'+
  agent.slice(agent.indexOf('    const connectedWork ='),agent.indexOf('    // Paid tools need'))+
  ';return tools.map(t=>t.function.name)');
const names = ['current_time','web_fetch','reference_search','calculate','list_connections','find_connection_tools','call_connection_tool','list_computers','computer_action','browser_action','paid'];
const defs = names.map(name=>({name,input_schema:{},cost_kind:name==='paid'?'paid':'free'}));
for(const model_id of ['free/auto/all','free/provider/model']){
  for(const count of [0,1,20]){
    const run={mode:'work',routing:{model_id},connection_ids:Array(count).fill('id')};
    assert.deepEqual(select(run,defs,run.routing.model_id.startsWith('free/'),String),names.slice(0,-1));
    assert.deepEqual(select({...run,mode:'chat'},[],true,String),[]);
  }
}
const choose = Function('connections','enabledConnections','officialStripeOAuth',
  workspace.slice(workspace.indexOf('    function taskConnections'),workspace.indexOf('    async function prepareRun'))+';return taskConnections');
const items=Array.from({length:21},(_,id)=>({id,name:id===20?'Google Drive':'Provider '+id}));
const picks=choose(items,()=>items.map(x=>x.id),x=>x.id===19)('Find my Google Drive document');
assert.equal(picks.length,20);
assert.ok(picks.includes(20)&&picks.includes(19));
assert.deepEqual(choose([],()=>[],()=>false)('open Chrome'),[]);
console.log('PASS automatic Work tool selection, no plugins, Free Auto, fixed free, Chat, paid exclusion and 21 connections');

const discover = Function(agent.slice(agent.indexOf('function shouldDiscoverBrowser('),agent.indexOf('function ids('))+';return shouldDiscoverBrowser')();
const work = {mode:'work',text:'Use Chrome to open my dashboard'};
const initial = {phase:'model',round:0};
assert.equal(discover(work,initial,names),true);
assert.equal(discover(work,{...initial,round:1},names),false);
assert.equal(discover({...work,mode:'chat'},initial,names),false);
assert.equal(discover(work,initial,['web_fetch']),false);
assert.equal(discover({...work,text:'Calculate 2 + 2'},initial,names),false);
assert.equal(discover({...work,text:'No browser, web_fetch only'},initial,names),false);
assert.equal(discover({...work,text:'Open https://example.org'},initial,names),true);
assert.match(agent,/Current function list: ' \+ JSON.stringify\(toolNames\)/);
console.log('PASS browser discovery and live tool list');

const deviceCode=read('lib/studio-devices.js');
const convert=Function('problem',deviceCode.slice(deviceCode.indexOf('function normalizeBrowserArgs'),deviceCode.indexOf('function owner('))+
  ';return (op,input)=>{ const args=normalizeBrowserArgs(op,input);validateOperation(op,args,true);return args }')((code,msg)=>new Error(msg));
const selector='[data-pure-studio-ref="1040"]';
assert.deepEqual(convert('browser_fill',{ref:selector,value:'PURE'}),{selector,text:'PURE'});
assert.deepEqual(convert('browser_fill',{selector,value:'PURE'}),{selector,text:'PURE'});
assert.deepEqual(convert('browser_choose',{ref:selector,value:'2'}),{selector,value:'2'});
assert.deepEqual(convert('browser_click',{ref:selector}),{selector});
assert.throws(()=>convert('browser_click',{ref:'#unexpected'}));
assert.throws(()=>convert('browser_fill',{ref:selector,value:'PURE',text:'other'}));
assert.throws(()=>convert('browser_click',{ref:selector,selector}));
console.log('PASS form aliases and invalid selector rejection');

const resolveDropdown=Function(agent.slice(agent.indexOf('function resolveDropdown('),agent.indexOf('function shouldDiscoverBrowser('))+';return resolveDropdown')();
const pick={device_id:'test',operation:'browser_select',args:{selector,value:'Two'}};
const history=[{role:'assistant',tool_calls:[{id:'1',function:{name:'computer_action',arguments:JSON.stringify({device_id:'test'})}}]},{role:'tool',tool_call_id:'1',content:JSON.stringify({elements:[{ref:selector,tag:'select',options:[{label:'Two',value:'2'}]}]})}];
assert.deepEqual(resolveDropdown(pick,history),{device_id:'test',operation:'browser_choose',args:{selector,value:'2'}});
assert.equal(resolveDropdown(pick,[]),pick);
const tab={operation:'browser_select',args:{index:0}};
assert.equal(resolveDropdown(tab,history),tab);
assert.equal(resolveDropdown(pick,[...history,{role:'user'}]),pick);
console.log('PASS dropdown label, stale snapshot and tab selection');
