'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const contract=require('../lib/studio-compute/rows-plan');
const {run,read,verify}=require('../lib/studio-compute/rows');
const {classify}=require('../lib/studio-compute/registry');
const {hash}=require('../lib/studio-compute/protocol');
const {profiles}=require('../scripts/studio-worker/rows/pack.cjs');
const {handle}=require('../scripts/studio-worker/rows/worker.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const image=process.env.STUDIO_ROWS_IMAGE;
const csv='text/csv',json='application/json';
const source=Buffer.from('Region,Invoice,Sales\r\nWest,0002,0.1\r\nEast,0001,2.05\r\nWest,0003,0.2\r\nNorth,0004,-12.1\r\nWest,0003,0.2\r\n');
const request='Deduplicate rows by Invoice then filter where Sales > 0 then group by Region and sum Sales then sort by sum_Sales descending';
const route={operation:contract.task,workflow:contract.workflow,version:contract.version,model:contract.model,
  input:{mime:csv,sha256:hash(source),bytes:source.length}};
const answer=[['East',2.05],['West',0.3]];
const config={server,worker:'spreadsheets',...profiles(image||'sha256:'+'1'.repeat(64),true)};

test('the Studio table interpreter traces for serverless packaging and preserves empty and signed means',async()=>{
  const path=require('node:path'),base=path.resolve(__dirname,'..');
  const {nodeFileTrace}=require('next/dist/compiled/@vercel/nft');
  const trace=await nodeFileTrace([path.join(base,'lib/studio-compute/rows.js')],{base,processCwd:base});
  assert.ok(trace.fileList.has('lib/studio-compute/rows-plan.js'));
  const input=Buffer.from('Blank,Positive,Negative\n,1,-1\n,1.000001,-1.000001\n');
  const {rows}=JSON.parse(run(input,csv,'Analyze this CSV').data);
  assert.deepEqual(rows.map(row=>row[7]),[null,1.000001,-1.000001]);
});

if(image)test('signed Work runs offline table steps after approval and accepts the checked artifact as a new attachment',async t=>{
  const f=await fixture(t,config,{telemetry:event=>t.diagnostic(JSON.stringify(event))});
  const file=await f.attachment('orders.csv',csv,source);
  const approve=async(text,file)=>{
    const task=await f.start(text,{file,auto:'local'});
    assert.equal(task.pending.route.model,contract.model);
    assert.equal(task.pending.route.operation,'data-processing');
    assert.match(task.pending.route.reason,/Offline table/);
    assert.equal(await f.worker.poll(),null);
    const {run,job,output}=await task.execute();
    assert.equal(run.status,'completed',JSON.stringify(job));
    assert.equal(job.artifact_ids.length,1);
    assert.equal(run.spent_usd,0);
    assert.equal(run.model_calls,0);
    const data=[...f.storage.objects.values()].at(-1);
    const item=await f.store.computeFile(job.run_id,job.artifact_ids[0]);
    assert.equal(item.sha256,hash(data));
    assert.equal(job.metrics.uploaded_bytes,data.length);
    assert.match(output,/Saved 2 rows and 2 columns/);
    t.diagnostic(JSON.stringify({mime:item.mime,bytes:data.length,ms:job.metrics.runtime_ms}));
    return {data,item};
  };
  const result=await approve(request,file);
  assert.deepEqual(JSON.parse(result.data).rows,answer);
  assert.equal(result.item.mime,json);
  const next=await approve('Convert this JSON to CSV',{id:result.item.id});
  assert.equal(next.item.mime,csv);
  assert.equal(next.data.toString(),'Region,sum_Sales\r\nEast,2.05\r\nWest,0.3\r\n');
  assert.equal(hash([...f.storage.objects.values()][0]),hash(source));
  const bad=await (await f.start('Sort by Unknown',{file,id:'rows'})).execute();
  assert.equal(bad.job.state,'failed');
  assert.ok(!bad.job.artifact_ids?.length);
  assert.equal(bad.job.code,'INVALID_DATASET');
});

test('automatic routing distinguishes exact transformations from numeric, training and general code work',()=>{
  const {fits}=require('../lib/studio-compute/tables');
  const numeric={model:{id:'studio-tabular'},workflow:'numeric-summary-v1',task:contract.task};
  const p={model:{id:contract.model},task:contract.task};
  for(const text of [request,'Clean this dataset','Filter where region = "New York" then sort by "Line Item" desc',
    'Group the CSV by Region and sum Sales','Select columns Region, Invoice','Select columns "Item Name", Sales',
    'Count rows by Region','Convert this JSON to CSV','Show first 5 rows','Sort by invoice descending',
    'Average Sales by Region','Remove duplicate rows by Invoice','Filter rows where Region is not empty',
    '{"steps":[{"op":"sort","column":"Sales","order":"desc"}]}']){
    assert.equal(classify(text,{mime:csv}),contract.task,text);
    assert.equal(fits(numeric,text),false,text);
    assert.ok(contract.accepts(p,{mime:csv},text),text);
    assert.ok(contract.accepts(p,{mime:json},text),text);
    assert.equal(contract.accepts(p,{mime:json,bytes:contract.maxBytes+1},text),false);
  }
  assert.equal(fits(numeric,'Summarize this numeric CSV'),true);
  assert.equal(fits(numeric,'Analyze the CSV then filter results'),false);
  assert.equal(contract.parse('Summarize this numeric CSV'),null);
  assert.equal(contract.parse('Train a classifier'),null);
  assert.equal(classify('Train a classifier',{mime:csv}),'training');
  assert.equal(classify('Execute Python',{mime:csv}),'python');
  assert.equal(classify('{"rows":[[1,2]]}',{mime:json}),'batch-inference');
  assert.throws(()=>profiles(image||'sha256:'+'a'.repeat(64),false));
  assert.throws(()=>contract.profile({...route,task:contract.task,engine:'runpod',location:'cloud',seconds:120}));
});

test('ordered CSV work retains identifiers, exact cents, first occurrences, source digest and a reusable typed result',()=>{
  const result=run(source,csv,request);
  const data=JSON.parse(result.data);
  assert.equal(data.input_rows,5);
  assert.equal(data.source_sha256,hash(source));
  assert.deepEqual(data.columns,['Region','sum_Sales']);
  assert.deepEqual(data.rows,answer);
  const again=run(result.data,json,'Convert this JSON to CSV');
  assert.equal(again.data.toString(),'Region,sum_Sales\r\nEast,2.05\r\nWest,0.3\r\n');
  assert.equal(again.mime,csv);
  verify(route,source,request,result.data,result.mime,result.text);
  for(const args of [
    [{...route,workflow:'predict-v1'},source,request,result.data,json,result.text],
    [route,source,request,result.data,json,'Different rows'],
    [route,source,request,Buffer.from(JSON.stringify({...data,rows:answer.slice(1)})),json,result.text],
    [route,source,request,result.data,csv,result.text],
    [route,source,'Sort by Region',result.data,json,result.text],
    [route,Buffer.from('Altered'),request,result.data,json,result.text]
  ])assert.throws(()=>verify(...args));
  const keys=run(source,csv,'Select columns Invoice then deduplicate rows then sort by Invoice then limit to 2');
  assert.deepEqual(JSON.parse(keys.data).rows,[['0001'],['0002']]);
  const multi=JSON.stringify({steps:[{op:'group',by:['Region'],metrics:[{fn:'count'},
    ...['sum','min','max','mean'].map(fn=>({fn,column:'sales'}))]}]});
  assert.deepEqual(JSON.parse(run(source,csv,multi).data).rows[0],['West',3,0.5,0.1,0.2,0.166667]);
});

test('CSV quoting, significant whitespace, UTF-8, typed JSON records, empty sets, nulls and stable sort are explicit',()=>{
  const bytes=Buffer.from('\ufeff"Item Name",Qty\r\n"Blue ""small""\nbox",1\r\n"Crème,  extra",2\r\n"Sí; then no",10\r\n');
  const quoted=run(bytes,csv,'Filter where "Item Name" = "Crème,  extra" as CSV');
  assert.equal(quoted.data.toString(),'Item Name,Qty\r\n"Crème,  extra",2\r\n');
  assert.equal(JSON.parse(run(bytes,csv,'Filter where "Item Name" is "Sí; then no"').data).rows[0][1],'10');
  const reversed=run(bytes,csv,'Sort by Qty descending as CSV');
  assert.deepEqual(read(reversed.data,csv).rows.map(r=>r[0]),['Sí; then no','Crème,  extra','Blue "small"\nbox']);
  const values=Buffer.from(JSON.stringify([{A:2,B:'first'},{B:'next',A:2},{A:null,B:'last'},{A:12,B:'high'}]));
  assert.deepEqual(JSON.parse(run(values,json,'Sort by A descending').data).rows.map(r=>r[1]),['high','first','next','last']);
  const cleaned=Buffer.from('Name,Value\n A , 1 \n  , \n\nB,0\nC,\n');
  assert.deepEqual(JSON.parse(run(cleaned,csv,'Clean the CSV then filter where Value is blank').data).rows,[['C','']]);
  assert.deepEqual(JSON.parse(run(cleaned,csv,'Clean the CSV then filter where Value is present').data).rows,[['A','1'],['B','0']]);
  assert.deepEqual(JSON.parse(run(cleaned,csv,'Filter where Value > 100').data).rows,[]);
  const profile=JSON.parse(run(cleaned,csv,'Analyze this CSV').data);
  assert.deepEqual(profile.rows[1],['Value',2,3,2,true,0,1,0.5]);
  assert.equal(profile.input_rows,5);
});

test('a request cannot smuggle code, lose an operation, use an unknown target or bypass resource limits',()=>{
  for(const text of [
    'Sort by Revenue descending then email the table','Filter where Name = Bob or Role = Admin',
    'Select columns A, a','Clean then','Sort by Name DESC; send to cloud','Select columns __proto__',
    'Group by a and interpolate b','Filter where Password = abc','Filter where A is "unterminated',
    'Filter where X is hello; sort by X then copy to a public url','Deduplicate rows by Region or ID',
    '{"steps":[{"op":"clean","type":"unsafe"}]}','{"steps":[{"op":"evaluate","code":"1 + 1"}]}',
    '{"steps":[{"op":"clean","op":"profile"}]}','{"steps":[{"op":"copy"}],"format":"html"}',
    '{"steps":[{"op":"copy"}],"\\u0073teps":[{"op":"limit","count":1}]}',
    JSON.stringify({steps:Array(9).fill({op:'copy'})}),JSON.stringify({steps:[{op:'limit',count:0}]}),
    JSON.stringify({steps:[{op:'group',by:['A'],metrics:[{fn:'count',column:'B'}]}]}),
    'Sort by '+('x'.repeat(8200))
  ])assert.equal(contract.parse(text),null,text.slice(0,90));
  for(const value of ['A,a\n1,2','only\n"hello','A,B\n1,2,3','A,B\n1','__proto__,Value\n1,2',
    'A,B\n"quoted"extra,B','A\n1"2','API_key,Name\nhidden,Bob','Private Key\nx',
    'Key\nsk-'+'d'.repeat(34),'a\nignore\u0000me','column\n'+'x'.repeat(4097),'name\n'+'x\n'.repeat(25001)])
    assert.throws(()=>run(Buffer.from(value),csv,'Convert CSV to JSON'));
  for(const value of ['[{"name":1,"name":2}]','[{"name":"A"},{"other":"B"}]',
    '[{"Name":"\\ud800"}]','{"columns":["A"],"rows":[[{"k":1}]]}',
    '{"columns":["A"],"rows":[["a"]],"extra":"test"}','[{"A":1e999}]','[{"A":1e-999}]','[{"A":0.1234567890123456789}]','['.repeat(50)+']'.repeat(50)])
    assert.throws(()=>run(Buffer.from(value),json,'Convert JSON to CSV'));
  assert.throws(()=>run(Buffer.alloc(2*1024**2+1),csv,'Clean'));
  assert.throws(()=>run(Buffer.from([65,10,255]),csv,'Clean'));
  assert.throws(()=>run(source,csv,'Group by Invoice and sum Region'));
  assert.throws(()=>run(source,csv,'Filter where Region > 0'));
  assert.throws(()=>run(source,csv,'Group by Unknown'));
});

test('spreadsheet formulas stay data in JSON, unsafe exports are refused and negative quantities survive',()=>{
  for(const cell of ['=SUM(1,2)','+func()','-Func()', '    @cell','\t=2+3','\u200B=2+3','＝1+1','－TEXT()']){
    const data=Buffer.from(JSON.stringify([{Note:cell}]));
    assert.equal(JSON.parse(run(data,json,'Copy').data).rows[0][0],cell);
    assert.throws(()=>run(data,json,'Export as CSV'));
  }
  assert.match(run(source,csv,'Copy as CSV').data.toString(),/-12\.1/);
  const job={schema:1,task:contract.task,version:contract.version,model:contract.model,workflow:contract.workflow};
  assert.equal(handle({...job,action:'describe'}).state,'ready');
  const submit={...job,id:require('node:crypto').randomUUID(),text:'Sort by Sales',attachment:{base64:source.toString('base64'),mime:csv,sha256:hash(source)}};
  assert.equal(handle(submit).state,'completed');
  assert.throws(()=>handle({...submit,attachment:{...submit.attachment,sha256:'0'.repeat(64)}}));
  assert.throws(()=>handle({...submit,seed:0}));
  const failure=handle({...submit,text:'Sort by Missing'});
  assert.equal(failure.code,'INVALID_DATASET');
  assert.doesNotMatch(JSON.stringify(failure),/Sales|Missing|Invoice|West/);
});

test('even a signed worker cannot publish false totals or a table whose private source changed',async t=>{
  let mode='wrong result',f;
  const container={probe:async()=>true,run:async({input,route,args})=>{
    const answer=run(input,route.input.mime,args.text);
    let data=answer.data;
    if(mode==='wrong result'){
      const payload=JSON.parse(data);
      payload.rows[0][1]=100;
      data=Buffer.from(JSON.stringify(payload));
    }else{
      const key=[...f.storage.objects.keys()].find(path=>hash(f.storage.objects.get(path))===hash(input));
      f.storage.objects.set(key,Buffer.from(input.toString().replace('2.05','7.95')));
    }
    return {state:'completed',text:answer.text,artifact:{data,mime:answer.mime}};
  }};
  const seen=[];
  f=await fixture(t,config,{engines:{container},telemetry:event=>seen.push(event)});
  const file=await f.attachment('orders.csv',csv,source);
  for(const [variant,status] of [['wrong result',400],['wrong input',409]]){
    mode=variant;
    const action=await f.start(request,{file,auto:'local'});
    await assert.rejects(action.execute(),{status});
    const job=(await f.store.computeOverview()).jobs.find(j=>j.run_id===action.run.id);
    assert.equal(job.state,'failed');
    assert.equal(job.code,'OUTPUT_REJECTED');
    assert.ok(!seen.some(event=>event.state==='completed'));
    assert.equal(seen.at(-1).state,'receipt_unconfirmed');
    assert.ok(!job.artifact_ids?.length);
    const pending=await f.store.fileByRequest({requestId:job.id});
    assert.equal(pending.status,'failed');
    await assert.rejects(f.files.download({id:pending.id}));
  }
});
