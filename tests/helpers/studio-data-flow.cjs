'use strict';
const assert=require('node:assert/strict');
const {server}=require('./studio-worker.cjs');
const {assemble}=require('../../scripts/studio-worker/cpu.cjs');
const {run}=require('../../lib/studio-compute/rows');
const {hash}=require('../../lib/studio-compute/protocol');
const model='studio-tabular',version='torch-2.15.0-cpu';
const csv='text/csv',json='application/json';
const table=Buffer.from('Size,Price\n'+Array.from({length:50},(_,i)=>[i,i*2+3].join(',')).join('\n')+'\n');
const training='Filter where Size > 0 as CSV, then train a linear regression model, then predict for [[2],[18]].';
const htmlQuery='Extract this table, then group by Region and sum Sales as CSV.';
const placeholder='sha256:'+'c'.repeat(64);
function setup(real,worker){
  const key=worker==='tabular'?'STUDIO_TABULAR_IMAGE':'STUDIO_BROWSER_IMAGE';
  if(real)assert.ok(process.env[key]&&process.env.STUDIO_ROWS_IMAGE);
  return assemble({worker:'analysis',server,images:{[worker]:real?process.env[key]:placeholder,rows:real?process.env.STUDIO_ROWS_IMAGE:placeholder}},[],true);
}
function typed(content){
  const data=Buffer.from(JSON.stringify(content));
  return {state:'completed',text:'Synthetic fixture result.',artifact:{mime:json,data}};
}
const container={probe:async()=>true,async run(ctx){
  const {route,input,args}=ctx;
  if(route.model==='studio-rows'){
    const {data,mime,text}=run(input,route.input.mime,args.text);
    return {state:'completed',text,artifact:{data,mime}};
  }
  if(route.model==='studio-browser')return typed({schema:1,engine:'158.0.1.0',source_sha256:hash(input),results:[
    {op:'table',target:'table',observed:[['Region','Sales'],['East','2'],['North','5'],['East','3']]}]});
  assert.equal(route.model,model);
  const base={schema:1,features:['Size'],source_sha256:hash(input),devices:0,workflow:route.workflow,version};
  if(route.workflow==='ridge-v1'){
    assert.equal(route.requires_training_rights,true);
    assert.ok(input.toString().startsWith('Size,Price\r\n1,5\r\n'));
    // Population moments of the 40 training examples in the fixed split.
    const mean=24.75,sigma=13.893793578429182;
    return typed({...base,kind:'linear-model',rows:49,target:'Price',coefficients:[2*sigma],bias:2*mean+3,center:[mean],scale:[sigma],
      evaluation:{training_rows:40,test_rows:9,rmse:0,mae:0}});
  }
  assert.equal(route.workflow,'predict-v1');
  assert.equal(JSON.parse(input).kind,'linear-model');
  assert.deepEqual(JSON.parse(args.text),{rows:[[2],[18]]});
  return typed({...base,kind:'predictions',unit:'value',rows:2,predictions:[7,39]});
}};
module.exports={setup,container,table,training,htmlQuery,model,version};
