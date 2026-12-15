'use strict';

// Runpod REST v2 (runpod/docs api-reference-v2/openapi.json) and the
// documented queue endpoints. No provider URL, body or key in diagnostics.
const {bytes}=require('../studio-response-limit');
const {setTimeout:delay}=require('node:timers/promises');
const slug=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(value);
function id(value){if(!slug(value)) throw Error('Invalid resource id');return value;}
// The REST placement API compares CUDA releases as a pair of integers.
function supportsCuda(version,minimum){
  const release=v=>typeof v==='string'&&/^[1-9]\d?\.(?:0|[1-9]\d?)$/.test(v)
    ?v.split('.').map(Number):null;
  const host=release(version),image=release(minimum);
  return !!(host&&image&&(host[0]>image[0]||host[0]===image[0]&&host[1]>=image[1]));
}
function failure(code,status,uncertain=false) {
  return Object.assign(Error('RunPod request could not be verified.'),{workerCode:code,status,uncertain});
}
const roots={control:'https://api.runpod.io/v2/',queue:'https://api.runpod.ai/v2/'};

// A worker can release a reservation only from the documented, resource-
// scoped hourly report. Reject a partial page, wrong time range, unscoped
// account aggregate or totals inconsistent with its underlying buckets.
function scopedBill(resource,reply,field,resourceId,from,to) {
  const {records,metadata:m}=reply;
  const q=m?.query,counts={pods:'uniquePodCount',serverless:'uniqueServerlessCount','network-volumes':'uniqueNetworkVolumeCount'};
  const hour=3600000,invalid=()=>{throw failure('INVALID_BILL');};
  if(!q||q[field]!==resourceId||q.bucketSize!=='hour'||Date.parse(q.startTime)!==from||Date.parse(q.endTime)!==to||
    q.gpuTypeId!=null||from%hour!==0||to%hour!==0||records.length>(to-from)/hour||
    m.recordCount!==records.length||m[counts[resource]]!==(records.length?1:0))invalid();
  const sums=resource==='network-volumes'?['totalAmount','standardAmount','highPerformanceAmount']:
    ['totalAmount','gpuAmount','diskAmount','cpuAmount',...(resource==='serverless'?['feeAmount']:[])];
  const seen=new Set();
  for(const row of records){
    const start=Date.parse(row.startTime);
    if(!Number.isSafeInteger(start)||start<from||start>=to||start%hour!==0||seen.has(start)||
        Date.parse(row.endTime)!==start+hour)invalid();
    seen.add(start);
  }
  for(const k of sums){
    const total=m.totals?.[k];
    if(!Number.isFinite(total)||total<0||records.some(row=>!Number.isFinite(row[k])||row[k]<0)||
        Math.abs(records.reduce((a,row)=>a+row[k],0)-total)>1e-6)invalid();
  }
}

