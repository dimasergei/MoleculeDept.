'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./helpers/studio-storage-fixture.cjs');
const { ownerHash } = require('../lib/admin-auth');
const { digest } = require('../lib/studio-crypto');
const devices = require('../lib/studio-devices');
const browser = require('../lib/studio-cloud-browser');
const work = require('../lib/studio-local-work');
const session = require('../lib/studio-local-session');

const env = { ADMIN_AUTH_EMAIL:'owner@example.test', ADMIN_AUTH_SIGNING_SECRET:'synthetic-test-secret'.repeat(4),
  STUDIO_ENCRYPTION_KEY:Buffer.alloc(32, 12).toString('base64url'), STUDIO_CLOUD_BROWSER_PROVIDER:'browserbase',
  BROWSERBASE_PROJECT_ID:randomUUID(), BROWSERBASE_API_KEY:'synthetic-test-key' };
let f, ctx, task;
test.before(async () => { f = await fixture({ actorOwnerHash:ownerHash(env) }); });
test.after(async () => { await f.pg.close(); });
test.beforeEach(async () => {
  await f.reset();
  const actor = { ...f.actor, session_hash:digest(randomUUID()) };
  await f.pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour')",
    [actor.session_hash, f.owner]);
  const db = { ...f.db, async rpc(name, args) {
    if (name === 'pure_admin_resolve_workspace_session') {
      return { data:(await f.pg.query('select * from public.pure_admin_resolve_workspace_session($1)', [args.p_session_hash])).rows };
    }
    return f.db.rpc(name, args);
  }};
  ctx = { actor, env, db, store:f.store };
  const {data, error} = await db.rpc('pure_admin_studio_save_thread', { p_actor_owner_hash:f.owner, p_title:'Local test',
    p_focus:'general', p_model:'local/test:1b', p_context:'' });
  assert.ifError(error);
  task = { thread_id:data.id, task_id:randomUUID() };
});
async function paired() {
  const start = await devices.pairStart({ name:'Computer', allow_files:true }, ctx);
  const grant = await devices.exchange({ pairing_code:start.pairing_code, roots:['/approved'], capabilities:['files'] }, ctx);
  const device = await devices.authenticate({ headers:{authorization:'Bearer ' + grant.device_token} }, ctx);
  const command = { ...task, step:1, tool:'computer_action',
    args:{ device_id:device.key, operation:'read_file', args:{path:'report.txt',offset:0} } };
  return { device, command };
}
// The current extension advertises its protocol on every poll. A cached
// version or a version supplied only in the result cannot authorize a job.
const chromePoll = {chrome_protocol:1,extension_version:'0.3.6'};
async function pairedChrome() {
  const start = await devices.pairStart({name:'Chrome',allow_browser:true},ctx);
  const grant = await devices.exchange({pairing_code:start.pairing_code,platform:'Chrome MV3',roots:[],capabilities:['browser']},ctx);
  const device = await devices.authenticate({headers:{authorization:'Bearer '+grant.device_token}},ctx);
  const command = {...task,step:1,tool:'computer_action',visible:true,
    args:{device_id:device.key,operation:'browser_open',args:{url:'https://example.org/'}}};
  return {device,command};
}
const browserStep = (step, operation, args = {}, intent = false) => ({ ...task, tool:'browser_action', args:{operation,args}, step, intent });
async function logout() {
  await f.pg.query('update pure_admin.sessions set revoked_at=now() where session_hash=$1', [ctx.actor.session_hash]);
}

test('session actions require a real owned local thread and cannot target a hosted run', async () => {
  const cloud = await f.thread(), foreign = await f.thread(f.other);
  const run = await f.store.startRun({threadId:cloud.id, expectedThreadVersion:cloud.version, requestId:randomUUID(),
    mode:'work', text:'A hosted task', routing:{mode:'auto_free'}});
  const step = browserStep(1,'browser_tabs');
  for (const thread_id of [null, cloud.id, foreign.id, randomUUID()]) {
    await assert.rejects(work.execute({...step, thread_id, task_id:run.run.id}, ctx), /saved local|unavailable/);
    await assert.rejects(session.close({...task, thread_id, task_id:run.run.id}, ctx), /saved local|unavailable/);
  }
  await assert.rejects(work.execute(step, {...ctx, actor:{...ctx.actor, impersonating:true}}), {code:'ACCESS_DENIED'});
  assert.equal((await f.store.getRun({runId:run.run.id})).run.status, 'queued');
  assert.deepEqual(await f.store.recordList({namespace:'job'}), []);
});

