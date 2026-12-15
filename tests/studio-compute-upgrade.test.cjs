'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs/promises');
const {PGlite}=require('@electric-sql/pglite');
const {directory,bootstrap}=require('./helpers/studio-compute-migrations.cjs');
const review=require('../scripts/studio-schema-review.cjs');

async function fixture(t){
  const db=new PGlite();
  t.after(()=>db.close());
  const apply=async files=>{
    for(const file of files)await db.exec(await fs.readFile(path.join(directory,file),'utf8'));
  };
  const query=async(text,params)=>(await db.query(text,params)).rows;
  const metadata=async()=>(await query(await review.query()))[0].studio_metadata;
  await db.exec(bootstrap);
  const {before,release}=review.split();
  await apply(before);
  return {db,query,metadata,upgrade:()=>apply(release)};
}

test('an upgrade preserves every existing Studio table and settles an active reservation exactly once',async t=>{
  const {db,query,metadata,upgrade}=await fixture(t);
  const baseline=await metadata();
  assert.deepEqual(baseline.exposed,[]);
  const tables=Object.keys(baseline.objects).filter(k=>k.startsWith('table.studio_')).map(k=>k.slice(6));
  assert.equal(tables.length,13);
  const actor='9'.repeat(64),project=randomUUID(),file=randomUUID(),request=randomUUID();
  await db.exec("set role service_role");
  await query("insert into pure_admin.accounts(owner_hash,username,role,email) values ($1,'studio_preserve','ADMIN',null)",[actor]);
  await query("insert into pure_admin.studio_projects(owner_hash,id,name,instructions) values ($1,$2,'Baseline','Reread the brief.')",[actor,project]);
  await query("insert into pure_admin.studio_memories(owner_hash,project_id,title,content) values ($1,$2,'Locale','Use metric units.')",[actor,project]);
  await query("insert into pure_admin.studio_settings(owner_hash,value) values ($1,'{\"appearance\":\"light\"}')",[actor]);
  for(const kind of ['connection','oauth','device','schedule','mcp_grant','mcp_audit'])
    await query("insert into pure_admin.studio_records(owner_hash,namespace,key,value) values ($1,$2,'demo','{\"fixture\":true}')",[actor,kind]);
  const [{id:thread}]=await query("select public.pure_admin_studio_save_thread($1,null,null,'Saved','general','example','')->>'id' as id",[actor]);
  await query("insert into pure_admin.studio_files(id,owner_hash,request_id,project_id,thread_id,name,mime,size,kind,status,object_path) values ($1,$2,gen_random_uuid(),$3,$4,'units.txt','text/plain',4,'upload','ready','sample/units.txt')",[file,actor,project,thread]);
  await query("insert into pure_admin.studio_file_text(file_id,content) values ($1,'100m')",[file]);
  const route={mode:'fixed_paid',model_id:'test-only',provider:'venice',allow_paid:true,budget_usd:1};
  const [{id:run}]=await query("select public.pure_admin_studio_run_start($1,$2,1,$3,'work','Read the brief.','{}',$4,$5,1,'{}')#>>'{run,id}' as id",[actor,thread,request,route,project]);
  const [{lease}]=await query("select public.pure_admin_studio_run_claim($1,$2,gen_random_uuid()) as lease",[actor,run]);
  assert.equal(lease.claimed,true);
  const args=[actor,run,lease.lease_token,lease.lease_epoch];
  const start=async key=>(await query("select public.pure_admin_studio_step_begin($1,$2,$3,$4,$5,'model','test-only','{}','read_only',0.1) as step",[...args,key]))[0].step;
  const finish=async(key,cost)=>(await query("select public.pure_admin_studio_step_finish($1,$2,$3,$4,$5,'completed','{}',$6) as step",[...args,key,cost]))[0].step;
  assert.equal((await start('done')).execute,true);
  await finish('done',0.04);
  assert.equal((await start('open')).execute,true);
  await query("select public.pure_admin_studio_run_steer($1,$2,gen_random_uuid(),'Report in meters.')",[actor,run]);
  const snapshots=async()=>{
    const result={};
    for(const table of tables){
      assert.match(table,/^studio_[a-z_]+$/);
      const rows=await query('select to_jsonb(t) as data from pure_admin.'+table+' t order by to_jsonb(t)::text');
      assert.ok(rows.length,table);
      result[table]=rows;
    }
    return result;
  };
  const original=await snapshots();
  await db.exec('reset role');
  await upgrade();
  const updated=await metadata();
  assert.equal(updated.exposed.length,0);
  assert.equal(Object.keys(updated.objects).filter(k=>k.startsWith('table.')).length,34);
  await db.exec('set role service_role');
  assert.deepEqual(await snapshots(),original);
  const totals=async()=>(await query("select count(*)::int as records, sum(booked_usd)::float as booked, coalesce(sum(reserved_usd) filter(where booked_usd is null),0)::float as held from pure_admin.studio_usage where owner_hash=$1",[actor]))[0];
  assert.deepEqual(await totals(),{records:2,booked:0.04,held:0.1});
  const imported=await query("select basis from pure_admin.studio_usage order by basis");
  assert.deepEqual(imported,[{basis:'historical'},{basis:'reserved'}]);
  assert.equal((await start('open')).execute,false);
  await finish('open',0.08);
  await finish('open',0.08);
  assert.deepEqual(await totals(),{records:2,booked:0.12,held:0});
  const [{record}]=await query('select public.pure_admin_studio_run_get($1,$2) as record',[actor,run]);
  assert.equal(record.run.id,run);
  assert.equal(record.run.model_calls,2);
  assert.equal(record.run.spent_usd,0.12);
});

