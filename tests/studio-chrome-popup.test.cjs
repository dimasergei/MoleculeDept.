'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const html=fs.readFileSync(require.resolve('../chrome-extension/controls.html'),'utf8');
const js=fs.readFileSync(require.resolve('../chrome-extension/controls.js'),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(initial={}, granted=true) {
  const data={...initial}, events=[], els=new Map([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],{}]));
  const signal={addListener(){}};
  let refresh;
  const chrome={storage:{local:{get:async()=>({...data})},session:{get:async()=>({})},onChanged:{addListener:fn=>{refresh=fn;}}},
    permissions:{contains:async()=>granted,onAdded:signal,onRemoved:signal,request:async()=>{events.push('request');return granted;}},
    runtime:{getManifest:()=>({version:'0.3.7'}),sendMessage:async({op})=>{
      events.push(op);
      if (op==='start') data.stopped=false;
      if (op==='stop') data.stopped=true;
      return {ok:true};
    }}};
  vm.runInNewContext(js,{chrome,document:{getElementById:id=>els.get(id)}});
  return {at:id=>els.get(id),data,events,refresh};
}
test('paired popup shows version, site access and recovery controls',async()=>{
  const f=fixture({token:'synthetic'}); await settle();
  assert.match(f.at('version').textContent,/0\.3\.7/);
  assert.match(f.at('site').textContent,/On all sites/);
  assert.match(f.at('connection').textContent,/Waiting/);
  assert.equal(f.at('reconnect').hidden,false);
  await f.at('reconnect').onclick();
  assert.deepEqual(f.events,['activate']);
  f.data.bridgePollError=true;f.refresh();await settle();
  assert.match(f.at('connection').textContent,/Cannot reach/);
  f.data.bridgePollError=false;f.data.bridgePollAt=Date.now();f.refresh();await settle();
  assert.match(f.at('connection').textContent,/Connected to Studio/);
});
test('Stop and Resume remain in the popup and never request site access',async()=>{
  const f=fixture({token:'synthetic',bridgePollAt:Date.now()}); await settle();
  assert.equal(f.at('stop').hidden,false);
  await f.at('stop').onclick();
  assert.equal(f.at('start').hidden,false);
  assert.match(f.at('connection').textContent,/stopped/);
  await f.at('start').onclick();
  assert.equal(f.at('stop').hidden,false);
  assert.deepEqual(f.events,['stop','start']);
});
test('permission prompt needs an explicit click and never implies success',async()=>{
  const f=fixture({token:'synthetic',bridgePollAt:Date.now()},false); await settle();
  assert.equal(f.at('access').hidden,false);
  assert.equal(f.at('reconnect').hidden,true);
  assert.match(f.at('connection').textContent,/withholding/);
  assert.deepEqual(f.events,[]);
  await f.at('grant').onclick();
  assert.match(f.at('status').textContent,/not granted/);
  assert.deepEqual(f.events,['request']);
});
test('expired pairing is displayed separately from general connectivity',async()=>{
  const f=fixture({last:'Pairing no longer valid. Create a new Studio code.'}); await settle();
  assert.equal(f.at('setup').hidden,false);
  assert.match(f.at('connection').textContent,/Pairing expired/);
  assert.deepEqual(f.events,[]);
});