test('computer claims and receipts deduplicate retries and artifacts without ever starting a run', async () => {
  const { device, command } = await paired();
  const retry = { ...command, args:{...command.args, args:{offset:0,path:'report.txt'}} };
  const requests = await Promise.all([work.execute(command,ctx),work.execute(retry,ctx)]);
  assert.ok(requests.every(row => row.pending && row.content.status === 'queued'));
  assert.equal((await f.store.pendingDeviceJobs(device.key)).length, 1);
  await assert.rejects(work.execute({...command,args:{...command.args,args:{path:'substitute.txt'}}},ctx), {code:'LOCAL_STEP_CONFLICT'});
  await assert.rejects(work.execute(browserStep(1,'browser_tabs'), ctx), {code:'LOCAL_STEP_CONFLICT'});
  const poll = () => devices.poll(device, { db:ctx.db, env });
  const claims = (await Promise.all([poll(),poll()])).filter(row => row.job);
  assert.equal(claims.length, 1);
  const {job} = claims[0];
  assert.equal(job.run_id, 'local:' + task.task_id);
  assert.equal(job.args.path, 'report.txt');
  assert.equal((await work.execute(command,ctx)).content.status, 'running');
  const result = {job_id:job.id, claim_token:job.claim_token, status:'completed', result:{text:'Success'},
    artifacts:[{name:'result.txt',mime:'text/plain',base64:Buffer.from('Synthetic test').toString('base64')}]};
  await assert.rejects(devices.result(device,{...result,claim_token:'invalid'},ctx), {code:'DEVICE_FORBIDDEN'});
  assert.equal((await devices.result(device,result,ctx)).accepted,true);
  assert.equal((await devices.result(device,result,ctx)).replayed,true);
  const reply = await work.execute(command,ctx);
  assert.deepEqual(reply.content, result.result);
  assert.deepEqual(await work.execute(retry,ctx),reply);
  assert.equal(reply.artifact_ids.length,1);
  const artifact = await f.store.getFile({id:reply.artifact_ids[0]});
  assert.equal(artifact.thread_id,task.thread_id);
  assert.equal(artifact.run_id,null);
  assert.equal((await poll()).job,null);
  assert.deepEqual(await f.store.listRuns({threadId:task.thread_id}),[]);
  assert.deepEqual(await session.close(task,ctx),{closed:true});
  await assert.rejects(work.execute(command,ctx), {code:'STOPPED'});
});

test('native Chrome Local Work receipts retain the device job ID required by browser verification', async () => {
  const {device, command} = await pairedChrome();
  const queued = await work.execute(command,ctx);
  assert.equal(queued.pending,true);
  const {job} = await devices.poll(device,ctx,chromePoll);
  assert.ok(job);
  assert.equal(job.chrome_protocol,1);
  assert.equal(job.args.visible,true);
  const page = {url:'https://example.org/',title:'Example Domain',heading:'Example Domain',
    text:'Example Domain page text',opened:true,transport:'chrome_extension',extension_version:'0.3.6',
    verified:true,visible:true,active:true,focused:true,index:0};
  await devices.result(device,{job_id:job.id,claim_token:job.claim_token,status:'completed',result:page},ctx);
  const completed = await work.execute(command,ctx);
  assert.equal(completed.receipt.job_id,job.id);
  assert.equal(completed.receipt.device_id,device.key);
  assert.equal(completed.receipt.operation,'browser_open');
  assert.ok(Number.isFinite(Date.parse(completed.receipt.completed_at)));
});
test('visible Chrome does not dispatch to legacy workers or reuse a previous protocol announcement', async () => {
  for (const poll of [{}, {chrome_protocol:1,extension_version:'0.3.5'}]) {
    task.task_id = randomUUID();
    const {device, command} = await pairedChrome();
    await devices.poll(device,ctx,chromePoll);
    assert.equal((await work.execute(command,ctx)).pending,true);
    assert.equal((await devices.poll(device,ctx,poll)).job,null);
    const result = await work.execute(command,ctx);
    assert.equal(result.content.status,'failed');
    assert.equal(result.receipt,undefined);
  }
});
test('Chrome busy heartbeat does not cancel its own queued local job before claim', async () => {
  const {device, command} = await pairedChrome();
  const queued = await work.execute(command,ctx);
  assert.equal(queued.pending,true);
  const key = (await f.store.recordList({namespace:'job',prefix:device.key+':'})).find(row=>row.value.local_task_id===task.task_id).key;
  const heartbeat = await devices.poll(device,ctx,{...chromePoll,busy_job_id:key});
  assert.equal(heartbeat.job,null);
  assert.equal(heartbeat.cancel_job_id,undefined,'A queued job owned by an active local task must remain claimable.');
  const claimed = await devices.poll(device,ctx,chromePoll);
  assert.equal(claimed.job.id,key);
  assert.equal(claimed.job.operation,'browser_open');
});

