'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {journal}=require('../scripts/studio-worker/journal.cjs');
const {runpod}=require('../scripts/studio-worker/runpod.cjs');
const {fixture}=require('./helpers/studio-worker.cjs');
const {simulation,billReply}=require('./helpers/studio-runpod.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const writes=s=>s.calls.filter(r=>r.method!=='GET');
const starts=s=>writes(s).filter(r=>r.path==='pods'||r.path==='myendpoint/run');

test('mock RunPod pod verifies the account and price, mounts existing storage, returns evidence and cleans up once',async t=>{
  const s=await simulation(t);
  const ctx=await s.context();
  assert.equal(ctx.route.quote.maximum_micros,144334);
  const output=await s.engine.run(ctx);
  assert.equal(output.state,'completed',JSON.stringify(output));
  assert.equal(output.text,'result');assert.equal(output.metrics.utilization_percent,41);
  assert.equal(output.basis,undefined);
  const [request]=starts(s);
  const spec=request.body;
  assert.equal(spec.gpu.id,'NVIDIA A40');
  assert.equal(spec.cloud,'SECURE');
  assert.equal(spec.startSsh,false);assert.equal(spec.startJupyter,false);
  assert.deepEqual(spec.ports,['8188/http']);
  assert.deepEqual(spec.mounts,{network:[{volumeId:s.binding.volume,path:'/runpod-volume'}]});
  assert.deepEqual(spec.restarts,{policy:'NEVER',terminateOnExit:true});
  assert.ok(Date.parse(spec.stopAt)<=Date.parse(ctx.deadline)-120000);
  assert.equal(s.pod,null);
  assert.equal(writes(s).filter(x=>x.method==='DELETE').length,1);
  assert.equal(writes(s).filter(x=>x.path.includes('volume')).length,0);
  const data=await fs.readFile(s.directory+'/'+ctx.id+'.json','utf8');
  for (const secret of [s.secret,s.key,spec.env.STUDIO_EPHEMERAL_TOKEN,ctx.args.text]) {
    assert.ok(!data.includes(secret));assert.ok(!JSON.stringify([s.progress,s.telemetry]).includes(secret));
  }
  assert.ok(JSON.parse(data).record.closed);
  assert.equal((await s.engine.run(ctx)).state,'uncertain');
  assert.equal(starts(s).length,1);
});

test('mock RunPod refuses account, billing, price, capacity, key, endpoint or volume drift before submitting',async t=>{
  for (const change of [{actor:'someone-else'},{balance:0},{billingMode:'POSTPAID'},{stock:'NONE'},{region:'CA-1'},{tier:'HIGH_PERFORMANCE'},{rate:1.21}]) {
    const s=await simulation(t,'pod',change);
    await assert.rejects(s.ready);assert.deepEqual(writes(s),[]);
  }
  const opt={};
  const s=await simulation(t,'pod',opt),ctx=await s.context();
  opt.rate=0.85;
  assert.equal((await s.engine.run(ctx)).code,'OFFER_CHANGED');
  opt.rate=0.8;
  s.deps.env.RUNPOD_API_KEY='other-key';
  await assert.rejects(s.ready,{workerCode:'RUNPOD_CREDENTIALS'});assert.deepEqual(writes(s),[]);
  for(const patch of [{version:3},{workers:{min:1,max:1,idleTimeout:5}},{gpu:{count:1,pools:['OTHER']}},{image:'untrusted'}]){
    const cloud=await simulation(t,'serverless',{endpoint:patch});
    await assert.rejects(cloud.ready);assert.deepEqual(writes(cloud),[]);
  }
  const changed=await simulation(t,'serverless',{extraGpus:[{id:'Unexpected',pool:'AMPERE48'}]});
  await assert.rejects(changed.ready);assert.deepEqual(writes(changed),[]);
});

test('mock RunPod reclaims an ambiguous create by unique name and never submits a second pod',async t=>{
  const s=await simulation(t,'pod',{lost:true});
  const ctx=await s.context();
  await assert.rejects(s.engine.run(ctx),{uncertain:true});
  assert.equal(s.pod,null);
  assert.equal(starts(s).length,1);
  assert.equal(writes(s).filter(x=>x.method==='DELETE').length,1);
  assert.deepEqual(await s.engine.recover(),{active:0,review:0,cleaned:0});
});

test('mock RunPod startup and watchdog only clean the matching transient job, never a renamed or persistent disk pod',async t=>{
  let offline=true;
  const opt={handle:({path,method})=>{
    if(path==='pods/pod123'&&method==='GET'&&offline)throw Error('offline');
  }};
  const s=await simulation(t,'pod',opt);
  const ctx=await s.context();
  await assert.rejects(s.engine.run(ctx),{uncertain:true});
  const next=runpod(s.config,s.deps);
  // An explicitly failed cleanup is immediately eligible for retry.
  assert.equal((await next.recover()).review,1);
  assert.equal(await s.ready(),false);
  offline=false;
  const name=s.pod.name;
  s.pod.name='another-user-pod';
  assert.equal((await next.recover()).review,1);
  s.pod.name=name;s.pod.mounts.persistent={size:1};
  assert.equal((await next.recover()).review,1);
  assert.equal(writes(s).length,1);
  assert.equal(await s.ready(),false);
  delete s.pod.mounts.persistent;
  assert.equal((await next.recover()).cleaned,1);
  assert.equal(s.pod,null);assert.equal(starts(s).length,1);
  const store=journal(s.directory,s.secret);
  const path=s.directory+'/'+ctx.id+'.json';
  await fs.writeFile(path,(await fs.readFile(path,'utf8')).replace('pod123','pod456'));
  await assert.rejects(store.read(ctx.id),/Untrusted/);
  await assert.rejects(next.recover(),/Untrusted/);
});

test('mock RunPod serverless receives a TTL, returns bounded results and explicitly cancels active jobs',async t=>{
  const s=await simulation(t,'serverless');
  const ctx=await s.context(),result=await s.engine.run(ctx);
  assert.equal(result.state,'completed',JSON.stringify(result));
  assert.equal(result.metrics.gpu_ms,1400);
  const policy=starts(s)[0].body.policy;
  assert.ok(policy.ttl<=560000&&policy.executionTimeout<policy.ttl);
  assert.equal(writes(s).length,1);
  const cancelled=await simulation(t,'serverless',{handle:(r,state)=>{
    if(r.path==='myendpoint/status/myjob'){
      state.controller.abort();
      return Response.json({id:'myjob',status:'IN_PROGRESS'});
    }
  }});
  const interrupted=await cancelled.engine.run(await cancelled.context());
  assert.equal(interrupted.state,'failed');
  assert.equal(starts(cancelled).length,1);
  assert.equal(writes(cancelled).at(-1).path,'myendpoint/cancel/myjob');
});

test('mock RunPod rejects GPU drift after placement and closes the temporary pod before returning',async t=>{
  const s=await simulation(t,'pod',{cost:1.05});
  const result=await s.engine.run(await s.context());
  assert.equal(result.code,'DEPLOYMENT_CHANGED');assert.equal(s.pod,null);
  assert.ok(!s.calls.some(c=>c.host.endsWith('.proxy.runpod.net')));
});

test('paid Work approval freezes hardware, limits and provider account and distinguishes a reserved estimate from a bill',async t=>{
  const s=await simulation(t);
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:Date.now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const {pending,execute}=await f.start('Use this exact worker.',{spend:0.25});
  assert.equal(pending.route.quote.gpu,'NVIDIA A40');
  assert.equal(pending.route.account,'owner');
  assert.equal(pending.route.estimate_usd,0.033223);
  assert.equal(starts(s).length,0);
  assert.ok(!JSON.stringify(pending).includes(s.key));
  const {job,run,output}=await execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(output,'result');assert.equal(run.spent_usd,0.25);
  const report=await f.store.resourceSettings();
  assert.equal(report.totals.estimated_usd,0.25);assert.equal(report.totals.provider_usd,0);
  assert.equal(job.basis,'estimate');assert.equal(starts(s).length,1);
  assert.equal(s.pod,null);
});

test('signed storage history is opt-in, cached and isolated from GPU totals and model-facing output',async t=>{
  const s=await simulation(t,'pod',{monitor:true,handle:({path,url})=>{
    if(path==='billing/network-volumes') {
      const query=new URL(url).searchParams;
      assert.equal(query.get('networkVolumeId'),'my-volume');
      const start=Date.parse(query.get('startTime'));
      return Response.json(billReply(url,[{networkVolumeId:'my-volume',timeBilledMs:3600000,diskSpaceBilledGb:50,
        startTime:new Date(start),endTime:new Date(start+3600000),totalAmount:0.005,highPerformanceAmount:0,
        standardAmount:0.005,otherPrivateInfo:'private'}]));
    }
  }});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:s.clock.now}});
  await f.worker.poll({claim:false});
  await f.worker.poll({claim:false});
  assert.equal(s.calls.filter(c=>c.path==='billing/network-volumes').length,1);
  const {workers}=await f.store.computeOverview();
  const health=workers[0].health;
  const report=health.volumes.podtext;
  assert.equal(report.reported_storage_usd,0.005);
  assert.equal(report.hourly_records,1);
  assert.equal(report.complete,false);
  assert.equal(health.quotes.podtext.volume_tier,'STANDARD');
  assert.ok(!JSON.stringify(health).includes('private'));
  assert.equal((await f.store.resourceSettings()).totals.provider_usd,0);
  assert.equal(starts(s).length,0);
  const {health:filter}=require('../lib/studio-compute/broker');
  for(const patch of [{volume:'other'},{tier:'HIGH_PERFORMANCE'},{hourly_records:25},{reported_storage_usd:-1},{to:0}]){
    const data={...health,volumes:{podtext:{...report,volume:'my-volume',tier:'STANDARD',...patch}}};
    assert.equal(filter(data,[s.p]).volumes,undefined);
  }
});

