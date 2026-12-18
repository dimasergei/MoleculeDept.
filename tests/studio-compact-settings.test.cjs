'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const bootstrap = fs.readFileSync(require.resolve('../admin-studio-infrastructure.js'),'utf8');
const defaults = {version:5,lifetime_usd:4,monthly_usd:3,daily_usd:2,job_usd:1,
  runtime_seconds:600,concurrency:1,download_bytes:0,storage_bytes:0,gpu_enabled:false};
function view({policy={...defaults},fail=false,locked=false}={}){
  const window={}; vm.runInNewContext(bootstrap,{window,queueMicrotask});
  function node(tag,cls,text){
    return {tag,cls,textContent:text,children:[],isConnected:true,attributes:{},
      get childElementCount(){return this.children.length},
      append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els},
      setAttribute(key,value){this.attributes[key]=value},focus(){}};
  }
  function button(label,cls,onclick){return Object.assign(node('button',cls,label),{onclick});}
  const calls=[];let limitsOpened=false;
  const root=window.PureStudioModules.runPodSetting({node,button,locked:()=>locked,openLimits:()=>limitsOpened=true,
    api:async (action,payload)=>{
      calls.push({action,payload});
      if(payload){if(fail)throw Error('conflict');policy={...payload.limits,version:policy.version+1};}
      return {policy};
    }});
  return {root,status:root.children[1],toggle:root.children[0].children[1],review:root.children[2],calls,limitsOpened:()=>limitsOpened};
}
const ready=()=>new Promise(resolve=>setImmediate(resolve));
test('opening Settings only reads policy; enabling requires explicit confirmation and preserves ceilings',async()=>{
 const ui=view();await ready();assert.equal(ui.calls.length,1);assert.equal(ui.toggle.attributes['aria-checked'],'false');
 ui.toggle.onclick();assert.equal(ui.calls.length,1);await ui.review.children[1].onclick();
 const sent=ui.calls[1].payload;
 assert.deepEqual(JSON.parse(JSON.stringify(sent)),{version:5,confirm:true,limits:{lifetime_usd:4,monthly_usd:3,daily_usd:2,job_usd:1,runtime_seconds:600,concurrency:1,download_bytes:0,storage_bytes:0,gpu_enabled:true}});
 assert.equal(ui.toggle.attributes['aria-checked'],'true');
});
test('missing or zero caps do not enable GPU use or choose a budget',async()=>{
 for(const job_usd of [null,0]){
  const ui=view({policy:{...defaults,job_usd}});await ready();ui.toggle.onclick();
  ui.review.children[0].onclick();assert.equal(ui.limitsOpened(),true);assert.equal(ui.calls.length,1);
 }
});
test('turning off preserves existing limits, and a failed save does not falsely flip the switch',async()=>{
 const off=view({policy:{...defaults,gpu_enabled:true}});await ready();off.toggle.onclick();await off.review.children[1].onclick();
 assert.equal(off.calls[1].payload.limits.gpu_enabled,false);assert.equal(off.calls[1].payload.limits.monthly_usd,3);
 const ui=view({fail:true});await ready();ui.toggle.onclick();await ui.review.children[1].onclick();
 assert.equal(ui.toggle.attributes['aria-checked'],'false');assert.match(ui.status.textContent,/Couldn’t save/);
});
test('a locked session can view policy but cannot change it',async()=>{
 const ui=view({locked:true});await ready();assert.equal(ui.toggle.disabled,true);ui.toggle.onclick();assert.equal(ui.review.childElementCount,0);
});
