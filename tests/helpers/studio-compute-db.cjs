'use strict';
const { PGlite } = require('@electric-sql/pglite');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { ownerHash } = require('../../lib/admin-auth');
const { createStudioStore } = require('../../lib/studio-store');

const env = { SITE_URL:'https://studio.example', ADMIN_AUTH_EMAIL:'compute@example.test',
  ADMIN_AUTH_SIGNING_SECRET:'studio-compute-test-only-'.repeat(3), ADMIN_ORDERS_PASSWORD:'compute-test-owner-'.repeat(3) };
const actor = { method:'session',role:'ADMIN',actor_role:'ADMIN',owner_hash:ownerHash(env),impersonating:null };
const owner = actor.owner_hash;
const other = createHash('sha256').update('other').digest('hex');
const team = createHash('sha256').update('team').digest('hex');

async function database(t) {
  const pg = new PGlite();
  t.after(()=>pg.close());
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant execute on functions to anon,authenticated;');
  const dir = path.join(__dirname,'../../supabase/migrations');
  const names = readdirSync(dir).sort();
  const base = ['pure_passwordless_admin_sessions','pure_admin_password_setup','pure_admin_team_accounts','pure_admin_team_management','pure_admin_studio',
    'pure_studio_workbench','pure_studio_worker_dispatcher','pure_studio_run_queue_fairness','pure_studio_venice_provider','pure_studio_optional_budget',
    'studio_reply_branches','studio_conversation_organize','studio_no_model_call_cap','studio_remove_computer_job_record_cap',
    'studio_remove_cumulative_transcript_event_caps','studio_steering','studio_pending_device_jobs','studio_receipt_wake_stop','studio_steering_wake',
    'studio_http_conflict_codes','studio_steering_tool_boundaries','studio_unassign_project','studio_admin_mcp'];
  for(const file of names.filter(n=>base.includes(n.slice(15,-4)) || /^20261215\d{6}_studio_.*\.sql$/.test(n))) {
    try { await pg.exec(readFileSync(path.join(dir,file),'utf8')); }
    catch (e) { throw new Error(file+' at '+e.position+' '+e.message+' '+(e.detail||'')); }
  }
  await pg.query("insert into pure_admin.accounts(owner_hash,username,role,email) values ($1,'studio_compute','ADMIN',null),($2,'studio_second','ADMIN',null),($3,'studio_team','TEAM','team@example.test')",[owner,other,team]);
  await pg.exec('set role service_role');
  async function sql(name,args) {
    const entries=Object.entries(args);
    if (![name,...Object.keys(args)].every(k=>/^[a-z0-9_]+$/.test(k))) throw Error('Unexpected RPC');
    const text=entries.map(([k],i)=>k+' => $'+(i+1)).join(',');
    const values=entries.map(([k,v])=>['p_attachment_ids','p_connection_ids'].includes(k)?'{'+v.join(',')+'}':v!==null&&typeof v==='object'?JSON.stringify(v):v);
    const result = await pg.query('select * from public.'+name+'('+text+')',values);
    return name.startsWith('pure_admin_studio_')?result.rows[0]?.[name]:result.rows;
  }
  const db={async rpc(name,args){try{return {data:await sql(name,args)};}catch(error){return {error};}}};
  const rpc = (name,args={},as=owner)=>sql('pure_admin_studio_'+name,{p_actor_owner_hash:as,...args});
  const store = createStudioStore({db,ownerHash:owner});
  async function run({routing={mode:'fixed_paid',model_id:'test-paid',provider:'venice',allow_paid:true,budget_usd:10},text='Make a file.',...changes}={}) {
    const th=await rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'Compute',p_focus:'general',p_model:'fixture',p_context:''});
    const start=await store.startRun({threadId:th.id,requestId:randomUUID(),expectedThreadVersion:th.version,text,routing,...changes});
    return start.run;
  }
  async function claim(options) {
    const r=await run(options);
    const c=await store.claimRun({runId:r.id,workerId:randomUUID()});
    const lease={runId:r.id,leaseToken:c.lease_token,leaseEpoch:c.lease_epoch};
    const begin=(key,usd=0,opts={})=>store.beginStep({...lease,stepKey:key,name:'test-paid',kind:'model',request:{},reserveUsd:usd,...opts});
    const finish=(key,usd,result={})=>store.finishStep({...lease,stepKey:key,state:'completed',actualUsd:usd,result});
    return {lease,begin,finish,run:r};
  }
  return {pg,db,store,sql,rpc,run,claim,owner,other,team,actor,env:{...env}};
}
module.exports={database,owner,other,team,actor,env};
