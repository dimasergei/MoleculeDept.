'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const bootstrap=fs.readFileSync(require.resolve('../admin-studio-infrastructure.js'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const base={enabled:false,saved:false,version:1,health:'ok',configured:true};
function view(t,initial=base,mode='normal'){
  const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});
  const {window}=dom;
  t.after(()=>window.close());
  window.eval(bootstrap);
  function node(tag,cls,text){
    const el=window.document.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  const button=(label,cls,onclick)=>Object.assign(node('button',cls,label),{onclick:onclick||null,type:'button'});
  const calls=[],changed=[];
  let locked=false,state=initial;
  const root=window.PureStudioModules.runPodSetting({node,button,locked:()=>locked,models:{runPodChanged:value=>changed.push(value)},
    api:async (action,payload)=>{
      calls.push([action,payload&&JSON.parse(JSON.stringify(payload))]);
      if(action==='external_model_runpod_status')return state;
      assert.equal(action,'external_model_runpod');
      if(mode==='error')throw Object.assign(new Error('test-key'),{status:403});
      if(mode==='stale')return state;
      state={...base,version:state.version+1,enabled:payload.enabled,saved:!payload.forget&&!!(state.saved||payload.api_key)};
      return state;
    }});
  window.document.querySelector('main').append(root);
  return {root,calls,changed,toggle:root.querySelector('[role=switch]'),status:root.querySelector('[role=status]'),lock:()=>{locked=true;}};
}
test('RunPod only checks connection on open and toggles without starting a pod or changing budgets',async t=>{
  const ui=view(t);await tick();
  assert.deepEqual(ui.calls,[['external_model_runpod_status',undefined]]);
  assert.equal(ui.toggle.getAttribute('aria-checked'),'false');
  assert.doesNotMatch(ui.root.textContent,/limit|job|estimate|charge|ready|running/i);
  await ui.toggle.onclick();
  assert.equal(ui.toggle.getAttribute('aria-checked'),'true');
  assert.match(ui.status.textContent,/model selector/);
  await ui.toggle.onclick();
  assert.deepEqual(ui.calls.slice(1),[['external_model_runpod',{version:1,enabled:true}],['external_model_runpod',{version:2,enabled:false}]]);
  assert.deepEqual(ui.changed,[true,false]);
});
test('missing key gets one password field, cancel and detached setup do not submit',async t=>{
  const ui=view(t,{...base,configured:false,health:'missing'});await tick();ui.toggle.click();
  const input=ui.root.querySelector('input');
  assert.equal(input.type,'password');
  const stale=ui.root.querySelector('.st-settings-gpu-review button');
  await stale.onclick();assert.equal(ui.calls.length,1);
  input.value='test-key';ui.toggle.click();await stale.onclick();
  assert.equal(ui.calls.length,1);
  assert.equal(ui.root.querySelector('input'),null);
  ui.toggle.click();const field=ui.root.querySelector('input');field.value='test-key';
  await ui.root.querySelector('.st-settings-gpu-review button').onclick();
  assert.equal(field.value,'');assert.ok(!field.isConnected);
  assert.deepEqual(ui.calls.at(-1),['external_model_runpod',{version:1,enabled:true,api_key:'test-key'}]);
});
test('forget is explicit, disabling first retains a saved key',async t=>{
  const ui=view(t,{...base,enabled:true,saved:true});await tick();await ui.toggle.onclick();
  assert.equal(ui.calls[1][1].forget,undefined);
  ui.root.querySelector('.st-settings-gpu-review button').click();
  assert.equal(ui.calls.length,2);
  await ui.root.querySelector('.st-settings-gpu-review .st-danger').onclick();
  assert.deepEqual(ui.calls.at(-1)[1],{version:2,enabled:false,forget:true});
});
test('failed or stale saves cannot report success or echo service errors',async t=>{
  for(const mode of ['error','stale']){
    const ui=view(t,base,mode);await tick();await ui.toggle.onclick();
    assert.deepEqual(ui.changed,[]);
    assert.equal(ui.toggle.getAttribute('aria-checked'),'false');
    assert.doesNotMatch(ui.root.textContent,/test-key/);
    assert.match(ui.status.textContent,/confirm|key/);
  }
});
test('offline users can turn off RunPod, detached or locked switches cannot write',async t=>{
  const ui=view(t,{...base,enabled:true,health:'unavailable'}),locked=view(t),gone=view(t);
  await tick();await ui.toggle.onclick();assert.deepEqual(ui.changed,[false]);
  locked.lock();gone.root.remove();
  for(const other of [locked,gone]){await other.toggle.onclick();assert.equal(other.calls.length,1);}
});
test('opening a failed connection status does not activate RunPod',async t=>{
  const ui=view(t,{});await tick();
  assert.equal(ui.toggle.disabled,true);
  assert.equal(ui.calls.length,1);assert.match(ui.root.textContent,/Retry/);
});
