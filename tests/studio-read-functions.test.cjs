'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');

test('Studio read functions work in the transaction PostgREST gives them',async t=>{
  const f=await database(t);
  // studio_assert_admin locks the account row, which a read-only transaction refuses.
  const blocked=(await f.pg.query("select proname from pg_proc where pronamespace='public'::regnamespace and provolatile<>'v' and prosrc ~ 'studio_assert_admin|studio_knowledge_enabled' order by 1")).rows;
  assert.deepEqual(blocked,[]);
  assert.deepEqual(await f.store.researchList(true),[]);
  for(const read of ['researchList','routeHealth','capabilities','knowledgeLibrary','modelRegistry','workflowCatalog'])await assert.doesNotReject(f.store[read](),read);
  // The change must not open these functions to browser roles.
  const open=(await f.pg.query("select proname from pg_proc where pronamespace='public'::regnamespace and proname like 'pure_admin_studio_%' and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute'))")).rows;
  assert.deepEqual(open,[]);
});

test('Studio keeps up to 1000 conversations, for new chats and for scheduled tasks',async t=>{
  const f=await database(t);
  const fill=n=>f.pg.query("insert into pure_admin.studio_threads(owner_hash,title,focus,model,context) select $1,'Synthetic '||i,'general','','' from generate_series(1,$2::int) i",[f.owner,n]);
  const create=()=>f.rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'New chat',p_focus:'general',p_model:'',p_context:''});
  const schedule=()=>f.rpc('schedule_thread',{p_thread_id:randomUUID(),p_title:'Scheduled'});
  await fill(100);
  assert.equal((await create()).title,'New chat');
  assert.equal((await schedule()).title,'Scheduled');
  await fill(898);
  await assert.rejects(create(),{code:'54000'});
  await assert.rejects(schedule(),{code:'54000'});
  assert.equal((await f.rpc('list_threads')).length,1000);
});
