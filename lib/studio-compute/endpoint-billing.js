'use strict';

// RunPod REST v2 reports hourly totals by endpoint, including other jobs,
// warm workers and disk. A window is informational and never settles a job.
const hour=3600000;
const money=n=>Number.isFinite(n)&&n>=0&&n<=1000000;
const amount=n=>Number(n.toFixed(8));
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const fields=['total_usd','gpu_usd','cpu_usd','disk_usd','billed_ms'];

function validated(r,endpoint,now=Date.now()) {
  if(!r||!endpoint||r.endpoint!==endpoint||typeof r.from!=='string'||typeof r.to!=='string')return null;
  const from=Date.parse(r.from),to=Date.parse(r.to),n=r.hourly_records;
  if(to-from!==24*hour||to%hour!==0||to>now+60000||to<now-3*hour||!integer(n)||n>24)return null;
  if(n===0?fields.some(k=>r[k]!==null):!integer(r.billed_ms)||!fields.slice(0,4).every(k=>money(r[k]))||
      Math.abs(r.total_usd-r.gpu_usd-r.cpu_usd-r.disk_usd)>n*1e-6+2e-8)return null;
  return {from:new Date(from).toISOString(),to:new Date(to).toISOString(),hourly_records:n,complete:n===24,
    ...Object.fromEntries(fields.map(k=>[k,r[k]]))};
}

async function charges(endpoint,client,signal,now=Date.now()){
  const to=Math.floor(now/hour)*hour,from=to-24*hour;
  const rows=await client.billing('serverless',signal,{resourceId:endpoint,from,to});
  const seen=new Set();
  let total=0,gpu=0,cpu=0,disk=0,ms=0;
  const invalid=()=>{throw Error('Invalid endpoint billing report.');};
  if(!Array.isArray(rows)||rows.length>24)invalid();
  for(const r of rows){
    const time=Date.parse(r?.startTime);
    if(!Number.isFinite(time)||time<from||time>=to||time%hour!==0||seen.has(time)||
        Date.parse(r.endTime)!==time+hour||r.serverlessId!==endpoint||r.feeAmount!==0||
        ![r.totalAmount,r.cpuAmount,r.gpuAmount,r.diskAmount].every(money)||
        Math.abs(r.totalAmount-r.gpuAmount-r.cpuAmount-r.diskAmount)>1e-6||
        !integer(r.timeBilledMs)||!integer(r.diskSpaceBilledGb))invalid();
    seen.add(time);
    total+=r.totalAmount;gpu+=r.gpuAmount;cpu+=r.cpuAmount;disk+=r.diskAmount;ms+=r.timeBilledMs;
  }
  const report={endpoint,from:new Date(from).toISOString(),to:new Date(to).toISOString(),hourly_records:rows.length,
    total_usd:rows.length?amount(total):null,gpu_usd:rows.length?amount(gpu):null,cpu_usd:rows.length?amount(cpu):null,
    disk_usd:rows.length?amount(disk):null,billed_ms:rows.length?ms:null};
  const result=validated(report,endpoint,now);
  if(!result)invalid();
  return {endpoint,...result};
}
module.exports={charges,validated};
