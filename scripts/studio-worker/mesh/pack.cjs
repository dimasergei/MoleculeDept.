'use strict';

const path=require('node:path');
const fs=require('node:fs/promises');
const {model,version,workflows}=require('../../../lib/studio-compute/mesh');
const {bundle,node,sharp}=require('../offline-node.cjs');
const {localImage}=require('../containers.cjs');

async function pack(directory){
  await fs.mkdir(directory,{mode:0o700});
  await bundle(path.join(__dirname,'worker.cjs'),path.join(directory,'worker.cjs'));
  await sharp(directory);
  await fs.writeFile(path.join(directory,'Dockerfile'),[
    'FROM '+node,'WORKDIR /opt/studio',
    'COPY --chmod=0555 node_modules ./node_modules',
    'COPY --chmod=0444 worker.cjs ./worker.cjs',
    'USER 65534:65534',
    'RUN node -e "require(\\"studio-sharp\\")"',
    'ENTRYPOINT ["node","--disable-proto=throw","--max-old-space-size=256","/opt/studio/worker.cjs"]'
  ].join('\n')+'\n');
}
function profiles(image,approved){
  if(!approved||!localImage(image))throw Error('Review licenses and pin the geometry image.');
  const profiles=[],bindings={};
  for(const [task,workflow] of Object.entries(workflows)){
    const id=workflow.split('-')[0];
    profiles.push({id,task,version,engine:'container',model,license:'Studio local geometry',max_usd:0,
      title:task==='image-to-3d'?'Image relief':'Parametric solids',location:'local',seconds:90});
    bindings[id]={workflow,license_reviewed:true,image,cpus:1,memory_mb:768};
  }
  return {profiles,bindings};
}
if(require.main===module){
  const [mode,value,review]=process.argv.slice(2);
  if(mode==='profiles')console.log(JSON.stringify(profiles(value,review==='--licenses-reviewed'),null,2));
  else if(mode==='pack'&&value)pack(value).catch(e=>{console.error(e.message);process.exitCode=1;});
  else throw Error('Choose pack <new directory> or profiles <image digest> --licenses-reviewed.');
}
module.exports={profiles,pack};