test('paired actions reject missing grants, expired queues and logouts', async () => {
  const {device, command} = await paired();
  await assert.rejects(work.execute({...command, step:2, args:{...command.args,operation:'run_command'}},ctx), {code:'DEVICE_FORBIDDEN'});
  await work.execute(command,ctx);
  const withinLease = {...ctx, now:() => Date.now()+91000};
  assert.ok((await devices.poll(device,withinLease)).job, 'A queued local task remains claimable throughout the 120-second Studio wait window.');
  const expired = {...ctx, now:() => Date.now()+181000};
  assert.equal((await devices.poll(device,expired)).job,null);
  assert.deepEqual(await f.store.pendingDeviceJobs(device.key),[]);
  await work.execute({...command,step:3},ctx);
  await logout();
  assert.equal((await devices.poll(device,ctx)).job,null);
  assert.deepEqual(await f.store.pendingDeviceJobs(device.key),[]);
});

test('cancellation and revoking a grant during the claim prevent dispatch', async () => {
  for (const event of ['cancel','revoke','logout']) {
    task.task_id = randomUUID();
    const { device, command } = await paired();
    await work.execute(command,ctx);
    let intercepted = false;
    const store = { ...f.store, async recordPut(input) {
      const result = await f.store.recordPut(input);
      if (input.value.status === 'running') {
        intercepted = true;
        if (event === 'cancel') await session.close(task,ctx);
        if (event === 'logout') await logout();
        if (event === 'revoke') {
          const current = await f.store.recordGet({namespace:'device',key:device.key});
          await f.store.recordDelete({namespace:'device',key:device.key,version:current.version});
        }
      }
      return result;
    }};
    assert.equal((await devices.poll(device, {...ctx, store})).job,null);
    assert.ok(intercepted);
  }
});

test('stopping, losing the owner session or timing out cancels in-progress jobs and rejects late results', async () => {
  for (const event of ['close','timeout','logout']) {
    task.task_id = randomUUID();
    const {device,command} = await paired();
    await work.execute(command,ctx);
    const {job} = await devices.poll(device,ctx);
    if (event === 'logout') await logout();
    if (event === 'close') await session.close(task,ctx);
    const polling = event === 'timeout' ? {...ctx,now:() => Date.now()+181000} : ctx;
    assert.equal((await devices.poll(device,polling,{busy_job_id:job.id})).cancel_job_id,job.id);
    await assert.rejects(devices.result(device,{job_id:job.id,claim_token:job.claim_token,status:'completed',result:{}},ctx),{code:'DEVICE_FORBIDDEN'});
  }
});

