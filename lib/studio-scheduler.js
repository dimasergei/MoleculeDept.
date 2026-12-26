'use strict';
const brand = require('../config/brand.json');
const { randomUUID } = require('node:crypto');
const { ownerHash } = require('./admin-auth');
const { createStudioStore } = require('./studio-store');
const { PROVIDER_ID, normalizeRouting } = require('./studio-provider');
const { problem } = require('./studio-network');
const { digest,sameDigest } = require('./studio-crypto');
const { input } = require('./studio-connections');
const autopilot = require('./studio-autopilot');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ACTIONS=new Set(['schedules','schedule_save','schedule_delete']);
function stableUuid(value){const h=digest(value);return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);}
function store(deps){return deps.store||createStudioStore({db:deps.db,ownerHash:deps.actor.owner_hash});}
function configured(env){return /^[A-Za-z0-9_-]{43}$/.test(env.STUDIO_WORKER_SECRET||'');}
// A task can outlive the model it was saved with. It is still listed, without a route, so that one old task
// never hides the others and the owner can choose another model for it.
function publicSchedule(row){
  let routing=null,lost=null;
  try{routing=normalizeRouting(row.value.routing||{});}catch(error){lost=error.message;}
  return {id:row.key,version:row.version,...Object.fromEntries(['name','prompt','next_run_at','interval_minutes','enabled','project_id','enabled_connection_ids','last_run_id','last_error','last_started_at'].map(k=>[k,row.value[k]??null])),...(lost?{last_error:lost}:{}),routing};
}
function matchesRequest(row,payload){
  if(row.value.request_fingerprint===digest(JSON.stringify(payload)))return true;
  // A pre-routing schedule is an already committed free-only effect. Replaying
  // its original request returns that effect without changing its paid scope.
  if(!Object.hasOwn(row.value,'routing')){const {routing,...legacy}=payload;return row.value.request_fingerprint===digest(JSON.stringify(legacy));}
  return false;
}
// Scheduled worker prompts only prepare an interactive Work review. A saved
// task cannot pre-approve a job or carry a connection set into a worker run.
function checkRouting(routing,prompt,ids){
  if(routing.model_id?.startsWith('free/'))throw problem('INVALID_SCHEDULE','Free models require an interactive selection.');
  if(!routing.model_id?.startsWith('studio-compute/'))return;
  if(!['studio-compute/local','studio-compute/auto'].includes(routing.model_id)||
     routing.mode!=='fixed_free'||routing.allow_paid!==false||routing.budget_usd!==0||routing.reasoning_effort||ids?.length)
    throw problem('INVALID_SCHEDULE','Choose local or zero-charge workers without plugins. Each job requires approval.');
  const {classify,TASKS}=require('./studio-compute/registry');
  const sequence=require('./studio-compute/sequence').draft(prompt);
  if(sequence?.issue)throw problem('INVALID_SCHEDULE','Choose a sequence that starts from text and uses compatible local handoffs. Each run needs approval.');
  const task=sequence?.steps[0].task||classify(prompt);
  if(!['text','code'].includes(TASKS[task]?.[0]))
    throw problem('INVALID_SCHEDULE','Choose a task that only needs text or source code.');
  require('./studio-compute/payload').validateInput({task,text:prompt});
}
async function save(value,deps){
  const s=store(deps),id=value.id||value.request_id;
  if(!UUID.test(id||'')||!UUID.test(value.request_id||''))throw problem('INVALID_SCHEDULE','A stable request ID is required.');
  if(typeof value.name!=='string'||!value.name.trim()||value.name.length>120||typeof value.prompt!=='string'||!value.prompt.trim()||value.prompt.length>12000)throw problem('INVALID_SCHEDULE','Provide a task name and instructions.');
  const next=value.next_run_at===null&&value.enabled===false?null:Date.parse(value.next_run_at),interval=value.interval_minutes===null?null:Number(value.interval_minutes);
  if((next!==null&&(!Number.isFinite(next)||next<Date.now()-60000||next>Date.now()+2*365*86400000))||!(interval===null||Number.isInteger(interval)&&interval>=15&&interval<=10080)||typeof value.enabled!=='boolean')throw problem('INVALID_SCHEDULE','Choose a future start time and an optional interval of 15 minutes to 7 days.');
  if(value.project_id&&!UUID.test(value.project_id))throw problem('INVALID_SCHEDULE','Choose a valid project.');
  const ids=value.enabled_connection_ids||[];if(!Array.isArray(ids)||ids.length>20||ids.some(id=>!UUID.test(id)))throw problem('INVALID_SCHEDULE','Choose valid account connections.');
  if(value.project_id&&!(await s.listProjects()).some(p=>p.id===value.project_id))throw problem('INVALID_SCHEDULE','This project is unavailable.');
  for(const key of ids)if(!(await s.recordGet({namespace:'connection',key})))throw problem('INVALID_SCHEDULE','An account connection is unavailable.');
  const previous=await s.recordGet({namespace:'schedule',key:id});
  if(value.id&&(!previous||!Number.isSafeInteger(value.version)||value.version<1))throw problem('CONFLICT','This scheduled task changed or was deleted.',409);
  if(!value.id&&value.version!==null&&value.version!==undefined)throw problem('INVALID_SCHEDULE','A new scheduled task has no version.');
  const routing=normalizeRouting(value.routing===undefined?(previous?.value.routing||{}):value.routing);
  checkRouting(routing,value.prompt,ids);
  const payload={name:value.name.trim(),prompt:value.prompt.trim(),next_run_at:next===null?null:new Date(next).toISOString(),interval_minutes:interval,enabled:value.enabled,project_id:value.project_id||null,enabled_connection_ids:[...new Set(ids)],routing};
  if(previous&&!value.id){if(matchesRequest(previous,payload))return publicSchedule(previous);throw problem('REQUEST_CONFLICT','This request ID was already used.',409);}
  if(previous?.value.lease_until&&Date.parse(previous.value.lease_until)>Date.now())throw problem('SCHEDULE_BUSY','This task is starting now. Try editing it in a moment.',409);
  return publicSchedule(await s.recordPut({namespace:'schedule',key:id,version:previous?value.version:null,value:{...previous?.value,...payload,request_fingerprint:digest(JSON.stringify(payload)),lease_until:null}}));
}
async function enqueue(row,deps){
  const s=store(deps),now=Date.now();if(!row.value.enabled||Date.parse(row.value.next_run_at)>now||Date.parse(row.value.lease_until||'')>now)return null;
  const occurrence=row.value.next_run_at,lease=randomUUID();
  let claimed;
  try{claimed=await s.recordPut({namespace:'schedule',key:row.key,version:row.version,value:{...row.value,lease,lease_until:new Date(now+120000).toISOString()}});}catch(error){if(error.code==='CONFLICT')return null;throw error;}
  try{
    const threadId=stableUuid('schedule-thread:'+row.key),requestId=stableUuid('schedule-run:'+row.key+':'+occurrence),routing=normalizeRouting(row.value.routing||{});
    checkRouting(routing,row.value.prompt,row.value.enabled_connection_ids);
    let run=await s.runByRequest({requestId});
    if(run){
      if(run.thread_id!==threadId||run.text!==row.value.prompt||run.project_id!==(row.value.project_id||null)||JSON.stringify(run.connection_ids)!==JSON.stringify(row.value.enabled_connection_ids||[])||JSON.stringify(normalizeRouting(run.routing))!==JSON.stringify(routing))throw problem('REQUEST_CONFLICT','This occurrence already belongs to different scheduled instructions.',409);
    }else{
      const thread=await s.scheduleThread({threadId,title:row.value.name});
      const project=row.value.project_id?(await s.listProjects()).find(p=>p.id===row.value.project_id):null;
      if(row.value.project_id&&!project)throw problem('PROJECT_UNAVAILABLE','This scheduled project is unavailable.',409);
      const created=await s.startRun({threadId,expectedThreadVersion:thread.version,requestId,mode:'work',text:row.value.prompt,attachmentIds:[],routing:{...routing,provider:PROVIDER_ID},projectId:project?.id||null,projectVersion:project?.version||null,connectionIds:row.value.enabled_connection_ids||[]});
      run=created.run||created;
    }
    const interval=row.value.interval_minutes;
    // Skip missed occurrences after downtime rather than creating a burst.
    const next=interval?new Date(Date.parse(occurrence)+Math.max(1,Math.floor((now-Date.parse(occurrence))/(interval*60000))+1)*interval*60000).toISOString():null;
    await s.recordPut({namespace:'schedule',key:row.key,version:claimed.version,value:{...row.value,next_run_at:next,enabled:Boolean(interval),last_run_id:run.id,last_started_at:new Date().toISOString(),last_error:null,lease_until:null}});
    return run;
  }catch(error){const off=['MODEL_REMOVED','INVALID_ROUTING'].includes(error.code);await s.recordPut({namespace:'schedule',key:row.key,version:claimed.version,value:{...row.value,
    // Without its model the task cannot start by itself. It waits for the owner instead of failing again every five minutes.
    // A paused task is not starting, so no lease holds it: the owner can edit or delete it at once.
    ...(off?{enabled:false}:{}),last_error:error.studioSafe?error.message:'The scheduled task could not start.',lease_until:off?null:new Date(Date.now()+300000).toISOString()}}).catch(()=>{});return null;}
}
async function wake(env,deps){
  const send=deps.wake||(env.VERCEL==='1'?fetch:null);if(!send)return;
  const site=require('./checkout-security').currentOrigin(new URL(env.SITE_URL||brand.origin).origin);
  // The answer is not needed. The request only has to arrive.
  await send(site+'/api/customer-config?studio=worker',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.STUDIO_WORKER_SECRET,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1500)}).catch(()=>{});
}
// Run something on its own: an error or a long wait there becomes a short word here.
function apart(work,ms,name='MARKETING'){
  let timer;const late=new Promise(resolve=>{timer=setTimeout(()=>resolve({error:name+'_SLOW'}),ms);});
  return Promise.race([Promise.resolve().then(work).catch(()=>({error:name+'_UNAVAILABLE'})),late]).finally(()=>clearTimeout(timer));
}
// Finished jobs go after seven days. A list shows the 200 newest records only, and every outreach email leaves some, so
// old ones would soon be out of sight. Beside the newest, each minute looks at one small part of the mailbox requests
// and of one computer's jobs, by the first letters of their keys. All parts have had their turn after some hours.
// A sent email stays for 90 days: it proves that this person got this message, and a follow-up may be weeks later.
async function clean(s,now=Date.now()){
  const minute=Math.floor(now/60000),part=(minute%256).toString(16).padStart(2,'0'),devices=await s.recordList({namespace:'device',prefix:'',limit:50}).catch(()=>[]),device=devices.sort((a,b)=>a.key<b.key?-1:1)[minute%(devices.length||1)];
  const prefixes=['','marketing-mail:'+part,...(device?[device.key+':'+(Math.floor(minute/devices.length)%16).toString(16)]:[])],seen=new Set();
  for(const prefix of prefixes)for(const job of await s.recordList({namespace:'job',prefix,limit:200})){
    if(seen.has(job.key)||!['completed','failed','cancelled'].includes(job.value.status))continue;seen.add(job.key);
    const days=job.key.startsWith('marketing-mail:')&&job.value.result?.sent===true?90:7;
    if(Date.parse(job.value.finished_at||job.updated_at)<now-days*86400000)await s.recordDelete({namespace:'job',key:job.key,version:job.version}).catch(()=>{});
  }
}
// A computer request waits for its owner only so long. Each card leaves a small note of when its time is up. When
// that has passed and no page was open to notice, this moves the task on: the slice finds the expired card, tells
// the model the request was refused, and continues. An idle Studio pays one small read for it.
async function lapsed({store:s,actor,executeSlice,context,startedAt}){
  let moved=0;
  for(const note of await s.recordList({namespace:'job',prefix:'approval:',limit:50})){
    if(Date.now()-startedAt>240000)break;
    if(Date.parse(note.value?.expires_at)>Date.now())continue;
    const id=note.key.slice('approval:'.length);
    if(UUID.test(id)){
      let saved;
      try{saved=await s.getRunState({runId:id});}catch{continue;}
      const card=saved?.checkpoint?.pending_approval;
      if(saved?.run?.status==='waiting'&&!saved.run.cancel_requested&&card?.kind==='computer'&&!(Date.parse(card.expires_at)>Date.now())){
        const result=await executeSlice({run_id:id,actor},{...context,sliceTimeoutMs:Math.max(5000,Math.min(190000,250000-(Date.now()-startedAt)))});
        // Busy with another worker: the note stays, and the next tick looks again.
        if(result?.claimed===false)continue;
        moved++;
      }
    }
    await s.recordDelete({namespace:'job',key:note.key,version:note.version}).catch(()=>{});
  }
  return moved;
}
async function worker(req,res,deps={}){
  const env=deps.env||process.env,token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers?.authorization||'')?.[1];
  if(req.method!=='POST'||!configured(env)||!token||!sameDigest(digest(token),digest(env.STUDIO_WORKER_SECRET)))return res.status(401).json({error:'Worker authorization required.'});
  const db=deps.db||require('./inventory-db').inventoryDb(),actor={owner_hash:ownerHash(env),role:'ADMIN',actor_role:'ADMIN',method:'worker',impersonating:null};
  const context={...deps,db,actor,env},s=store(context),started=Date.now();let queued=0,processed=0,considered=0,unclaimed=0,next=false;
  try{
    const health=await s.recordGet({namespace:'job',key:'worker-health'});
    try{await s.recordPut({namespace:'job',key:'worker-health',version:health?.version||null,value:{last_tick_at:new Date().toISOString()}});}catch(error){if(error.code!=='CONFLICT')throw error;}
    // The Instagram assistant is off until the owner turns it on in Marketing. It
    // runs beside the other work, so a long task never keeps a person waiting.
    const answering=apart(()=>(deps.instagram||require('./affiliate-autopilot').tick)({...context,store:s}),deps.instagramMs||240000,'ASSISTANT');
    // The daily marketing work runs beside both. Whatever it does, it cannot fail them or hold this tick for long.
    const marketing=apart(()=>(deps.marketing||require('./marketing-daily').tick)({...context,store:s}),deps.marketingMs||230000);
    // The daily Instagram posts, on their own as well: a slow or broken step in one of the three never stops the others.
    const posting=apart(()=>(deps.posts||require('./social-posts').tick)({...context,store:s}),deps.postsMs||110000,'POSTS');
    for(const row of await s.recordList({namespace:'schedule',prefix:'',limit:50})){if(Date.now()-started>45000||queued>=10)break;if(await enqueue(row,context))queued++;}
    const runs=await s.listRuns({limit:20,runnable:true});
    for(const row of runs){
      considered++;
      const available=Math.min(190000,250000-(Date.now()-started));if(available<5000)break;
      const result=await (deps.executeSlice||require('./studio-agent').executeSlice)({run_id:row.id,actor}, {...context,sliceTimeoutMs:available,});
      // Finish one long task per tick, but do not make short ones queue for
      // another minute each while this worker still has time.
      const spent=Date.now()-started;
      if(result.claimed!==false&&result.run?.status==='queued'&&spent>60000)next=true;
      if(result.claimed!==false){processed++;if(Date.now()-started>60000)break;}else unclaimed++;
    }
    // Conversations with auto approval go on by themselves after a pause.
    const kept=await autopilot.keep({store:s,actor,executeSlice:deps.executeSlice||require('./studio-agent').executeSlice,context,startedAt:started,maxMs:250000})
      .catch(error=>({error:error.studioSafe?error.code:'KEEPER_UNAVAILABLE'}));
    // An approval card for a computer that nobody answered in time: the request is refused and its task goes on.
    const expired=await lapsed({store:s,actor,executeSlice:deps.executeSlice||require('./studio-agent').executeSlice,context,startedAt:started}).catch(()=>0);
    const instagram=await answering,daily=await marketing,posts=await posting;
    // Expired completed device jobs are removable because the authoritative
    // tool result and idempotency receipt remain in the durable step ledger.
    await clean(s);
    const cloudBrowser=require('./studio-cloud-browser');
    if(['cloudflare','browserbase'].some(provider=>cloudBrowser.configured(env,provider))) await cloudBrowser.createCloudBrowser(context).cleanup().catch(()=>{});
    // Preserve priority for interactive work. A delayed tick takes at most one
    // due public source and cannot start a provider session or spend money.
    const research=Date.now()-started<190000 && s.researchList
      ? await require('./studio-research').tick({...context,store:s}).catch(e=>({state:'failed',error:e.studioSafe?e.code:'RESEARCH_UNAVAILABLE'}))
      : null;
    // A long task that used its whole window goes straight into the next one
    // instead of waiting for the next minute. The run lease still allows only
    // one worker at a time, and a short or idle tick never starts another.
    if(next)await wake(env,deps);
    return res.status(200).json({ok:true,queued,processed,eligible:runs.length,considered,unclaimed,...(expired?{expired_approvals:expired}:{}),...(kept.conversations||kept.error?{kept}:{}),...(instagram?{instagram}:{}),...(daily?{daily}:{}),...(posts?{posts}:{}),...(research?{research}:{})});
  }catch(error){return res.status(503).json({ok:false,error:error.studioSafe?error.code:'WORKER_UNAVAILABLE'});}
}
async function handle(req,res,params,deps){
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Cookie');
  try{
    if(!deps.actor||deps.actor.method!=='session'||deps.actor.role!=='ADMIN'||deps.actor.actor_role!=='ADMIN'||deps.actor.impersonating)throw problem('ACCESS_DENIED','Sign in to the ADMIN workspace.',403);
    const s=store(deps),action=params.get('studio');
    if(req.method==='GET'&&action==='schedules'){const health=await s.recordGet({namespace:'job',key:'worker-health'});return res.status(200).json({schedules:(await s.recordList({namespace:'schedule',prefix:'',limit:50})).map(publicSchedule),background_ready:configured(deps.env||process.env)&&Date.parse(health?.value?.last_tick_at||'')>Date.now()-300000});}
    if(req.method!=='POST')throw problem('METHOD_NOT_ALLOWED','Use POST.',405);
    const value=input(req);if(action==='schedule_save')return res.status(200).json({schedule:await save(value,deps)});
    if(action==='schedule_delete'){if(!UUID.test(value.id||''))throw problem('INVALID_SCHEDULE','Choose a scheduled task.');const row=await s.recordGet({namespace:'schedule',key:value.id});if(Date.parse(row?.value?.lease_until||'')>Date.now())throw problem('SCHEDULE_BUSY','This task is starting now. Try deleting it in a moment.',409);await s.recordDelete({namespace:'schedule',key:value.id,version:value.version});return res.status(200).json({deleted:true});}
    throw problem('UNKNOWN_ACTION','Choose a supported schedule action.',404);
  }catch(error){return res.status(error.studioSafe?error.status:503).json({error:error.studioSafe?error.message:'Scheduled tasks are temporarily unavailable.',code:error.studioSafe?error.code:'SCHEDULE_UNAVAILABLE'});}
}
module.exports={ACTIONS,handle,worker,clean,save,enqueue,publicSchedule,configured,stableUuid,matchesRequest};