test('a schema comparison flags permission and definition changes and preserves quoted text',async t=>{
  const {db,metadata}=await fixture(t);
  const baseline=await metadata();
  assert.equal(review.compare(baseline,baseline).matches,true);
  const legacy=await fs.readFile(path.join(directory,'20261130044000_studio_receipt_wake_stop.sql'),'utf8');
  const body=legacy.slice(legacy.indexOf('create or replace function public.pure_admin_studio_run_cancel'));
  const name='routine.public.pure_admin_studio_run_cancel';
  await db.exec(body.replace('declare r','declare    r'));
  const same=review.compare(baseline,await metadata());
  assert.equal(same.matches,true);
  assert.deepEqual(same.formatting,[name]);
  await db.exec(body.replace('Request identifier','Request  identifier'));
  const different=review.compare(baseline,await metadata());
  assert.equal(different.matches,false);
  assert.deepEqual(different.changed,[name]);
  await db.exec(body);
  await db.exec('alter table pure_admin.studio_settings disable row level security; grant select(owner_hash) on pure_admin.studio_projects to anon; grant execute on function public.pure_admin_studio_run_cancel(text,uuid,uuid) to authenticated;');
  const access=review.compare(baseline,await metadata());
  assert.equal(access.matches,false);
  assert.deepEqual(access.exposed,[name,'table.studio_projects','table.studio_settings']);
  assert.equal(review.compare(baseline,{...baseline,postgres:baseline.postgres+1}).matches,false);
  assert.throws(()=>review.compare(baseline,{...baseline,objects:{'unexpected argument':'data'}}));
  assert.throws(()=>review.compare(baseline,{...baseline,exposed:['untrusted text']}));
  const spec=await review.inputs();
  const files=Object.keys(spec.release);
  assert.equal(files[0],'20261215001500_studio_resource_policy.sql');
  assert(files.every(f=>/^\d{14}_studio_[a-z0-9_]+\.sql$/.test(f)&&/^[0-9a-f]{64}$/.test(spec.release[f])));
  assert.deepEqual(files,files.slice().sort());
});
