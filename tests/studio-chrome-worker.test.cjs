'use strict';

const assert=require('node:assert/strict'), test=require('node:test'), vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../chrome-extension/worker.js'),'utf8');
const manifest=require('../chrome-extension/manifest.json');
const url='https://example.test/research-tools', final=url+'/molar-concentration';
const open={operation:'browser_open',args:{visible:true,url}};
function storage() {
  const data={};
  return {get:async key=>({[key]:data[key]}),set:async v=>Object.assign(data,v),remove:async k=>delete data[k],setAccessLevel(){}};
}
// Run the actual worker and its injected function against synthetic Chrome APIs.
async function fixture() {
  const local=storage(), session=storage(), reg={addListener(){}}, tabs=[], calls=[], results=[];
  const scheduled=[];
  const state={focused:false,clicks:0}, group={windowId:2}, queue=[];
  let number=0;
  const visible={getClientRects:()=>[1],checkVisibility:()=>true};
  const link={...visible,isConnected:true,tagName:'A',innerText:'Molar concentration',href:final,
    getAttribute:()=>'',matches:s=>s==='a[href]',click(){state.clicks++;tabs[0].url=state.redirect||link.href;}};
  const chrome={storage:{local,session},action:{setBadgeText(){}},alarms:{onAlarm:reg,create(){}},
    runtime:{onStartup:reg,onInstalled:reg,onMessage:reg,getManifest:()=>manifest},
    permissions:{onAdded:reg,onRemoved:reg,contains:async()=>true},
    tabs:{get:async id=>tabs[id],create:async opts=>{const t={...opts,id:tabs.length,windowId:2};tabs.push(t);return t;},
      group:async({tabIds})=>tabs[tabIds[0]].groupId=3,
      update:async(id,opts)=>{calls.push(opts);return Object.assign(tabs[id],opts,{status:'complete'});},
      remove:async id=>delete tabs[id]},
    tabGroups:{get:async()=>group,update:async(id,opts)=>Object.assign(group,opts)},
    windows:{get:async()=>({focused:state.focused}),update:async(id,opts)=>{calls.push(opts);state.focused=!state.denyFocus;}},
    scripting:{executeScript:async({func,target,args})=>{
      if(state.denySnapshot) throw Error('Snapshot denied');
      context.location=new URL(tabs[target.tabId].url);
      const heading=context.location.href===url?'Research tools':'Molar concentration calculator';
      context.document={body:{innerText:heading},title:heading,querySelector:()=>null,
        querySelectorAll:s=>s.startsWith('h1')?[{...visible,innerText:heading}]:[link]};
      return [{documentId:'page',result:func(...args)}];
    }}};
  const fetch=async(path,{body})=>{
    const payload=JSON.parse(body);
    if(path.endsWith('poll')&&state.pollFails)return {ok:false,status:503,json:async()=>({})};
    if(path.endsWith('result')) {
      results.push(payload);
      if(state.cancelled) return {ok:false,status:409,json:async()=>({code:'DEVICE_FORBIDDEN'})};
    }
    return {ok:true,json:async()=>path.endsWith('poll')&&!payload.busy_job_id?{job:queue.shift(),poll_interval_ms:state.advertisedPoll}:{}};
  };
  const context=vm.createContext({URL,chrome,fetch,AbortSignal,clearTimeout(){},setTimeout(fn,ms){scheduled.push(ms);if(ms===100)fn();}});
  vm.runInContext(source,context);
  await new Promise(r=>setImmediate(r));
  await local.set({enabled:true,token:'synthetic'});
  async function send(request) {
    queue.push({id:++number,run_id:'local:synthetic',chrome_protocol:1,...request});
    await context.tick();
    assert.equal(results.at(-1)?.job_id,number);
    return results.at(-1);
  }
  async function click() {
    return send({operation:'browser_click',args:{linkOnly:true,selector:results.at(-1).result.elements[0].ref}});
  }
  return {send,click,link,tabs,calls,state,local,scheduled,tick:()=>context.tick()};
}

