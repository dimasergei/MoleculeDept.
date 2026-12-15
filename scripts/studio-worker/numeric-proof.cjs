'use strict';
// A single CPU image can prove four workflows at startup. Verify each output
// against a known input and independent expected values before reusing it.
const tables=require('../../lib/studio-compute/tables');
const {hash}=require('../../lib/studio-compute/protocol');
const {decode}=require('./job-format.cjs');
const csv=binary=>'x,y\n'+Array.from({length:20},(_,i)=>i+','+(binary?Number(i>=10):2*i+3)+'\n').join('');
function verify(checks){
  const ensure=ok=>{if(!ok)throw Object.assign(Error('Unverified numeric capability.'),{workerCode:'INVALID_TABLE'});};
  const json='application/json';
  ensure(checks&&Object.keys(checks).length===Object.keys(tables.workflows).length);
  function read(workflow,source){
    const artifact=checks[workflow];
    ensure(artifact?.mime===json&&typeof artifact.base64==='string'&&artifact.base64.length<=8192);
    const data=decode(artifact.base64);
    ensure(hash(data)===artifact.sha256);
    tables.result({model:tables.model,operation:tables.workflows[workflow],version:tables.cpu,
      input:{sha256:hash(source)},workflow},data,json);
    return JSON.parse(data);
  }
  const ridge=read('ridge-v1',csv(false));
  const logistic=read('logistic-v1',csv(true));
  for(const fit of [ridge,logistic]){
    ensure(fit.rows===20&&fit.features.length===1&&fit.features[0]==='x'&&fit.target==='y');
    ensure(fit.evaluation.test_rows===4&&fit.evaluation.training_rows===16);
  }
  ensure(ridge.evaluation.rmse<.05&&ridge.evaluation.mae<.05&&
    logistic.evaluation.accuracy>=.75&&logistic.evaluation.log_loss<.7);
  const forecast=read('predict-v1',decode(checks['ridge-v1'].base64));
  ensure(forecast.unit==='value'&&forecast.rows===2&&forecast.features.length===1&&forecast.features[0]==='x'&&
    [7,39].every((y,i)=>Math.abs(forecast.predictions[i]-y)<.05));
  const stats=read('numeric-summary-v1',csv(false));
  ensure(stats.rows===20&&stats.features.join(',')==='x,y'&&stats.mean.join(',')==='9.5,22'&&
    stats.minimum.join(',')==='0,3'&&stats.maximum.join(',')==='19,41'&&
    stats.stddev.every((v,i)=>Math.abs(v-Math.sqrt(33.25)*(i+1))<1e-8));
  return true;
}
function key(p,b){
  if(p.engine!=='container'||p.location!=='local'||p.model.id!==tables.model||p.version!==tables.cpu||
     !Object.hasOwn(tables.workflows,b.workflow)||tables.workflows[b.workflow]!==p.task||p.workflow!==b.workflow)return;
  return JSON.stringify([b.image,b.memory_mb,b.cpus,p.version]);
}
module.exports={key,verify};
