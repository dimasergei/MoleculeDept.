'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const {groups} = require('../scripts/build-studio-assets.cjs');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const tick = () => new Promise(resolve=>setTimeout(resolve,10));
const options=[
  ['05108334-a67e-41ed-b52b-582df8a76eb9','Kimi K2.7 Code','kimi-k2.7-code','moonshot-kimi',0.95,4],
  ['718d0dbe-0e9b-4a21-875f-71709c19ebcf','Kimi K3','kimi-k3','moonshot-kimi',3,15],
  ['7b7be8cf-210c-4e8f-85fa-20ed65cfef5f','GLM-5.3','glm-5.3','b1dd8hy2hqo1nb',0.77,2.42]
].map(([id,name,model,host,inputPrice,outputPrice])=>({
  id:'external-'+id+':chat',name:name+' · RunPod',model,base_url:'https://api.runpod.ai/v2/'+host+'/openai/v1',
  inputPrice,outputPrice,runpod:true,health:'ok',enabled:model!=='kimi-k2.7-code'
}));
test('RunPod switches only with consent in the same paid conversation and Auto stays on Mac',async t=>{
  const dom = new JSDOM(read('admin-studio.html'),{runScripts:'outside-only',url:'https://studio.example.org/admin-studio.html',pretendToBeVisual:true});
  const w = dom.window, doc=w.document, rows=structuredClone(options), calls=[];
  t.after(()=>w.close());
  const $ = selector=>doc.querySelector(selector);
  const errors=[];
  w.addEventListener('error',event=>errors.push(event.message));
  Object.assign(w,{TextEncoder,TextDecoder,Response,matchMedia:()=>({matches:false,addEventListener(){}})});
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.HTMLElement.prototype.scrollTo=function(){};
  w.HTMLElement.prototype.scrollIntoView=function(){};
  let ready, thread, gpu=false, version=0;
  w.PureAdminAuth = {authenticated:true,role:'ADMIN',username:'test',canAccess:()=>true,bindForm(opts){ready=opts.onAuthenticated;},
    async fetch(url,opts) {
      const action = new URL(url,w.location.href).searchParams.get('studio'), data = JSON.parse(opts.body||'{}');
      calls.push({action,data});
      let result = {};
      switch(action) {
        case 'status': result = {configured:true,connected:true,capabilities:{agent:{state:'ready'}}}; break;
        case 'models': result = {models:[],configured:true}; break;
        case 'threads': result = {threads:[]}; break;
        case 'connections':result={connections:[]};break;
        case 'settings': result={settings:{version:1,value:{}}};break;
        case 'external_model_runpod':
          assert.equal(data.version,version);
          if(data.model_ids)for(const row of rows)row.enabled=data.model_ids.includes(row.id);
          gpu=data.enabled;version++;
          // fall through
        case 'external_model_runpod_status':
          result={configured:true,saved:false,version,enabled:gpu,health:'ok',options:rows};break;
        case 'external_models': result={models:gpu?rows.filter(row=>row.enabled):[]};break;
        case 'external_model_chat': result={text:'391'};break;
        case 'thread_save':
          thread={...data,id:'66666666-1111-4111-8888-aaaaaaaaaaaa',version:(thread?.version||0)+1,messages:thread?.messages||[]};
          result={thread};break;
        case 'thread':result={thread};break;
        case 'local_save':
          thread={...thread,version:thread.version+1,messages:[...thread.messages,
            {role:'user',content:data.user,status:'completed',request_id:data.request_id},
            {role:'assistant',content:data.assistant,status:'completed',request_id:data.request_id}]};
          result={thread};break;
      }
      return Response.json(result);
    }};
  for (const file of groups.js) w.eval(read(file));
  w.PureStudioLocal={...w.PureStudioLocal,installed:async()=>[w.PureStudioLocalModels[0]]};
  await ready(); await tick();
  const click = text => {
    const el = [...doc.querySelectorAll('#st-dialog button')].find(el=>el.textContent===text);
    assert.ok(el && !el.disabled,text + ' unavailable: ' + $('#st-dialog').textContent.slice(-260)); el.click();
  };
  const paid=()=>calls.filter(c=>c.action==='external_model_chat').map(c=>c.data);
  const gpuSwitch=()=>$('[data-plugin=runpod] [role=switch]');
  const filter=kind=>{
    const picker=$('[aria-label="Filter models"]');
    picker.value=kind;picker.dispatchEvent(new w.Event('change'));
  };
  async function send(text,model){
    const count=paid().length;
    $('#st-input').value=text+' Reply with the number only, no tools.';
    $('#st-input').dispatchEvent(new w.Event('input'));
    $('#st-send').click();await tick();await tick();
    assert.equal(paid().length,count+1,$('#st-notice').textContent+JSON.stringify(calls.map(c=>c.action)));
    assert.equal(paid().at(-1).id,model.id);
    assert.equal(paid().at(-1).confirm_runpod,true);
    assert.equal(thread.messages.length,2*(count+1));
    assert.equal(thread.messages.at(-1).content,'391');
  }
  $('#st-rail-settings').click();click('Plugins');await tick();
  gpuSwitch().click();await tick();
  $('[aria-label="Manage RunPod models"]').click();await tick();
  const switches=()=>doc.querySelectorAll('.st-gpu-options [role=switch]');
  assert.equal(switches().length,3);
  assert.equal(switches()[0].getAttribute('aria-checked'),'false');
  switches()[0].click();await tick();
  assert.deepEqual(calls.filter(c=>c.action==='external_model_runpod').at(-1).data.model_ids,rows.map(m=>m.id));
  assert.equal(switches()[0].getAttribute('aria-checked'),'true');
  $('#st-dialog-close').click();
  $('#st-model-open').click();await tick();
  assert.equal($('[data-runpod-auto]'),null);
  assert.doesNotMatch($('#st-dialog').textContent,/Auto · RunPod/);
  filter('local');
  assert.ok($('[data-local-auto]'));
  assert.equal($('[data-local-model]').dataset.localModel,w.PureStudioLocalModels[0].id);
  assert.equal($('[data-runpod-auto],[data-external-model]'),null);
  filter('runpod');
  assert.equal($('[data-local-auto],[data-local-model],[data-runpod-auto]'),null);
  assert.equal(doc.querySelectorAll('[data-external-model]').length,3);
  $('[data-external-model="'+rows[1].id+'"]').click();
  click('Start paid chat');await tick();
  assert.equal(paid().length,0);
  await send('Calculate 17 times 23.',rows[1]);
  const original=thread.id;
  async function changeModel(model){
    const before=paid().length, previous=thread.model;
    $('#st-model-open').click();await tick();filter('runpod');
    $('[data-external-model="'+model.id+'"]').click();
    assert.equal(thread.model,previous);
    assert.equal(paid().length,before);
    click('Continue paid chat');await tick();await tick();
    assert.equal(paid().length,before);
    assert.equal(thread.id,original);
    assert.equal(thread.model,'local/'+model.id);
    assert.equal(thread.messages.length,before*2);
  }
  await changeModel(rows[2]);
  await send('Calculate 17 times 23.',rows[2]);
  await send('Run this Python function mentally: def f(): return 17*23.',rows[2]);
  await changeModel(rows[0]);
  await send('Run this Python function mentally: def f(): return 17*23.',rows[0]);
  assert.equal(calls.filter(c=>c.action==='thread_save'&&!c.data.thread_id).length,1);
  assert.equal(calls.filter(c=>c.action==='local_save').every(c=>c.data.thread_id===thread.id),true);
  assert.ok(!calls.some(c=>['run','message','local_context','external_model_test'].includes(c.action)));
  $('#st-rail-settings').click();click('Plugins');await tick();gpuSwitch().click();await tick();
  assert.doesNotMatch($('#st-model-label').textContent,/RunPod/);
  $('#st-dialog-close').click();$('#st-model-open').click();await tick();filter('runpod');
  assert.equal($('[data-runpod-auto],[data-external-model]'),null);
  filter('local');
  assert.ok($('[data-local-auto]'));
  assert.ok($('[data-local-model]'));
  assert.equal(paid().length,4);
  assert.deepEqual(errors,[]);
});