test('visible open and reuse activate only one owned tab, then an actual link click verifies the new page',async()=>{
  for(let i=0;i<3;i++) {
    const f=await fixture();
    const first=await f.send(open);
    assert.equal(first.result.visible,true);
    assert.equal(first.result.heading,'Research tools');
    assert.equal(first.result.elements[0].href,final);
    f.tabs[0].active=false;f.state.focused=false;
    const reused=await f.send(open);
    assert.equal(reused.result.reused,true);
    assert.equal(reused.result.active,true);
    assert.equal(reused.result.focused,true);
    assert.equal(f.tabs.length,1);
    const clicked=await f.click();
    assert.equal(clicked.status,'completed');
    assert.equal(clicked.result.verified,true);
    assert.equal(clicked.result.clicked,true);
    assert.equal(clicked.result.url,final);
    assert.equal(clicked.result.heading,'Molar concentration calculator');
    assert.equal(f.state.clicks,1);
    assert.deepEqual(f.calls.filter(x=>x.url).map(x=>x.url),[url]);
  }
});
test('visible Chrome preserves verifiable foreground metadata on later snapshots',async()=>{
  const f=await fixture();
  const opened=await f.send(open);
  assert.equal(opened.result.verified,true);
  const snapshot=await f.send({operation:'browser_snapshot',args:{}});
  assert.equal(snapshot.status,'completed');
  assert.equal(snapshot.result.url,url);
  assert.equal(snapshot.result.title,'Research tools');
  assert.equal(snapshot.result.visible,true);
  assert.equal(snapshot.result.active,true);
  assert.equal(snapshot.result.focused,true);
  assert.equal(snapshot.result.verified,true);
  assert.equal(snapshot.result.transport,'chrome_extension');
  assert.equal(snapshot.result.extension_version,manifest.version);
});
test('background opens leave focus alone and failed snapshots never count as completed',async()=>{
  const f=await fixture();
  f.state.denySnapshot=true;
  assert.equal((await f.send({operation:'browser_open',args:{url}})).status,'failed');
  assert.equal(f.tabs[0].active,false);
  assert.equal(f.calls.some(x=>x.active||x.focused),false);
  assert.equal((await f.send(open)).status,'failed');
  assert.equal(f.tabs.length,1);
});
test('lost focus, changed destination and stale selectors cannot send a link click',async()=>{
  for(const fault of ['focus','href','stale']) {
    const f=await fixture();
    await f.send(open);
    if(fault==='focus') f.state.focused=false;
    if(fault==='href') f.link.href=url+'/unapproved';
    if(fault==='stale') f.link.isConnected=false;
    assert.equal((await f.click()).status,'failed');
    assert.equal(f.state.clicks,0);
  }
});
test('a redirect after click stays unverified and a rejected cancelled result cannot stall the next poll',async()=>{
  const f=await fixture();
  f.state.redirect='https://example.test/login';
  await f.send(open);
  f.state.cancelled=true;
  const click=await f.click();
  assert.equal(click.status,'failed');
  assert.match(click.result.error,/destination unverified/);
  assert.equal((await f.local.get('journal')).journal,undefined);
  f.state.cancelled=false;
  assert.equal((await f.send({operation:'browser_tabs',args:{}})).status,'completed');
  assert.equal(f.state.clicks,1);
});

test('popup connection telemetry requires a successful poll and clears after recovery',async()=>{
  const f=await fixture();
  assert.equal((await f.local.get('bridgePollAt')).bridgePollAt,undefined);
  f.state.pollFails=true; await f.tick();
  assert.equal((await f.local.get('bridgePollError')).bridgePollError,true);
  f.state.pollFails=false; await f.tick();
  assert.equal((await f.local.get('bridgePollError')).bridgePollError,false);
  assert.ok((await f.local.get('bridgePollAt')).bridgePollAt>0);
});

test('idle polls back off, an active task polls quickly and the post-job poll is immediate',async()=>{
  const f=await fixture();
  f.state.advertisedPoll=12000;await f.tick();assert.equal(f.scheduled.at(-1),12000);
  f.state.advertisedPoll=500;await f.tick();assert.equal(f.scheduled.at(-1),500);
  f.state.advertisedPoll=0;await f.tick();assert.equal(f.scheduled.at(-1),12000);
  f.state.advertisedPoll=60000;await f.tick();assert.equal(f.scheduled.at(-1),20000);
  assert.equal((await f.send(open)).status,'completed');assert.equal(f.scheduled.at(-1),250);
});
