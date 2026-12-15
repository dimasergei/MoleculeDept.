'use strict';

// Independently check dimensions, population summaries, prediction values
// and held-out metrics before an output can become a private Work file.
// The trained parameters may differ between BLAS or GPU implementations.
const {partition}=require('./holdout');
const {checked}=require('./numeric-data');
const tables=require('./tables');
const {hash}=require('./protocol');
function check(ok){
  if(!ok)throw Object.assign(Error('The numeric receipt does not match the reviewed data.'),{workerCode:'INVALID_TABLE'});
}
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
function close(x,y,absolute=1e-8){
  return Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<=absolute+1e-9*Math.abs(y);
}
function score(model,row){
  let y=model.bias;
  for(let j=0;j<model.features.length;j++)y+=((row[j]-model.center[j])/model.scale[j])*model.coefficients[j];
  check(Number.isFinite(y));
  return y;
}
function verifyPredictions(result,model,rows){
  const logistic=model.workflow==='logistic-v1';
  check(same(result.features,model.features)&&result.rows===rows.length&&result.unit===(logistic?'probability':'value'));
  for(let i=0;i<rows.length;i++){
    const y=score(model,rows[i]);
    check(close(result.predictions[i],logistic?1/(1+Math.exp(-y)):y));
  }
}
function verifyMoments(result,rows,indices,training){
  const count=result.features.length;
  const min=new Float64Array(count).fill(Infinity),max=new Float64Array(count).fill(-Infinity);
  const mean=new Float64Array(count),errors=new Float64Array(count),squares=new Float64Array(count);
  // Compensate for cancellation on columns with a large constant offset.
  for(const i of indices){
    const row=rows[i];
    for(let j=0;j<count;j++){
      min[j]=Math.min(min[j],row[j]);
      max[j]=Math.max(max[j],row[j]);
      const x=row[j]-errors[j],next=mean[j]+x;
      errors[j]=(next-mean[j])-x;mean[j]=next;
    }
  }
  const n=indices.length;
  for(let j=0;j<count;j++)mean[j]/=n;
  for(const i of indices)for(let j=0;j<count;j++)squares[j]+=(rows[i][j]-mean[j])**2;
  for(let j=0;j<count;j++){
    const sigma=min[j]===max[j]?0:Math.sqrt(squares[j]/n);
    const eps=1e-9+32*Number.EPSILON*Math.max(Math.abs(min[j]),Math.abs(max[j]));
    if(training){
      check(close(result.center[j],mean[j],eps));
      // Constant columns are represented by a unit divisor in the trainer.
      check(close(result.scale[j],sigma<=1e-12?1:sigma,eps));
    }else{
      check(result.minimum[j]===min[j]&&result.maximum[j]===max[j]);
      check(close(result.mean[j],mean[j],eps)&&close(result.stddev[j],sigma,eps));
    }
  }
}
function verifyFit(result,rows){
  const binary=result.workflow==='logistic-v1';
  const [train,test]=partition(rows,binary);
  const e=result.evaluation;
  check(e.training_rows===train.length&&e.test_rows===test.length);
  verifyMoments(result,rows,train,true);
  let squared=0,absolute=0,loss=0,correct=0,ambiguous=0;
  for(const i of test){
    const row=rows[i],y=row.at(-1),z=score(result,row);
    if(binary){
      // BLAS reduction order can move a logit across exactly zero.
      if(Math.abs(z)<=1e-12)ambiguous++;
      else if(Number(z>=0)===y)correct++;
      loss+=Math.max(z,0)-z*y+Math.log1p(Math.exp(-Math.abs(z)));
    }else{
      const error=z-y;
      squared+=error*error;absolute+=Math.abs(error);
    }
  }
  if(binary){
    const hits=e.accuracy*test.length;
    check(close(hits,Math.round(hits))&&Math.round(hits)>=correct&&Math.round(hits)<=correct+ambiguous);
    check(close(e.log_loss,loss/test.length));
  }else{
    check(close(e.rmse,Math.sqrt(squared/test.length))&&close(e.mae,absolute/test.length));
  }
}
function verify(route,input,text,output,mime){
  check(route.model===tables.model&&route.input.sha256===hash(input)&&tables.workflows[route.workflow]===route.operation);
  tables.result(route,output,mime);
  const p={model:{id:route.model},version:route.version,workflow:route.workflow,task:route.operation};
  const data=checked(p,route,input,{text});
  const result=JSON.parse(output);
  if(route.operation==='batch-inference')return verifyPredictions(result,data.model,data.rows);
  const training=route.operation==='training';
  check(result.rows===data.rows.length&&same(result.features,training?data.columns.slice(0,-1):data.columns));
  if(training){
    check(result.target===data.columns.at(-1));
    verifyFit(result,data.rows);
  }else verifyMoments(result,data.rows,data.rows.map((_,i)=>i),false);
}
module.exports={verify};
