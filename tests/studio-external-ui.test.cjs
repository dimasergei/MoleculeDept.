'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const {groups} = require('../scripts/build-studio-assets.cjs');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const tick = () => new Promise(resolve=>setTimeout(resolve,10));
const identifier = 'external-12345678-9abc-4000-8000-123456789abc:chat';
const base_url = 'https://ai.example.org/v1';
test('Settings adds, selects, uses and removes a provider without a reload or a hosted fallback',async t=>{
  const dom = new JSDOM(read('admin-studio.html'),{runScripts:'outside-only',url:'https://studio.example.org/admin-studio.html',pretendToBeVisual:true});
  const w = dom.window, doc=w.document, rows=[], calls=[];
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
          assert.equal(data.version,version);gpu=data.enabled;version++;
          // fall through
        case 'external_model_runpod_status':
          result={configured:true,saved:false,version,enabled:gpu,health:'ok'};break;
        case 'external_models': result={models:gpu ? [...rows,{id:'external-764a9453-d3e3-4fd1-8ca0-b98bfbb98816:chat',name:'Qwen3 32B · RunPod',
          model:'Qwen/Qwen3-32B-AWQ',base_url:'https://api.runpod.ai/v2/qwen3-32b-awq/openai/v1',runpod:true}]:rows};break;
        case 'external_model_add':
          rows.push({id:identifier,name:data.name,model:data.model,base_url:data.base_url});
          result={model:rows[0]}; break;
        case 'external_model_chat': result={text:'391'}; break;
        case 'thread_save': thread={...data,id:'66666666-1111-4111-8888-aaaaaaaaaaaa',version:1,messages:[]};result={thread};break;
        case 'local_save': result={thread:{...thread,version:2,messages:[{role:'user',content:data.user,status:'completed',request_id:data.request_id},{role:'assistant',content:data.assistant,status:'completed',request_id:data.request_id}]}};break;
        case 'external_model_remove': rows.length=0;result={removed:true};break;
      }
      return Response.json(result);
    }};
  for (const file of groups.js) w.eval(read(file));
  await ready(); await tick();
  const click = text => {
    const el = [...doc.querySelectorAll('#st-dialog button')].find(el=>el.textContent===text);
    assert.ok(el && !el.disabled,text + ' unavailable: ' + $('#st-dialog').textContent.slice(-260)); el.click();
  };
  const settings = $('#st-rail-settings');
  assert.equal(doc.querySelectorAll('button[aria-label="Settings"]').length, 1);
  assert.equal($('#st-header-settings'), null);
  w.PureStudioNavigation.open();
  assert.equal($('#st-workspace-open > button'), settings);
  w.PureStudioNavigation.close();
  assert.equal($('.st-rail-footer > button:first-child'), settings);
  assert.equal(settings.nextElementSibling, $('#st-rail-account'));
  settings.click(); click('Models'); await tick(); click('Add model');
  [...doc.querySelectorAll('.st-external-form input')].forEach((el,i)=>{el.value=['Guest',base_url,'example/instruct','key-for-test'][i];});
  click('Test and add'); await tick();
  assert.ok($('[data-external-model]'),$('#st-dialog').textContent);
  $('[data-external-model]').click(); assert.match($('#st-dialog').textContent,/ai.example.org/);
  click('Start new chat');await tick();
  assert.equal($('#st-model-label').textContent,'Guest');
  assert.match($('#st-model-open').title,/ai.example.org/);
  $('#st-input').value='Calculate 17 times 23. Reply with the number only, no tools.';
  $('#st-input').dispatchEvent(new w.Event('input'));
  $('#st-send').click();await tick();await tick();
  assert.equal(calls.filter(c=>c.action==='external_model_chat').length,1,JSON.stringify(calls.map(c=>c.action))+' '+$('#st-notice').textContent);
  assert.equal(calls.find(c=>c.action==='external_model_chat').data.id,identifier);
  assert.equal(calls.find(c=>c.action==='local_save')?.data.assistant,'391',$('#st-notice').textContent);
  assert.ok(!calls.some(c=>['local_context','run','message'].includes(c.action)));
  assert.ok(!JSON.stringify(w.localStorage).includes('key-for-test'));
  $('#st-rail-settings').click();click('Models');await tick();click('Remove');click('Remove model');await tick();
  assert.equal(rows.length,0,$('#st-dialog').textContent+' '+$('#st-notice').textContent+' '+JSON.stringify(calls.map(c=>c.action)));click('Model selector');await tick();assert.equal($('[data-external-model]'),null);
  assert.equal(calls.filter(c=>c.action==='external_model_chat').length,1);
  click('Plugins');await tick();
  const gpuSwitch=()=>$('[data-plugin=runpod] [role=switch]');
  gpuSwitch().click();await tick();
  assert.equal(gpuSwitch().getAttribute('aria-checked'),'true');
  click('Models');await tick();
  $('[aria-label="Test RunPod"]').click();
  assert.equal(calls.filter(c=>c.action==='external_model_chat').length,1);
  const run=[...doc.querySelectorAll('#st-dialog button')].find(b=>b.textContent==='Run test');
  run.click();run.click();await tick();
  assert.match($('#st-dialog').textContent,/correctly with 391/);
  const tests=calls.filter(c=>c.action==='external_model_chat' && c.data.confirm_runpod);
  assert.equal(tests.length,1);
  assert.equal(tests[0].data.messages.length,1);
  assert.equal(tests[0].data.max_tokens,64);
  click('Model selector');await tick();
  $('[data-external-model]').click();
  assert.match($('#st-dialog').textContent,/RunPod bills/);
  click('Start paid chat');await tick();
  assert.match($('#st-model-label').textContent,/RunPod/);
  $('#st-input').value='Calculate 17 times 23. Reply with the number only, no tools.';
  $('#st-input').dispatchEvent(new w.Event('input'));
  $('#st-send').click();await tick();await tick();
  assert.equal(calls.filter(c=>c.action==='external_model_chat'&&c.data.confirm_runpod).length,2);
  settings.click();click('Plugins');await tick();gpuSwitch().click();await tick();
  assert.doesNotMatch($('#st-model-label').textContent,/RunPod/);
  click('Models');await tick();click('Model selector');await tick();
  assert.equal($('[data-external-model]'),null);
  assert.deepEqual(errors,[]);
});
