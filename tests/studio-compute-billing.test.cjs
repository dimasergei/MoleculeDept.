'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {simulation,billReply}=require('./helpers/studio-runpod.cjs');
const {fixture}=require('./helpers/studio-worker.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const {summarize}=require('../scripts/studio-worker/settlement.cjs');
const {overview}=require('../lib/studio-compute/work');
const bill={podId:'pod123',timeBilledMs:42000,totalAmount:0.11,cpuAmount:0,gpuAmount:0.1,diskAmount:0.01,
  startTime:'2026-12-14T12:00:00Z',endTime:'2026-12-14T13:00:00Z'};

function hourly(url,bill){
  const startTime=new URL(url).searchParams.get('startTime');
  const endTime=new Date(Date.parse(startTime)+3600000).toISOString();
  Object.assign(bill,{startTime,endTime});
  return Response.json(billReply(url,[bill]));
}

test('provider charges require a nonempty matching dedicated pod record with unique time buckets',()=>{
  const report=summarize([bill],bill.podId);
  assert.equal(report.billed_ms,42000);assert.equal(report.total_usd,0.11);
  for(const rows of [[],[bill,bill],[{...bill,gas:1,podId:'other'}],[{...bill,cpuAmount:1}],[{...bill,totalAmount:-2}],
    [{...bill,timeBilledMs:null}],[{...bill,totalAmount:1}],[{...bill,gpuAmount:0}],[{...bill,startTime:'wrong'}]])
    assert.equal(summarize(rows,bill.podId),null);
});

for(const overrun of [false,true])test('repeated provider reads reconcile a pod once and '+(overrun?'freeze further GPU spending after an overrun':'release the unused estimate'),async t=>{
  let now=Date.now(),reads=0;
  const record=overrun?{...bill,totalAmount:0.35,gpuAmount:0.34}:{...bill};
  const s=await simulation(t,'pod',{handle({url,path}){
    if(path==='billing/pods'){
      reads++;assert.equal(new URL(url).searchParams.get('podId'),'pod123');
      return hourly(url,record);
    }
  }});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:()=>now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const {execute}=await f.start('Run this job.',{spend:0.25});
  const {job}=await execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal((await f.worker.reconcile()).pending,1);
  assert.equal(reads,0);
  now+=3*3600000;
  assert.equal((await f.worker.reconcile()).pending,1);
  assert.equal((await f.store.resourceSettings()).totals.estimated_usd,0.25);
  now+=305000;
  assert.equal((await f.worker.reconcile()).settled,1);
  assert.equal((await f.worker.reconcile()).settled,0);
  assert.equal(reads,2);
  const result=await overview(f);
  const report=summarize([record],record.podId);
  assert.deepEqual(result.jobs[0].bill,report);
  assert.equal(result.jobs[0].basis,'reconciled');
  assert.equal(result.billing.totals.provider_usd,record.totalAmount);
  assert.equal(result.billing.totals.estimated_usd,0);
  assert.equal(result.billing.policy.gpu_enabled,!overrun);
  assert.equal((await f.rpc('compute_bills',{},f.other))[job.id],undefined);
  const input={jobId:job.id,pod:record.podId,worker:'studio',fingerprint:s.p.fingerprint,report};
  assert.equal((await f.store.computeBill(input)).accepted,true);
  await assert.rejects(f.store.computeBill({...input,pod:'other'}),{code:'ACCESS_DENIED'});
  await assert.rejects(f.store.computeBill({...input,report:{...report,billed_ms:1}}),{code:'CONFLICT'});
  await f.pg.exec('reset role;set role authenticated');
  await assert.rejects(f.pg.query('select * from pure_admin.studio_compute_bills'),{code:'42501'});
});

test('a lost Pod response is recovered by its private lease, reconciled once and never re-dispatched',async t=>{
  let now=Date.now(),reads=0;
  const record={...bill};
  const s=await simulation(t,'pod',{lost:true,handle({path,url}){
    if(path==='billing/pods'){reads++;return hourly(url,record);}
  }});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:()=>now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const work=await f.start('Use the approved resource.',{spend:0.25});
  const {job}=await work.execute();
  assert.equal(job.state,'uncertain',JSON.stringify(job));
  assert.equal(s.pod,null);
  const requests=s.calls.filter(c=>c.path==='pods'&&c.method==='POST');
  assert.equal(requests.length,1);
  assert.equal(s.calls.filter(c=>c.method==='DELETE').length,1);
  const [{remote,claim_hash}]=(await f.pg.query('select remote,claim_hash from pure_admin.studio_compute_jobs where id=$1',[job.id])).rows;
  assert.deepEqual(remote,{});
  const {hash}=require('../lib/studio-compute/protocol');
  const proof=hash('pure-studio-pod-v1\n'+job.id+'\n'+claim_hash);
  assert.equal(requests[0].body.name,'studio-'+proof.slice(0,30));
  assert(!JSON.stringify(s.calls).includes(proof));
  const report=summarize([bill],bill.podId);
  const input={jobId:job.id,worker:'studio',pod:bill.podId,fingerprint:s.p.fingerprint,proof,report};
  const current=async()=> (await f.pg.query('select state,remote from pure_admin.studio_compute_jobs where id=$1',[job.id])).rows[0];
  const events=async()=> (await f.store.computeOverview()).events.filter(e=>e.state==='pod_recovered');
  for(const changes of [{proof:'0'.repeat(64)},{proof:undefined},{worker:'other'},{fingerprint:'a'.repeat(64)},
    {report:{...report,total_usd:-1}},{pod:'../not-a-pod'}])await assert.rejects(f.store.computeBill({...input,...changes}));
  assert.deepEqual(await current(),{state:'uncertain',remote:{}});
  assert.equal((await events()).length,0);
  now+=3*3600000;
  assert.equal((await f.worker.reconcile()).pending,1);
  assert.deepEqual(await current(),{state:'uncertain',remote:{}});
  now+=305000;
  assert.equal((await f.worker.reconcile()).settled,1);
  assert.equal((await f.worker.reconcile()).settled,0);
  assert.equal(reads,2);
  input.report=summarize([record],record.podId);
  assert.equal((await f.store.computeBill(input)).accepted,true);
  await assert.rejects(f.store.computeBill({...input,pod:'other'}));
  assert.deepEqual(await current(),{state:'uncertain',remote:{pod:bill.podId}});
  assert.equal((await events()).length,1);
  const state=await overview(f);
  assert.deepEqual(state.jobs[0].bill,input.report);
  assert.equal(state.billing.totals.provider_usd,bill.totalAmount);
  assert(!JSON.stringify(state).includes(proof));
  assert.equal(s.calls.filter(c=>c.path==='pods'&&c.method==='POST').length,1);
});

test('account billing cannot substitute a different Pod, interval, breakdown or partial response',async()=>{
  const {provider}=require('../lib/studio-compute/runpod-api');
  let modify=null;
  const client=provider({key:'fixture-value',fetchImpl:async url=>{
    const reply=billReply(url,[{...bill}]);
    modify?.(reply);
    return Response.json(reply);
  }});
  const from=Date.parse(bill.startTime),to=Date.parse(bill.endTime)+3600000;
  const read=()=>client.billing('pods',undefined,{resourceId:bill.podId,from,to});
  assert.deepEqual(await read(),[bill]);
  for(modify of [
    r=>delete r.metadata,
    r=>r.metadata.query.podId='other',
    r=>r.metadata.query.gpuTypeId='filtered',
    r=>r.metadata.query.startTime='wrong',
    r=>r.metadata.query.endTime=bill.endTime,
    r=>r.metadata.query.bucketSize='day',
    r=>r.metadata.uniquePodCount=2,
    r=>r.metadata.recordCount=0,
    r=>r.metadata.totals.totalAmount=1,
    r=>r.metadata.totals.diskAmount=0,
    r=>r.metadata.totals.gpuAmount=0,
    r=>r.records[0].podId='other',
    r=>r.records[0].startTime='2026-12-12T11:00:00Z',
    r=>r.records[0].endTime='2026-12-14T12:59:59Z',
    r=>{r.records.push({...bill});r.metadata.recordCount=2;for(const key in r.metadata.totals)r.metadata.totals[key]*=2;}
  ])await assert.rejects(read(),{workerCode:'INVALID_BILL'});
  for(const patch of [{timeBilledMs:3600001},{endTime:'2026-12-14T13:00:01Z'},{startTime:'2026-12-14T12:00:01Z'}])
    assert.equal(summarize([{...bill,...patch}],bill.podId),null);
});
