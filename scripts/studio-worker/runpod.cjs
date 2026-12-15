'use strict';

const {randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {journal}=require('./journal.cjs');
const {api,review,reserveSeconds}=require('./runpod-plan.cjs');
const {cleanup,podJob,endpointJob}=require('./runpod-lifecycle.cjs');
const {profile,digest}=require('../../lib/studio-compute/profiles');
const {packet}=require('./job-format.cjs');
const {UUID}=require('../../lib/studio-compute/protocol');
const rejected=code=>({state:'failed',code,cost_usd:0,basis:'not_started'});
// The independent watcher may reclaim a silent launcher after one minute.
// Renewal comes from the actual provider loop, never an unrelated timer.
const watchdogLease=60000,renewEvery=10000;
const ambiguous=()=>({state:'uncertain',code:'REVIEW_REQUIRED'});

function runpod(config,{secret,env=process.env,fetchImpl=fetch,now=Date.now,pause=delay,telemetry=()=>{},volumeSession}={}) {
  const jobs=journal(config.journal_directory,secret);
  const deps={env,fetchImpl,now,pause,telemetry,volumeSession};
  const profiles=new Map(config.profiles.filter(p=>p.engine==='runpod').map(raw=>[raw.id,profile(raw)]));
  async function recover() {
    const result={cleaned:0,review:0,active:0};
    let damaged;
    for await (const row of jobs.entries(error=>{damaged||=error;})) {
      if(row.closed)continue;
      if(row.cleanupAfter>now()){result.active++;continue;}
      const p=profiles.get(row.profile);
      const b=config.bindings?.[row.profile];
      try {
        if(!p||!b||p.binding_hash!==digest(b)||row.fingerprint!==p.fingerprint)throw Error('Configuration changed.');
        const current=await jobs.read(row.id);
        if(current.closed)continue;
        if(current.cleanupAfter>now()){result.active++;continue;}
        await cleanup(current,p,b,deps);
        await jobs.write({...current,closed:now()});
        result.cleaned++;
        telemetry({id:row.id,state:'recovered'});
      } catch {
        result.review++;
        telemetry({id:row.id,state:'review_required',code:'CLEANUP_UNCONFIRMED'});
      }
    }
    // One damaged record cannot strand otherwise recoverable resources.
    // It still blocks fresh paid work and requires operator review.
    if(damaged)throw damaged;
    return result;
  }
  async function probe(p,b,signal) {
    await jobs.check();
    // Pause paid routing during any unresolved cleanup, including a missing
    // submission response. Recovery never submits replacement jobs.
    for await (const row of jobs.entries()) if(!row.closed&&row.cleanupAfter<=now())return false;
    return review(p,b,deps,signal);
  }
  async function run(ctx) {
    const {profile:p,binding:b,route,signal,id}=ctx;
    if(!UUID.test(id)||route?.fingerprint!==p.fingerprint||p.binding_hash!==digest(b)||!route.quote||
        route.account!==p.account||route.max_usd!==p.max_usd||route.seconds!==p.seconds||
        route.operation!==p.task||route.location!=='cloud'||route.worker!==p.worker||route.profile!==p.id||
        route.model!==p.model.id||route.version!==p.version||ctx.args.task!==p.task) return rejected('OFFER_CHANGED');
    try {await require('./creative-input.cjs').preflight(ctx);} catch {return rejected('INPUT_PREFLIGHT');}
    try {require('./table-preflight.cjs').preflight(ctx);} catch {return rejected('INVALID_DATASET');}
    if(require('../../lib/studio-compute/gguf').known(p.workflow)&&
       !require('../../lib/studio-compute/profiles').fits(p,ctx.args.text))return rejected('INPUT_PREFLIGHT');
    const input=packet(ctx);
    if (Buffer.byteLength(JSON.stringify(input))>(b.mode==='serverless'?9:29)*1024**2)return rejected('INPUT_TOO_LARGE');
    let client;
    try {
      await ctx.report({stage:'validating'});
      const q=await probe(p,b,signal);
      if(!q||digest(q)!==digest(route.quote))return rejected('OFFER_CHANGED');
      client=api(p,b,deps);
    } catch(error) {
      return rejected(b.volume_guard&&['VOLUME_CHANGED','VOLUME_UNVERIFIED'].includes(error?.workerCode)?
        'VOLUME_UNVERIFIED':'PROVIDER_PREFLIGHT');
    }
    const created=now();
    const stop=Math.floor((Math.min(Date.parse(ctx.deadline),created+p.seconds*1000)-reserveSeconds(b)*1000)/1000)*1000;
    if(!Number.isFinite(stop)||stop-created<Math.max(15000,route.quote.expected_seconds*1000))return rejected('PROVIDER_PREFLIGHT');
    const proof=b.mode==='pod'?ctx.recoveryProof:null;
    if(proof!=null&&(typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)))return rejected('PROVIDER_PREFLIGHT');
    const record={id,profile:p.id,fingerprint:p.fingerprint,account:p.account,created,
      stopAt:new Date(stop).toISOString(),cleanupAfter:Math.min(stop,created+watchdogLease),
      name:'studio-'+(proof?proof.slice(0,30):randomBytes(15).toString('hex')),...(proof?{proof}:{}),
      endpoint:b.endpoint||null};
    // Atomic exclusive creation fences repeated delivery even after a machine restart.
    try {await jobs.write(record,true);} catch {return ambiguous();}
    let refreshed=created;
    const save=async (pulse=false)=>{
      const at=now();
      if(at>=record.cleanupAfter||at<refreshed)
        throw Object.assign(Error('Recovery deadline passed.'),{uncertain:true});
      if(pulse&&(at-refreshed<renewEvery||record.cleanupAfter===stop))return;
      record.cleanupAfter=Math.min(stop,at+watchdogLease);
      await jobs.write(record);
      refreshed=at;
    };
    const token=randomBytes(32).toString('base64url');
    let result,skipCleanup=false;
    try {
      const stopSignal=AbortSignal.any([signal,AbortSignal.timeout(stop-created)]);
      result=b.mode==='pod'?await podJob(ctx,client,record,input,token,save,deps,stopSignal):
        await endpointJob(ctx,client,record,input,save,deps,stopSignal);
    } catch(error) {
      const absent=!record.job&&!record.pod;
      if(absent&&error.workerCode==='PROVIDER_REJECTED'&&!error.uncertain) {
        skipCleanup=true;result=rejected('PROVIDER_REJECTED');
      }else if(absent||error.uncertain) result=ambiguous();
      else result={state:'failed',code:error.workerCode||'EXECUTION_FAILED'};
    } finally {
      // Cleanup has an independent deadline and never relies on a healthy
      // Studio connection or on the now-cancelled inference signal.
      try {
        if (!skipCleanup) {
          // An unavailable Studio origin must never delay a provider stop.
          const notice=ctx.report({stage:'cleanup'}).catch(()=>{});
          await cleanup(record,p,b,deps);
          await notice;
        }
        await jobs.write({...record,closed:now()});
      }catch{
        // Release immediately to the independent watchdog, even when the
        // original reservation would have allowed hours of execution.
        record.cleanupAfter=Math.min(now(),record.cleanupAfter);
        await jobs.write(record).catch(()=>{});
        telemetry({id,state:'review_required',code:'CLEANUP_UNCONFIRMED'});
        result=ambiguous();
      }
    }
    if(result.state==='uncertain')throw Object.assign(Error('Reconciliation required.'),{uncertain:true});
    if(result.basis!=='not_started') {
      result.metrics={...result.metrics,gpu_count:route.quote.count};
      // A provider billing bucket may lag. Reserve the full cap while unpaid
      // or unverified; never synthesize a receipt from uptime or a list price.
    }
    return result;
  }
  const reconcile=(send,signal)=>require('./settlement.cjs').reconcile(config,profiles,jobs,deps,send,signal);
  // Hourly reports cover shared resources. Keep them separate from a
  // per-job bill and recheck the account even for an idle worker.
  const history=new Map();
  async function reports(offers,signal,endpoint) {
    const result={};
    for(const [id,q] of Object.entries(offers)){
      const p=profiles.get(id),b=config.bindings[id];
      if(!p||!b||p.binding_hash!==digest(b))continue;
      if(endpoint?b.monitor_endpoint!==true||!q.endpoint||q.endpoint!==b.endpoint:
          b.monitor_storage!==true||!q.volume||q.volume!==b.volume)continue;
      const key=digest([p.account,b.key_sha256,...(endpoint?['endpoint',q.endpoint]:['volume',q.volume,q.volume_tier])]);
      const before=history.get(key);
      if(!before||now()-before.at>=900000){
        try {
          const client=api(p,b,deps);
          const stop=signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000);
          await require('./runpod-plan.cjs').identity(client,p,stop);
          const report=endpoint?
            await require('../../lib/studio-compute/endpoint-billing').charges(q.endpoint,client,stop,now()):
            await require('./storage/volume.cjs').charges({volume:q.volume,tier:q.volume_tier},client,stop,now());
          history.set(key,{at:now(),report});
        } catch {
          telemetry({profile:id,state:'review_required',code:endpoint?'ENDPOINT_BILL_UNAVAILABLE':'VOLUME_BILL_UNAVAILABLE'});
          history.set(key,{at:now(),report:null});
        }
      }
      const report=history.get(key)?.report;
      if(report)result[id]=report;
    }
    return result;
  }
  const volumes=(offers,signal)=>reports(offers,signal,false);
  const endpoints=(offers,signal)=>reports(offers,signal,true);
  return {probe,run,recover,reconcile,volumes,endpoints};
}
module.exports={runpod};
