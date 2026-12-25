'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture}=require('./helpers/studio-storage-fixture.cjs');
const {ownerHash}=require('../lib/admin-auth');
const devices=require('../lib/studio-devices');
const {createStudioStore}=require('../lib/studio-store');
const env={SITE_URL:'https://getpurelabs.com',ADMIN_AUTH_EMAIL:'device-fixture@example.test',ADMIN_AUTH_SIGNING_SECRET:'synthetic-device-fixture-signing-secret'.repeat(3)};
let f,deps;
test.before(async()=>{f=await fixture({actorOwnerHash:ownerHash(env)});});
test.beforeEach(async()=>{await f.reset();deps={db:f.db,env,actor:f.actor,pollHoldMs:0};});
test.after(async()=>{await f?.pg.close();});
async function paired(capabilities=['files','browser']){const started=await devices.pairStart({name:'Fixture computer',allow_files:capabilities.includes('files'),allow_shell:capabilities.includes('shell'),allow_browser:capabilities.includes('browser')},deps);const exchange=await devices.exchange({pairing_code:started.pairing_code,roots:['/synthetic/work'],capabilities,platform:'fixture'},deps);const req={headers:{authorization:'Bearer '+exchange.device_token}},device=await devices.authenticate(req,{db:f.db,env});return{started,exchange,req,device};}
async function running(){const thread=await f.thread(),created=await f.store.startRun({threadId:thread.id,expectedThreadVersion:thread.version,requestId:randomUUID(),mode:'work',text:'Synthetic local work.',routing:{mode:'auto_free'}});return{thread,run:created.run};}
test('offline queued work reports the real device state and resumes on the same device poll',async()=>{
const p=await paired(),r=await running(),args=command(p,r),current=await f.store.recordGet({namespace:'device',key:p.device.key});
await f.store.recordPut({namespace:'device',key:p.device.key,version:current.version,value:{...current.value,last_seen_at:new Date(Date.now()-120000).toISOString()}});
const queued=await devices.queue(args,deps);assert.equal(queued.content.connection_state,'offline');assert.equal(queued.content.status,'queued');assert.equal(queued.content.device,'Fixture computer');assert.equal(queued.content.operation,'read_file');
assert.equal((await devices.poll(p.device,deps)).job.id,queued.job_id);const active=await devices.queue(args,deps);assert.equal(active.content.connection_state,'online');assert.equal(active.content.status,'running');assert.equal((await f.store.recordList({namespace:'job'})).length,1);
});
function command(p,r,extra={}){return{device_id:p.device.key,operation:'read_file',args:{path:'supplier.txt',offset:0},run_id:r.run.id,thread_id:r.thread.id,idempotency_key:randomUUID(),...extra};}
async function handle(action,body={},options={}){const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};await devices.handle({method:options.method||'POST',headers:{'content-type':'application/json',...(options.token?{authorization:'Bearer '+options.token}:{})},body},res,new URLSearchParams({studio:action}),{db:f.db,env,...(Object.hasOwn(options,'actor')?{actor:options.actor}:{}),...(options.deps||{})});return res;}
test('pairing consumes one code and stores only a token hash with narrowed permissions',async()=>{
const p=await paired(['files']);assert.deepEqual(p.exchange.device.capabilities,['files']);assert.ok(!JSON.stringify(p.exchange.device).includes('token_hash'));assert.ok(!JSON.stringify(p.device.value).includes(p.exchange.device_token.split('.')[1]));
await assert.rejects(devices.exchange({pairing_code:p.started.pairing_code,roots:['/synthetic/work'],capabilities:['files']},deps),{code:'PAIRING_INVALID'});
await assert.rejects(devices.authenticate({headers:{authorization:'Bearer '+p.device.key+'.'+'x'.repeat(43)}},{db:f.db,env}),{code:'DEVICE_UNAUTHORIZED'});
assert.equal((await handle('devices',undefined,{method:'GET',actor:f.actor})).body.devices.length,1);
for(const actor of [null,{...f.actor,role:'TEAM'},{...f.actor,impersonating:true},{...f.actor,method:'header'}])assert.equal((await handle('device_pair_start',{allow_files:true},{actor})).statusCode,403);
});
test('job creation and claims are once-only across concurrent retries and JSONB argument ordering',async()=>{
const p=await paired(),r=await running(),args=command(p,r,{args:{z:1,path:'supplier.txt',nested:{z:2,a:3}}});const queued=await Promise.all([devices.queue(args,deps),devices.queue({...args,args:{nested:{a:3,z:2},path:'supplier.txt',z:1}},deps)]);assert.equal(queued[0].job_id,queued[1].job_id);assert.equal((await f.store.recordList({namespace:'job'})).length,1);
const responses=await Promise.all([devices.poll(p.device,deps),devices.poll(p.device,deps)]);assert.equal(responses.filter(v=>v.job).length,1);assert.equal((await devices.poll(p.device,deps)).job,null);
await assert.rejects(devices.queue({...args,args:{path:'changed'}},deps),{code:'JOB_CONFLICT'});
const unauthorized=createStudioStore({db:f.db,ownerHash:f.other});assert.equal(await unauthorized.recordGet({namespace:'job',key:queued[0].job_id}),null);
const acl=(await f.pg.query("select has_function_privilege('anon','public.pure_admin_studio_device_claim_job(text,uuid,text,integer,text)','execute') anon,has_function_privilege('authenticated','public.pure_admin_studio_device_claim_job(text,uuid,text,integer,text)','execute') authenticated")).rows[0];assert.deepEqual(acl,{anon:false,authenticated:false});
});
test('atomic dispatch fences cancellation and device revocation immediately before claim',async()=>{
const p=await paired(),r=await running(),queued=await devices.queue(command(p,r),deps);const wrapped={...f.store,async claimDeviceJob(args){await f.store.cancelRun({runId:r.run.id,requestId:randomUUID()});return f.store.claimDeviceJob(args);}};
assert.equal((await devices.poll(p.device,{...deps,store:wrapped})).job,null);assert.equal((await f.store.recordGet({namespace:'job',key:queued.job_id})).value.status,'cancelled');
const next=await running();await devices.queue(command(p,next),deps);const revoked={...f.store,async claimDeviceJob(args){const row=await f.store.recordGet({namespace:'device',key:p.device.key});await f.store.recordDelete({namespace:'device',key:row.key,version:row.version});return f.store.claimDeviceJob(args);}};
await assert.rejects(devices.poll(p.device,{...deps,store:revoked}),{code:'ACCESS_DENIED'});await assert.rejects(devices.authenticate(p.req,{db:f.db,env}),{code:'DEVICE_UNAUTHORIZED'});
});
test('busy jobs receive cancellation; real current ADMIN role is checked on bearer operations',async()=>{
const p=await paired(),r=await running(),queued=await devices.queue(command(p,r),deps),claim=await devices.poll(p.device,deps);assert.ok(claim.job);
await f.store.cancelRun({runId:r.run.id,requestId:randomUUID()});assert.equal((await devices.poll(p.device,deps,{busy_job_id:queued.job_id})).cancel_job_id,queued.job_id);
await f.pg.query("update pure_admin.accounts set role='TEAM',email='demoted@example.test' where owner_hash=$1",[f.owner]);const denied=await handle('device_poll',{}, {token:p.exchange.device_token});assert.equal(denied.statusCode,403);assert.equal(denied.body.code,'ACCESS_DENIED');
});
test('a slow database never tells a busy computer to stop its command; a task that is gone does',async()=>{
const p=await paired(),r=await running(),queued=await devices.queue(command(p,r),deps),busy={busy_job_id:queued.job_id};assert.ok((await devices.poll(p.device,deps)).job);
const answering=error=>({...f.db,rpc:async(name,args)=>name==='pure_admin_studio_run_state'?{error}:f.db.rpc(name,args)}),slow=answering({code:'57014',message:'canceling statement due to statement timeout'});
await assert.rejects(devices.poll(p.device,{...deps,db:slow},busy),{code:'STORAGE_UNAVAILABLE',status:503});
const reply=await handle('device_poll',busy,{token:p.exchange.device_token,deps:{db:slow}});assert.equal(reply.statusCode,503);assert.doesNotMatch(JSON.stringify(reply.body),/cancel_job_id/);
assert.equal((await devices.poll(p.device,deps,busy)).cancel_job_id,undefined);assert.equal((await f.store.recordGet({namespace:'job',key:queued.job_id})).value.status,'running');
assert.equal((await devices.poll(p.device,{...deps,db:answering({code:'P0002',message:'Run unavailable'})},busy)).cancel_job_id,queued.job_id);
});
test('result and artifact delivery recover an interrupted commit without duplicate uploads or substituted output',async()=>{
const p=await paired(),r=await running(),args=command(p,r),queued=await devices.queue(args,deps),claim=(await devices.poll(p.device,deps)).job;
const value={job_id:queued.job_id,claim_token:claim.claim_token,status:'completed',result:{text:'Read a synthetic file.'},artifacts:[{name:'result.txt',mime:'text/plain',base64:Buffer.from('Synthetic artifact.').toString('base64')}]};
await assert.rejects(devices.result(p.device,{...value,claim_token:'invalid'},deps),{code:'DEVICE_FORBIDDEN'});
f.state.failComplete=true;await assert.rejects(devices.result(p.device,value,deps),{code:'STORAGE_UNAVAILABLE'});assert.equal((await f.store.recordGet({namespace:'job',key:queued.job_id})).value.status,'finishing');assert.equal(f.state.uploads.length,1);
assert.equal((await devices.result(p.device,value,deps)).accepted,true);assert.equal(f.state.uploads.length,1);assert.equal((await devices.result(p.device,value,deps)).replayed,true);
await assert.rejects(devices.result(p.device,{...value,result:{text:'Substituted'}},deps),{code:'JOB_CONFLICT'});
const replay=await devices.queue({...args,args:{offset:0,path:'supplier.txt'}},deps);assert.equal(replay.content.text,'Read a synthetic file.');assert.equal(replay.artifact_ids.length,1);
const device=await f.store.recordGet({namespace:'device',key:p.device.key});await f.store.recordDelete({namespace:'device',key:p.device.key,version:device.version});await assert.rejects(devices.result(p.device,value,deps),{code:'DEVICE_UNAUTHORIZED'});
});
test('large command plus large result stays within the bounded record by retaining an argument hash',async()=>{
const p=await paired(),r=await running(),args=command(p,r,{operation:'write_file',args:{path:'out.txt',content:'x'.repeat(39000)}});const queued=await devices.queue(args,deps),claim=(await devices.poll(p.device,deps)).job;await devices.result(p.device,{job_id:queued.job_id,claim_token:claim.claim_token,status:'completed',result:{text:'y'.repeat(47000)}},deps);
const saved=await f.store.recordGet({namespace:'job',key:queued.job_id});assert.equal(saved.value.args,undefined);assert.equal(saved.value.args_hash.length,64);assert.equal((await devices.queue(args,deps)).content.text.length,47000);
});
test('browser operations validate bounded arguments, issued-ref syntax and combined file/browser grants',async()=>{
const browser=await paired(['browser']),r=await running();await assert.rejects(devices.queue(command(browser,r,{operation:'browser_upload',args:{selector:'[data-pure-studio-ref="1"]',path:'in.txt'}}),deps),{code:'DEVICE_FORBIDDEN'});
for(const [operation,args] of [['browser_select',{index:20}],['browser_scroll',{direction:'sideways',pixels:100}],['browser_scroll',{direction:'down',pixels:2001}],['browser_tabs',{extra:true}],['browser_click',{selector:'#invented'}]])await assert.rejects(devices.queue(command(browser,r,{operation,args}),deps),{code:'INVALID_DEVICE_TOOL'});
const full=await paired(['browser','files']);for(const [operation,args] of [['browser_tabs',{}],['browser_select',{index:0}],['browser_back',{}],['browser_scroll',{direction:'down',pixels:400}],['browser_upload',{selector:'[data-pure-studio-ref="1"]',path:'in.txt'}],['browser_download',{selector:'[data-pure-studio-ref="2"]',path:'out.pdf'}]])assert.equal((await devices.queue(command(full,r,{operation,args}),deps)).pending,true);
});
test('native Chrome pairs without a filesystem root and cannot claim file or shell access',async()=>{const started=await devices.pairStart({name:'Chrome',allow_browser:true},deps);const r=await devices.exchange({pairing_code:started.pairing_code,platform:'Chrome MV3',roots:[],capabilities:['browser']},deps);assert.deepEqual(r.device.roots,[]);assert.deepEqual(r.device.capabilities,['browser']);const p={device:await devices.authenticate({headers:{authorization:'Bearer '+r.device_token}},{db:f.db,env})};await assert.rejects(devices.queue(command(p,await running()),deps),{code:'DEVICE_FORBIDDEN'});});
test('native jobs survive 100 newer receipts, offsets and larger native scroll/tab selections',async()=>{const start=await devices.pairStart({name:'Chrome',allow_browser:true},deps);const x=await devices.exchange({platform:'Chrome MV3',pairing_code:start.pairing_code,capabilities:['browser'],roots:[]},deps);const p={device:await devices.authenticate({headers:{authorization:'Bearer '+x.device_token}},deps)},r=await running();const q=await devices.queue(command(p,r,{operation:'browser_snapshot',args:{offset:40,text_offset:3500}}),deps);for(let i=0;i<101;i++)await f.store.recordPut({namespace:'job',key:p.device.key+':done'+i,value:{status:'completed'}});assert.equal((await devices.poll(p.device,deps)).job.id,q.job_id);for(const [operation,args] of [['browser_scroll',{direction:'down',pixels:5000}],['browser_select',{index:25}]])assert.ok((await devices.queue(command(p,r,{operation,args}),deps)).pending);await assert.rejects(devices.queue(command(p,r,{operation:'browser_snapshot',args:{offset:-1}}),deps),{code:'INVALID_DEVICE_TOOL'});});

