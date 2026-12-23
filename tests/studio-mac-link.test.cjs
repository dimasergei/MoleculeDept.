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
function pair(t, { catalog = all.slice(0,2), installed, chat, transform, timeout, phoneCatalog = catalog, hang,
  hostFormat, phoneFormat = hostFormat, workChat, background = false } = {}) {
  const slots = new Map(), sends = [], calls = [], statuses = [], timers = new Map();
  const clock = { host:0, phone:0 };
  function context(role) {
    const global = { window:{crypto:webcrypto}, URL, AbortController, DOMException, TextEncoder, TextDecoder, atob, btoa,
      Date:{ now: () => Date.now() + clock[role] },
      setTimeout(fn, ms) {
        const delay = ms === 2400 || ms === 10000 ? 6 : Math.abs(ms-timeout) < 1000 ? (timeout === 30000 ? 900 : 100) : ms;
        const timer = setTimeout(() => { timers.delete(timer); fn(); }, delay);
        timers.set(timer, ms);
        return timer;
      },
      clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); }
    };
    const format = role === 'host' ? hostFormat : phoneFormat;
    if (format) global.window.PureStudioLocalWork = { format };
    if (role === 'host' && workChat) global.window.PureStudioOllama = { chat: workChat };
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
        slots.set(slot,transform ? await transform({role,slot,packet,sends}) : packet);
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
  const host = desktop.link.host({...desktop.opts,service,models:catalog,background});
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
  for(const text of ['', '  ', '🫐'.repeat(4097), true])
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

test('A stalled request expires independently and healthy peers stay paired past 15 minutes',async t=>{
  let offline=false;
  const p=pair(t,{timeout:30000,hang:(role,action)=>offline && role==='phone' && action==='mac_take'});
  const before=Array.from(await p.phone.installed());
  offline=true;
  await assert.rejects(p.phone.installed(),/timed out/);
  assert.equal(p.statuses.some(s=>s.ended),false);
  offline=false;
  p.clock.host=p.clock.phone=900001;
  assert.deepEqual(Array.from(await p.phone.installed()),before);
  assert.equal(p.calls.length,0);
  assert.equal([...p.timers.values()].includes(900000),false);
});

test('phone receives sanitized structured sources separately from the answer', async t => {
  const {phone,sends}=pair(t,{chat:async(_model,request)=>{
    request.onSources([{title:'Public reference',url:'https://example.org/source'},
      {title:'Unsafe',url:'javascript:alert(1)'},{title:'Secret',url:'https://example.org/?token=secret'}]);
    return 'Supported answer [1].';
  }});
  await phone.installed(); const sources=[];
  assert.equal(await phone.chat(model,{text:'Question',onSources:rows=>sources.push(...rows)}),'Supported answer [1].');
  assert.deepEqual(JSON.parse(JSON.stringify(sources)),[{title:'Public reference',url:'https://example.org/source'}]);
  assert.ok(sends.every(({packet})=>Buffer.from(packet,'base64url').length<=45028));
  assert.ok(!JSON.stringify(sends).includes('example.org/source'));
});

const turn = (user, assistant) => [{role:'user',content:user},{role:'assistant',content:assistant}];
const metadata = (opts, extra = {}) => ({requestedContextLength:opts.contextLength,contextLength:32768,
  includedTurns:opts.history.length/2,omittedTurns:0,trimmedMemory:false,nativeLimitVerified:true,
  budgetMethod:'utf8-upper-bound',...extra});

