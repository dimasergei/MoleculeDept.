'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {container,setup}=require('./helpers/studio-data-flow.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {project}=require('../lib/studio-research/table');
const {dataset}=require('../lib/studio-research/extract');
const fields=['Region','Qty'];
const original=Buffer.from('Region,Qty,Ignored\nNorth,2,first\nEast,4,second\nNorth,9,third\n');
async function observation(f,call,source=original) {
  const file=await f.attachment('orders.csv','text/csv',source);
  const approved=await call({id:randomUUID(),spec:{type:'file-csv',name:'Order counts',category:'business',fields,file_id:file.id},
    rights_confirmed:true,confirm:true},'research_register');
  assert.equal(approved.code,200,JSON.stringify(approved.data));
  const {id,version}=approved.data;
  const run=await call({id,version,confirm:true,request_id:randomUUID()},'research_refresh');
  assert.equal(run.code,200,JSON.stringify(run.data));
  const {snapshot_id}=run.data;
  const entry=await call({id:snapshot_id},'research_snapshot');
  assert.equal(entry.code,200,JSON.stringify(entry.data));
  return {id:snapshot_id,project_id:null,source_sha256:entry.data.evidence.pages[0].source_sha256,confirm:true};
}
test('an approved Research projection becomes an immutable local Work input without account calls',async t=>{
  const f=await fixture(t,setup(false,'tabular'),{engines:{container}});
  const call=await ownerSession(f);
  const args=await observation(f,call);
  const go=(body=args)=>call(body,'research_table');
  assert.equal((await call(args,'research_table','POST',true)).code,403);
  assert.equal((await call(undefined,'research_table','GET')).code,405);
  assert.equal((await go({...args,confirm:false})).code,403);
  assert.equal((await go({...args,source_sha256:'0'.repeat(64)})).code,409);
  assert.equal((await go({...args,project_id:randomUUID()})).code,409);
  assert.equal((await go({...args,values:[['made up']]})).code,400);
  assert.equal((await go({...args,id:randomUUID()})).code,404);
  assert.equal(f.storage.objects.size,1);
  const result=await go();
  assert.equal(result.code,200,JSON.stringify(result.data));
  const {file,rows,source_sha256,sha256,snapshot_id}=result.data;
  assert.equal(file.status,'ready');
  assert.equal(rows,3);
  assert.equal(snapshot_id,args.id);
  assert.equal(source_sha256,args.source_sha256);
  assert.equal(file.mime,'application/json');
  assert.equal(file.object_path,undefined);
  assert.equal(file.text,undefined);
  assert.deepEqual((await go()).data,result.data);
  assert.equal(f.storage.objects.size,2);
  const [path,copy]=[...f.storage.objects].at(-1);
  assert.equal(sha256,hash(copy));
  assert.deepEqual(JSON.parse(copy),{columns:fields,rows:[['North','2'],['East','4'],['North','9']]});
  assert.doesNotMatch(copy.toString(),/Ignored|first|second|third/);
  assert.equal((await f.store.computeOverview()).jobs.length,0);
  const job=await f.start('Group by Region and sum Qty as CSV',{auto:'local',file});
  assert.equal(job.pending.route.input.sha256,sha256);
  const answer=await job.execute();
  assert.equal(answer.run.status,'completed',JSON.stringify(answer.result));
  assert.equal(answer.run.model_calls,0);
  assert.equal(answer.run.spent_usd,0);
  assert.equal([...f.storage.objects.values()].at(-1).toString(),'Region,sum_Qty\r\nNorth,11\r\nEast,4\r\n');
  f.storage.objects.set(path,Buffer.alloc(copy.length));
  assert.equal((await go()).code,409);
  const dup=await observation(f,call,Buffer.from('Region,Qty\nWest,3\nWest,3\n'));
  assert.equal((await go(dup)).data.code,'INCOMPLETE_TABLE');
});
test('samples, duplicate rows, malformed fields and unrelated evidence never become full tables',()=>{
  const rows=dataset(original.toString(),'csv',fields);
  const page={source_sha256:hash(original),kind:'file-csv',dataset:rows};
  const copy=(value,rest={})=>project({evidence:{truncated:false,pages:[{...page,dataset:value}],...rest}});
  assert.equal(copy(rows).rows,3);
  assert.throws(()=>copy(rows,{truncated:true}));
  assert.throws(()=>copy(rows,{pages:[page,page]}));
  assert.throws(()=>copy(rows,{pages:[{...page,kind:'document'}]}));
  for(const more of [{rows:4},{unique_rows:2},{truncated:true},{fields:['constructor']},{fields:['Region','Region']},
    {values:[rows.values[0],rows.values[1],rows.values[0]]},{fields:['Region','secret_token']},
    {values:[rows.values[0],rows.values[1],{Region:'bad@example.org',Qty:1}]}])assert.throws(()=>copy({...rows,...more}));
});