test('a live provider loop renews a short watchdog lease and a silent launcher cannot submit after recovery',async t=>{
  for(const stalled of [false,true]){
    let s,watcher,reached=false,polls=0;
    const handle=({url},state)=>{
      if(stalled&&url.endsWith('/ready'))return (async()=>{
        s.clock.advance(61000);
        assert.equal((await watcher.recover()).cleaned,1);
        reached=true;
        return Response.json({id:state.pod.env.STUDIO_JOB_ID,state:'ready',workflow:s.binding.workflow});
      })();
      if(!stalled&&url.endsWith('/result')&&++polls<=5)return (async()=>{
        // Each step is shorter than the lease. The total exceeds it.
        s.clock.advance(25000);
        assert.deepEqual(await watcher.recover(),{active:1,review:0,cleaned:0});
        reached=true;
        return Response.json({id:state.packet.id,state:'running'});
      })();
    };
    s=await simulation(t,'pod',{handle});
    watcher=runpod(s.config,s.deps);
    const ctx=await s.context();
    const start=s.clock.now();
    if(stalled)await assert.rejects(s.engine.run(ctx),{uncertain:true});
    else assert.equal((await s.engine.run(ctx)).state,'completed');
    assert(reached);
    assert(s.clock.now()-start>60000);
    assert.equal(writes(s).filter(c=>c.url.endsWith('/run')).length,stalled?0:1);
    assert.equal(writes(s).filter(c=>c.method==='DELETE').length,1);
    assert.equal(s.pod,null);
    assert.equal(starts(s).length,1);
    assert.deepEqual(await watcher.recover(),{active:0,review:0,cleaned:0});
  }
});
test('one damaged journal entry blocks spending without stranding another recoverable resource',async t=>{
  let offline=true;
  const s=await simulation(t,'pod',{handle:({path})=>{
    if(offline&&path==='pods/pod123')throw Error('offline');
  }});
  const ctx=await s.context();
  await assert.rejects(s.engine.run(ctx),{uncertain:true});
  offline=false;
  const file=s.directory+'/00000000-0000-0000-0000-000000000000.json';
  await fs.writeFile(file,'{}',{mode:0o600});
  const watcher=runpod(s.config,s.deps);
  await assert.rejects(watcher.recover(),/Untrusted/);
  assert.equal(s.pod,null);
  assert.equal(writes(s).filter(c=>c.method==='DELETE').length,1);
  await assert.rejects(s.ready(),/Untrusted/);
  assert.equal(starts(s).length,1);
});

