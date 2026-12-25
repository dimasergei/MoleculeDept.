'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const {voice,voiceReceipt,chatReceipt,begin}=require('../lib/studio-compute/service-usage');
const {defaults}=require('../lib/studio-compute/policy');
const limits={...defaults,daily_usd:0.25,monthly_usd:1,lifetime_usd:2,job_usd:0.25};
const speech=patch=>({service:'voice',request:randomUUID(),group:randomUUID(),reserve:voice.maximum_usd,
  limit:0.8,model:voice.model,...patch});
// The earlier voice stays valid in the database, so a rollback of the site keeps working. Its size makes budgets easy to reach.
const earlier=patch=>speech({model:'gpt-realtime-2.1-mini',reserve:0.16,...patch});

test('the same budget applies to simultaneous Work and voice reservations, uncertain usage and expired sessions',async t=>{
  const {store,claim,actor,db,pg,other,rpc}=await database(t);
  await store.resourceSettings({limits,version:0});
  const a=await claim(),data=earlier();
  const first=await begin(db,actor,data);
  await assert.rejects(store.beginService(data),{code:'CONFLICT'});
  await assert.rejects(store.beginService(earlier({group:data.group,limit:0.81})),{code:'CONFLICT'});
  await assert.rejects(a.begin('held',0.1),{code:'BUDGET_EXCEEDED'});
  first.dispatch();
  await first.finish({amount:0.04,basis:'estimate'},true,1200);
  await a.begin('held',0.2);
  await assert.rejects(begin(db,actor,earlier()),{code:'BUDGET_EXCEEDED'});
  await a.finish('held',0.05,{usage:{cost:0.05}});
  const second=await begin(db,actor,earlier({group:data.group}));
  second.dispatch();
  await second.finish(null,false);
  const {totals}=await store.resourceSettings();
  assert.equal(totals.day_committed_usd,0.25);
  assert.equal(totals.provider_usd,0.05);
  assert.equal(totals.estimated_usd,0.04);
  assert.equal(totals.reserved_usd,0.16);
  assert.equal((await rpc('resource_settings',{},other)).totals.day_committed_usd,0);
  await pg.exec("update pure_admin.studio_usage set started_at=now()-interval '31 minutes' where service='voice'");
  await assert.rejects(store.beginService(earlier({group:data.group})),{code:'CONFLICT'});
});

test('cross-instance voice concurrency, session caps and idempotent service settlement are owner fenced',async t=>{
  const {store,team,rpc,pg,other}=await database(t);
  const data=earlier({limit:0.16}),another=earlier();
  const args={p_service:'voice',p_request_id:data.request,p_group_id:data.group,p_reserve_usd:data.reserve,
    p_authorized_usd:data.limit,p_model:data.model};
  await assert.rejects(rpc('service_begin',args,team),{code:'42501'});
  await assert.rejects(store.beginService({...data,model:'other'}),{code:'INVALID_REQUEST'});
  for(const patch of [{reserve:0.01},{model:voice.model},{model:voice.model,reserve:0.02}])await assert.rejects(store.beginService({...data,...patch}),{code:'INVALID_REQUEST'});
  await assert.rejects(store.beginService({...data,service:'chat',group:data.request}),{code:'CONFLICT'});
  const a=await store.beginService(data);
  await assert.rejects(store.beginService(earlier({group:data.group,limit:0.16})),{code:'BUDGET_EXCEEDED'});
  await store.beginService(another);
  await assert.rejects(store.beginService(earlier()),{code:'VOICE_BUSY'});
  const info={id:a.id,request:data.request,basis:'estimate',amount:0.05,counters:{input_tokens:10}};
  await assert.rejects(store.endService({...info,counters:{text:'private'}}),{code:'INVALID_REQUEST'});
  await assert.rejects(rpc('service_end',{p_id:a.id,p_request_id:data.request,p_basis:'estimate',
    p_amount_usd:0.01,p_counters:{}},other),{code:'P0002'});
  for(let i=0;i<2;i++)assert.equal((await store.endService(info)).accepted,true);
  await assert.rejects(store.endService({...info,amount:0.03}),{code:'CONFLICT'});
  await assert.rejects(store.beginService(earlier({group:data.group,limit:0.16})),{code:'BUDGET_EXCEEDED'});
  const rows=(await pg.query('select * from pure_admin.studio_usage')).rows;
  assert.equal(rows.length,2);
  assert.equal(JSON.stringify(rows).includes('private'),false);
  await pg.exec('reset role; set role authenticated');
  await assert.rejects(rpc('service_begin',args),{code:'42501'});
});

test('the database accepts the Venice voice at its own price',async t=>{
  const {store}=await database(t);
  assert.equal((await store.beginService(speech({limit:0.01}))).basis,'reserved');
});

test('voice pricing follows the published rate per character and never exceeds the reservation',()=>{
  assert.deepEqual(voiceReceipt('a'.repeat(700)),{amount:0.00245,basis:'estimate'});
  assert.equal(voiceReceipt('a').amount,0.000004);
  assert.ok(voiceReceipt('😀'.repeat(voice.characters)).amount<=voice.maximum_usd);
  assert.equal(chatReceipt({cost:0.002}).basis,'provider');
});

test('Token-derived Work usage from an earlier OpenAI run stays in estimates when the provider gives no dollar receipt',async t=>{
  const {store,claim}=await database(t);
  const a=await claim();
  await store.beginStep({...a.lease,stepKey:'tokenpriced',name:'openai/gpt-example',kind:'model',request:{},reserveUsd:0.25});
  await a.finish('tokenpriced',0.04,{usage:{cost:0.04,prompt_tokens:12}});
  const {totals}=await store.resourceSettings();
  assert.equal(totals.provider_usd,0);
  assert.equal(totals.estimated_usd,0.04);
});