// The production browser adapter and encrypted SQL records run unchanged.
// Only the provider transport and opaque CDP page are simulated.
function cloud() {
  const calls = { starts:0, reads:0, releases:0, keypresses:0, secure:false, label:'Submit form' };
  ctx.lookup = async () => [{address:'8.8.8.8',family:4}];
  ctx.request = async (url,options) => {
    const path = new URL(url).pathname;
    let data;
    if (path === '/v1/contexts') data = {id:'context'};
    else if (path === '/v1/sessions') {
      calls.starts++;
      data = {id:'provider-session',connectUrl:'wss://connect.browserbase.com?apiKey=private'};
    } else if (path === '/v1/sessions/provider-session' && options.method === 'POST') {
      calls.releases++; data = {status:'COMPLETED'};
    } else if (path === '/v1/sessions/provider-session') {
      calls.reads++; data = {id:'provider-session',status:'RUNNING'};
    } else assert.fail('Unexpected provider request');
    return {status:200,text:JSON.stringify(data)};
  };
  ctx.connect = async () => ({
    close() {}, on() {},
    async send(method,params) {
      if (method === 'Target.getTargets') return {targetInfos:[{type:'page',targetId:'tab',url:'https://example.org/',title:'Report'}]};
      if (method === 'Target.attachToTarget') return {sessionId:'attached'};
      if (method === 'Page.getFrameTree') return {frameTree:{frame:{id:'page'}}};
      if (method === 'Page.createIsolatedWorld') return {executionContextId:1};
      if (method === 'Runtime.evaluate') {
        let value = {sensitive:calls.secure, label:calls.label};
        if (params.expression.includes('function collectSnapshot')) {
          const nonce = /"nonce":"([^"]+)"/.exec(params.expression)[1];
          value = {snapshot_id:nonce, title:'Report', url:'https://example.org/', controls:[], text:'Page contents'};
        }
        return {result:{value}};
      }
      if (method === 'Page.captureScreenshot') return {data:Buffer.from([255,216,255,217]).toString('base64')};
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown') calls.keypresses++;
      return {};
    }
  });
  return calls;
}
test('a cloud browser persists across local steps with stable receipts, no hosted run, and scoped cleanup', async () => {
  const calls = cloud(), tabs = browserStep(1,'browser_tabs');
  const result = await work.execute(tabs,ctx);
  assert.equal(result.content.tabs[0].title,'Report');
  assert.deepEqual(await work.execute(tabs,ctx),result);
  assert.equal(calls.reads,1);
  const shot = await work.execute(browserStep(2,'browser_screenshot'),ctx);
  const artifact = await f.store.getFile({id:shot.artifact_ids[0]});
  assert.equal(artifact.thread_id,task.thread_id); assert.equal(artifact.run_id,null);
  assert.equal(calls.starts,1);
  const other = randomUUID();
  await assert.rejects(work.execute({...tabs,task_id:other},ctx),{code:'BROWSER_IN_USE'});
  await session.close({...task,task_id:other},ctx);
  assert.equal(calls.releases,0);
  assert.deepEqual(await session.close(task,ctx),{closed:true});
  await session.close(task,ctx);
  assert.equal(calls.releases,1);
  assert.deepEqual(await f.store.listRuns({threadId:task.thread_id}),[]);
  assert.doesNotMatch(JSON.stringify(await f.store.recordList({namespace:'job'})), /apiKey=private|provider-session/);
});
test('browser handoff protects private fields, honors owner form intent and never repeats an interrupted action', async () => {
  const calls = cloud(), service = browser.createCloudBrowser(ctx);
  const submit = (step,intent) => browserStep(step,'browser_key',{key:'Enter'},intent);
  await work.execute(browserStep(9,'browser_start',{}),ctx);
  const first = await work.execute(submit(1,false),ctx);
  assert.equal(first.content.status,'handoff');
  assert.deepEqual(await work.execute(submit(1,false),ctx),first);
  assert.equal(calls.keypresses,0);
  await service.resume(task);
  assert.equal((await work.execute(submit(1,false),ctx)).content.manual_control_completed,true);
  assert.equal(calls.keypresses,0);
  assert.equal((await work.execute(submit(2,true),ctx)).content.text,'Page contents');
  await work.execute(submit(2,true),ctx);
  assert.equal(calls.keypresses,1);
  calls.label = 'Purchase';
  assert.equal((await work.execute(submit(3,true),ctx)).content.status,'handoff');
  await service.resume(task);
  calls.label = 'Submit'; calls.secure = true;
  assert.equal((await work.execute(submit(4,true),ctx)).content.status,'handoff');
  assert.equal(calls.keypresses,1);
  await service.close({thread_id:task.thread_id});
  await assert.rejects(work.execute(submit(4,true),ctx),{code:'BROWSER_SESSION_GONE'});
  assert.equal(calls.starts,1);
  await session.close(task,ctx);
});