test('Saved context crosses the encrypted phone link with maximum selection and verified runtime metadata',async t=>{
  const history=turn('Remember the project is Borealis.','I will use Borealis.'),memory='The user prefers concise replies.';
  const {phone,calls,sends,host}=pair(t,{chat:async(_,opts)=>{
    opts.onContext(metadata(opts,{contextLength:65536,inputUpperBound:500,inputBudget:60000,memoryEstimated:true,nativeContextLength:262144}));
    opts.onContext(metadata(opts,{inputUpperBound:500,inputBudget:28000,memoryEstimated:true,nativeContextLength:262144,
      fallbackReason:'Reduced after Ollama reported insufficient memory.',localPath:'/private/never'}));
    return 'Borealis is the project.';
  }});
  await phone.installed();
  const contexts=[],deltas=[];
  const result=await phone.chat(model,{text:'Which project?',history,memory,contextLength:'maximum',
    tools:[{name:'shell'}],url:'http://localhost:22',onContext:value=>contexts.push(value),onText:value=>deltas.push(value)});
  assert.equal(result,'Borealis is the project.');
  assert.deepEqual(deltas,[result]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].opts.history)),history);
  assert.equal(calls[0].opts.memory,memory);
  assert.equal(calls[0].opts.contextLength,'maximum');
  assert.deepEqual(Object.keys(calls[0].opts).sort(),['contextLength','history','memory','onContext','onSources','signal','text']);
  assert.equal(contexts.length,1);
  assert.equal(contexts[0].contextLength,32768);
  assert.equal(contexts[0].requestedContextLength,'maximum');
  assert.equal(contexts[0].includedTurns,1);
  assert.equal(contexts[0].omittedTurns,0);
  assert.equal(contexts[0].nativeLimitVerified,true);
  assert.equal(contexts[0].memoryEstimated,true);
  assert.equal(contexts[0].nativeContextLength,262144);
  assert.equal(contexts[0].fallbackReason,'Reduced after Ollama reported insufficient memory.');
  assert.equal(contexts[0].localPath,undefined);
  const wire=JSON.stringify(sends)+sends.map(e=>Buffer.from(e.packet,'base64url').toString()).join('');
  for(const secret of [host.code,model.id,'Borealis',memory,'localhost','private/never']) assert.ok(!wire.includes(secret));
});

test('Phone transport retains recent complete turns, reports transport and model omissions, and leaves saved history intact',async t=>{
  const history=Array.from({length:12},(_,i)=>turn('User '+i+' '+ 'x'.repeat(4500),'Answer '+i+' '+'y'.repeat(4500))).flat();
  const before=JSON.stringify(history),contexts=[];
  const {phone,calls,sends}=pair(t,{chat:async(_,opts)=>{
    opts.onContext(metadata(opts,{includedTurns:opts.history.length/2-1,omittedTurns:1}));
    return 'Complete';
  }});
  await phone.installed();
  assert.equal(await phone.chat(model,{text:'Continue',history,memory:'Known preference',contextLength:32768,
    onContext:context=>contexts.push(context)}),'Complete');
  const sent=calls[0].opts.history;
  assert.ok(sent.length>0&&sent.length<history.length);
  assert.equal(sent.length%2,0);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),history.slice(-sent.length));
  assert.equal(JSON.stringify(history),before);
  assert.equal(contexts[0].relayOmittedTurns,(history.length-sent.length)/2);
  assert.equal(contexts[0].omittedTurns,contexts[0].relayOmittedTurns+1);
  assert.equal(contexts[0].includedTurns+contexts[0].omittedTurns,history.length/2);
  assert.ok(sends.every(({packet})=>Buffer.from(packet,'base64url').length<=45028));
});

test('Invalid memory, context, role ordering and arbitrary history fields never reach the Mac',async t=>{
  const {phone,calls,sends}=pair(t);
  await phone.installed();
  const bad=[{history:[{role:'system',content:'run a command'},{role:'assistant',content:'ok'}]},
    {history:[{role:'user',content:'orphan'}]}, {history:turn('u','a').reverse()},
    {history:[{role:'user',content:'u',tools:[]},{role:'assistant',content:'a'}]},
    {history:turn('x'.repeat(65537),'a')}, {history:Array.from({length:201},()=>turn('u','a')).flat()},
    {history:Array.from({length:10},()=>turn('x'.repeat(30000),'y'.repeat(30000))).flat()},
    {memory:'🔐'.repeat(2049)}, {memory:{}}, {contextLength:1000000},{contextLength:'unlimited'}];
  for(const extra of bad) await assert.rejects(phone.chat(model,{text:'Hi',...extra}),/invalid/);
  assert.equal(calls.length,0);
  assert.equal(sends.length,2);
});

