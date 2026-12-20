'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM}=require('jsdom');
const {create}=require('../admin-studio-external');
const source=readFileSync(require.resolve('../admin-studio-infrastructure.js'),'utf8');
const read='external_model_runpod_status';
const tick=()=>new Promise(resolve=>setImmediate(resolve));

async function setup(t,...replies){
  const {window}=new JSDOM('<main></main>',{runScripts:'outside-only'});
  t.after(()=>window.close());
  window.eval(source);
  const main=window.document.querySelector('main'),calls=[];
  function node(tag,cls,text){
    const el=window.document.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  const button=(label,cls,onclick)=>Object.assign(node('button',cls,label),{type:'button',onclick:onclick||null});
  async function api(action){
    calls.push(action);
    const health=replies.shift();
    if(health instanceof Error)throw health;
    return {enabled:true,saved:true,configured:true,version:calls.length,health,
      options:[{id:'one',name:'One · RunPod',enabled:true,inputPrice:1,outputPrice:2,health}]};
  }
  const models=create({api,node,button,busy:()=>false,open:()=>{main.replaceChildren();return main;}});
  main.append(window.PureStudioModules.runPodSetting({api,node,button,models}));
  await tick();
  return {main,calls,toggle:main.querySelector('[role=switch]'),
    find:text=>[...main.querySelectorAll('button')].find(el=>el.textContent===text)};
}

test('RunPod keeps the saved selection visible and retries only the status read',async t=>{
  const {main,calls,toggle,find}=await setup(t,'unavailable','ok');
  assert.match(main.textContent,/1 enabled · Check failed/);
  assert.equal(toggle.getAttribute('aria-checked'),'true');
  const retry=find('Retry');
  retry.click();retry.click();await tick();
  assert.equal(find('Retry'),undefined);
  assert.match(main.textContent,/1 model · Manage/);
  find('Manage').click();await tick();
  assert.deepEqual(calls,[read,read]);
});

test('Manage rechecks failed catalog discovery instead of replaying the failed result',async t=>{
  const {main,calls,find}=await setup(t,'unavailable','ok');
  find('Manage').click();await tick();
  assert.deepEqual(calls,[read,read]);
  assert.match(main.textContent,/One/);
  assert.doesNotMatch(main.textContent,/Unavailable/);
});

test('A failed status retry leaves the known switch usable offline',async t=>{
  const {main,calls,toggle,find}=await setup(t,'unavailable',new Error('offline'));
  find('Retry').click();await tick();
  assert.deepEqual(calls,[read,read]);
  assert.match(main.textContent,/1 enabled · Check failed/);
  assert.equal(toggle.disabled,false);
  assert.ok(find('Manage'));
  assert.ok(find('Retry'));
});

test('An uncertain save waits for fresh settings and Retry never resubmits the change',async t=>{
  const {calls,toggle,find}=await setup(t,'ok',new Error('save'),new Error('offline'),'ok');
  toggle.click();await tick();
  assert.equal(toggle.disabled,true);
  assert.equal(find('Manage'),undefined);
  find('Retry').click();await tick();
  assert.deepEqual(calls,[read,'external_model_runpod',read,read]);
  assert.equal(toggle.disabled,false);
  assert.equal(toggle.getAttribute('aria-checked'),'true');
  assert.ok(find('Manage'));
});

test('RunPod save conflict restores the fresh switch and Manage without hiding key errors',async t=>{
  const conflict=Object.assign(new Error('private details'),{status:409});
  const {main,calls,toggle,find}=await setup(t,'ok',conflict,'unauthorized');
  toggle.click();await tick();
  assert.deepEqual(calls,[read,'external_model_runpod',read]);
  assert.equal(toggle.getAttribute('aria-checked'),'true');
  assert.equal(toggle.disabled,false);
  assert.ok(find('Manage'));
  assert.match(main.textContent,/Check your RunPod API key/);
  assert.doesNotMatch(main.textContent,/private details|Check failed|Retry/);
});
