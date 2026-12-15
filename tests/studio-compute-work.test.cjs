'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes,createHmac}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const agent=require('../lib/studio-agent');
const tools=require('../lib/studio-tools');
const studio=require('../lib/admin-studio');
const {sign}=require('../lib/studio-compute/protocol');
const {createWorker}=require('../scripts/studio-worker/runner.cjs');
const {sandbox}=require('../scripts/studio-worker/containers.cjs');
const profile={id:'python',worker:'studio',engine:'sandbox',location:'local',task:'python',max_usd:0,seconds:30,version:'v1'};
const server='https://studio.example';

function transport(deps) {
  return async (endpoint,request)=>{
    assert.equal(endpoint,server+'/api/customer-config?studio=compute_worker');
    const res={setHeader(){},status(n){this.statusCode=n;return this;},json(data){this.data=data;return this;}};
    const headers=Object.fromEntries(new Headers(request.headers));
    await studio.handle({...request,headers,url:endpoint},res,new URL(endpoint).searchParams,deps);
    return Response.json(res.data,{status:res.statusCode});
  };
}
async function ownerSession({env,owner,pg,db}) {
  const token=randomBytes(32).toString('base64url');
  const signing=createHmac('sha256',env.ADMIN_AUTH_SIGNING_SECRET).update('PURE admin authentication v1').digest();
  const sessionHash=createHmac('sha256',signing).update('session-v2\n'+token).digest('hex');
  const csrf=createHmac('sha256',signing).update('csrf\n'+token).digest('base64url');
  await pg.query("insert into pure_admin.sessions(session_hash,owner_hash,expires_at) values($1,$2,now()+interval '1 hour')",[sessionHash,owner]);
  return async body=>{
    const headers={cookie:'__Host-pure_admin='+token,origin:env.SITE_URL,'sec-fetch-site':'same-origin','content-type':'application/json','x-pure-admin-csrf':csrf};
    const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
    await agent.handle({method:'POST',url:'/api/customer-config?studio=run_approve',headers,body},res,new URLSearchParams({studio:'run_approve'}),{env,db});
    return res;
  };
}

test('a signed worker cannot use stale, modified, replayed or browser-originated requests',async t=>{
  const deps=await database(t);
  const secret=randomBytes(32).toString('base64url');
  Object.assign(deps.env,{STUDIO_COMPUTE_PROFILES:JSON.stringify([profile]),STUDIO_COMPUTE_WORKERS:JSON.stringify({studio:secret})});
  const post=(packet,extra={})=>transport(deps)(server+'/api/customer-config?studio=compute_worker',{
    method:'POST',body:JSON.stringify(packet),headers:{'content-type':'application/json',...extra}});
  const body={op:'poll',data:{ready:{python:'made-up-fingerprint'}}}, packet=sign('studio',secret,body);
  assert.equal((await post(sign('studio',secret,body,Date.now()-61000))).status,401);
  assert.equal((await post({...packet,message:packet.message+' '})).status,401);
  assert.equal((await post(packet,{origin:server})).status,401);
  assert.equal((await post(packet)).status,200);
  assert.equal((await post(packet)).status,409);
  assert.deepEqual((await deps.store.computeOverview()).workers[0].health.ready,{});
});

test('Work reviews the exact job, persists the queue, runs one sandbox and resumes from its receipt',async t=>{
  const deps=await database(t);
  const {env,db,actor,store}=deps;
  const approve=await ownerSession(deps);
  const secret=randomBytes(32).toString('base64url');
  env.STUDIO_COMPUTE_PROFILES=JSON.stringify([profile]);
  env.STUDIO_COMPUTE_WORKERS=JSON.stringify({studio:secret});
  let calls=0;
  const engine=process.env.STUDIO_DOCKER_TEST==='1'?sandbox:{probe:async()=>true,run:async()=>({state:'completed',text:'42'})};
  const worker=createWorker({server,worker:'studio',profiles:[profile]},{secret,fetchImpl:transport(deps),engines:{
    sandbox:{probe:engine.probe,run:async ctx=>{calls++;return engine.run(ctx);}}
  }});
  assert.equal(await worker.poll({claim:false}),null);
  const run=await deps.run({text:'Run Python to calculate six times seven.'});
  let turns=0;
  const provider={
    catalog:async()=>[{id:'test-paid'}],
    selectRoute:()=>({model_id:'test-paid',reason:'fixture',cost_kind:'free',max_tokens:2048}),
    estimateCost:()=>0,
    streamTurn:async ({tools:available,messages})=>{
      assert.ok(available.find(t=>t.function.name==='compute_run'));
      assert.doesNotMatch(JSON.stringify({available,messages}),new RegExp(secret));
      if (turns++===0) return {assistant:{role:'assistant',content:null,tool_calls:[{id:'a',type:'function',function:{
        name:'compute_run',arguments:JSON.stringify({task:'python',text:'print(6*7)'})}}]},usage:{cost:0}};
      const result=JSON.parse(messages.at(-1).content);
      assert.equal(result.output.trim(),'42');
      return {assistant:{role:'assistant',content:'42'},usage:{cost:0}};
    }
  };
  const slice=()=>agent.executeSlice({run_id:run.id,actor},{env,db,provider,toolRegistry:tools});
  let current=await slice();
  assert.equal(current.run.status,'waiting',JSON.stringify(current.error));
  const {checkpoint}=await store.getRun({runId:run.id});
  const pending=checkpoint.pending_approval;
  assert.equal(pending.kind,'compute');
  assert.equal(pending.route.max_usd,0);
  assert.equal(await worker.poll(),null);
  const request={run_id:run.id,request_id:randomUUID(),decision:'approve',step_key:pending.review_key};
  assert.equal((await approve({...request,step_key:pending.step_key})).code,409);
  const approval=await approve(request);
  assert.equal(approval.code,200,JSON.stringify(approval.data));
  current=await slice();
  assert.equal(current.run.status,'waiting',JSON.stringify(current.error));
  assert.equal((await store.computeOverview()).jobs.length,1);
  await slice();
  assert.equal((await store.computeOverview()).jobs.length,1);
  assert.equal((await worker.poll()).state,'completed');
  assert.equal(await worker.poll(),null);
  assert.equal(calls,1);
  current=await slice();
  assert.equal(current.run.status,'completed',JSON.stringify(current.error));
  assert.equal(current.run.spent_usd,0);
  assert.equal(turns,2);
  assert.doesNotMatch(JSON.stringify(await store.listEvents({runId:run.id})),new RegExp(secret+'|claim_hash'));
});
