'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {create,shortName}=require('../admin-studio-external');
const presets=require('../lib/studio-runpod-catalog');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function setup(t){
  const dom=new JSDOM('<main></main>');
  const doc=dom.window.document, view=doc.querySelector('main');
  t.after(()=>dom.window.close());
  function node(tag,cls,text){
    const el=doc.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  const button=(label,cls,onclick)=>Object.assign(node('button',cls,label),{type:'button',onclick});
  const calls=[];
  const custom=[presets[0],{...presets[1],unsupported:'Unavailable in this test region'}].map(p=>({
    id:p.id,name:p.name,model:p.model,gpu:p.gpu,unsupported:p.unsupported,custom:true,
    runpod:true,enabled:false,prepared:false,health:'setup'
  }));
  const options=[{id:'external-718d0dbe-0e9b-4a21-875f-71709c19ebcf:chat',name:'Kimi K3 · RunPod',
    model:'kimi-k3',base_url:'https://api.runpod.ai/v2/moonshot-kimi/openai/v1',runpod:true,
    inputPrice:3,outputPrice:15,health:'ok',enabled:true}];
  const status={enabled:true,saved:false,configured:true,health:'ok',version:1,options,custom};
  const models=create({node,button,open:()=>view,active:()=>null,busy:()=>false,
    async api(action,data){
      calls.push({action,data});
      if(action==='external_model_runpod_prepare'){
        Object.assign(custom[0],{prepared:true,health:'unverified'});
        status.version+=2;
      }else if(action==='external_model_runpod'){
        custom[0].enabled=data.model_ids.includes(custom[0].id);
        status.version++;
      }else if(action==='external_models'){
        return {models:[...options,...custom.filter(m=>m.enabled).map(m=>({...m,base_url:'https://api.runpod.ai/v2/test/openai/v1'}))]};
      }else if(action!=='external_model_runpod_status')throw Error('Unexpected request');
      return structuredClone(status);
    }});
  return {models,view,calls,custom,options,status};
}

test('Community setup is explicit and leaves the endpoint off until separately enabled',async t=>{
  const {models,view,calls,custom,options}=setup(t);
  await models.manageRunPod();
  const button=text=>Array.from(view.querySelectorAll('button')).find(el=>el.textContent===text);
  const toggle=()=>view.querySelector('[role=switch]');
  button('Community').click();
  assert.equal(toggle(),null);
  const rows=view.querySelectorAll('.st-gpu-options .st-external-row');
  assert.equal(rows.length,2);
  assert.ok(rows[1].textContent.includes(custom[1].unsupported));
  assert.equal(rows[1].querySelector('button'),null);
  button('Set up').click();
  assert.equal(view.querySelector('.st-preset-source').textContent,custom[0].model);
  assert.ok(view.textContent.includes(custom[0].gpu));
  const stale=button('Create endpoint');
  button('Cancel').click();
  stale.click();
  assert.deepEqual(calls.map(c=>c.action),['external_model_runpod_status']);
  button('Set up').click();
  const start=button('Create endpoint');
  start.click();start.click();await tick();
  assert.deepEqual(calls.slice(1),[{action:'external_model_runpod_prepare',data:{id:custom[0].id,version:1}}]);
  assert.equal(toggle().getAttribute('aria-label'),shortName(custom[0]));
  assert.equal(toggle().getAttribute('aria-checked'),'false');
  assert.match(view.querySelector('[role=status]').textContent,/configured.*off/);
  toggle().click();await tick();
  assert.equal(toggle().getAttribute('aria-checked'),'true');
  assert.deepEqual(calls[2],{action:'external_model_runpod',data:{enabled:true,version:3,model_ids:[options[0].id,custom[0].id]}});
  button('Managed').click();
  assert.equal(toggle().getAttribute('aria-checked'),'true');
  button('Community').click();
  toggle().click();await tick();
  assert.deepEqual(calls[3],{action:'external_model_runpod',data:{enabled:true,version:4,model_ids:[options[0].id]}});
  assert.equal(toggle().getAttribute('aria-checked'),'false');
  assert.equal(calls.length,4);
});
