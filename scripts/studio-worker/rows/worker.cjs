'use strict';
const {createHash}=require('node:crypto');
const {model,workflow,version,task,maxBytes,check,accepts}=require('../../../lib/studio-compute/rows-plan');
const {run}=require('../../../lib/studio-compute/rows');
const {UUID}=require('../../../lib/studio-compute/patterns');
const hash=b=>createHash('sha256').update(b).digest('hex');
const identity={schema:1,model,task,version,workflow};
function handle(job){
  check(job&&Object.keys(identity).every(k=>job[k]===identity[k]));
  if(job.action==='describe'){
    const test=run(Buffer.from('Area,Units\nA,1\nB,3\nA,2\n'),'text/csv','Group by Area and sum Units as CSV');
    check(test.data.toString('utf8')==='Area,sum_Units\r\nA,3\r\nB,3\r\n');
    return {...identity,state:'ready'};
  }
  const f=job.attachment;
  check(UUID.test(job.id)&&f&&job.seed===undefined&&accepts({task,model:{id:model}},f,job.text));
  const bytes=Buffer.from(f.base64,'base64');
  check(bytes.length<=maxBytes&&hash(bytes)===f.sha256);
  try{
    const {text,data,mime}=run(bytes,f.mime,job.text);
    return {...identity,id:job.id,state:'completed',text,artifact:{mime,sha256:hash(data),base64:data.toString('base64')}};
  }catch{
    // No field values or untrusted error messages cross the container boundary.
    return {...identity,id:job.id,state:'failed',code:'INVALID_DATASET'};
  }
}
async function main(){
  const pieces=[];
  let total=0;
  for await(const part of process.stdin){
    total+=part.length;check(total<=3*1024**2);
    pieces.push(part);
  }
  const reply=handle(JSON.parse(Buffer.concat(pieces).toString('utf8')));
  process.stdout.write(JSON.stringify(reply));
}
if(require.main===module)main().catch(()=>{console.error('Table request refused.');process.exitCode=1;});
module.exports={handle};
