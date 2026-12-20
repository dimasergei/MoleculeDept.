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
  let ready, thread;
  w.PureAdminAuth = {authenticated:true,role:'ADMIN',username:'test',canAccess:()=>true,bindForm(opts){ready=opts.onAuthenticated;},
    async fetch(url,opts) {
      const action = new URL(url,w.location.href).searchParams.get('studio'), data = JSON.parse(opts.body||'{}');
      calls.push({action,data});
      let result = {};
      switch(action) {
        case 'status': result = {configured:true,connected:true,capabilities:{agent:{state:'ready'}}}; break;
        case 'models': result = {models:[],configured:true}; break;
        case 'threads': result = {threads:[]}; break;
        case 'external_models': result={models:rows}; break;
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
  $('#st-header-settings').click(); click('Models'); await tick(); click('Add model');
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
  $('#st-header-settings').click();click('Models');await tick();click('Remove');click('Remove model');await tick();
  assert.equal(rows.length,0,$('#st-dialog').textContent+' '+$('#st-notice').textContent+' '+JSON.stringify(calls.map(c=>c.action)));click('Model selector');await tick();assert.equal($('[data-external-model]'),null);
  assert.deepEqual(errors,[]);
});