test('device mailbox requires a paired command-enabled Mac and consumes each packet once',async()=>{
  const p=await paired(['shell']), auth={token:p.exchange.device_token};
  const take={action:'mac_take',slot:'a'.repeat(64)},send={...take,action:'mac_send',packet:'b'.repeat(64)};
  assert.equal((await handle('device_mac',take)).statusCode,401);
  assert.equal((await handle('device_mac',take,auth)).statusCode,403);
  await f.store.recordPut({namespace:'device',key:p.device.key,version:p.device.version,value:{...p.device.value,platform:'darwin 25'}});
  assert.equal((await handle('device_mac',{...take,action:'device_delete'},auth)).statusCode,400);
  assert.deepEqual((await handle('device_mac',send,auth)).body,{ok:true});
  assert.deepEqual((await handle('device_mac',take,auth)).body,{packet:send.packet});
  assert.deepEqual((await handle('device_mac',take,auth)).body,{packet:null});
});

async function pairedChrome() {
  const request = await devices.pairStart({name:'Chrome', allow_browser:true},deps);
  const grant = await devices.exchange({pairing_code:request.pairing_code,platform:'Chrome MV3',roots:[],capabilities:['browser']},deps);
  return {device:await devices.authenticate({headers:{authorization:'Bearer '+grant.device_token}},deps)};
}
const updatedChrome = {chrome_protocol:1,extension_version:'0.3.6'};
const testUrl = 'https://example.com/research';
test('only the owner controller can opt into foreground Chrome, with a separate operation fingerprint', async()=>{
  const p=await pairedChrome(), r=await running(), open=command(p,r,{operation:'browser_open',args:{url:testUrl}});
  for (const args of [{url:testUrl,visible:true},{url:testUrl,linkOnly:true},{url:'file:///etc/hosts'},{url:'https://name:pw@example.com'}])
    await assert.rejects(devices.queue({...open,args},deps),{code:'INVALID_DEVICE_TOOL'});
  await assert.rejects(devices.queue({...open,operation:'browser_click',args:{selector:'[data-pure-studio-ref="77"]',linkOnly:true}},deps),{code:'INVALID_DEVICE_TOOL'});
  await assert.rejects(devices.queue({...open,device_id:(await paired()).device.key},{...deps,visible:true}),{code:'DEVICE_FORBIDDEN'});
  const guarded={...deps,visible:true};
  await devices.queue(open,guarded);
  await assert.rejects(devices.queue(open,deps),{code:'JOB_CONFLICT'});
  const {job}=await devices.poll(p.device,deps,updatedChrome);
  assert.equal(job.chrome_protocol,1);
  assert.deepEqual(job.args,{url:testUrl,visible:true});
  const result={url:testUrl,heading:'Research',opened:true,active:true,focused:true,visible:true,verified:true,
    extension_version:'0.3.6',transport:'chrome_extension'};
  await devices.result(p.device,{job_id:job.id,claim_token:job.claim_token,status:'completed',result},deps);
  const replay=await devices.queue(open,guarded);
  assert.deepEqual(replay.content,result);
  assert.equal(replay.receipt.operation,'browser_open');
  assert.equal(replay.receipt.device_id,p.device.key);
  assert.equal((await devices.poll(p.device,deps,updatedChrome)).job,null);
});
test('legacy poll cannot claim a guarded click, even after a current Chrome heartbeat', async()=>{
  const p=await pairedChrome(),r=await running(),guarded={...deps,linkOnly:true};
  const click=command(p,r,{operation:'browser_click',args:{selector:'[data-pure-studio-ref="45"]'}});
  await devices.poll(p.device,deps,updatedChrome);
  await devices.queue(click,guarded);
  assert.equal((await devices.poll(p.device,deps)).job,null);
  assert.equal((await devices.poll(p.device,deps,updatedChrome)).job,null);
  const replay=await devices.queue(click,guarded);
  assert.equal(replay.content.status,'failed');
  assert.match(replay.content.error,/Update.*0\.3\.6/);
  assert.equal(replay.receipt.completed_at,undefined);
});
test('completed envelopes without page proof, with another URL, or with a snapshot failure remain unverified', async()=>{
  const p=await pairedChrome(),r=await running(),guarded={...deps,visible:true};
  for (const result of [{opened:true},{opened:true,snapshot_error:'Denied'},
    {opened:true,visible:true,active:true,focused:true,verified:true,url:testUrl+'/login',heading:'Sign in',
      transport:'chrome_extension',extension_version:'0.3.6'}]) {
    const open=command(p,r,{operation:'browser_open',args:{url:testUrl}});
    await devices.queue(open,guarded);
    const {job}=await devices.poll(p.device,deps,updatedChrome);
    await devices.result(p.device,{job_id:job.id,claim_token:job.claim_token,status:'completed',result},deps);
    const replay=await devices.queue(open,guarded);
    assert.equal(replay.content.status,'failed');
    assert.equal(replay.receipt,undefined);
  }
});