function provider({key,fetchImpl=fetch,pause=delay,now=Date.now}) {
  if (typeof key!=='string'||!/^[\x21-\x7e]{8,4096}$/.test(key)) throw failure('RUNPOD_CREDENTIALS');
  async function call(service,path,{method='GET',body,signal,limit=2*1024*1024,timeout=10000}={}) {
    const write=method!=='GET';
    const max=write?1:3;
    for(let attempt=1;attempt<=max;attempt++) {
      signal?.throwIfAborted();
      const timer=AbortSignal.timeout(timeout);
      const stop=signal?AbortSignal.any([signal,timer]):timer;
      let response;
      try {
        response=await fetchImpl(roots[service]+path,{method,signal:stop,cache:'no-store',redirect:'error',
          headers:{Authorization:'Bearer '+key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
          ...(body?{body:JSON.stringify(body)}:{})});
        if (response.ok) {
          if (response.status===204) return null;
          return JSON.parse((await bytes(response,limit)).toString('utf8'));
        }
        await response.body?.cancel();
      } catch {
        if (write || attempt===max || signal?.aborted) throw failure('PROVIDER_UNCERTAIN',null,write);
      }
      const status=response?.status;
      const busy=status===429||status===408||status>=500||!status;
      if (!busy||attempt===max) throw failure(status===404?'RESOURCE_MISSING':'PROVIDER_REJECTED',status,write&&busy&&status!==429);
      const after=Number(response?.headers?.get('retry-after'));
      if (after>10) throw failure('RATE_LIMITED',429);
      await pause(Math.max(after>0?after*1000:0,200*2**(attempt-1)),undefined,{signal});
    }
  }
  const get=(path,signal)=>call('control',path,{signal});
  const queue=(endpoint,path,opts)=>call('queue',id(endpoint)+'/'+path,opts);
  // Resource names need not be unique. An incomplete inventory cannot
  // establish that a previous create is absent or that a match is unique.
  async function named(path,field,name,signal) {
    id(name);
    const found=[],cursors=new Set();
    let cursor='';
    for(let page=0;page<20;page++){
      const data=await get(path+'?limit=50'+(cursor?'&cursor='+encodeURIComponent(cursor):''),signal);
      const rows=data?.[field],info=data?.pagination;
      if(!Array.isArray(rows)||rows.length>50||rows.some(row=>typeof row?.name!=='string'||!slug(row.id)))
        throw failure('INVALID_RESPONSE',null,true);
      found.push(...rows.filter(x=>x.name===name));
      if(info?.hasNextPage===false&&info.nextCursor===null)return found;
      const next=info?.nextCursor;
      if(info?.hasNextPage!==true||typeof next!=='string'||!next||next.length>4096||cursors.has(next))break;
      cursors.add(next);
      cursor=next;
    }
    throw failure('INVENTORY_INCOMPLETE',null,true);
  }
  return {
    account:signal=>get('account',signal),
    balance:signal=>get('billing/balance',signal),
    async cards(count,product,signal,minCudaVersion) {
      if(!Number.isInteger(count)||count<1||count>16||!['POD','SERVERLESS'].includes(product)) throw failure('INVALID_GPU');
      if(minCudaVersion!==undefined&&!supportsCuda(minCudaVersion,minCudaVersion))throw failure('INVALID_GPU');
      const filter=minCudaVersion===undefined?'':'&minCudaVersion='+minCudaVersion;
      const result=await get('catalog/gpus?include=AVAILABILITY&cloud=SECURE&product='+product+'&count='+count+filter,signal);
      if(!Array.isArray(result?.gpus)||result.gpus.length>1000) throw failure('INVALID_CATALOGUE');
      return result.gpus;
    },
    volume:(volume,signal)=>get('network-volumes/'+id(volume),signal),
    endpoint:(endpoint,signal)=>get('serverless/'+id(endpoint),signal),
    endpointWorkers:(endpoint,signal)=>get('serverless/'+id(endpoint)+'/workers',signal),
    pod:(podId,signal)=>get('pods/'+id(podId),signal),
    find:(name,signal)=>named('pods','pods',name,signal),
    findEndpoints:(name,signal)=>named('serverless','endpoints',name,signal),
    createEndpoint:(body,signal)=>call('control','serverless',{method:'POST',body,signal,timeout:20000}),
    createPod:(body,signal)=>call('control','pods',{method:'POST',body,signal,timeout:20000}),
    stopPod:(podId,signal)=>call('control','pods/'+id(podId)+'/action',{method:'POST',body:{action:'stop'},signal}),
    terminatePod:(podId,signal)=>call('control','pods/'+id(podId),{method:'DELETE',signal}),
    submit:(endpoint,input,policy,signal)=>queue(endpoint,'run',{method:'POST',body:{input,policy},signal,timeout:20000}),
    status:(endpoint,job,signal)=>queue(endpoint,'status/'+id(job),{signal,limit:30*1024*1024}),
    cancel:(endpoint,job,signal)=>queue(endpoint,'cancel/'+id(job),{method:'POST',signal}),
    async billing(resource,signal,{from=now()-86400000,to=now(),resourceId}={}) {
      if(!['pods','serverless','network-volumes'].includes(resource)||!(from<to)) throw failure('INVALID_BILL');
      const params=new URLSearchParams({startTime:new Date(from).toISOString(),endTime:new Date(to).toISOString(),bucketSize:'hour'});
      const field=resource==='pods'?'podId':resource==='serverless'?'serverlessId':'networkVolumeId';
      if(resourceId&&field)params.set(field,id(resourceId));
      const reply=await get('billing/'+resource+'?'+params,signal);
      if(!Array.isArray(reply?.records)||reply.records.some(r=>!Number.isFinite(r?.totalAmount)||r.totalAmount<0||
        resourceId&&(!field||r[field]!==resourceId))) throw failure('INVALID_BILL');
      if(resourceId)scopedBill(resource,reply,field,resourceId,from,to);
      return reply.records;
    }
  };
}
module.exports={provider,slug,failure,supportsCuda};