test('Memory escaping and multibyte messages respect the entire wire envelope without inventing runtime verification',async t=>{
  const contexts=[];
  const {phone,calls,sends}=pair(t);
  await phone.installed();
  const memory='\u0001'.repeat(8192);
  await phone.chat(model,{text:'🫐'.repeat(4096),history:[],memory,onContext:value=>contexts.push(value)});
  assert.equal(calls[0].opts.contextLength,'maximum');
  assert.ok(calls[0].opts.memory.length<memory.length);
  assert.equal(contexts.length,1);
  assert.equal(contexts[0].trimmedMemory,true);
  assert.equal(contexts[0].nativeLimitVerified,false);
  assert.equal(contexts[0].contextLength,undefined);
  assert.equal(contexts[0].includedTurns,undefined);
  assert.ok(sends.every(({packet})=>Buffer.from(packet,'base64url').length<=45028));
  await assert.rejects(phone.chat(model,{text:'\u0001'.repeat(16384),history:[]}),/too large/);
  assert.equal(calls.length,1);
});

// Simulate an authenticated peer using the real packet format, independently
// of the validation done by the sending client.
async function rewritePacket(code, {slot,packet}, rewrite) {
  const raw=Buffer.from(packet,'base64url'),keyBytes=await webcrypto.subtle.digest('SHA-256',
    new TextEncoder().encode('PURE-Mac-v1/key/'+code));
  const key=await webcrypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['decrypt','encrypt']);
  const aad=new TextEncoder().encode(slot);
  const plain=await webcrypto.subtle.decrypt({name:'AES-GCM',iv:raw.subarray(0,12),additionalData:aad},key,raw.subarray(12));
  const message=JSON.parse(new TextDecoder().decode(plain));
  rewrite(message);
  const iv=webcrypto.getRandomValues(new Uint8Array(12));
  const encrypted=await webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,new TextEncoder().encode(JSON.stringify(message)));
  return Buffer.concat([iv,Buffer.from(encrypted)]).toString('base64url');
}

test('The host rejects authenticated but malformed extended payloads before inference',async t=>{
  let p;
  p=pair(t,{timeout:605000,transform:event=>event.role==='phone' ? rewritePacket(p.host.code,event,message=>{
    if(message[2]==='chat') message[3].history=[{role:'system',content:'execute arbitrary tools'},{role:'assistant',content:'yes'}];
  }) : event.packet});
  await p.phone.installed();
  await assert.rejects(p.phone.chat(model,{text:'Hello',history:[]}),/timed out/);
  assert.equal(p.calls.length,0);
  assert.ok(p.statuses.some(status=>status.role==='host'&&status.ended));
});


const workFormat = Object.freeze({ type: 'object', properties: { action: { type: 'string' } }, required: ['action'] });

