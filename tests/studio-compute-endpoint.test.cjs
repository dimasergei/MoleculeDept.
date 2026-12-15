'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {simulation,billReply}=require('./helpers/studio-runpod.cjs');
const {fixture}=require('./helpers/studio-worker.cjs');
const {charges,validated}=require('../lib/studio-compute/endpoint-billing');
const {health}=require('../lib/studio-compute/broker');
const hour=3600000;
const entry=start=>({serverlessId:'myendpoint',timeBilledMs:122000,diskSpaceBilledGb:20,
  startTime:new Date(start).toISOString(),endTime:new Date(start+hour).toISOString(),
  totalAmount:0.14,gpuAmount:0.12,diskAmount:0.01,cpuAmount:0.01,feeAmount:0,extra:'private'});

test('shared Serverless totals are opt-in, scoped to the verified endpoint and never attributed to Work jobs',async t=>{
  const s=await simulation(t,'serverless',{deployment:{binding:{monitor_endpoint:true}},handle:({path,url})=>{
    if(path==='billing/serverless') {
      const query=new URL(url).searchParams;
      assert.equal(query.get('serverlessId'),'myendpoint');
      assert.equal(query.get('bucketSize'),'hour');
      const start=Date.parse(query.get('startTime'));
      assert.equal(Date.parse(query.get('endTime'))-start,24*hour);
      return Response.json(billReply(url,[entry(start),entry(start+hour*23)]));
    }
  }});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:s.clock.now}});
  for(let i=0;i<2;i++)await f.worker.poll({claim:false});
  assert.equal(s.calls.filter(c=>c.path==='billing/serverless').length,1);
  const result=await f.store.computeOverview();
  const status=result.workers[0].health;
  assert.equal(status.quotes.podtext.endpoint,'myendpoint');
  assert.equal(status.volumes,undefined);
  const bill=status.endpoints.podtext;
  assert.equal(bill.total_usd,0.28);
  assert.equal(bill.disk_usd,0.02);
  assert.equal(bill.cpu_usd,0.02);
  assert.equal(bill.gpu_usd,0.24);
  assert.equal(bill.billed_ms,244000);
  assert.equal(bill.hourly_records,2);
  assert.equal(bill.complete,false);
  assert.ok(!JSON.stringify(status).includes('private'));
  assert.equal((await f.store.resourceSettings()).totals.provider_usd,0);
  assert.equal(result.jobs.length,0);
  assert.equal(s.calls.filter(r=>r.method!=='GET').length,0);
  const report={...bill,endpoint:'myendpoint'};
  for(const patch of [{endpoint:'other'},{total_usd:-1},{gpu_usd:null},{disk_usd:0},{cpu_usd:0},
    {hourly_records:25},{billed_ms:1.5},{from:0},{to:bill.from}]){
    assert.equal(health({...status,endpoints:{podtext:{...report,...patch}}},[s.p]).endpoints,undefined);
  }
  assert.equal(validated(report,'myendpoint',Date.parse(bill.to)+hour*4),null);
  const other=await simulation(t,'serverless');
  const offers={podtext:status.quotes.podtext};
  assert.deepEqual(await other.engine.endpoints(offers),{});
  assert.equal(other.calls.length,0);
});

test('provider windows reject duplicates, inconsistent components, unquoted resources and invalid periods',async()=>{
  const now=Date.parse('2026-12-15T00:40:00Z'),from=Math.floor(now/hour)*hour-24*hour;
  const load=records=>charges('myendpoint',{billing:async()=>records},undefined,now);
  const row=entry(from);
  for(const patch of [{serverlessId:'wrong'},{feeAmount:0.2},{diskSpaceBilledGb:-1},{timeBilledMs:-1},{cpuAmount:1},
    {totalAmount:NaN},entry(from+1),entry(from-hour),entry(from+24*hour),{endTime:row.startTime}]){
    await assert.rejects(load([{...row,...patch}]));
  }
  await assert.rejects(load([row,row]));
  assert.equal((await load([])).total_usd,null);
  const all=await load(Array.from({length:24},(_,i)=>entry(from+hour*i)));
  assert.equal(all.complete,true);
  assert.equal(all.total_usd,3.36);
  assert.equal(all.billed_ms,2928000);
});

test('job GPU utilization is measured as a percentage and stays separate from billing',()=>{
  const {receipt}=require('../lib/studio-compute/broker');
  const job={state:'completed',text:'answer',metrics:{utilization_percent:0,gpu_ms:0}};
  const route={engine:'runpod',operation:'text-generation',max_usd:0.25};
  assert.equal(receipt(job,route).metrics.utilization_percent,0);
  assert.equal(receipt(job,route).basis,'estimate');
  for(const percent of [-1,101,Infinity,'75']){
    assert.throws(()=>receipt({...job,metrics:{utilization_percent:percent}},route),{code:'INVALID_WORKER_RECEIPT'});
  }
});
