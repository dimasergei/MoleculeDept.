'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');const {PGlite}=require('@electric-sql/pglite');
const {createStudioStore,storeError}=require('../lib/studio-store');
const owner=createHash('sha256').update('work-owner').digest('hex'),other=createHash('sha256').update('work-other').digest('hex'),team=createHash('sha256').update('work-team').digest('hex');
let pg;const db={async rpc(name,args){assert.match(name,/^pure_admin_studio_[a-z_]+$/);const entries=Object.entries(args);try{const r=await pg.query(`select public.${name}(${entries.map(([k],i)=>k+' => $'+(i+1)).join(',')}) result`,entries.map(([k,v])=>['p_attachment_ids','p_connection_ids'].includes(k)?'{'+v.join(',')+'}':v&&typeof v==='object'?JSON.stringify(v):v));return{data:JSON.parse(JSON.stringify(r.rows[0].result))};}catch(e){return{error:{code:e.code,message:e.message}};}}};
const store=createStudioStore({db,ownerHash:owner}),outsider=createStudioStore({db,ownerHash:other});
test.before(async()=>{pg=new PGlite();await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;alter default privileges in schema public grant execute on functions to anon,authenticated;');const dir=path.join(__dirname,'../supabase/migrations');for(const suffix of ['_pure_passwordless_admin_sessions.sql','_pure_admin_password_setup.sql','_pure_admin_team_accounts.sql','_pure_admin_team_management.sql','_pure_admin_studio.sql','_pure_studio_workbench.sql','_pure_studio_run_queue_fairness.sql', '_pure_studio_venice_provider.sql','_pure_studio_optional_budget.sql','_studio_http_conflict_codes.sql','_studio_light_task_reads.sql']){const files=fs.readdirSync(dir).filter(f=>f.endsWith(suffix));assert.equal(files.length,1);try{await pg.exec(fs.readFileSync(path.join(dir,files[0]),'utf8'));}catch(e){throw new Error(e.code+' '+e.message+' at '+e.position);}}});
test.beforeEach(async()=>{await pg.exec('reset role;truncate pure_admin.accounts cascade;');await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values($1,'work_owner','ADMIN',null),($2,'work_other','ADMIN',null),($3,'work_team','TEAM','team@example.test')",[owner,other,team]);await pg.exec('set role service_role');});test.after(async()=>{await pg?.close();});
async function thread(actor=owner){return(await pg.query('select public.pure_admin_studio_save_thread($1,null,null,$2,$3,$4,$5) result',[actor,'Fixture conversation','general','fixture/model','Synthetic context'])).rows[0].result;}
async function start(t,extra={}){return store.startRun({threadId:t.id,expectedThreadVersion:t.version,requestId:randomUUID(),mode:'work',text:'Plan a synthetic supplier task.',routing:{mode:'auto_free'},...extra});}
async function claim(run){return store.claimRun({runId:run.id,workerId:randomUUID()});}function fence(c){return{runId:c.run.id,leaseToken:c.lease_token,leaseEpoch:c.lease_epoch};}function step(c,extra={}){return store.beginStep({...fence(c),stepKey:'tool-1',kind:'tool',name:'file.read',request:{id:'fixture'},effectMode:'read_only',...extra});}
test('new tables/RPCs deny public roles and current actor remains owner-scoped',async()=>{
for(const table of ['studio_projects','studio_memories','studio_settings','studio_records','studio_runs','studio_messages','studio_run_events','studio_run_steps','studio_files','studio_file_text']){const r=(await pg.query("select relrowsecurity as rls,has_table_privilege('anon',$1,'select') anon,has_table_privilege('authenticated',$1,'select') authenticated from pg_class where oid=$1::regclass",['pure_admin.'+table])).rows[0];assert.deepEqual(r,{rls:true,anon:false,authenticated:false});}
const functions=(await pg.query("select p.prosecdef,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') authenticated from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='pure_admin' and p.proname like 'work_%') or (n.nspname='public' and p.proname like 'pure_admin_studio_run_%')")).rows;assert.ok(functions.length>10);assert.ok(functions.every(r=>!r.prosecdef&&!r.anon&&!r.authenticated));
const p=await store.saveProject({name:'Private'});assert.deepEqual(await outsider.listProjects(),[]);await assert.rejects(outsider.saveProject({id:p.id,version:p.version,name:'Bad'}),{sqlCode:'PT409'});await assert.rejects(createStudioStore({db,ownerHash:team}).getSettings(),{sqlCode:'42501'});
});
test('projects/memory/settings/records use CAS; OAuth consumes only once',async()=>{
const p=await store.saveProject({name:'Plan',instructions:'Synthetic inputs.'}),m=await store.saveMemory({projectId:p.id,title:'Preference',content:'Compare lead time.'});assert.equal((await store.listMemories({projectId:p.id}))[0].id,m.id);await assert.rejects(outsider.saveMemory({projectId:p.id,title:'Bad',content:'Bad'}),{sqlCode:'P0002'});
await store.saveSettings({version:0,value:{routing:{mode:'auto_free'}}});await assert.rejects(store.saveSettings({version:0,value:{}}),{sqlCode:'PT409'});
const r=await store.recordPut({namespace:'connection',key:'fixture',value:{ciphertext:'encrypted-fixture'}});assert.equal(await outsider.recordGet({namespace:'connection',key:'fixture'}),null);await assert.rejects(store.recordPut({namespace:'connection',key:'fixture',value:{}}),{sqlCode:'PT409'});assert.equal((await store.recordPut({namespace:'connection',key:'fixture',version:r.version,value:{ciphertext:'updated'}})).version,2);
await store.recordPut({namespace:'oauth',key:'once',value:{ciphertext:'state'},expiresAt:new Date(Date.now()+60000).toISOString()});assert.equal((await Promise.all([store.recordTake({key:'once'}),store.recordTake({key:'once'})])).filter(Boolean).length,1);await store.deleteProject({id:p.id,version:p.version});assert.deepEqual(await store.listProjects(),[]);
});
test('run start imports old history, deduplicates before CAS and fences legacy writes',async()=>{
const t=await thread();await pg.query('update pure_admin.studio_threads set messages=$2::jsonb where id=$1',[t.id,JSON.stringify([{role:'user',content:'Old question'},{role:'assistant',content:'Old answer'}])]);const requestId=randomUUID(),first=await start(t,{requestId});assert.equal(first.created,true);assert.equal((await start(t,{requestId})).created,false);await assert.rejects(start(t,{requestId,text:'Changed'}),{sqlCode:'23505'});
assert.deepEqual((await store.getRun({runId:first.run.id})).messages.map(m=>m.content),['Old question','Old answer','Plan a synthetic supplier task.']);await assert.rejects(outsider.getRun({runId:first.run.id}),{sqlCode:'P0002'});await assert.rejects(pg.query('select public.pure_admin_studio_delete_thread($1,$2,$3)',[owner,t.id,t.version+1]),{code:'PT409'});await assert.rejects(pg.query('select public.pure_admin_studio_begin_turn($1,$2,$3,$4,$5,$6)',[owner,t.id,t.version+1,randomUUID(),'Legacy request','fixture/model']));
});
test('Venice automatic credit routing requires selection, accepts optional budgets and stamps the provider',async()=>{
for(const routing of [{mode:'auto_paid'},{mode:'auto_paid',allow_paid:false,budget_usd:1},{mode:'auto_paid',allow_paid:true,budget_usd:0},{mode:'auto_paid',allow_paid:true,budget_usd:'1'},{mode:'auto_paid',allow_paid:true,budget_usd:0.0000001},{mode:'auto_free',allow_paid:true,budget_usd:1}])await assert.rejects(start(await thread(),{routing}),{sqlCode:'22023'});
const {run}=await start(await thread(),{routing:{mode:'auto_paid',allow_paid:true,budget_usd:0.05,provider:'venice'}}),saved=await store.getRun({runId:run.id});assert.equal(Number(run.budget_usd),0.05);assert.equal(run.routing.model_id,undefined);assert.equal(saved.checkpoint.provider,'venice');assert.equal(run.routing.provider,undefined);
await assert.rejects(start(await thread(),{routing:{mode:'fixed_paid',allow_paid:true,budget_usd:0.05}}),{sqlCode:'22023'});
const uncapped=await start(await thread(),{routing:{mode:'auto_paid',allow_paid:true,provider:'venice'}});assert.equal(uncapped.run.budget_usd,null);
const optional=await start(await thread(),{routing:{mode:'auto_paid',allow_paid:true,budget_usd:25,provider:'venice'}});assert.equal(Number(optional.run.budget_usd),25);
});
test('rolling deployment keeps unmarked old-server runs separate from Venice and strips the private marker',async()=>{
const oldRun=await start(await thread());assert.equal((await store.getRun({runId:oldRun.run.id})).checkpoint.provider,'openrouter');
const t=await thread(),requestId=randomUUID(),routing={mode:'auto_free'},first=await start(t,{requestId,routing:{...routing,provider:'venice'}});
assert.deepEqual(first.run.routing,routing);assert.equal((await store.getRun({runId:first.run.id})).checkpoint.provider,'venice');
const replay=await start(t,{requestId,routing});assert.equal(replay.created,false);assert.equal(replay.run.id,first.run.id);
for(const provider of ['openrouter','unknown',null,true])await assert.rejects(start(await thread(),{routing:{mode:'auto_free',provider}}),{sqlCode:'22023'});
});
test('fenced effect fingerprints prevent duplicate dispatch and reserve paid budgets',async()=>{
const {run}=await start(await thread(),{routing:{mode:'fixed_paid',model_id:'fixture/model',allow_paid:true,budget_usd:0.1}}),c=await claim(run);assert.equal(c.claimed,true);assert.equal((await claim(run)).claimed,false);
assert.equal((await step(c,{kind:'model',name:'fixture/model',reserveUsd:0.06})).execute,true);assert.equal((await step(c,{kind:'model',name:'fixture/model',reserveUsd:0.06})).execute,false);await assert.rejects(step(c,{kind:'model',name:'fixture/model',reserveUsd:0.06,request:{different:true}}),{sqlCode:'23505'});await assert.rejects(step(c,{stepKey:'second',kind:'model',name:'fixture/model',reserveUsd:0.06}),{sqlCode:'54000'});
await assert.rejects(store.finishStep({...fence(c),leaseEpoch:c.lease_epoch+1,stepKey:'tool-1',state:'completed'}),{sqlCode:'PT409'});await store.finishStep({...fence(c),stepKey:'tool-1',state:'completed',result:{text:'Done'},actualUsd:0.02});const r=(await store.getRun({runId:run.id})).run;assert.equal(Number(r.spent_usd),0.02);assert.equal(Number(r.reserved_usd),0);
});
test('uncapped paid steps can exceed $5 cumulatively while keeping reservation and usage accounting',async()=>{
const {run}=await start(await thread(),{routing:{mode:'fixed_paid',model_id:'fixture/model',allow_paid:true,provider:'venice'}}),c=await claim(run);assert.equal(run.budget_usd,null);
assert.equal((await step(c,{kind:'model',name:'fixture/model',reserveUsd:6})).execute,true);
await store.finishStep({...fence(c),stepKey:'tool-1',state:'completed',result:{text:'Done'},actualUsd:5.5});
assert.equal((await step(c,{stepKey:'second',kind:'model',name:'fixture/model',reserveUsd:7})).execute,true);
const saved=(await store.getRun({runId:run.id})).run;assert.equal(Number(saved.spent_usd),5.5);assert.equal(Number(saved.reserved_usd),7);assert.equal(saved.budget_usd,null);
const free=await start(await thread()),freeClaim=await claim(free.run);await assert.rejects(step(freeClaim,{reserveUsd:1}),{sqlCode:'22023'});
});
test('expired started effects become unknown and never automatically re-execute',async()=>{
const {run}=await start(await thread()),c=await claim(run);await step(c,{effectMode:'non_idempotent'});await pg.query("update pure_admin.studio_runs set lease_expires_at=now()-interval '1 second' where id=$1",[run.id]);const recovered=await claim(run);assert.equal(recovered.claimed,false);assert.equal(recovered.run.status,'waiting');assert.equal((await pg.query('select status from pure_admin.studio_run_steps where run_id=$1',[run.id])).rows[0].status,'unknown');assert.equal((await claim(run)).claimed,false);
});
test('intentional pending work resumes the same step and events replay by sequence',async()=>{
const {run}=await start(await thread()),c=await claim(run),first=await step(c);await store.checkpointRun({...fence(c),state:'waiting',checkpoint:{pending_tool:{step_key:'tool-1',job_id:randomUUID()}},events:[{type:'waiting',payload:{status:'waiting'}}]});const resumed=await claim(run);assert.equal(resumed.claimed,true);assert.ok(resumed.lease_epoch>c.lease_epoch);const existing=await step(resumed);assert.equal(existing.execute,false);assert.equal(existing.step.idempotency_key,first.step.idempotency_key);
await store.finishStep({...fence(resumed),stepKey:'tool-1',state:'completed',result:{ok:true}});await store.checkpointRun({...fence(resumed),state:'completed',messages:[{role:'assistant',content:'Done.'}],events:[{type:'completed',payload:{status:'completed'}}]});assert.deepEqual((await store.listEvents({runId:run.id})).events.map(e=>e.seq),[1,2,3]);assert.equal((await store.listEvents({runId:run.id,afterSeq:2})).events.length,1);
});
test('cancel blocks new dispatch while preserving already-started effects; live roles still apply',async()=>{
const {run}=await start(await thread()),c=await claim(run);await step(c);await store.cancelRun({runId:run.id,requestId:randomUUID()});await assert.rejects(step(c,{stepKey:'next'}),{sqlCode:'57014'});await store.finishStep({...fence(c),stepKey:'tool-1',state:'completed',result:{ok:true}});await store.checkpointRun({...fence(c),state:'cancelled'});assert.equal((await store.getRun({runId:run.id})).run.status,'cancelled');await pg.query('update pure_admin.accounts set active=false where owner_hash=$1',[owner]);await assert.rejects(store.getRun({runId:run.id}),{sqlCode:'42501'});
});
test('normalized transcript exceeds old256KiB while private continuation stays out of public events',async()=>{
const {run}=await start(await thread()),c=await claim(run);await store.checkpointRun({...fence(c),state:'completed',checkpoint:{reasoning_details:[{opaque:'private-signature'}]},messages:Array.from({length:4},()=>({role:'assistant',content:'x'.repeat(70000)})),events:[{type:'completed',payload:{characters:280000}}]});const saved=await store.getRun({runId:run.id});assert.ok(JSON.stringify(saved.messages).length>262144);assert.equal(saved.checkpoint.reasoning_details[0].opaque,'private-signature');assert.ok(!JSON.stringify(await store.listEvents({runId:run.id})).includes('private-signature'));
});
test('file metadata/extraction is isolated; active attachments and two-phase deletion are enforced',async()=>{
const t=await thread(),file=await store.reserveFile({requestId:randomUUID(),name:'supplier.txt',mime:'text/plain',size:1000,threadId:t.id});await assert.rejects(outsider.getFile({id:file.id}),{sqlCode:'P0002'});const ready=await store.completeFile({id:file.id,size:20,mime:'text/plain',sha256:'a'.repeat(64),text:'Supplier alpha lead time seven days',extractionStatus:'ready'});assert.equal((await store.getFile({id:file.id,withText:true})).text,'Supplier alpha lead time seven days');assert.equal((await store.searchFiles({query:'supplier'}))[0].id,file.id);
const {run}=await start(t,{attachmentIds:[file.id]});await assert.rejects(store.deleteFile({id:file.id,version:ready.version}),{sqlCode:'PT409'});await store.cancelRun({runId:run.id,requestId:randomUUID()});await store.deleteFile({id:file.id,version:ready.version});const deleting=await store.getFile({id:file.id});assert.equal(deleting.status,'deleting');await store.deleteFile({id:file.id,version:deleting.version,confirmed:true});await assert.rejects(store.getFile({id:file.id}),{sqlCode:'P0002'});
});
test('scheduled thread creation is idempotent, owner-scoped, and accepts no duplicate identity',async()=>{
const id=randomUUID(),first=await store.scheduleThread({threadId:id,title:'Scheduled synthetic review'}),again=await store.scheduleThread({threadId:id,title:'Ignored on replay'});assert.equal(first.id,id);assert.equal(again.version,first.version);assert.equal(again.title,first.title);assert.equal(first.focus,'general');assert.equal(first.model,'');assert.equal(first.context,'');
await assert.rejects(outsider.scheduleThread({threadId:id,title:'Foreign schedule'}),{sqlCode:'P0002'});assert.equal((await pg.query('select count(*)::int count from pure_admin.studio_threads')).rows[0].count,1);
await store.recordPut({namespace:'schedule',key:randomUUID(),value:{enabled:false,thread_id:id}});assert.equal((await store.recordList({namespace:'schedule'})).length,1);assert.deepEqual(await outsider.recordList({namespace:'schedule'}),[]);
});
test('runnable filtering excludes completed and live leased runs, while file lists remain independent',async()=>{
const first=await start(await thread()),second=await start(await thread());await claim(first.run);assert.deepEqual((await store.listRuns({runnable:true})).map(r=>r.id),[second.run.id]);
await store.cancelRun({runId:second.run.id,requestId:randomUUID()});assert.deepEqual(await store.listRuns({runnable:true}),[]);
const f=await store.reserveFile({requestId:randomUUID(),name:'Independent.txt',mime:'text/plain',size:10});assert.equal((await store.listFiles())[0].id,f.id);
});
test('large bounded model continuation and completion events fit their real cross-component envelopes',async()=>{
const {run}=await start(await thread()),c=await claim(run),output='x'.repeat(64000),reasoning='r'.repeat(131000);
await store.checkpointRun({...fence(c),state:'completed',messages:[{role:'assistant',content:output,reasoning_details:[{data:reasoning}]}],events:[{type:'run_completed',payload:{output_text:output}}]});
const saved=await store.getRun({runId:run.id});assert.equal(saved.messages.at(-1).reasoning_details[0].data.length,131000);assert.equal((await store.listEvents({runId:run.id})).events.at(-1).payload.output_text.length,64000);
});
test('historical attachments restore only earlier ready owner files in this conversation',async()=>{
const t=await thread(),otherThread=await thread();async function ready(name){const f=await store.reserveFile({requestId:randomUUID(),name,mime:'text/plain',size:10});return store.completeFile({id:f.id,size:1,mime:'text/plain',sha256:'a'.repeat(64),text:name,extractionStatus:'ready'});}
const first=await ready('first.txt'),removed=await ready('removed.txt'),current=await ready('current.txt'),unrelated=await ready('unrelated.txt');
const old=await start(t,{attachmentIds:[first.id,removed.id]}),oldClaim=await claim(old.run);await store.checkpointRun({...fence(oldClaim),state:'completed'});
await start(otherThread,{attachmentIds:[unrelated.id]});await store.deleteFile({id:removed.id,version:removed.version});
const latest=(await pg.query('select pure_admin.studio_thread_json($1) t',[t.id])).rows[0].t,next=await start(latest,{attachmentIds:[current.id]});const snapshot=await store.getRun({runId:next.run.id});assert.deepEqual(snapshot.context.prior_attachment_ids,[first.id]);assert.equal(snapshot.context.prior_attachments_omitted,false);assert.deepEqual((await claim(next.run)).context.prior_attachment_ids,[first.id]);assert.deepEqual((await store.getRun({runId:old.run.id})).context.prior_attachment_ids,[]);
});
test('retention limits count logical JSON bytes even when repeated text compresses well',async()=>{
const {run}=await start(await thread()),c=await claim(run);await assert.rejects(store.checkpointRun({...fence(c),state:'running',messages:Array.from({length:9},()=>({role:'assistant',content:'x'.repeat(240000)}))}),{sqlCode:'54000'});assert.equal((await store.getRun({runId:run.id})).messages.length,1);
await assert.rejects(store.checkpointRun({...fence(c),state:'running',events:Array.from({length:9},()=>({type:'text_delta',payload:{text:'x'.repeat(240000)}}))}),{sqlCode:'54000'});assert.equal((await store.listEvents({runId:run.id})).events.length,1);
});
test('cancelling intentional device waits releases the thread but retains uncertain effect reservations',async()=>{
const {run}=await start(await thread(),{routing:{mode:'fixed_paid',model_id:'fixture/model',allow_paid:true,budget_usd:1}}),c=await claim(run);await step(c,{effectMode:'non_idempotent',reserveUsd:0.2});await store.checkpointRun({...fence(c),state:'waiting',checkpoint:{pending_tool:{step_key:'tool-1',job_id:randomUUID()}}});
const cancelled=await store.cancelRun({runId:run.id,requestId:randomUUID()});assert.equal(cancelled.status,'cancelled');assert.equal(Number(cancelled.reserved_usd),0.2);assert.equal((await pg.query('select status from pure_admin.studio_run_steps where run_id=$1',[run.id])).rows[0].status,'unknown');assert.equal((await pg.query('select active_run_id from pure_admin.studio_threads where id=$1',[run.thread_id])).rows[0].active_run_id,null);
});
test('the state of a run is the same run without its conversation, private to its owner',async()=>{
const {run}=await start(await thread()),c=await claim(run);await store.checkpointRun({...fence(c),state:'waiting',checkpoint:{pending_tool:{job_id:'fixture-job'},context:{private:true}},messages:[{role:'assistant',content:'x'.repeat(50000)}],events:[{type:'waiting',payload:{}}]});
const full=await store.getRun({runId:run.id}),state=await store.getRunState({runId:run.id});assert.deepEqual(Object.keys(state).sort(),['checkpoint','run']);assert.deepEqual(state.run,full.run);assert.deepEqual(state.checkpoint,full.checkpoint);assert.equal(state.checkpoint.pending_tool.job_id,'fixture-job');assert.equal(state.checkpoint.context,undefined);assert.ok(JSON.stringify(state).length<5000);
for(const key of ['owner_hash','checkpoint','worker_id','lease_token','lease_epoch','lease_expires_at'])assert.equal(Object.hasOwn(state.run,key),false,key);assert.deepEqual((await store.listEvents({runId:run.id})).run,state.run);
await assert.rejects(outsider.getRunState({runId:run.id}),{sqlCode:'P0002'});await assert.rejects(store.getRunState({runId:randomUUID()}),{sqlCode:'P0002'});await assert.rejects(createStudioStore({db,ownerHash:team}).getRunState({runId:run.id}),{sqlCode:'42501'});await assert.rejects(outsider.listEvents({runId:run.id}),{sqlCode:'P0002'});
});
test('looking at a run takes no row lock and never shows an event before the state it belongs to',async()=>{
const body=async name=>(await pg.query('select pg_get_functiondef($1::regprocedure) source',[name])).rows[0].source.toLowerCase();
for(const name of ['pure_admin.work_run_read(text,uuid)','public.pure_admin_studio_run_state(text,uuid)','public.pure_admin_studio_run_events(text,uuid,bigint,integer)'])assert.doesNotMatch(await body(name),/work_run_lock|for (?:no key )?(?:update|share)|\block\b/,name);
// The full read still waits for a save: it tells a worker whether that save went through.
assert.match(await body('public.pure_admin_studio_run_get(text,uuid)'),/work_run_lock/);
const {run}=await start(await thread()),before=await store.listEvents({runId:run.id}),last=before.next_seq;await pg.exec('reset role');await pg.query("insert into pure_admin.studio_run_events(run_id,seq,type,payload) values($1,$2,'completed','{}')",[run.id,last+1]);await pg.exec('set role service_role');
assert.deepEqual(await store.listEvents({runId:run.id}),before);assert.equal((await store.listEvents({runId:run.id,afterSeq:last})).next_seq,last);
await pg.exec('reset role');await pg.query('update pure_admin.studio_runs set last_event_seq=$2 where id=$1',[run.id,last+1]);await pg.exec('set role service_role');assert.deepEqual((await store.listEvents({runId:run.id,afterSeq:last})).events.map(e=>e.seq),[last+1]);
});
test('a statement stopped by the database time limit is an outage, not a cancelled run',()=>{
for(const message of ['canceling statement due to statement timeout','canceling statement due to user request']){const e=storeError({code:'57014',message});assert.deepEqual([e.status,e.code,e.sqlCode],[503,'STORAGE_UNAVAILABLE','57014']);}
for(const message of ['Run cancelled','Inactive Work run',undefined]){const e=storeError({code:'57014',message});assert.deepEqual([e.status,e.code],[409,'CANCELLED']);}
});
