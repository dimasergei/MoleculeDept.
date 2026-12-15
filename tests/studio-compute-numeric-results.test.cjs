'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/studio-worker.cjs');
const {setup,container,model,version}=require('./helpers/studio-data-flow.cjs');
const {partition}=require('../lib/studio-compute/holdout');
const {verify}=require('../lib/studio-compute/numeric-results');
const {hash}=require('../lib/studio-compute/protocol');
const tables=require('../lib/studio-compute/tables');
const csv='text/csv',json='application/json';
const buffer=o=>Buffer.from(JSON.stringify(o));
const source=Buffer.from('Size,Price\r\n'+Array.from({length:49},(_,i)=>(i+1)+','+(2*i+5)+'\r\n').join(''));
function job(workflow,data,mime=csv){
  return {operation:tables.workflows[workflow],model,version,workflow,requires_training_rights:workflow==='ridge-v1',
    input:{mime,bytes:data.length,sha256:hash(data)}};
}
async function fit(){
  const route=job('ridge-v1',source);
  const result=await container.run({route,input:source});
  return JSON.parse(result.artifact.data);
}

test('Studio reproduces the pinned Python held-out row identities, including stratified and large datasets',()=>{
  // Truncated SHA-256 of compact JSON [train,test] computed with Python
  // random.Random(4201), using alternating class labels for the binary case.
  for(const [n,linear,binary] of [[10,'2b9bc22dc36c9a9376df','01895f748c863367d822'],
    [20,'e643669f8e1818b0a744','946a2965d0eba6657493'],
    [49,'a9139dc80bcde0bb48ea','99c1298b4bf5b1e2d19d'],
    [8192,'00860cd3904bd9c8c497','fa78ec8c27ad7511d9d9'],
    [100000,'27b34dc5a395884b4f3d','7b8b02aa7dac23cc085b']]){
    const rows=Array.from({length:n},(_,i)=>[i%2]);
    for(const c of [false,true])assert.equal(hash(buffer(partition(rows,c))).slice(0,20),c?binary:linear);
  }
});

test('fitted results, probabilities, values and population summaries must match the exact input',async()=>{
  const target=job('ridge-v1',source);
  const result=await fit();
  verify(target,source,'',buffer(result),json);
  for(const patch of [{target:'unrelated'},{features:['other']},{scale:[1]},{center:[0]},
      {evaluation:{...result.evaluation,rmse:1}},{bias:2},{coefficients:[1]}])
    assert.throws(()=>verify(target,source,'',buffer({...result,...patch}),json));
  const flat=Buffer.from('Size,Price\r\n'+'14000000.03,3\r\n'.repeat(49));
  const stationary={...result,source_sha256:hash(flat),scale:[1],bias:3,coefficients:[0],center:[14000000.03]};
  verify(job('ridge-v1',flat),flat,'',buffer(stationary),json);
  const record={schema:1,version,devices:0,features:['Size']};
  const rows='{"rows":[[2],[18]]}';
  for(const binary of [true,false]){
    const model=binary?{...result,workflow:'logistic-v1',center:[0],scale:[1],bias:0,coefficients:[1],
      evaluation:{training_rows:40,test_rows:9,accuracy:.9,log_loss:.1}}:result;
    const data=buffer(model),route=job('predict-v1',data,json);
    const predictions=binary?[2,18].map(x=>1/(1+Math.exp(-x))):[7,39];
    const output={...record,kind:'predictions',unit:binary?'probability':'value',rows:2,
      source_sha256:hash(data),workflow:route.workflow,predictions};
    verify(route,data,rows,buffer(output),json);
    for(const patch of [{predictions:[0,0]},{predictions:[...predictions].reverse()},{unit:binary?'value':'probability'},
      {features:['Wrong']},{rows:1,predictions:predictions.slice(0,1)}])assert.throws(()=>verify(route,data,rows,buffer({...output,...patch}),json));
  }
  const data=buffer({columns:['Temp','Flag'],rows:[[1,1],[3,1],[5,1]]});
  const summary=job('numeric-summary-v1',data,json);
  const stats={...record,workflow:summary.workflow,features:['Temp','Flag'],source_sha256:hash(data),kind:'numeric-summary',
    rows:3,minimum:[1,1],maximum:[5,1],mean:[3,1],stddev:[Math.sqrt(8/3),0]};
  verify(summary,data,'',buffer(stats),json);
  for(const patch of [{rows:4},{minimum:[2,1]},{maximum:[7,1]},{mean:[2,1]},{stddev:[2,0]}])
    assert.throws(()=>verify(summary,data,'',buffer({...stats,...patch}),json));
});
test('a signed worker cannot publish invented metrics or predictions even with valid shapes and fresh hashes',async t=>{
  const engine={probe:async()=>true,async run(ctx){
    const result=await container.run(ctx);
    const data=JSON.parse(result.artifact.data);
    if(data.kind==='predictions')data.predictions[0]=9;
    else data.evaluation.mae=2;
    return {...result,artifact:{mime:json,data:buffer(data)}};
  }};
  const f=await fixture(t,setup(false,'tabular'),{engines:{container:engine}});
  const table=await f.attachment('prices.csv',csv,source);
  const trained=await f.attachment('model.json',json,buffer(await fit()));
  for(const [file,text,fields] of [[table,'Train a linear model',{training_rights:true}],[trained,'Predict for [[2],[18]]',{}]]){
    const action=await f.start(text,{file,auto:'local'});
    await assert.rejects(action.execute(fields),{status:400});
    const job=(await f.store.computeOverview()).jobs.find(j=>j.run_id===action.run.id);
    assert.equal(job.state,'failed');
    assert.equal(job.code,'OUTPUT_REJECTED');
    assert.ok(!job.artifact_ids?.length);
    const pending=await f.store.fileByRequest({requestId:job.id});
    assert.equal(pending.status,'failed');
    await assert.rejects(f.files.download({id:pending.id}));
  }
});
