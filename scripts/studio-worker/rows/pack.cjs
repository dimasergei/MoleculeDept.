'use strict';

const {model,task,workflow,version}=require('../../../lib/studio-compute/rows-plan');
const {bundle,node}=require('../offline-node.cjs');
const {localImage}=require('../containers.cjs');
const path=require('node:path');
const fs=require('node:fs/promises');
async function pack(directory){
  await fs.mkdir(directory,{mode:0o700});
  await bundle(path.join(__dirname,'worker.cjs'),path.join(directory,'worker.cjs'),[]);
  await fs.writeFile(path.join(directory,'Dockerfile'),[
    'FROM '+node,
    'WORKDIR /opt/studio',
    'COPY --chmod=0444 worker.cjs ./worker.cjs',
    'USER 65534:65534',
    'ENTRYPOINT ["node","--disable-proto=throw","--max-old-space-size=256","/opt/studio/worker.cjs"]'
  ].join('\n')+'\n');
}
function profiles(image,reviewed){
  if(!reviewed||!localImage(image))throw Error('Review the table image and pin its digest.');
  const row={id:'rows',location:'local',model,task,version,engine:'container',title:'CSV and JSON table tools',
    license:'Studio local data processing',max_usd:0,seconds:60};
  return {profiles:[row],bindings:{rows:{image,workflow,cpus:1,memory_mb:512,license_reviewed:true}}};
}
if(require.main===module){
  const [mode,value,review]=process.argv.slice(2);
  if(mode==='profiles')console.log(JSON.stringify(profiles(value,review==='--licenses-reviewed'),null,2));
  else if(mode==='pack'&&value)pack(value).catch(e=>{console.error(e.message);process.exitCode=1;});
  else throw Error('Choose pack <new directory> or profiles <image digest> --licenses-reviewed.');
}
module.exports={profiles,pack};