test('native Suite hosted jobs claim only when ADMIN grant and current Companion protocol are both present',async()=>{
 const start=await devices.pairStart({name:'Suite Mac fixture',allow_files:true,allow_suite:true},deps);
 const x=await devices.exchange({platform:'darwin 25.0',pairing_code:start.pairing_code,capabilities:['files','suite'],roots:['/synthetic/work']},deps);
 const p={device:await devices.authenticate({headers:{authorization:'Bearer '+x.device_token}},deps)};
 const r=await running(), args=command(p,r,{operation:'suite_read',args:{name:'report',report:'quality'}});
 await assert.rejects(devices.queue(args,deps),{code:'DEVICE_FORBIDDEN'});
 await devices.poll(p.device,deps,{suite_protocol:1});
 const queued=await devices.queue(args,deps);
 // The database must independently reject claim if a protocol or capability is revoked.
 const row=await f.store.recordGet({namespace:'device',key:p.device.key});
 await f.store.recordPut({namespace:'device',key:row.key,version:row.version,value:{...row.value,suite_protocol:null}});
 const job=await f.store.recordGet({namespace:'job',key:queued.job_id});
 await assert.rejects(f.store.claimDeviceJob({deviceId:p.device.key,key:job.key,version:job.version,claimHash:'a'.repeat(64)}),{code:'ACCESS_DENIED'});
 await devices.poll(p.device,deps,{suite_protocol:1}); // advertise current support; no old-worker claim
 const claim=(await devices.poll(p.device,deps,{suite_protocol:1})).job;
 assert.equal(claim.id,queued.job_id);assert.equal(claim.operation,'suite_read');assert.deepEqual(claim.args,{report:'quality',name:'report'});
});

