'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {simulation}=require('./helpers/studio-runpod.cjs');
const {fixture}=require('./helpers/studio-worker.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const {summarize}=require('../scripts/studio-worker/settlement.cjs');
const {overview}=require('../lib/studio-compute/work');
const bill={podId:'pod123',timeBilledMs:42000,totalAmount:0.11,cpuAmount:0,gpuAmount:0.1,diskAmount:0.01,
  startTime:'2026-12-14T12:00:00Z',endTime:'2026-12-14T13:00:00Z'};

test('provider charges require a nonempty matching dedicated pod record with unique time buckets',()=>{
  const report=summarize([bill],bill.podId);
  assert.equal(report.billed_ms,42000);assert.equal(report.total_usd,0.11);
  for(const rows of [[],[bill,bill],[{...bill,gas:1,podId:'other'}],[{...bill,cpuAmount:1}],[{...bill,totalAmount:-2}],
    [{...bill,timeBilledMs:null}],[{...bill,totalAmount:1}],[{...bill,gpuAmount:0}],[{...bill,startTime:'wrong'}]])
    assert.equal(summarize(rows,bill.podId),null);
});

for(const overrun of [false,true])test('repeated provider reads reconcile a pod once and '+(overrun?'freeze further GPU spending after an overrun':'release the unused estimate'),async t=>{
  let now=Date.now(),reads=0;
  const record=overrun?{...bill,totalAmount:0.35,gpuAmount:0.34}:bill;
  const s=await simulation(t,'pod',{handle({url,path}){
    if(path==='billing/pods'){
      reads++;assert.equal(new URL(url).searchParams.get('podId'),'pod123');
      return Response.json({records:[record]});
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
