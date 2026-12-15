'use strict';
const {createHash}=require('node:crypto');
const {model,version,workflows,parse,accepts}=require('../../../lib/studio-compute/mesh');
const {inspect}=require('../../../lib/studio-compute/glb');
const {build}=require('./geometry.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function check(ok) {if(!ok)throw Error('Check the local mesh request.');}

async function run(job){
  const task=job.task;
  const shape={schema:1,task,model,version,workflow:workflows[task]};
  check(Object.hasOwn(workflows,task)&&Object.keys(shape).every(k=>shape[k]===job[k]));
  if(job.action==='describe'){
    check(require('studio-sharp').versions.sharp==='0.35.6'&&inspect(await build(parse('a 3D sphere'))).triangles>0);
    return {...shape,state:'ready'};
  }
  const item=job.attachment;
  const bytes=item?Buffer.from(item.base64,'base64'):null;
  if(item)check(bytes.length>0&&bytes.length<=12*1024**2&&hash(bytes)===item.sha256);
  check(accepts({model:{id:model},task},item,job.text));
  const request=parse(job.text);
  const output=await build(request,bytes,item?.mime);
  const {vertices,triangles}=inspect(output);
  const kind=request.shape==='relief'?'image relief':request.shape;
  return {...shape,id:job.id,state:'completed',text:'Created a '+kind+' with '+vertices+' vertices and '+triangles+
      ' triangles. The private GLB uses meters.'+(request.shape==='relief'?' Surface height follows image brightness.':''),
    artifact:{mime:'model/gltf-binary',base64:output.toString('base64'),sha256:hash(output)}};
}
async function main(){
  const input=[];
  let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;check(size<17*1024**2);
    input.push(chunk);
  }
  process.stdout.write(JSON.stringify(await run(JSON.parse(Buffer.concat(input).toString('utf8')))));
}
if(require.main===module)main().catch(()=>{console.error('Mesh job rejected.');process.exitCode=1;});
module.exports={run};
