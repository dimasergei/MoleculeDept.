'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./helpers/studio-storage-fixture.cjs');
const {ownerHash}=require('../lib/admin-auth');
const {createStudioStore}=require('../lib/studio-store');
const scheduler=require('../lib/studio-scheduler');
const env={SITE_URL:'https://getpurelabs.com',ADMIN_AUTH_EMAIL:'schedule-fixture@example.test',ADMIN_AUTH_SIGNING_SECRET:'synthetic-schedule-fixture-signing-secret'.repeat(3),STUDIO_WORKER_SECRET:'s'.repeat(43)};
let f,deps;
test.before(async()=>{f=await fixture({actorOwnerHash:ownerHash(env)});await f.pg.exec('reset role');await f.pg.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261129103949_pure_studio_optional_budget.sql'),'utf8'));await f.pg.exec('set role service_role');});
test.beforeEach(async()=>{await f.reset();deps={db:f.db,env,actor:f.actor};});
test.after(async()=>{await f?.pg.close();});
function input(extra={}){return{request_id:randomUUID(),id:null,version:null,name:'Synthetic supplier review',prompt:'Compare the synthetic supplier inputs.',next_run_at:new Date(Date.now()-1000).toISOString(),interval_minutes:null,enabled:true,project_id:null,enabled_connection_ids:[],...extra};}
function response(){return{headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};}
async function api(action,body,actor=f.actor){const res=response();await scheduler.handle({method:body===undefined?'GET':'POST',headers:{'content-type':'application/json'},body},res,new URLSearchParams({studio:action}),{...deps,actor});return res;}
async function run(extra={}){const t=await f.thread(),created=await f.store.startRun({threadId:t.id,expectedThreadVersion:t.version,requestId:randomUUID(),mode:'work',text:'Synthetic queued work',routing:{mode:'auto_free'},...extra});return created.run;}
test('schedules persist owner-scoped settings with stable create IDs and optimistic edits',async()=>{
const payload=input(),first=await scheduler.save(payload,deps);assert.equal((await scheduler.save(payload,deps)).id,first.id);await assert.rejects(scheduler.save({...payload,prompt:'Changed task'},deps),{code:'REQUEST_CONFLICT'});
const edited=await scheduler.save({...payload,id:first.id,version:first.version,request_id:randomUUID(),name:'Edited task'},deps);assert.equal(edited.version,2);await assert.rejects(scheduler.save({...payload,id:first.id,version:first.version,request_id:randomUUID()},deps),{code:'CONFLICT'});
assert.deepEqual(await createStudioStore({db:f.db,ownerHash:f.other}).recordList({namespace:'schedule'}),[]);assert.equal((await api('schedules')).body.background_ready,false);
for(const actor of [null,{...f.actor,role:'TEAM'},{...f.actor,impersonating:true},{...f.actor,method:'header'}])assert.equal((await api('schedules',undefined,actor)).statusCode,403);
const unknown={...payload,id:randomUUID(),version:1};await assert.rejects(scheduler.save(unknown,deps),{code:'CONFLICT'});
});
test('concurrent due enqueue creates exactly one deterministic conversation and preserves free routing',async()=>{
const saved=await scheduler.save(input(),deps),row=await f.store.recordGet({namespace:'schedule',key:saved.id});const results=await Promise.all([scheduler.enqueue(row,deps),scheduler.enqueue(row,deps)]);assert.equal(results.filter(Boolean).length,1);
const state=await f.store.recordGet({namespace:'schedule',key:saved.id});assert.equal(state.value.enabled,false);assert.equal(state.value.next_run_at,null);const runs=await f.store.listRuns();assert.equal(runs.length,1);assert.deepEqual(runs[0].routing,{mode:'auto_free',allow_paid:false,budget_usd:0});assert.equal((await f.store.getRun({runId:runs[0].id})).checkpoint.provider,'venice');assert.equal(runs[0].thread_id,scheduler.stableUuid('schedule-thread:'+saved.id));assert.equal((await f.pg.query('select count(*)::int count from pure_admin.studio_threads')).rows[0].count,1);assert.equal(await scheduler.enqueue(state,deps),null);
});
test('paid schedules preserve the selected model, provider scope and optional budget through edits and dispatch',async()=>{
for(const routing of [{mode:'fixed_paid',model_id:'z-ai-glm-5-4',allow_paid:true,budget_usd:null},{mode:'auto_paid',provider_scope:'venice',allow_paid:true,budget_usd:0.25}]){
const payload=input({routing}),saved=await scheduler.save(payload,deps);assert.deepEqual(saved.routing,routing);assert.equal((await scheduler.save(payload,deps)).id,saved.id);
await assert.rejects(scheduler.save({...payload,routing:{mode:'auto_free'}},deps),{code:'REQUEST_CONFLICT'});
const {routing:omitted,...edit}=payload,edited=await scheduler.save({...edit,id:saved.id,version:saved.version,name:'Edited paid schedule'},deps);assert.deepEqual(edited.routing,routing);
const row=await f.store.recordGet({namespace:'schedule',key:saved.id}),results=await Promise.all([scheduler.enqueue(row,deps),scheduler.enqueue(row,deps)]),created=results.find(Boolean);assert.equal(results.filter(Boolean).length,1);assert.ok(created);assert.deepEqual(created.routing,routing);assert.equal(created.budget_usd,routing.budget_usd);assert.equal((await f.store.getRun({runId:created.id})).checkpoint.provider,'venice');
}
});
test('legacy schedules and replayed create requests retain their original free-only policy',async()=>{
const payload=input(),{request_id,id,version,...value}=payload;await f.store.recordPut({namespace:'schedule',key:request_id,value:{...value,request_fingerprint:createHash('sha256').update(JSON.stringify(value)).digest('hex')}});
const replay=await scheduler.save(payload,deps);assert.deepEqual(replay.routing,{mode:'auto_free',allow_paid:false,budget_usd:0});assert.equal(replay.id,request_id);
const queued=await scheduler.enqueue(await f.store.recordGet({namespace:'schedule',key:request_id}),deps);assert.deepEqual(queued.routing,replay.routing);assert.equal(queued.budget_usd,0);assert.equal((await f.store.recordList({namespace:'schedule'})).length,1);
});
test('schedule routing is validated before storing a task',async()=>{
for(const routing of [{mode:'auto_paid'},{mode:'auto_paid',provider_scope:'unknown',allow_paid:true},{mode:'fixed_paid',model_id:'z-ai-glm-5-4',allow_paid:true,budget_usd:-1},{mode:'auto_free',allow_paid:true}])assert.equal((await api('schedule_save',input({routing}))).statusCode,400);
assert.equal((await f.store.recordList({namespace:'schedule'})).length,0);
});
test('a task saved with a removed model is still listed, starts nothing and waits for the owner',async()=>{
const healthy=await scheduler.save(input({enabled:false}),deps),old=[];
for(const routing of [{mode:'fixed_paid',model_id:'openai/gpt-5.5',allow_paid:true,budget_usd:null},{mode:'auto_paid',provider_scope:'openai',allow_paid:true,budget_usd:null},{mode:'auto_paid',provider_scope:'both',allow_paid:true,budget_usd:1}]){
const key=randomUUID(),{request_id,id,version,...value}=input();await f.store.recordPut({namespace:'schedule',key,value:{...value,routing}});old.push(key);}
const list=await api('schedules');assert.equal(list.statusCode,200);assert.equal(list.body.schedules.length,4);assert.equal(list.body.schedules.find(row=>row.id===healthy.id).last_error,null);
for(const key of old){const row=list.body.schedules.find(row=>row.id===key);assert.equal(row.routing,null);assert.match(row.last_error,/OpenAI models are no longer in Studio/);
assert.equal(await scheduler.enqueue(await f.store.recordGet({namespace:'schedule',key}),deps),null);
const saved=await f.store.recordGet({namespace:'schedule',key});assert.equal(saved.value.enabled,false,'It does not try again by itself.');assert.match(saved.value.last_error,/Choose a Venice model/);}
assert.equal((await f.store.listRuns()).length,0);
});
test('a task stopped for its removed model can be edited or deleted at once',async()=>{
const stopped=async routing=>{const key=randomUUID(),{request_id,id,version,...value}=input();await f.store.recordPut({namespace:'schedule',key,value:{...value,routing}});
assert.equal(await scheduler.enqueue(await f.store.recordGet({namespace:'schedule',key}),deps),null);return f.store.recordGet({namespace:'schedule',key});};
const first=await stopped({mode:'fixed_paid',model_id:'openai/gpt-5.5',allow_paid:true,budget_usd:null}),second=await stopped({mode:'auto_paid',provider_scope:'both',allow_paid:true,budget_usd:1});
// A paused task is not starting, so nothing holds it.
for(const row of [first,second])assert.deepEqual([row.value.enabled,row.value.lease_until],[false,null]);
const routing={mode:'auto_free',allow_paid:false,budget_usd:0},edited=await scheduler.save(input({id:first.key,version:first.version,next_run_at:new Date(Date.now()+3600000).toISOString(),routing}),deps);
assert.deepEqual([edited.enabled,edited.routing],[true,routing]);
assert.equal((await api('schedule_delete',{id:second.key,version:second.version})).body.deleted,true);
// Any other failure may pass by itself. The task stays on and waits five minutes before the next try.
const saved=await scheduler.save(input(),deps),row=await f.store.recordGet({namespace:'schedule',key:saved.id});row.value.routing={mode:'fixed_free',model_id:'free/apisfreellm/free-ai'};
assert.equal(await scheduler.enqueue(row,deps),null);const waiting=await f.store.recordGet({namespace:'schedule',key:saved.id});
assert.equal(waiting.value.enabled,true);assert.ok(Date.parse(waiting.value.lease_until)>Date.now()+240000);
});
test('crash after run creation recovers the same occurrence even after its project is edited',async()=>{
const project=await f.store.saveProject({name:'Synthetic project',instructions:'Original instructions.'}),saved=await scheduler.save(input({project_id:project.id}),deps);let fail=true;
const store={...f.store,async recordPut(args){if(args.namespace==='schedule'&&args.value.last_run_id&&fail){fail=false;throw Error('Synthetic interrupted acknowledgement');}return f.store.recordPut(args);}};
assert.equal(await scheduler.enqueue(await f.store.recordGet({namespace:'schedule',key:saved.id}),{...deps,store}),null);const initial=(await f.store.listRuns())[0];assert.ok(initial);await f.store.saveProject({id:project.id,version:project.version,name:project.name,instructions:'Changed instructions.'});
await f.pg.query("update pure_admin.studio_records set value=jsonb_set(value,'{lease_until}',to_jsonb((now()-interval '1 second')::text)) where owner_hash=$1 and namespace='schedule' and key=$2",[f.owner,saved.id]);
const recovered=await scheduler.enqueue(await f.store.recordGet({namespace:'schedule',key:saved.id}),deps);assert.equal(recovered.id,initial.id);assert.equal((await f.store.listRuns()).length,1);assert.equal((await f.store.getRun({runId:initial.id})).context.project_instructions,'Original instructions.');assert.equal((await f.store.recordGet({namespace:'schedule',key:saved.id})).value.last_run_id,initial.id);
});
test('recurring schedules skip missed occurrences instead of generating a backlog',async()=>{
const saved=await scheduler.save(input({interval_minutes:15}),deps);await f.pg.query("update pure_admin.studio_records set value=jsonb_set(value,'{next_run_at}',to_jsonb((now()-interval '2 hours')::text)) where owner_hash=$1 and namespace='schedule' and key=$2",[f.owner,saved.id]);const row=await f.store.recordGet({namespace:'schedule',key:saved.id});await scheduler.enqueue(row,deps);const updated=await f.store.recordGet({namespace:'schedule',key:saved.id});assert.equal(updated.value.enabled,true);assert.ok(Date.parse(updated.value.next_run_at)>Date.now());assert.ok(Date.parse(updated.value.next_run_at)<=Date.now()+16*60000);assert.equal((await f.store.listRuns()).length,1);
});
test('edits and deletes cannot race an occurrence holding its schedule lease',async()=>{
const payload=input(),saved=await scheduler.save(payload,deps),row=await f.store.recordGet({namespace:'schedule',key:saved.id}),claimed=await f.store.recordPut({namespace:'schedule',key:row.key,version:row.version,value:{...row.value,lease_until:new Date(Date.now()+120000).toISOString()}});
await assert.rejects(scheduler.save({...payload,id:row.key,version:claimed.version},deps),{code:'SCHEDULE_BUSY'});assert.equal((await api('schedule_delete',{id:row.key,version:claimed.version})).statusCode,409);
await f.pg.query("update pure_admin.studio_records set value=value-'lease_until' where owner_hash=$1 and namespace='schedule' and key=$2",[f.owner,row.key]);assert.equal((await api('schedule_delete',{id:row.key,version:claimed.version})).body.deleted,true);
});
test('worker authentication, runnable filtering and ADMIN revalidation use real storage',async()=>{
let executed=0;const queued=await run(),live=await run(),waiting=await run();await f.store.claimRun({runId:live.id,workerId:randomUUID()});const waitClaim=await f.store.claimRun({runId:waiting.id,workerId:randomUUID()});await f.store.checkpointRun({runId:waiting.id,leaseToken:waitClaim.lease_token,leaseEpoch:waitClaim.lease_epoch,state:'waiting',checkpoint:{pending_approval:{step_key:'test'}}});
const executeSlice=async({run_id},options)=>{executed++;assert.equal(run_id,queued.id);assert.ok(options.sliceTimeoutMs<=190000);const c=await f.store.claimRun({runId:run_id,workerId:randomUUID()});assert.equal(c.claimed,true);return f.store.checkpointRun({runId:run_id,leaseToken:c.lease_token,leaseEpoch:c.lease_epoch,state:'completed'});};
const denied=response();await scheduler.worker({method:'POST',headers:{authorization:'Bearer '+'x'.repeat(43)}},denied,{...deps,executeSlice});assert.equal(denied.statusCode,401);assert.equal(executed,0);
const res=response();await scheduler.worker({method:'POST',headers:{authorization:'Bearer '+env.STUDIO_WORKER_SECRET}},res,{...deps,executeSlice});assert.equal(res.statusCode,200);assert.equal(res.body.processed,1);assert.equal(executed,1);assert.equal((await api('schedules')).body.background_ready,true);
await f.pg.query('update pure_admin.accounts set active=false where owner_hash=$1',[f.owner]);const disabled=response();await scheduler.worker({method:'POST',headers:{authorization:'Bearer '+env.STUDIO_WORKER_SECRET}},disabled,{...deps,executeSlice});assert.equal(disabled.statusCode,503);assert.equal(disabled.body.error,'ACCESS_DENIED');assert.equal(executed,1);
});
test('the daily marketing work beside the worker can fail or hang without harming anything',async()=>{
const call=async extra=>{const res=response();await scheduler.worker({method:'POST',headers:{authorization:'Bearer '+env.STUDIO_WORKER_SECRET}},res,{...deps,instagram:async()=>({answered:1}),posts:async()=>null,...extra});assert.equal(res.statusCode,200);assert.equal(res.body.ok,true);if(!extra.instagram)assert.deepEqual(res.body.instagram,{answered:1});return extra.whole?res.body:res.body.daily;};
let seen;assert.deepEqual(await call({marketing:async context=>{seen=context;return{step:'look',ok:true};}}),{step:'look',ok:true});assert.equal(seen.actor.method,'worker');assert.ok(seen.store&&seen.db);
assert.deepEqual(await call({marketing:()=>{throw Error('Synthetic');}}),{error:'MARKETING_UNAVAILABLE'});
assert.deepEqual(await call({marketing:()=>new Promise(()=>{}),marketingMs:20}),{error:'MARKETING_SLOW'});
assert.equal(await call({marketing:async()=>null}),undefined);
// The daily posts are a third branch. Each of the three may break or hang while the other two finish.
const good={marketing:async()=>({step:'look'}),posts:async()=>({step:'posted'}),whole:true},hang=()=>new Promise(()=>{});
for(const [broken,key,name] of [['marketing','daily','MARKETING'],['posts','posts','POSTS'],['instagram','instagram','ASSISTANT']])for(const [work,word] of [[()=>{throw Error('Synthetic');},'UNAVAILABLE'],[hang,'SLOW']]){
const body=await call({...good,[broken]:work,[broken+'Ms']:20});assert.deepEqual(body[key],{error:name+'_'+word});
for(const [other,value] of Object.entries({daily:{step:'look'},posts:{step:'posted'},instagram:{answered:1}}))if(other!==key)assert.deepEqual(body[other],value);}
// Its own record is never removed with the finished ones, however old it is.
await f.store.recordPut({namespace:'job',key:'marketing-daily',version:null,value:{kind:'marketing_daily',on:true}});await f.store.recordPut({namespace:'job',key:'old',version:null,value:{status:'completed'}});await f.pg.query("reset role");await f.pg.query("update pure_admin.studio_records set updated_at=now()-interval '9 days' where namespace='job'");
await call({marketing:async()=>null});assert.ok(await f.store.recordGet({namespace:'job',key:'marketing-daily'}));assert.equal(await f.store.recordGet({namespace:'job',key:'old'}),null);
});
test('old finished mailbox requests and computer jobs are cleaned away even behind two hundred newer records, and a sent email stays as proof',async()=>{
await f.pg.query('reset role');const put=(key,value,days)=>f.pg.query("insert into pure_admin.studio_records(owner_hash,namespace,key,value,updated_at) values($1,'job',$2,$3,now()-make_interval(days=>$4))",[f.owner,key,value,days]);
const uuid=()=>randomUUID().slice(2),device=randomUUID();await f.pg.query("insert into pure_admin.studio_records(owner_hash,namespace,key,value) values($1,'device',$2,$3)",[f.owner,device,{name:'Synthetic'}]);
for(let i=0;i<210;i++)await put('outreach-contact:'+i,{kind:'outreach_contact',sends:[]},0);
const old='marketing-mail:0a'+uuid(),sent='marketing-mail:0a'+uuid(),ancient='marketing-mail:0a'+uuid(),open='marketing-mail:0a'+uuid(),young='marketing-mail:0a'+uuid(),job=device+':a'+'1'.repeat(63);
await put(old,{status:'completed',result:{threads:[]}},9);await put(sent,{status:'completed',result:{sent:true}},40);await put(ancient,{status:'completed',result:{sent:true}},91);await put(open,{status:'uncertain'},40);await put(young,{status:'cancelled'},6);await put(job,{status:'completed'},9);
await f.pg.query('set role service_role');const listed=(await f.store.recordList({namespace:'job',prefix:'',limit:200})).map(row=>row.key);assert.equal(listed.includes(old),false);
const devices=(await f.store.recordList({namespace:'device',prefix:'',limit:50})).length,start=Math.floor(Date.now()/60000)*60000;for(let i=0;i<Math.max(256,16*devices);i++)await scheduler.clean({recordList:args=>args.prefix===''&&args.namespace==='job'?[]:f.store.recordList(args),recordDelete:f.store.recordDelete},start+i*60000);
const left=async key=>Boolean(await f.store.recordGet({namespace:'job',key}));assert.deepEqual(await Promise.all([old,sent,ancient,open,young,job].map(left)),[false,true,false,true,true,false]);
});
test('third-party Free models require interactive selection and cannot run as a schedule',async()=>{
const routing={mode:'fixed_free',model_id:'free/apisfreellm/free-ai'};
await assert.rejects(scheduler.save(input({routing}),deps),{code:'INVALID_SCHEDULE'});
const saved=await scheduler.save(input(),deps),row=await f.store.recordGet({namespace:'schedule',key:saved.id});
row.value.routing=routing;
assert.equal(await scheduler.enqueue(row,deps),null);
assert.match((await f.store.recordGet({namespace:'schedule',key:saved.id})).value.last_error,/interactive selection/);
assert.deepEqual(await f.store.listRuns(),[]);
});
