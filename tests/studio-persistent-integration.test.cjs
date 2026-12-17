'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const plain=v=>JSON.parse(JSON.stringify(v));
const event=()=>({addListener(){}});
function store(values={}){
  return {values, async get(key){return structuredClone(key==null?values:typeof key==='string'?{[key]:values[key]}:Object.fromEntries(key.map(k=>[k,values[k]])));},
    async set(data){Object.assign(values,structuredClone(data));},async remove(keys){for(const k of [keys].flat())delete values[k];},async clear(){for(const k of Object.keys(values))delete values[k];},async setAccessLevel(){}};
}
function worker(){
  const run='12345678-0000-4222-8222-123456789000',title='PURE Studio · '+run.slice(0,12),key='scope:'+run;
  const local=store({token:'fixture',enabled:true,[key]:{run,title,selected:'https://example.org/form'}});
  const session=store(),tabs=[{id:71,groupId:9,url:'https://example.org/list',title:'First'},{id:83,groupId:9,url:'https://example.org/form',title:'Unsubmitted form',active:true}];
  let created=0, snapshots=0, granted=true;
  const group={id:9,title,windowId:3};
  const chrome={storage:{local,session},action:{async setBadgeText(){}},runtime:{onMessage:event(),onStartup:event(),onInstalled:event()},alarms:{onAlarm:event(),create(){}},
    permissions:{onAdded:event(),onRemoved:event(),async contains(){return granted;}},
    tabs:{async get(id){const t=tabs.find(t=>t.id===id);if(!t)throw Error('Tab missing');return t;},async query(){return tabs;},async create(){created++;throw Error('Unexpected duplicate tab');}},
    tabGroups:{async query(){return [group];},async get(){return group;},async update(){}},
    scripting:{async executeScript(){snapshots++;return [{documentId:'doc1',result:{controls:[{ref:40}],title:'Existing form'}}];}}};
  const raw=read('chrome-extension/worker.js'),source=raw.slice(0,raw.lastIndexOf('void reconnect();'));
  const ctx=vm.createContext({chrome,URL,AbortSignal,fetch:async()=>({ok:true,json:async()=>({})}),setTimeout,clearTimeout});
  vm.runInContext(source+'\nthis.handlers={scope,act,connectionReady};',ctx);
  return {run,local,session,group,chrome,handlers:ctx.handlers,get created(){return created;},get snapshots(){return snapshots;},revoke(){granted=false;}};
}
test('restored Chrome group keeps selected tab even after session storage loss', async()=>{
  const w=worker(),scope=await w.handlers.scope({run_id:w.run});
  assert.equal(scope.id,83);assert.deepEqual(plain(scope.ids),[71,83]);
  const listed=await w.handlers.act({run_id:w.run,operation:'browser_tabs',args:{}},0);
  assert.equal(listed.tabs.find(t=>t.selected).title,'Unsubmitted form');
});
test('resuming existing destination does not create a new tab or reset the form',async()=>{
  const w=worker(),res=await w.handlers.act({run_id:w.run,operation:'browser_open',args:{url:'https://example.org/form'}},0);
  assert.equal(res.reused,true);assert.equal(w.created,0);assert.equal(w.snapshots,1);
  assert.equal(w.session.values['scope:'+w.run].id,83);
});
test('revoked Chrome permission remains revoked and prevents navigation',async()=>{
  const w=worker();w.revoke();assert.equal(await w.handlers.connectionReady(),false);
  await assert.rejects(w.handlers.act({run_id:w.run,operation:'browser_open',args:{url:'https://example.org/form'}},0));
  assert.equal(w.created,0);assert.equal(w.local.values.enabled,false);
});
test('local router uses live inventory, excludes embeddings and prioritizes coding',()=>{
  const ctx=vm.createContext({window:{}});vm.runInContext(read('admin-studio-local.js'),ctx);
  const rank=ctx.window.PureStudioLocal.rankInstalledLocal;
  const model=(id,bytes)=>({id,bytes,digest:'a'.repeat(64)});
  const rows=[model('gemma3:4b',3e9),model('qwen2.5-coder:7b',5e9),model('qwen3:0.6b',5e8),model('nomic-embed-text:latest',3e8),model('remote:cloud',9e9),model('gpt-oss:20b',14e9)];
  assert.equal(rank(rows,'hello')[0].id,'qwen3:0.6b');
  assert.equal(rank(rows,'debug a javascript repository')[0].id,'qwen2.5-coder:7b');
  assert.equal(rank(rows,'analyze and calculate')[0].id,'gpt-oss:20b');
  assert.ok(rank(rows,'hello').every(r=>!r.id.includes('embed')&&!r.id.includes('cloud')));
});
test('browser requests support answer choices, while secret fields stay manual',()=>{
  const src=read('lib/studio-agent.js').split('function chromeInputRequest(raw) {')[1].split('\nfunction publicRun')[0];
  const parse=new Function('safeText','raw',src.replace(/\}\s*$/,'')); // function body, use actual production parser
  const input=(v)=>parse((v,n)=>String(v).slice(0,n),JSON.stringify(v));
  assert.deepEqual(input({kind:'yesno',question:'Submit the form?'}),{kind:'yesno',question:'Submit the form?'});
  assert.deepEqual(input({kind:'choice',question:'Which country?',options:['Canada','USA']}),{kind:'choice',question:'Which country?',options:['Canada','USA']});
  assert.equal(input({kind:'text',question:'Enter the verification code'}).kind,'manual');
});
test('Mac launch configuration preserves paths, starts at login and restarts failed process',()=>{
  const {makeServicePlist}=require('../companion/companion.cjs');
  const xml=makeServicePlist('/path & one/node','/path <two>/companion.cjs','/tmp/log','/tmp/error');
  assert.match(xml,/<key>RunAtLoad<\/key><true\/>/);
  assert.match(xml,/<key>SuccessfulExit<\/key><false\/>/);
  assert.match(xml,/\/usr\/bin\/caffeinate/);
  assert.match(xml,/&amp; one\/node/);assert.match(xml,/&lt;two&gt;/);
});