test('broad Suite jobs require v2 while v1 reads remain authorized',async()=>{
 const start=await devices.pairStart({name:'Suite V2 Mac',allow_files:true,allow_suite:true},deps);
 const x=await devices.exchange({platform:'darwin 25.0',pairing_code:start.pairing_code,capabilities:['files','suite'],roots:['/synthetic/work']},deps);
 const p={device:await devices.authenticate({headers:{authorization:'Bearer '+x.device_token}},deps)};
 await devices.poll(p.device,deps,{suite_protocol:1});
 const r=await running(), broad=command(p,r,{operation:'suite_search',args:{query:'audit'}});
 await assert.rejects(devices.queue(broad,deps),{code:'DEVICE_FORBIDDEN'});
 const legacy=await devices.queue(command(p,r,{operation:'suite_read',args:{name:'report',report:'status'}}),deps);
 assert.equal(legacy.pending,true);
 const claim=(await devices.poll(p.device,deps,{suite_protocol:1})).job;assert.equal(claim.operation,'suite_read');
 await devices.poll(p.device,deps,{suite_protocol:2});
 const queued=await devices.queue(broad,deps);assert.equal(queued.pending,true);
 const device=await f.store.recordGet({namespace:'device',key:p.device.key});
 await f.store.recordPut({namespace:'device',key:device.key,version:device.version,value:{...device.value,suite_protocol:1}});
 const job=await f.store.recordGet({namespace:'job',key:queued.job_id});
 await assert.rejects(f.store.claimDeviceJob({deviceId:p.device.key,key:job.key,version:job.version,claimHash:'a'.repeat(64)}),{code:'ACCESS_DENIED'});
});