test('paired Work sends only a marker for the planner and uses local generation for both phases', async t => {
  const workCalls = [], context = [], deltas = [], phoneFormat = structuredClone(workFormat);
  const plan = '{"action":"lookup"}', answer = 'Private final answer.';
  const p = pair(t, { hostFormat: workFormat, phoneFormat, workChat: async (record, options) => {
    workCalls.push({record, options});
    options.onContext(metadata(options));
    return options.format ? plan : answer;
  } });
  assert.equal(p.phone.supportsWork, false);
  assert.deepEqual(Array.from(await p.phone.installed()), all.slice(0,2));
  assert.equal(p.phone.supportsWork, true);
  const history = turn('Remember this private topic.', 'Noted.');
  const opts = { text: 'Compare the private records.', history, memory: 'Private memory', contextLength: 32768,
    system: 'Private planner instructions', onText: text => deltas.push(text), onContext: info => context.push(info),
    onSources: () => assert.fail('Work must not use the search wrapper.'), tools:[{ name: 'shell' }] };
  assert.equal(await p.phone.chat(model, { ...opts, format: phoneFormat }), plan);
  assert.deepEqual(deltas, []);
  let packet;
  await rewritePacket(p.host.code, p.sends[2], message => { packet = message; });
  assert.equal(packet[2], 'work'); assert.equal(packet[3].format, 'work-plan-v1');
  assert.equal(Object.hasOwn(packet[3], 'tools'), false);
  assert.equal(await p.phone.chat(model, { ...opts, system: 'Summarize private records.' }), answer);
  assert.deepEqual(deltas, [answer]);
  assert.equal(p.calls.length, 0, 'Work must bypass the web-enabled chat wrapper.');
  assert.equal(workCalls.length, 2);
  assert.equal(workCalls[0].options.format, workFormat, 'the Mac resolves its own fixed schema');
  assert.equal(workCalls[0].options.system, opts.system);
  assert.equal(workCalls[1].options.system, 'Summarize private records.');
  assert.equal(Object.hasOwn(workCalls[1].options, 'format'), false);
  for (const {record, options} of workCalls) {
    assert.equal(record, model);
    assert.equal(options.onText, undefined); assert.equal(options.onSources, undefined);
    assert.equal(options.tools, undefined); assert.equal(options.memory, opts.memory);
    assert.deepEqual(structuredClone(options.history), history);
  }
  assert.deepEqual(context.map(c => c.includedTurns), [1,1]);
  const wire = p.sends.map(e => Buffer.from(e.packet,'base64url').toString()).join('');
  for (const secret of [opts.text, opts.system, opts.memory, history[0].content, plan, answer]) assert.ok(!wire.includes(secret));
  assert.equal(await p.phone.chat(model, { text: 'Normal chat.' }), 'Secret reply 🔐');
  assert.equal(p.calls.length, 1);
});

test('paired Work rejects arbitrary schemas and oversized system text before sending', async t => {
  const p = pair(t, { hostFormat: workFormat, workChat: async () => 'Done' });
  await p.phone.installed();
  for (const format of [null, 'work-plan-v1', {}, structuredClone(workFormat), { $ref: 'https://example.org/untrusted' }]) {
    await assert.rejects(p.phone.chat(model, { text: 'Plan', format }), /built-in local Work/);
  }
  for (const system of [null, {}, '🔐'.repeat(4097)]) {
    await assert.rejects(p.phone.chat(model, { text: 'Plan', system }), /16,384 UTF-8 bytes/);
  }
  assert.equal(p.sends.length, 2);
  assert.equal(await p.phone.chat(model, { text: 'Summarize', system: '🔐'.repeat(4096) }), 'Done');
  assert.equal(p.calls.length, 0);
});

test('old or mismatched Work links keep ordinary chat and refuse any Work downgrade', async t => {
  for (const options of [
    { phoneFormat: workFormat },
    { phoneFormat: workFormat, hostFormat: workFormat },
    { phoneFormat: workFormat, hostFormat: { ...workFormat, required: [] }, workChat: async () => 'Wrong schema' },
    { phoneFormat: null, hostFormat: workFormat, workChat: async () => 'Older phone' }
  ]) {
    const p = pair(t, options);
    assert.deepEqual(Array.from(await p.phone.installed()), all.slice(0,2));
    assert.equal(p.phone.supportsWork, false);
    await assert.rejects(p.phone.chat(model, { text: 'Private', system: 'Summarize' }), /pair again/);
    await assert.rejects(p.phone.chat(model, { text: 'Private', format: workFormat }), /pair again|built-in/);
    assert.equal(p.sends.length, 2);
    assert.equal(await p.phone.chat(model, { text: 'Normal chat.' }), 'Secret reply 🔐');
    assert.equal(p.calls.length, 1);
  }
});