test('a queue must serve the approved image defaults without extra processes, data, mounts or unbounded startup',async t=>{
  for(const change of [{flashboot:'PRIORITY_FLASHBOOT'},{timeout:null},{timeout:0},{timeout:604800001},{cpu:[{}]},
    {scaling:{type:'QUEUE_DELAY',queueDelay:0}},{args:'run-another-command'},{cmd:['other']},{entrypoint:['other']},{env:{EXTRA:'blocked'}},
    {args:'{"cmd":["other"]}'},{ports:['1888/http']},{ports:null},{scaling:{type:'REQUEST_COUNT'}},
    {workers:{min:0,max:1,idleTimeout:5,initTimeout:null}},{workers:{min:0,max:1,idleTimeout:5,initTimeout:610}},
    {networkVolumes:['different']},{mounts:{network:[{volumeId:'my-volume'}],global:[],external:[{}]}},
    {gpu:{count:1,pools:['AMPERE48'],excludedTypes:'other'}}]){
    const s=await simulation(t,'serverless',{endpoint:change});
    await assert.rejects(s.ready);assert.deepEqual(writes(s),[]);
  }
});
test('a warm queue must have no stale, mismatched, busy or unknown workers on both probe and dispatch',async t=>{
  const opt={pool:{},endpoint:{args:'{"entrypoint":[],"cmd":[]}'}};
  const s=await simulation(t,'serverless',opt);
  const idle={id:'worker-a',status:'IDLE',isStale:false,image:s.binding.image,gpuCount:1,gpuTypeId:'NVIDIA A40',
    dataCenterId:s.binding.region};
  const summary={idle:1,running:0,initializing:0,unhealthy:0,throttled:0,total:1};
  opt.pool={summary,workers:[idle]};
  const ctx=await s.context();
  for(const patch of [{endpointVersion:null},{endpointVersion:3},{summary:{...summary,unhealthy:1}},
    {workers:[idle,idle]},{workers:[]},...[{status:'RUNNING'},{isStale:true},{isStale:undefined},{image:'different'},
      {gpuTypeId:'different'},{gpuCount:2},{dataCenterId:null},{dataCenterId:'another'}].map(v=>({workers:[{...idle,...v}]}))]){
    opt.pool={summary,workers:[idle],...patch};
    await assert.rejects(s.ready,{workerCode:'ENDPOINT_WORKERS_UNVERIFIED'});
  }
  opt.pool={summary,workers:[{...idle,isStale:true}]};
  const aborted=await s.engine.run(ctx);
  assert.equal(aborted.basis,'not_started');
  assert.deepEqual(writes(s),[]);
  opt.pool={summary,workers:[idle]};
  assert.equal((await s.engine.run(await s.context())).state,'completed');
  assert.equal(starts(s).length,1);
  assert.ok(s.calls.filter(c=>c.path==='serverless/myendpoint/workers').every(c=>c.method==='GET'));
});
test('ephemeral Pod verifies the actual configuration and complete placement before passing a task',async t=>{
  for(const change of [{cmd:['other']},{args:'other'},{env:{}},{globalNetworking:{enabled:true}},
    {dataCenterId:null},{status:'UNKNOWN'},{entrypoint:['other']}]) {
    const s=await simulation(t,'pod',{handle:(r,{pod})=>{
      if(r.method==='GET'&&r.path==='pods/pod123'&&pod)return Response.json({...pod,...change});
    }});
    assert.equal((await s.engine.run(await s.context())).code,'DEPLOYMENT_CHANGED');
    assert.equal(s.pod,null);
    assert.ok(!s.calls.some(c=>c.host.endsWith('.proxy.runpod.net')));
  }
  let waiting=true;
  const s=await simulation(t,'pod',{handle:(r,{pod})=>{
    if(r.method==='GET'&&r.path==='pods/pod123'&&pod&&waiting){
      waiting=false;
      return Response.json({...pod,status:'PROVISIONING',dataCenterId:null,runtime:null});
    }
  }});
  assert.equal((await s.engine.run(await s.context())).state,'completed');
  assert.equal(starts(s).length,1);
  assert.equal(s.calls.filter(c=>c.url.endsWith('/run')).length,1);
});

