'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {fixture}=require('./helpers/studio-storage-fixture.cjs');
const tools=require('../lib/studio-tools');
const {createStudioStore}=require('../lib/studio-store');
let f,db,tables,queries,rpcCalls,base;
const sqlTables=new Set(['pure_stock_items','pure_stock_events','enterprise_customer_requests','enterprise_customer_request_events']);
function projected(row,columns){if(columns==='*')return{...row};let depth=0,token='',names=[];for(const char of columns+','){if(char==='(')depth++;if(char===')')depth--;if(char===','&&!depth){const match=/^\s*([a-z_]+)/.exec(token);if(match)names.push(match[1]);token='';}else token+=char;}return Object.fromEntries(names.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));}
function from(table){const entry={table,columns:null,filters:[],orders:[],range:null,limit:null};queries.push(entry);let options={};const q={select(columns,opts={}){entry.columns=columns;options=opts;return q;},eq(key,value){entry.filters.push(['eq',key,value]);return q;},gt(key,value){entry.filters.push(['gt',key,value]);return q;},in(key,values){entry.filters.push(['in',key,values]);return q;},order(key,opts={}){entry.orders.push([key,opts.ascending!==false]);return q;},range(first,last){entry.range=[first,last];return q;},limit(count){entry.limit=count;return q;},maybeSingle(){return run(true);},single(){return run(true);},upsert(){throw Error('Read tool must not upsert');},insert(){throw Error('Read tool must not insert');},update(){throw Error('Read tool must not update');},delete(){throw Error('Read tool must not delete');},then(resolve,reject){return run().then(resolve,reject);}};
async function run(single=false){let rows=sqlTables.has(table)?(await f.pg.query('select * from public.'+table)).rows:tables[table]||[];rows=JSON.parse(JSON.stringify(rows)).filter(row=>entry.filters.every(([op,key,value])=>op==='eq'?row[key]===value:op==='gt'?row[key]>value:value.includes(row[key])));const count=rows.length;rows.sort((a,b)=>{for(const[key,asc]of entry.orders){const c=String(a[key]??'').localeCompare(String(b[key]??''));if(c)return asc?c:-c;}return 0;});if(entry.range)rows=rows.slice(entry.range[0],entry.range[1]+1);if(entry.limit!==null)rows=rows.slice(0,entry.limit);rows=rows.map(row=>projected(row,entry.columns));return{data:options.head?null:single?rows[0]||null:rows,error:null,...(options.count?{count}:{})};}return q;}
test.before(async()=>{f=await fixture();await f.pg.exec('reset role');for(const name of ['20261118024600_pure_standalone_inventory.sql','20261110025900_customer_request_operations.sql'])await f.pg.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8'));await f.pg.exec('set role service_role');});
test.beforeEach(async()=>{await f.reset();await f.pg.exec('reset role;truncate public.pure_stock_items,public.pure_stock_events,public.pure_stock_requests,public.enterprise_customer_request_events,public.enterprise_customer_requests cascade;set role service_role');tables={};queries=[];rpcCalls=[];db={...f.db,from,async rpc(name,args){rpcCalls.push({name,args:structuredClone(args)});if(name.startsWith('pure_admin_studio_'))return f.db.rpc(name,args);assert.ok(['pure_stock_command','enterprise_submit_customer_request','enterprise_update_customer_request'].includes(name));const entries=Object.entries(args);try{const r=await f.pg.query('select public.'+name+'('+entries.map(([key],i)=>key+' => $'+(i+1)).join(',')+') result',entries.map(([,v])=>v&&typeof v==='object'?JSON.stringify(v):v));return{data:JSON.parse(JSON.stringify(r.rows[0].result))};}catch(error){return{error:{code:error.code,message:error.message}};}}};const t=await f.thread(),run=(await f.store.startRun({threadId:t.id,expectedThreadVersion:t.version,requestId:randomUUID(),mode:'work',text:'Synthetic business integration task.',routing:{mode:'auto_free'}})).run;base={actor:f.actor,db,env:{},run,run_id:run.id,idempotency_key:randomUUID()};});
test.after(async()=>{await f?.pg.close();});
const execute=(name,args={},extra={})=>tools.execute({...base,tool_id:name,args,...extra});
test('native inventory maps both legacy and HTTP conflict codes to a version conflict without another write',async()=>{
for(const code of ['40001','PT409']){
let writes=0;const result=await execute('inventory_command',{action:'adjust',id:randomUUID(),expected_version:1,mode:'add',quantity:1,reason:'Synthetic stale version'},{db:{...db,rpc:async(name,args)=>{if(name!=='pure_stock_command')return db.rpc(name,args);writes++;return{error:{code,message:'Private conflict details'}};}}});
assert.equal(result.content.error.code,'VERSION_CONFLICT');assert.equal(result.side_effect,false);assert.equal(writes,1);assert.ok(!JSON.stringify(result).includes('Private conflict details'));
}
});
async function inquiry(){const id=randomUUID(),payload={request_id:id,type:'contact',name:'Synthetic Customer',email:'customer@example.test',message:'A synthetic request. '+ 'x'.repeat(4000),consent:true};const r=await db.rpc('enterprise_submit_customer_request',{p_id:id,p_digest:createHash('sha256').update(JSON.stringify(payload)).digest('hex'),p_payload:payload,p_email_payload:null});assert.ok(!r.error);return id;}
function orderData(){const legacy={id:randomUUID(),order_number:'SYN-1',created_at:'2026-11-01T10:00:00Z',customer_name:'Synthetic Store',customer_email:'store@example.test',payment_status:'paid',fulfillment_status:'unfulfilled',archived:false,total_cents:1000,currency:'USD',store_order_items:[{id:randomUUID(),product_name:'Packing paper',quantity:2}],internal_status_history:[{private:'read only on detail'}]};const commerce={id:randomUUID(),created_at:'2026-11-02T10:00:00Z',customer_name:'Synthetic Commerce',customer_email:'commerce@example.test',kind:'goods',status:'pending',version:1,total_cents:2000,currency:'USD',request_data:{address:{city:'Fixture City',country:'CA'},items:[{id:'packing-box',name:'Packing box',size:'Small',qty:3}]}};const research={id:randomUUID(),created_at:'2026-11-03T10:00:00Z',customer_email:'subscription@example.test',status:'active',currency:'USD',lines:[{name:'Packing slips',qty:1}],shipping_address:{city:'Fixture City'},monthly_cents:500,paid_cycles:1};tables.store_orders=[legacy];tables.commerce_invoices=[commerce];tables.research_subscriptions=[research];tables.suppliers=[{id:randomUUID(),active:true}];tables.supplier_batches=[];tables.order_status_notifications=[];return{legacy,commerce,research};}
test('native business tools revalidate current ADMIN and expose the actual memory limit',async()=>{
const definitions=await tools.list(base);assert.equal(definitions.find(row=>row.name==='remember').input_schema.properties.content.maxLength,4000);assert.match(definitions.find(row=>row.name==='update_request').description,/visible in the customer account/);
await assert.rejects(execute('list_inventory',{}, {actor:{...f.actor,role:'TEAM'}}),{code:'ACCESS_DENIED'});assert.equal(queries.length,0);
await f.pg.query('update pure_admin.accounts set active=false where owner_hash=$1',[f.owner]);await assert.rejects(execute('list_inventory'),{code:'ACCESS_DENIED'});assert.equal(queries.length,0);
});
test('Work connection context is owner-scoped, run-scoped and reflects current grants and cost without secret fields',async()=>{
const enabled=randomUUID(),disabled=randomUUID(),foreign=randomUUID(),missing=randomUUID();
const value={name:'Enabled fixture',endpoint:'https://tools.fixture.com/mcp?token=never-expose-query',auth_type:'bearer',state:'connected',allow_writes:true,cost_kind:'free',tool_count:46,secret:{ciphertext:'never-expose-envelope'},error:'never-expose-error'};
let row=await f.store.recordPut({namespace:'connection',key:enabled,value});
await f.store.recordPut({namespace:'connection',key:disabled,value:{...value,name:'Disabled fixture'}});
await createStudioStore({db:f.db,ownerHash:f.other}).recordPut({namespace:'connection',key:foreign,value:{...value,name:'Another owner fixture'}});
const ctx={...base,run:{...base.run,connection_ids:[enabled,foreign,missing,enabled]},enabled_connection_ids:[disabled]};
const prepared=await tools.prepareContext(ctx);
assert.deepEqual(prepared.enabled_connections,[{id:enabled,name:'Enabled fixture',state:'connected',allow_writes:true,cost_kind:'free',tool_count:46},
...([foreign,missing].map(id=>({id,name:null,state:'unavailable',allow_writes:false,cost_kind:'unknown',tool_count:0})))]);
assert.ok(!JSON.stringify(prepared).includes('never-expose'));assert.ok(!JSON.stringify(prepared).includes('Another owner fixture'));assert.ok(!JSON.stringify(prepared).includes(disabled));
assert.deepEqual(rpcCalls.filter(call=>call.name.endsWith('_record_get')).map(call=>call.args.p_key).sort(),[enabled,foreign,missing].sort());
row=await f.store.recordPut({namespace:'connection',key:enabled,version:row.version,value:{...value,name:'Current fixture',state:'needs_authorization',allow_writes:false,cost_kind:'paid',tool_count:12}});
const current=(await tools.prepareContext(ctx)).enabled_connections[0];assert.deepEqual(current,{id:enabled,name:'Current fixture',state:'needs_authorization',allow_writes:false,cost_kind:'paid',tool_count:12});
await f.store.recordDelete({namespace:'connection',key:enabled,version:row.version});
assert.equal((await tools.prepareContext(ctx)).enabled_connections[0].state,'unavailable');
await f.pg.query('update pure_admin.accounts set active=false where owner_hash=$1',[f.owner]);await assert.rejects(tools.prepareContext(ctx),{code:'ACCESS_DENIED'});
});
test('Chat context does not expose saved connection records or claim web execution access',async()=>{
const id=randomUUID();await f.store.recordPut({namespace:'connection',key:id,value:{name:'Chat-hidden fixture',state:'connected',allow_writes:true,cost_kind:'free'}});
const prepared=await tools.prepareContext({...base,run:{...base.run,mode:'chat',connection_ids:[id]},enabled_connection_ids:[id]});
assert.deepEqual(prepared.enabled_connections,[]);assert.match(prepared.context_text,/No execution tools are available/);
assert.doesNotMatch(prepared.context_text,/Public page fetching and encyclopedia reference search are available/);
assert.ok(!JSON.stringify(prepared).includes('Chat-hidden fixture'));assert.equal(rpcCalls.some(call=>call.name.endsWith('_record_get')),false);
});
test('orders use actual unified source filters, bounded summaries and source-bound details',async()=>{
const rows=orderData(),active=(await execute('list_orders')).content;assert.equal(active.pagination.total,2);assert.ok(active.orders.some(row=>row.id===rows.research.id));assert.ok(!JSON.stringify(active).includes('internal_status_history'));
const pending=(await execute('list_orders',{payment_status:'pending'})).content;assert.equal(pending.filters.status,'current');assert.deepEqual(pending.orders.map(row=>row.id),[rows.commerce.id]);
const details=(await execute('order_details',{id:rows.commerce.id,source:'commerce'})).content;assert.equal(details.order.shipping_address.city,'Fixture City');assert.equal(details.items[0].product_name,'Packing box');assert.equal(details.items[0].quantity,3);
await assert.rejects(execute('order_details',{id:rows.commerce.id,source:'store'}),{code:'NOT_FOUND'});await assert.rejects(execute('list_orders',{payment_status:'bogus'}),{code:'INVALID_REQUEST'});
const overview=(await execute('business_overview')).content;assert.equal(overview.orders.total,3);assert.equal(overview.legacy_operations.orders_total,1);assert.match(overview.orders.scope,/commerce_invoices/);
});
test('inventory mutations use real normalization, immutable request replay, audit attribution and actionable CAS errors',async()=>{
const args={action:'create',reason:'Synthetic opening record',item:{sku:'review-1',product_name:'Packing paper',unit:'pack'}};const first=await execute('inventory_command',args),again=await execute('inventory_command',args);assert.equal(first.content.item.id,again.content.item.id);assert.equal(first.content.item.quantity,null);assert.equal((await f.pg.query('select count(*)::int n from public.pure_stock_events')).rows[0].n,1);
const changed=await execute('inventory_command',{...args,item:{...args.item,product_name:'Changed'}});assert.equal(changed.side_effect,false);assert.equal(changed.content.error.code,'REQUEST_CONFLICT');
const id=first.content.item.id,set=await execute('inventory_command',{action:'adjust',id,expected_version:1,mode:'set',quantity:5,reason:'Counted five packs'},{idempotency_key:randomUUID()});assert.equal(set.content.item.quantity,5);assert.equal(set.content.item.version,2);
const stale=await execute('inventory_command',{action:'adjust',id,expected_version:1,mode:'add',quantity:1,reason:'Stale change'},{idempotency_key:randomUUID()});assert.equal(stale.content.error.code,'VERSION_CONFLICT');assert.equal(stale.side_effect,false);
const negative=await execute('inventory_command',{action:'adjust',id,expected_version:2,mode:'remove',quantity:6,reason:'Too many packs'},{idempotency_key:randomUUID()});assert.equal(negative.content.error.code,'INVALID_QUANTITY');assert.equal((await f.pg.query('select quantity from public.pure_stock_items where id=$1',[id])).rows[0].quantity,5);
const audit=(await f.pg.query('select actor_reference from public.pure_stock_events order by created_at')).rows;assert.ok(audit.every(row=>row.actor_reference==='studio:'+f.owner.slice(0,16)+':'+base.run.id));
const noLedger=await execute('inventory_command',args,{idempotency_key:undefined});assert.equal(noLedger.content.error.code,'RUN_REQUIRED');
});
test('inventory reads paginate all matching independent stock without truncating large notes',async()=>{
for(let i=0;i<30;i++)await f.pg.query('insert into public.pure_stock_items(sku,product_name,quantity,notes,archived) values($1,$2,$3,$4,$5)',['BOX-'+i,'Packing box',i,'Synthetic notes. '.repeat(100),i===29]);
let offset=0,seen=[];for(let page=0;page<10;page++){const content=(await execute('list_inventory',{query:'packing',offset})).content;assert.ok(Buffer.byteLength(JSON.stringify(content))<26000);seen.push(...content.items.map(row=>row.id));if(content.next_offset===null)break;offset=content.next_offset;}
assert.equal(seen.length,29);assert.equal(new Set(seen).size,29);assert.equal((await execute('list_inventory',{include_archived:true,query:'BOX-29'})).content.items[0].archived,true);assert.ok(queries.every(query=>query.table==='pure_stock_items'));
});
test('request updates preserve omitted public replies and assignments and never send email',async()=>{
const id=await inquiry();assert.ok(!(await db.rpc('enterprise_update_customer_request',{p_id:id,p_expected_version:1,p_status:'in_review',p_note:'Existing reply and assignment',p_public_reply:'Visible customer reply.',p_assigned_to:'Fixture owner',p_actor:'fixture-setup'})).error);
const updated=await execute('update_request',{request_id:id,version:2,status:'waiting_customer',note:'Awaiting synthetic information.'});assert.equal(updated.content.request.version,3);let record=(await f.pg.query('select * from public.enterprise_customer_requests where id=$1',[id])).rows[0];assert.equal(record.public_reply,'Visible customer reply.');assert.equal(record.assigned_to,'Fixture owner');assert.equal(record.email_status,'queued');assert.equal(record.email_attempts,0);
const audit=(await f.pg.query("select actor_reference,details from public.enterprise_customer_request_events where request_id=$1 and details->>'version'='3'",[id])).rows[0];assert.equal(audit.actor_reference,'studio:'+f.owner.slice(0,16)+':'+base.run.id);
const stale=await execute('update_request',{request_id:id,version:2,status:'resolved',note:'Stale version.'});assert.equal(stale.content.changed,false);assert.equal(stale.content.error.code,'VERSION_CONFLICT');
await execute('update_request',{request_id:id,version:3,status:'resolved',note:'Explicitly clearing old fields.',public_reply:'',assigned_to:''});record=(await f.pg.query('select * from public.enterprise_customer_requests where id=$1',[id])).rows[0];assert.equal(record.public_reply,'');assert.equal(record.assigned_to,null);assert.ok(rpcCalls.every(call=>!call.name.includes('_email')));
});
test('inquiry summary, full payload and bounded audit pages use the real request helpers',async()=>{
const id=await inquiry();for(let version=1;version<=20;version++)assert.ok(!(await db.rpc('enterprise_update_customer_request',{p_id:id,p_expected_version:version,p_status:'in_review',p_note:'Synthetic audit note. '.repeat(70),p_public_reply:'',p_assigned_to:'',p_actor:'fixture-history'})).error);
const listed=(await execute('customer_requests',{kind:'contact',status:'in_review'})).content;assert.equal(listed.requests[0].id,id);assert.equal(listed.total,1);
const summary=(await execute('customer_requests',{id})).content;assert.equal(summary.message_preview_truncated,true);assert.ok(!Object.hasOwn(summary.request,'payload'));
const payload=(await execute('customer_requests',{id,view:'payload'})).content;assert.equal(payload.payload.message.length,4021);
const events=(await execute('customer_requests',{id,view:'events'})).content;assert.ok(events.next_offset>0);assert.ok(Buffer.byteLength(JSON.stringify(events))<26000);const next=(await execute('customer_requests',{id,view:'events',offset:events.next_offset})).content;assert.equal(new Set([...events.events,...next.events].map(row=>row.id)).size,21);
});
test('marketing reads are paged, preserve correct Instagram shape and never initialize or expose credentials',async()=>{
const empty=(await execute('marketing_workspace')).content;assert.equal(empty.total,0);assert.equal(empty.instagram.connected,false);
tables.ap_marketing_workspaces=[{workspace_id:'main',revision:4,updated_at:'2026-11-29T00:00:00Z',payload:{style:'Direct and accurate.',leads:Array.from({length:30},(_,i)=>({id:'lead-'+i,name:'Synthetic Creator '+i,handle:'fixture'+i,notes:'Synthetic prospect notes. '.repeat(70),api_key:'never-expose-this'})),messages:[{id:'message-1',lead_id:'lead-1',type:'note',text:'An internal synthetic note.',at:'2026-11-29T00:00:00Z'}]}}];
tables.ap_marketing_ig_auth=[{ig_user_id:'123456789',username:'fixture_account',token_expires_at:'2027-01-01T00:00:00Z',webhook_subscribed:true,updated_at:'2026-11-29T00:00:00Z',token_ciphertext:'never-expose-token',access_token:'never-expose-token'}];tables.ap_marketing_ig_messages=[{ig_user_id:'123456789',id:randomUUID(),provider_message_id:'provider-fixture',participant_id:'participant-fixture',direction:'inbound',body:'Synthetic Instagram message.',attachments:[],message_at:'2026-11-29T00:00:00Z'}];
const first=(await execute('marketing_workspace')).content;assert.equal(first.instagram.username,'fixture_account');assert.equal(first.revision,4);assert.equal(first.counts.leads,30);assert.ok(first.has_more);assert.ok(Buffer.byteLength(JSON.stringify(first))<28000);assert.ok(!JSON.stringify(first).includes('never-expose'));
const notes=(await execute('marketing_workspace',{section:'messages',lead_id:'lead-1'})).content;assert.equal(notes.records[0].text,'An internal synthetic note.');const instagram=(await execute('marketing_workspace',{section:'instagram_messages'})).content;assert.equal(instagram.records[0].body,'Synthetic Instagram message.');assert.ok(!JSON.stringify(instagram).includes('token_ciphertext'));
const accountQueries=queries.filter(query=>query.table==='ap_marketing_ig_auth');assert.ok(accountQueries.every(query=>query.columns==='ig_user_id,username,token_expires_at,webhook_subscribed,updated_at'));
});
test('schedule tools inherit enabled connections and routing, replay safely and expose background readiness',async()=>{
const project=await f.store.saveProject({name:'Fixture project'}),connection=randomUUID();await f.store.recordPut({namespace:'connection',key:connection,value:{name:'Synthetic account'}});
const args={name:'Synthetic scheduled review',prompt:'Review synthetic supplier timing.',start_at:new Date(Date.now()+120000).toISOString()},extra={run:{...base.run,project_id:project.id},enabled_connection_ids:[connection],env:{STUDIO_WORKER_SECRET:'s'.repeat(43)}};
const first=await execute('schedule_task',args,extra);assert.equal(first.content.enabled,true);assert.deepEqual(first.content.enabled_connection_ids,[connection]);assert.deepEqual(first.content.routing,{mode:'auto_free',allow_paid:false,budget_usd:0});assert.equal(first.content.background_ready,false);
const oldNow=Date.now;let replay;try{Date.now=()=>oldNow()+86400000;replay=await execute('schedule_task',args,extra);}finally{Date.now=oldNow;}assert.equal(replay.content.id,first.content.id);assert.equal((await f.store.recordList({namespace:'schedule'})).length,1);
const changed=await execute('schedule_task',{...args,prompt:'Different instructions.'},extra);assert.equal(changed.content.changed,false);assert.equal(changed.content.error.code,'REQUEST_CONFLICT');
await f.store.recordPut({namespace:'job',key:'worker-health',value:{last_tick_at:new Date().toISOString()}});const listed=(await execute('list_scheduled_tasks',{},extra)).content;assert.equal(listed.tasks[0].id,first.content.id);assert.equal(listed.background_ready,true);
const row=await f.store.recordGet({namespace:'schedule',key:first.content.id});const claim=await f.store.recordPut({namespace:'schedule',key:row.key,version:row.version,value:{...row.value,lease_until:new Date(Date.now()+120000).toISOString()}});
const busy=await execute('cancel_scheduled_task',{id:row.key,version:claim.version},extra);assert.equal(busy.content.error.code,'SCHEDULE_BUSY');const unlocked=await f.store.recordPut({namespace:'schedule',key:row.key,version:claim.version,value:{...claim.value,lease_until:null}});
const stale=await execute('cancel_scheduled_task',{id:row.key,version:row.version},extra);assert.equal(stale.content.error.code,'CONFLICT');const cancelled=await execute('cancel_scheduled_task',{id:row.key,version:unlocked.version},extra);assert.equal(cancelled.content.deleted,true);assert.equal(cancelled.content.running_occurrence_cancelled,false);assert.equal((await execute('cancel_scheduled_task',{id:row.key,version:unlocked.version},extra)).content.deleted,true);
});
test('model-created schedules inherit the current paid route without broadening its provider or spending limit',async()=>{
const routing={mode:'auto_paid',provider_scope:'venice',allow_paid:true,budget_usd:0.12},extra={run:{...base.run,routing}},args={name:'Paid scheduled review',prompt:'Review synthetic inputs.',start_at:new Date(Date.now()+120000).toISOString()};
const saved=await execute('schedule_task',args,extra);assert.deepEqual(saved.content.routing,routing);assert.equal((await execute('schedule_task',args,extra)).content.id,saved.content.id);
const changed=await execute('schedule_task',args,{run:{...base.run,routing:{...routing,budget_usd:0.5}}});assert.equal(changed.content.error.code,'REQUEST_CONFLICT');
const listed=(await execute('list_scheduled_tasks')).content;assert.deepEqual(listed.tasks[0].routing,routing);assert.equal(Object.hasOwn(listed,'routing'),false);assert.equal((await f.store.recordList({namespace:'schedule'})).length,1);
});
test('the task list still works when one task was saved with a model that is gone',async()=>{
const value=(name,routing)=>({name,prompt:'Review synthetic inputs.',next_run_at:new Date(Date.now()+3600000).toISOString(),interval_minutes:null,enabled:true,project_id:null,enabled_connection_ids:[],routing});
const healthy=randomUUID(),removed=[{mode:'fixed_paid',model_id:'openai/gpt-5.5',allow_paid:true,budget_usd:1},{mode:'fixed_paid',model_id:'openai-gpt-54',allow_paid:true,budget_usd:1},{mode:'auto_paid',provider_scope:'both',allow_paid:true,budget_usd:1}].map(routing=>[randomUUID(),routing]);
await f.store.recordPut({namespace:'schedule',key:healthy,value:value('Healthy task',{mode:'auto_free',allow_paid:false,budget_usd:0})});
for(const [key,routing] of removed)await f.store.recordPut({namespace:'schedule',key,value:value('Old task',routing)});
const tasks=(await execute('list_scheduled_tasks')).content.tasks,find=id=>tasks.find(task=>task.id===id);
assert.deepEqual(find(healthy).routing,{mode:'auto_free',allow_paid:false,budget_usd:0});
// The old ones come with their id and version, which is what cancelling one needs, and with the reason.
for(const [key] of removed){assert.equal(find(key).routing,null);assert.equal(find(key).version,1);assert.ok(find(key).last_error);}
const old=find(removed[0][0]);assert.equal((await execute('cancel_scheduled_task',{id:old.id,version:old.version})).content.deleted,true);
});
test('project memory never silently becomes workspace memory; expected input errors remain actionable',async()=>{
await assert.rejects(execute('remember',{title:'Fixture',content:'Remember the synthetic preference.',scope:'project'}),{code:'PROJECT_REQUIRED'});
const preference={title:'Fixture',content:'Remember the synthetic preference.',scope:'workspace'};
await assert.rejects(execute('remember',preference),{code:'APPROVAL_REQUIRED'});
await assert.rejects(execute('remember',{...preference,content:'password = hide-this-value'},{approved:true}),{code:'SENSITIVE_CONTENT'});
assert.deepEqual(await f.store.listMemories(),[]);
const saved=await execute('remember',preference,{approved:true});assert.equal(saved.content.project_id,null);
const invalid=await execute('inventory_command',{action:'create',reason:'Fixture',item:{sku:'bad sku',product_name:'Invalid'}});assert.equal(invalid.content.error.code,'INVALID_INPUT');assert.equal(invalid.side_effect,false);
});
