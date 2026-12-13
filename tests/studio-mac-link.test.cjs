'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const source = read('admin-studio-mac-link.js');
const window = {};
vm.runInNewContext(read('admin-studio-local-models.js'), { window });
const all = Array.from(window.PureStudioLocalModels);
const model = all[0];
async function until(test) {
  for (let i = 0; i < 400; i++) {
    if (test()) return;
    await sleep(5);
  }
  assert.fail('timed out waiting for test mailbox');
}

// Two browser realms with no storage, network or credential APIs. Only the
// authenticated one-time relay is shared. All crypto uses real Web Crypto.
function pair(t, { catalog = all.slice(0,2), installed, chat, transform, timeout, phoneCatalog = catalog, hang } = {}) {
  const slots = new Map(), sends = [], calls = [], statuses = [], timers = new Map();
  const clock = { host:0, phone:0 };
  function context(role) {
    const global = { window:{crypto:webcrypto}, AbortController, DOMException, TextEncoder, TextDecoder, atob, btoa,
      Date:{ now: () => Date.now() + clock[role] },
      setTimeout(fn, ms) {
        const delay = ms === 2400 ? 6 : Math.abs(ms-timeout) < 1000 ? 100 : ms;
        const timer = setTimeout(() => { timers.delete(timer); fn(); }, delay);
        timers.set(timer, ms);
        return timer;
      },
      clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); }
    };
    vm.runInNewContext(source, global);
    const api = async (action, body, {signal}) => {
      assert.equal(signal.aborted, false);
      if (hang?.(role, action)) return new Promise(() => {});
      const {slot,packet} = body;
      assert.match(slot,/^[a-f0-9]{64}$/);
      if (action === 'mac_send') {
        assert.deepEqual(Object.keys(body),['slot','packet']);
        assert.match(packet,/^[A-Za-z0-9_-]{40,62000}$/);
        assert.equal(Buffer.from(packet,'base64url').toString('base64url'),packet);
        assert.equal(slots.has(slot),false);
        sends.push({role,slot,packet});
        slots.set(slot,transform ? transform({role,slot,packet,sends}) : packet);
        return {ok:true};
      }
      assert.equal(action,'mac_take');
      assert.deepEqual(Object.keys(body),['slot']);
      const result = slots.get(slot) ?? null;
      slots.delete(slot);
      return {packet:result};
    };
    return {link:global.window.PureStudioMacLink, opts:{api,onStatus:(message,ended)=>statuses.push({role,message,ended})}};
  }
  const desktop = context('host'), mobile = context('phone');
  const service = {
    installed: installed || (async () => catalog),
    chat: async (m,opts) => {
      calls.push({m,opts});
      return chat ? chat(m,opts) : 'Secret reply 🔐';
    }
  };
  const host = desktop.link.host({...desktop.opts,service,models:catalog});
  const join = code => mobile.link.join({...mobile.opts,code,models:phoneCatalog});
  const phone = join(host.code.toUpperCase().match(/.{4}/g).join(' - '));
  t.after(async () => {
    host.close(); phone.close();
    await until(() => !timers.size);
  });
  return {host,phone,join,clock,timers,slots,sends,calls,statuses};
}

test('Mac link fits every build and sends only authenticated opaque data, with reply slots unique per request', async t => {
  const {host,phone,calls,sends,slots} = pair(t,{catalog:all});
  assert.match(host.code,/^[0-9a-f]{32}$/);
  const local = await phone.installed();
  assert.deepEqual(Array.from(local,x=>x.digest),all.map(x=>x.digest));
  const deltas=[];
  const text='Private phone text 🫐';
  const result=await phone.chat({...model, url:'https://example.test'}, {
    text, tools:[{name:'shell'}], messages:[{content:'previous'}], onText:delta=>deltas.push(delta)
  });
  assert.equal(result,'Secret reply 🔐');
  assert.deepEqual(deltas,[result]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].m,model);
  assert.deepEqual(Object.keys(calls[0].opts).sort(),['signal','text']);
  assert.equal(calls[0].opts.text,text);
  assert.equal(sends.length,4);
  assert.equal(sends[0].slot,sends[2].slot);
  assert.notEqual(sends[1].slot,sends[3].slot);
  assert.equal(slots.size,0);
  const wire=JSON.stringify(sends)+sends.map(e=>Buffer.from(e.packet,'base64url').toString()).join('');
  for(const secret of [host.code,model.id,model.digest,text,result,'previous','example.test']) assert.ok(!wire.includes(secret));
});