test('CUDA images require the matching catalogue filter, live NVIDIA capacity and a compatible host before input',async t=>{
  const deployment={binding:{min_cuda:'12.9'}};
  const ok=await simulation(t,'pod',{deployment});
  assert.equal((await ok.engine.run(await ok.context())).state,'completed');
  assert.equal(starts(ok)[0].body.gpu.minCudaVersion,'12.9');
  const reads=ok.calls.filter(c=>c.path==='catalog/gpus');
  assert.equal(reads.length,2);
  for(const r of reads)assert.equal(new URL(r.url).searchParams.get('minCudaVersion'),'12.9');
  for(const card of [{manufacturer:'AMD'},{cudaVersions:undefined},{cudaVersions:[]},
    {cudaVersions:[{version:'12.8',available:true},{version:'12.9',available:false}]},
    {cudaVersions:[{version:'13.0',available:1}]},{cudaVersions:[{version:'12.9x',available:true}]}]){
    const missing=await simulation(t,'pod',{deployment,card});
    await assert.rejects(missing.ready,{workerCode:'NO_CAPACITY'});
    assert.deepEqual(writes(missing),[]);
  }
  for(const patch of [{cudaVersion:null},{cudaVersion:'12.7'},{cudaVersion:'12.09'},{cpu:{}},{ssh:{direct:{}}}]){
    const drift=await simulation(t,'pod',{deployment,handle(call,{pod}){
      if(pod&&call.path==='pods/pod123'&&call.method==='GET')Object.assign(pod,patch);
    }});
    const result=await drift.engine.run(await drift.context());
    assert.equal(result.code,'DEPLOYMENT_CHANGED');
    assert.equal(drift.pod,null);
    assert.ok(!drift.calls.some(c=>c.host.includes('proxy')));
  }
});

test('a serverless image cannot silently lose its host floor or replace it with a different CUDA constraint',async t=>{
  const deployment={binding:{min_cuda:'12.8'}};
  const ok=await simulation(t,'serverless',{deployment});
  assert.equal((await ok.ready()).gpu,'NVIDIA A40');
  const base={count:1,pools:['AMPERE48'],allowedCudaVersions:[],minCudaVersion:'12.8'};
  for(const change of [{minCudaVersion:null},{minCudaVersion:'12.7'},{allowedCudaVersions:['12.8']},{allowedCudaVersions:null}]){
    const drift=await simulation(t,'serverless',{deployment,endpoint:{gpu:{...base,...change}}});
    await assert.rejects(drift.ready,{workerCode:'ENDPOINT_CHANGED'});
    assert.deepEqual(writes(drift),[]);
  }
  const {supportsCuda}=require('../lib/studio-compute/runpod-api');
  assert.ok(supportsCuda('13.0','12.9'));
  assert.ok(supportsCuda('12.11','12.9'));
  assert.equal(supportsCuda('12.9','12.11'),false);
  assert.equal(supportsCuda({},'12.11'),false);
});
