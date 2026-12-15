'use strict';
const {randomBytes}=require('node:crypto');
const {hash}=require('../../lib/studio-compute/protocol');
const {setTimeout:delay}=require('node:timers/promises');
const {profile,digest,ID}=require('../../lib/studio-compute/profiles');
const {validateInput,SECRET}=require('../../lib/studio-compute/work');
const {TASKS}=require('../../lib/studio-compute/registry');
const {media}=require('./adapter.cjs');
const {client,origin}=require('./client.cjs');
const outputs=require('../../lib/studio-compute/outputs');

function createWorker(config,{secret,fetchImpl,engines,signal,health,libraryImageCheck,inspectHost,telemetry=()=>{}}={}) {
  const api=client(config,secret,fetchImpl);
  const worker=config.worker;
  const destination=config.storage_origin?hash(origin(config.storage_origin)):null;
  const host=require('./isolation.cjs').guard(config,inspectHost);
  const sync=config.model_library?require('./model-sync.cjs').synchronizer(config,api,secret,engines,libraryImageCheck):null;
  let entries=new Map();
  for (const raw of config.profiles) {
    const p=profile(raw);
    const binding=config.bindings?.[p.id]||{};
    if (!ID.test(worker)||worker!==p.worker||entries.has(p.id)||!engines[p.engine]||
        (p.engine!=='sandbox' && p.binding_hash!==digest(binding))) throw Error('Worker profile or binding mismatch.');
    entries.set(p.id,{profile:p,binding,engine:engines[p.engine]});
  }
  if (!entries.size&&!sync||entries.size>80) throw Error('Expected 1 to 80 worker profiles.');
  const slots=config.parallel??1;
  if(!Number.isSafeInteger(slots)||slots<1||slots>16||
      (slots>1&&(sync||[...entries.values()].some(e=>e.profile.location!=='local'||e.profile.task==='lora-to-image'||['cache','extension'].includes(e.profile.engine)))))
    throw Error('Parallel slots require dedicated local execution profiles.');
  const fixed=entries;
  let lastHealth=0,ready={},quotes={},checking;
  async function synchronize(){
    if(!sync)return {};
    let update;
    try{update=await sync.sync(signal);}
    catch(error){
      if(!fixed.size||signal?.aborted)throw error;
      // A rejected model list cannot be reused. Dedicated static tools on
      // this worker do not depend on the model catalogue.
      entries=fixed;lastHealth=0;
      telemetry({state:'library_unavailable'});
      return {};
    }
    const {owner,rows,active}=update;
    const next=new Map(fixed);
    for(const entry of rows){
      if(next.has(entry.profile.id))throw Error('Duplicate library profile.');
      next.set(entry.profile.id,entry);
    }
    if(next.size!==entries.size||rows.some(({profile:p})=>entries.get(p.id)?.profile.fingerprint!==p.fingerprint))lastHealth=0;
    entries=next;
    return {owner,active,profiles:rows.map(r=>r.profile)};
  }
  function probe(force=false) {
    if(!checking)checking=refresh(force).finally(()=>{checking=null;});
    return checking;
  }
  async function refresh(force) {
    await host(signal,force);
    if (!force&&Date.now()-lastHealth<30000) return ready;
    const checked={},offers={},decoders=new Map();
    for (const {profile:p,engine,binding} of entries.values()) {
      signal?.throwIfAborted();
      if(!destination&&outputs.storage(p)){
        telemetry({profile:p.id,state:'probe_failed',code:'STORAGE_ORIGIN_REQUIRED'});
        continue;
      }
      try {
        const timeout=AbortSignal.timeout(p.engine==='comfy'?binding.registry?p.seconds*1000:300000:p.engine==='voice'||p.engine==='audio'||TASKS[p.task].includes('video')?60000:(require('../../lib/studio-compute/gguf').known(p.workflow)||p.task==='browser-automation'||p.model.id==='studio-tabular'||require('../../lib/studio-compute/visual').known(p.model.id))?120000:15000);
        const deadline=signal?AbortSignal.any([signal,timeout]):timeout;
        if(TASKS[p.task].includes('video')||p.engine==='comfy'&&p.task==='text-to-audio') {
          const timing=require('./video.cjs').known.has(p.workflow),key=binding.media_image+':'+timing;
          if(!decoders.has(key))decoders.set(key,await media.ready(binding.media_image,deadline,timing));
          if(!decoders.get(key)) continue;
        }
        if(p.task==='lora-to-image')await require('./trained.cjs').recover(config,binding);
        const value=await engine.probe(p,binding,deadline);
        if (value) {
          if (p.engine==='runpod') offers[p.id]=value;
          checked[p.id]=p.fingerprint;
        }
      } catch { telemetry({profile:p.id,state:'probe_failed'}); }
    }
    ready=checked;quotes=offers;lastHealth=Date.now();
    return checked;
  }

  async function runJob(ticket,entry) {
    const {profile:p,binding,engine}=entry;
    const data=p.max_usd>0&&outputs.storage(p)?{storage_hash:destination}:null;
    const start=await api.request({...ticket,op:'start',...(data?{data}:{})},signal);
    if (start.stop) return {state:start.state==='failed'?'failed':'stopped'};
    const {route,args,deadline}=start;
    if (!route||route.fingerprint!==p.fingerprint||route.worker!==worker||route.operation!==p.task||
        route.max_usd!==p.max_usd||route.seconds!==p.seconds||args.task!==p.task) throw Error('Job authorization changed.');
    const duration=Math.min(Date.parse(deadline)-Date.now(),p.seconds*1000);
    if (!Number.isFinite(duration)||duration<=0) throw Error('Job deadline elapsed.');
    const control=new AbortController();
    const stop=AbortSignal.any([control.signal,AbortSignal.timeout(Math.ceil(duration)),...(signal?[signal]:[])]);
    let state={stage:'starting'}, pending, lastContact=Date.now(), result, handedOff=false;
    const started=Date.now();
    const beat=async data=>{
      const response=await api.request({...ticket,op:'beat',data},stop);
      if (response.stop) control.abort();
      lastContact=Date.now();
      stop.throwIfAborted();
    };
    const report=async data=>{
      state={...state,...data};
      if (pending) await pending;
      pending=beat(state);
      try { await pending; } finally { pending=null; }
    };
    const tick=setInterval(()=>{
      if (Date.now()-lastContact>30000) control.abort();
      if (!pending&&!stop.aborted) report({}).catch(e=>{if (e.status<500) control.abort();});
    },8000);
    try {
      validateInput(args);
      if(!destination&&outputs.storage(p))throw Error('Private storage unavailable.');
      await host(stop,true);
      const input=route.input?await api.download(ticket,route.input,stop):null;
      stop.throwIfAborted();
      let video,expected;
      if(input&&TASKS[p.task][0]==='video') {
        await report({stage:'validating'});
        if(route.input.mime!=='video/mp4')throw Error('Video format unavailable.');
        video=await media.video(binding.media_image,input,stop);
      }
      expected=require('./video.cjs').plan(p,binding,video);
      await host(stop);
      state={stage:'running'};
      const ctx={id:ticket.id,profile:p,binding,route,args,input,video,signal:stop,report,deadline,telemetry};
      // Only a one-way value bound to this claim is retained. The provider
      // sees a 120-bit prefix as the transient Pod name, never the proof.
      if(p.engine==='runpod'&&binding.mode==='pod')
        ctx.recoveryProof=hash('pure-studio-pod-v1\n'+ticket.id+'\n'+hash(ticket.claim));
      handedOff=true;
      const output=p.task==='lora-to-image'?await require('./trained.cjs').render(config,ctx,()=>engine.run(ctx)):await engine.run(ctx);
      stop.throwIfAborted();
      if (!output || !['completed','failed','uncertain'].includes(output.state)) throw Error('Missing execution evidence.');
      result={state:output.state,metrics:{...output.metrics}};
      if (output.code) result.code=output.code;
      if (output.text) {
        if (SECRET.test(output.text)) throw Object.assign(Error('Sensitive output.'),{workerCode:'SENSITIVE_OUTPUT'});
        result.text=Buffer.from(output.text).subarray(0,23990).toString('utf8').replaceAll('\0','');
      }
      if (['provider','not_started'].includes(output.basis)) Object.assign(result,{cost_usd:output.cost_usd,basis:output.basis});
      if (output.artifact) {
        if(output.artifact.mime==='video/mp4') {
          await report({stage:'checking'});
          const actual=await media.video(binding.media_image,output.artifact.data,stop);
          if(expected)require('./creative.cjs').verifyInterpolation(expected,actual);
          result.metrics.frames=actual.frames;
        }
        await report({stage:'uploading'});
        result.artifact=await api.upload(ticket,route,output.artifact,stop);
        result.metrics.uploaded_bytes=output.artifact.data.length;
      }
      if (input) result.metrics.input_bytes=input.length;
      if (result.state==='completed'&&!result.artifact&&!result.text?.trim()) throw Error('Empty job result.');
    } catch(error) {
      const uncertain=error.uncertain===true;
      // Before engine.run, even a corrupt private attachment cannot have
      // started a GPU. After handoff only the engine can attest non-dispatch.
      if (!handedOff && route.max_usd>0) {
        result={state:'failed',code:'INPUT_PREFLIGHT',basis:'not_started',cost_usd:0,metrics:{}};
      } else result={state:uncertain?'uncertain':stop.aborted?'cancelled':'failed',
        code:uncertain?'REVIEW_REQUIRED':stop.aborted?'STOPPED':error.workerCode||'EXECUTION_FAILED',metrics:{}};
    } finally { clearInterval(tick); if (pending) await pending.catch(()=>{}); }
    result.metrics.runtime_ms=Date.now()-started;
    if(['cache','extension'].includes(p.engine)) lastHealth=0;
    let accepted;
    try { accepted=await api.finish(ticket,result); }
    catch(error){
      telemetry({id:ticket.id,profile:p.id,state:'receipt_unconfirmed',status:error.status||null});
      throw error;
    }
    telemetry({id:ticket.id,profile:p.id,state:accepted.state,code:result.code});
    return accepted;
  }

  async function poll({claim=true}={}) {
    // Sync can itself execute a model. Verify the daemon before exchanging
    // a catalogue or claiming work, even for a previously healthy worker.
    await host(signal);
    const token=claim?randomBytes(32).toString('base64url'):null;
    const {owner,active,profiles}=await synchronize();
    const data={...(health?await health(profiles):{}),ready:await probe(),quotes,...(owner?{library:owner,library_profiles:active}:{})};
    if(Object.keys(quotes).length){
      for(const field of ['volumes','endpoints'])if(engines.runpod?.[field]){
        const reports=await engines.runpod[field](quotes,signal);
        if(!Object.keys(reports).length)continue;
        // Preserve the core heartbeat even with many monitored profiles.
        if(Buffer.byteLength(JSON.stringify({...data,[field]:reports}))<=52000)data[field]=reports;
        else telemetry({state:'report_too_large'});
      }
    }
    const {job}=await api.request({op:'poll',claim:token,data},signal);
    if (!job) return null;
    const entry=entries.get(job.route.profile);
    if (!claim||!entry||entry.profile.fingerprint!==job.route.fingerprint) throw Error('Profile mismatch.');
    return runJob({id:job.id,claim:token},entry);
  }
  async function loop() {
    let errors=0;
    while (!signal?.aborted) {
      try {
        if (await poll()) { errors=0;continue; }
        errors=0;
      } catch(error) {
        errors++;
        telemetry({state:'unavailable',status:error.status||null,...(['ISOLATION_UNAVAILABLE','HOST_CAPACITY'].includes(error.workerCode)?{code:error.workerCode}:{})});
      }
      await delay(Math.min(30000,5000*2**Math.min(errors,3)),null,{signal}).catch(()=>{});
    }
  }
  // The database also enforces the owner-wide policy across every worker.
  const work=()=>Promise.all(Array.from({length:slots},loop));
  return {poll,probe,work,...(sync?{libraryCheck:sync.check}:{})};
}
module.exports={createWorker};
