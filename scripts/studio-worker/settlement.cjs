'use strict';

const {digest}=require('../../lib/studio-compute/profiles');
const {micros}=require('../../lib/studio-compute/hardware');
const {api,identity}=require('./runpod-plan.cjs');
const hour=3600000;

// A temporary pod belongs to one job. Network volumes persist across jobs
// and shared serverless endpoints provide no per-job billing dimension.
function summarize(rows,pod) {
  if(!Array.isArray(rows)||!rows.length||rows.length>168) return null;
  const seen=new Set(),values=[];
  let ms=0,gpu=0,disk=0,total=0;
  for(const r of rows) {
    const start=Date.parse(r.startTime),end=Date.parse(r.endTime);
    if(r.podId!==pod||!Number.isSafeInteger(start)||start%hour!==0||end!==start+hour||seen.has(start)||
       !Number.isSafeInteger(r.timeBilledMs)||r.timeBilledMs<0||r.timeBilledMs>hour||
       r.cpuAmount!==0||![r.gpuAmount,r.diskAmount,r.totalAmount].every(n=>Number.isFinite(n)&&n>=0)||
       Math.abs(r.totalAmount-r.diskAmount-r.gpuAmount)>0.000001) return null;
    ms+=r.timeBilledMs;gpu+=r.gpuAmount;disk+=r.diskAmount;total+=r.totalAmount;
    seen.add(start);values.push([start,end,r.timeBilledMs,r.totalAmount,r.gpuAmount,r.diskAmount]);
  }
  if(!Number.isSafeInteger(ms)||!ms||!total||!gpu)return null;
  return {billed_ms:ms,total_usd:micros(total)/1e6,gpu_usd:micros(gpu)/1e6,disk_usd:micros(disk)/1e6,
    source_hash:digest([pod,values.sort((a,b)=>a[0]-b[0])])};
}

async function reconcile(config,profiles,jobs,deps,send,signal) {
  const counts={pending:0,settled:0,review:0};
  for await (const row of jobs.entries()) {
    if(!row.closed||!row.pod||row.settled)continue;
    signal?.throwIfAborted();
    const lastHour=(Math.floor(row.closed/hour)+1)*hour;
    if(deps.now()<lastHour+hour||row.observed&&deps.now()<row.observed+300000){counts.pending++;continue;}
    try {
      const p=profiles.get(row.profile),b=config.bindings[row.profile];
      if(p?.fingerprint!==row.fingerprint||p.account!==row.account||p.binding_hash!==digest(b))throw Error();
      const client=api(p,b,deps);
      await identity(client,p,signal);
      const records=await client.billing('pods',signal,{from:Math.floor(row.created/hour)*hour,to:lastHour,resourceId:row.pod});
      const report=summarize(records,row.pod);
      if(!report) {counts.pending++;continue;}
      // Wait for a second identical provider read before releasing a hold.
      if(row.source!==report.source_hash) {
        await jobs.write({...row,source:report.source_hash,observed:deps.now()});counts.pending++;continue;
      }
      if(row.proof&&row.name!=='studio-'+row.proof.slice(0,30))throw Error();
      const receipt=await send({op:'billing',id:row.id,data:{fingerprint:p.fingerprint,pod:row.pod,report,
        ...(row.proof?{proof:row.proof}:{})}},signal);
      if(!receipt?.accepted)throw Error();
      await jobs.write({...row,settled:deps.now()});
      counts.settled++;
      if(receipt.overrun)deps.telemetry({id:row.id,state:'billing_overrun'});
    } catch {counts.review++;deps.telemetry({id:row.id,state:'billing_review'});}
  }
  return counts;
}
module.exports={reconcile,summarize};