test('Mac and phone intersect matching pins only, reject bad codes, uninstalled models, identity swaps and oversized input',async t=>{
  const {phone,join,sends,calls}=pair(t,{catalog:all.slice(0,4),phoneCatalog:all.slice(0,3),installed:async()=>[
    {...model,id:model.id.toUpperCase()}, {...all[1],id:'different:tag'}, {...all[2],digest:'f'.repeat(64)}, all[3],all[5]
  ]});
  assert.throws(()=>join('123456'),/32-character/);
  assert.throws(()=>join('x'.repeat(32)),/32-character/);
  await assert.rejects(phone.chat(model,{text:'Hi'}),/verified/);
  assert.deepEqual(Array.from(await phone.installed()),[model]);
  for(const m of [all[1],all[2],all[3],all[5],{...model,id:'other:alias'}])
    await assert.rejects(phone.chat(m,{text:'Hi'}),/verified/);
  for(const text of ['', '  ', '🫐'.repeat(769), true])
    await assert.rejects(phone.chat(model,{text}),/bytes/);
  const ctrl=new AbortController(); ctrl.abort();
  await assert.rejects(phone.chat(model,{text:'no',signal:ctrl.signal}),{name:'AbortError'});
  assert.equal(calls.length,0);assert.equal(sends.length,2);
});

test('Tampered and cross-slot ciphertext never authenticates, and closes the affected channel',async t=>{
  for(const mode of ['tamper','wrongSlot']) {
    const {phone,statuses,calls}=pair(t,{transform:({role,packet,sends})=>{
      if(role!=='host')return packet;
      return mode==='tamper' ? (packet[0]==='A'?'B':'A')+packet.slice(1) : sends[0].packet;
    }});
    await assert.rejects(phone.installed(),/Could not verify/);
    assert.equal(statuses.filter(x=>x.role==='phone'&&x.ended).length,1);
    await assert.rejects(phone.installed(),{name:'AbortError'});
    assert.equal(calls.length,0);
  }
});

test('A replay cannot invoke a second inference, and an expired message is rejected before the Mac processes it',async t=>{
  const {phone,clock,sends,slots,calls,statuses}=pair(t);
  await phone.installed();
  await phone.chat(model,{text:'one'});
  const replay=sends[2];
  slots.set(replay.slot,replay.packet);
  await until(()=>!slots.size);
  clock.host=80000;
  slots.set(replay.slot,replay.packet);
  await until(()=>statuses.some(x=>x.ended&&x.role==='host'));
  assert.equal(calls.length,1);
});

test('Phone Stop signals the running Mac, ignores late output and allows another request',async t=>{
  let resolve, count=0;
  const {phone,calls}=pair(t,{chat:async()=>++count===1?new Promise(r=>{resolve=r;}):'fresh'});
  await phone.installed();
  const ctrl=new AbortController(), deltas=[];
  const pending=phone.chat(model,{text:'stop me',signal:ctrl.signal,onText:v=>deltas.push(v)});
  await until(()=>calls.length===1);
  await assert.rejects(phone.installed(),/Wait/);
  ctrl.abort();
  await assert.rejects(pending,{name:'AbortError'});
  await until(()=>calls[0].opts.signal.aborted);
  resolve('stale');
  assert.equal(await phone.chat(model,{text:'try again'}),'fresh');
  assert.deepEqual(deltas,[]);
});

test('Closing a running host aborts local generation, and closing the phone cancels its response polling',async t=>{
  const {host,phone,calls,statuses}=pair(t,{chat:(_,opts)=>new Promise(resolve=>opts.signal.addEventListener('abort',()=>resolve('late')))});
  await phone.installed();
  const reply=phone.chat(model,{text:'cancel',onText:()=>assert.fail('received late answer')});
  await until(()=>calls.length===1);
  host.close();
  assert.equal(calls[0].opts.signal.aborted,true);
  phone.close();
  await assert.rejects(reply,{name:'AbortError'});
  assert.equal(statuses.filter(s=>s.ended).length,0);
});

test('Aborting a stalled relay call releases the phone even if session recovery ignores the network signal',async t=>{
  let stalled=false;
  const {phone}=pair(t,{hang:(role,action)=>{if(role==='phone'&&action==='mac_take')return stalled=true;}});
  const controller=new AbortController();
  const pending=phone.installed(controller.signal);
  await until(()=>stalled);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
});

test('Local errors are redacted and only the Mac can approve the final installed version',async t=>{
  const {phone,sends}=pair(t,{chat:async()=>{throw Error('private file path');}});
  await phone.installed();
  await assert.rejects(phone.chat(model,{text:'Hi'}),/could not finish/);
  assert.ok(!JSON.stringify(sends).includes('private file path'));
});

test('The connection timeout, session deadline and suspended-tab expiry all end the link',async t=>{
  const p=pair(t,{timeout:30000});
  p.host.close();
  await assert.rejects(p.phone.installed(),/timed out/);
  assert.ok(p.statuses.some(s=>s.ended&&s.role==='phone'));
  const q=pair(t,{timeout:900000});
  await until(()=>q.statuses.filter(s=>s.ended).length===2);
  assert.equal(q.timers.size,0);
  const r=pair(t);
  await r.phone.installed();
  r.clock.phone=900001;
  await assert.rejects(r.phone.chat(model,{text:'stale'}),{name:'AbortError'});
  assert.ok(r.statuses.some(s=>s.ended&&s.role==='phone'));
  assert.equal(r.calls.length,0);
});
