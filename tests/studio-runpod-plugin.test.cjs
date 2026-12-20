'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(require.resolve('../admin-studio-infrastructure.js'),'utf8');
const options=[true,false,true,true].map((enabled,i)=>({
  id:'model-'+i,name:'Example '+i+' · RunPod',model:'example/'+i,base_url:'https://example.test/v1',
  enabled,health:'ok',inputPrice:1,outputPrice:2
}));
async function mount(t,overrides={}){
  const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
  const {window}=dom;
  t.after(()=>window.close());
  window.eval(source);
  function node(tag,cls,text){
    const el=window.document.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  const button=(label,cls,onclick)=>Object.assign(node('button',cls,label),{type:'button',onclick:onclick||null});
  const calls=[],opens=[],changes=[];
  let locked=false,state={version:4,enabled:true,configured:true,saved:true,health:'ok',options,...overrides};
  const root=window.PureStudioModules.runPodSetting({
    node,button,locked:()=>locked,
    models:{manageRunPod:(s,trigger)=>opens.push({s,trigger}),runPodChanged:enabled=>changes.push(enabled)},
    async api(action,data){
      calls.push({action,data:data&&JSON.parse(JSON.stringify(data))});
      if(action==='external_model_runpod_status')return state;
      assert.equal(action,'external_model_runpod');
      state={...state,version:state.version+1,enabled:data.enabled};
      return state;
    }
  });
  window.document.querySelector('main').append(root);
  await new Promise(resolve=>setImmediate(resolve));
  return {root,calls,opens,changes,toggle:root.querySelector('[role=switch]'),
    manage:()=>root.querySelector('[aria-label="Manage RunPod models"]'),lock:()=>{locked=true;},current:()=>state};
}
test('one RunPod switch with an enabled count opens Manage without starting a request',async t=>{
  const ui=await mount(t);
  assert.equal(ui.root.querySelectorAll('[role=switch]').length,1);
  assert.equal(ui.root.querySelector('[role=status]').textContent,'3 models · Manage');
  assert.doesNotMatch(ui.root.textContent,/Example|Qwen|example\.test/);
  const manage=ui.manage();
  manage.click();
  assert.equal(ui.opens.length,1);
  assert.equal(ui.opens[0].s,ui.current());
  assert.equal(ui.opens[0].trigger,manage);
  assert.deepEqual(ui.calls,[{action:'external_model_runpod_status',data:undefined}]);
  assert.deepEqual(ui.changes,[]);
});
test('switch preserves per-model settings and stale or locked Manage buttons cannot navigate',async t=>{
  const ui=await mount(t,{options:options.slice(0,2)});
  assert.equal(ui.root.querySelector('[role=status]').textContent,'1 model · Manage');
  const old=ui.manage();
  const save=ui.toggle.onclick();
  old.click();
  await save;
  assert.equal(ui.manage(),null);
  old.click();
  await ui.toggle.onclick();
  ui.manage().click();
  assert.deepEqual(ui.changes,[false,true]);
  assert.deepEqual(ui.calls.slice(1).map(c=>c.data),[{version:4,enabled:false},{version:5,enabled:true}]);
  assert.equal(ui.opens[0].s.version,6);
  ui.lock();
  ui.manage().click();
  assert.equal(ui.opens.length,1);
});
test('a saved key can be rotated without deleting the old key first',async t=>{
  const ui=await mount(t,{enabled:false});
  const replace=[...ui.root.querySelectorAll('button')].find(b=>b.textContent==='Replace key');
  replace.click();
  const input=ui.root.querySelector('input[type=password]');
  input.value='proposed-key';
  await [...ui.root.querySelectorAll('button')].find(b=>b.textContent==='Connect').onclick();
  assert.deepEqual(ui.calls.slice(1).map(c=>c.data),[{version:4,enabled:true,api_key:'proposed-key'}]);
  assert.equal(input.value,'');
  assert.ok(!input.isConnected);
});
test('an empty selection can be managed and an unverified list cannot invent a model',async t=>{
  const empty=await mount(t,{options:options.slice(1,2)});
  assert.equal(empty.root.querySelector('[role=status]').textContent,'0 models · Manage');
  empty.manage().click();
  assert.equal(empty.opens.length,1);
  const invalid=await mount(t,{options:[null]});
  assert.match(invalid.root.textContent,/Model list unavailable/);
  assert.equal(invalid.manage(),null);
  assert.equal(invalid.toggle.disabled,false);
});