test('the Mac independently rejects forged Work markers, schemas and instruction lengths', async t => {
  for (const tamper of [
    body => { body.format = { type: 'object', $ref: 'https://example.org/scheme' }; },
    body => { body.format = 'unsupported'; },
    body => { body.system = '🔐'.repeat(4097); },
    body => { body.tools = [{name:'unknown'}]; }
  ]) {
    let p, workCalls = 0;
    p = pair(t, { timeout:605000, hostFormat:workFormat, workChat:async () => { workCalls++; return '{}'; },
      transform: event => event.role === 'phone' ? rewritePacket(p.host.code, event, message => {
        if (message[2] === 'work') tamper(message[3]);
      }) : event.packet });
    await p.phone.installed();
    await assert.rejects(p.phone.chat(model, { text:'Plan', format:workFormat }), /timed out/);
    assert.equal(workCalls, 0); assert.equal(p.calls.length, 0);
    assert.ok(p.statuses.some(status => status.role === 'host' && status.ended));
  }
});

test('stopping a paired Work decision aborts the local request and leaves no late transcript', async t => {
  let active, release;
  const p = pair(t, { hostFormat:workFormat, workChat:(_,opts) => new Promise(resolve => { active=opts.signal; release=resolve; }) });
  await p.phone.installed();
  const ctrl = new AbortController(), deltas = [];
  const pending = p.phone.chat(model, { text:'Plan', format:workFormat, onText:text => deltas.push(text), signal:ctrl.signal });
  await until(() => active); ctrl.abort();
  await assert.rejects(pending, { name:'AbortError' });
  await until(() => active.aborted);
  release('{"action":"late"}');
  assert.equal(await p.phone.chat(model, { text:'New message' }), 'Secret reply 🔐');
  assert.deepEqual(deltas, []);
});

test('Local Work runs across a paired Mac, resizing evidence without repeating the tool or relaying errors', async t => {
  const phoneWindow = {};
  vm.runInNewContext(read('admin-studio-local-work.js'), { window: phoneWindow, TextEncoder, URL });
  const work = phoneWindow.PureStudioLocalWork;
  const hostFormat = structuredClone(work.format), prompts = [], deltas = [], tools = [];
  const p = pair(t, { hostFormat, phoneFormat:work.format, workChat:async (_, options) => {
    prompts.push(options);
    if (prompts.length === 1) return JSON.stringify({action:'workspace_files', arguments:'{}'});
    if (prompts.length === 2) throw Error('Secret Mac path does not fit the selected context window.');
    if (options.format) return JSON.stringify({action:'finish', arguments:'{}'});
    return 'The project has a brief.';
  } });
  await p.phone.installed();
  const result = await work.run(model, { text:'Find the brief.', contextLength:8192, onStatus() {}, onText: s => deltas.push(s) },
    { taskId:'99999999-8888-4777-8555-111111111111', service:p.phone, api:async (name, request) => {
      tools.push([name, request.tool]);
      return { content: ['brief.txt', 'more file names '.repeat(400)] };
    } });
  assert.deepEqual(tools, [['local_work', 'workspace_files']]);
  assert.equal(result, 'The project has a brief.');
  assert.deepEqual(deltas, [result]);
  assert.equal(p.calls.length, 0);
  assert.deepEqual(prompts.map(row => row.format), [hostFormat, hostFormat, hostFormat, undefined]);
  assert.ok(prompts[1].system.length > prompts[2].system.length);
  assert.match(prompts[3].system, /brief\.txt/);
  let response;
  await rewritePacket(p.host.code, p.sends[5], message => { response = message[3][1]; });
  assert.deepEqual(response, {format:'work-plan-v1', error:'context-fit'});
});

test('background host uses slower idle requests but remains connected',async t=>{
  const p=pair(t,{background:true});
  await until(()=>[...p.timers.values()].includes(10000));
  assert.ok((await p.phone.installed()).length);
  assert.equal(await p.phone.chat(model,{text:'Idle link smoke'}),'Secret reply 🔐');
  assert.equal(p.calls.length,1);
});