test('Suite hosted approval is a server envelope, not a model argument',async()=>{
 const start=await devices.pairStart({name:'Suite approval Mac',allow_files:true,allow_suite:true},deps);
 const x=await devices.exchange({platform:'darwin 25.0',pairing_code:start.pairing_code,capabilities:['files','suite'],roots:['/synthetic/work']},deps);
 const p={device:await devices.authenticate({headers:{authorization:'Bearer '+x.device_token}},deps)};
 await devices.poll(p.device,deps,{suite_protocol:2});
 const r=await running(),body={name:'post_api_adS_watch'.toLowerCase(),body:{brand:'fixture'}};
 const args=command(p,r,{operation:'suite_invoke',args:body});
 await assert.rejects(devices.queue({...args,args:{...body,suite_approval:{fingerprint:'a'.repeat(64)}}},deps),{code:'INVALID_DEVICE_TOOL'});
 const queued=await devices.queue(args,{...deps,suiteApproval:{fingerprint:'a'.repeat(64)}});
 const claimed=(await devices.poll(p.device,deps,{suite_protocol:2})).job;
 assert.equal(claimed.id,queued.job_id);assert.equal(claimed.suite_approval.fingerprint,'a'.repeat(64));assert.deepEqual(claimed.args,body);
});

test('invalid Suite reads return recoverable pre-dispatch errors without creating jobs',async()=>{
 const start=await devices.pairStart({name:'Suite read recovery Mac',allow_files:true,allow_suite:true},deps);
 const x=await devices.exchange({platform:'darwin 25.0',pairing_code:start.pairing_code,capabilities:['files','suite'],roots:['/synthetic/work']},deps);
 const p={device:await devices.authenticate({headers:{authorization:'Bearer '+x.device_token}},deps)};
 await devices.poll(p.device,deps,{suite_protocol:2});
 const r=await running(),isRecoverable=e=>e.code==='INVALID_DEVICE_TOOL'&&e.effect_not_started===true&&/No job was submitted/.test(e.message);
 for(const bad of [
  {operation:'suite_read',args:{name:'quality'}},
  {operation:'suite_search',args:{query:'audit',limit:10}},
  {operation:'suite_catalog',args:{query:'audit'}},
  {operation:'suite_invoke',args:{name:'get_api_audit',confirm:true}}
 ])await assert.rejects(devices.queue(command(p,r,bad),deps),isRecoverable);
 assert.equal((await f.store.recordList({namespace:'job'})).length,0);
 await assert.rejects(devices.queue(command(p,r,{operation:'suite_audit_start',args:{max_urls:999}}),deps),e=>e.code==='INVALID_DEVICE_TOOL'&&e.effect_not_started!==true);
 const queued=await devices.queue(command(p,r,{operation:'suite_read',args:{name:'report',report:'quality'}}),deps);
 assert.equal(queued.pending,true);
 assert.equal((await f.store.recordList({namespace:'job'})).length,1);
});
test('a waiting computer receives new work at once and background commands are ordinary shell jobs',async()=>{
const p=await paired(['shell']),r=await running();
const waiting=devices.poll(p.device,{...deps,pollHoldMs:4000}),started=Date.now();await new Promise(resolve=>setTimeout(resolve,150));
const args=command(p,r,{operation:'command_start',args:{command:'npm run build'}}),queued=await devices.queue(args,deps),got=await waiting;
assert.equal(got.job?.id,queued.job_id);assert.equal(got.job.operation,'run_command');assert.match(got.job.args.command,/\.pure-studio\/commands/);assert.ok(Date.now()-started<3000);
const files=await paired(['files']);await assert.rejects(devices.queue(command(files,r,{operation:'command_start',args:{command:'ls'}}),deps),{code:'DEVICE_FORBIDDEN'});
});
