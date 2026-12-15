'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {database} = require('./helpers/studio-compute-db.cjs');
const {ownerSession} = require('./helpers/studio-worker.cjs');
const {save} = require('../lib/studio-local-history');

test('saved on-device replies report device time once, without saving model aliases, prompts or sources to usage', async t=>{
  const f = await database(t);
  const model = 'privatealias:tiny';
  const thread = await f.rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'Device',p_focus:'general',
    p_model:'local/'+model,p_context:''});
  const data = {thread_id:thread.id,request_id:randomUUID(),version:thread.version,model,user:'Private examples',
    assistant:'Sensitive answer',elapsed_ms:2345,sources:[{url:'https://example.test/secret',title:'Source'}]};
  assert.equal((await save(data,f)).replayed,false);
  assert.equal((await save(data,f)).replayed,true);
  const history=await f.store.usageHistory({scope:'device'});
  assert.equal(history.rows.length,1);
  const [row]=history.rows;
  assert.equal(row.counters.runtime_ms,2345);
  assert.equal(row.service,'device');
  assert.equal(row.booked_usd,0);
  assert.equal(row.basis,'free');
  assert.equal(row.review,false);
  assert.doesNotMatch(JSON.stringify(history),/privatealias|Sensitive|examples|secret|thread_id|request_id|owner_hash/);
  assert.deepEqual(await f.store.usageHistory({scope:'charged'}),{rows:[],next:null});
  assert.deepEqual(await f.store.usageHistory({scope:'model'}),{rows:[],next:null});
});

test('dedicated image receipts, aliases and numeric token counters cannot be promoted by arbitrary tool output',async t=>{
  const {store,claim}=await database(t);
  const job=await claim();
  const charge={cost_usd:0.01,receipt:{provider:'venice',cost_source:'provider'},content:'Internal only'};
  for (const [key,name,receipt] of [
    ['real','generate_image_paid',charge],
    ['fake','unknown_plugin',{...charge,billing_source:'provider'}],
    ['mismatch','generate_image_paid',{...charge,cost_usd:50}],
    ['quoted','generate_image_paid',{...charge,receipt:{provider:'venice',cost_source:'published_quote'}}],
    ['compute','compute_run_paid',{billing_source:'provider',receipt:{metrics:{input_bytes:153,gpu_ms:14576,
      text:'Private tool output',download_bytes:-1,runtime_ms:'fake'}}}]
  ]){
    await job.begin(key,0.05,{kind:'tool',name,request:{args:{private:'no'},compute:{profile:'renderer',operation:'text-to-video'}}});
    await job.finish(key,0.01,receipt);
  }
  await job.begin('final',0.05);
  await job.finish('final',0.01,{usage:{prompt_tokens:240,completion_tokens:8,cost:0.01},assistant:{content:'secret'}});
  const history=await store.usageHistory({scope:'charged'});
  assert.equal(history.rows.length,6);
  assert.equal(history.rows.filter(row=>row.basis==='provider').length,3);
  assert.equal(history.rows.filter(row=>row.basis==='estimate').length,3);
  assert.deepEqual((await store.usageHistory({scope:'model'})).rows[0].counters,{input_tokens:240,output_tokens:8});
  assert.deepEqual((await store.usageHistory({scope:'compute'})).rows[0].counters,{input_bytes:153,gpu_ms:14576});
  const [render]=(await store.usageHistory({scope:'compute'})).rows;
  assert.equal(render.operation,'text-to-video');
  assert.equal(render.profile,'renderer');
  assert.equal(history.rows.filter(row=>row.operation).length,1);
  assert.equal((await store.resourceSettings()).totals.provider_usd,0.03);
  assert.doesNotMatch(JSON.stringify(history),/Private|Internal|secret|args|runtime_ms|download_bytes/);
});

test('keyset pagination with equal timestamps, session access, separate holds and no cross-owner cursor',async t=>{
  const f=await database(t), job=await f.claim();
  for(let i=0;i<21;i++){
    await job.begin('entry-'+i,0.01);
    if(i!==20)await job.finish('entry-'+i,0.01);
  }
  await f.pg.exec("update pure_admin.studio_usage set started_at='2026-01-01T00:00:00Z'");
  const owner=await ownerSession(f), get=query=>owner(undefined,new URLSearchParams('studio=compute_usage&'+query),'GET');
  const first=await get('scope=all');
  assert.equal(first.code,200);
  assert.equal(first.data.rows.length,20);
  assert.equal(first.data.next,first.data.rows.at(-1).id);
  const second=await get('before='+first.data.next);
  assert.equal(second.code,200);
  assert.equal(second.data.rows.length,1);
  assert.equal(second.data.next,null);
  assert.equal(new Set([...first.data.rows,...second.data.rows].map(r=>r.id)).size,21);
  const [hold]=(await get('scope=held')).data.rows;
  assert.equal(hold.booked_usd,null);
  assert.equal(hold.review,false);
  await f.store.finishStep({...job.lease,stepKey:'entry-20',state:'unknown',result:{}});
  const [open]=(await get('scope=held')).data.rows;
  assert.equal(open.review,true);
  assert.equal(open.basis,'unresolved');
  assert.equal(open.id,hold.id);
  for(const bad of ['scope=other','scope=all&scope=held','before=abc','before=','scope=private'])
    assert.equal((await get(bad)).code,400,bad);
  assert.equal((await owner({},'compute_usage','POST')).code,405);
  await assert.rejects(f.rpc('usage_history',{p_before:first.data.next},f.other),{code:'P0002'});
  await assert.rejects(f.rpc('usage_history',{},f.team),{code:'42501'});
  assert.deepEqual(await f.rpc('usage_history',{},f.other),{next:null,rows:[]});
  await f.pg.exec('reset role; set role anon');
  await assert.rejects(f.store.usageHistory(),{code:'ACCESS_DENIED'});
});
