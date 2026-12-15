'use strict';
const {profiles}=require('../../../lib/studio-compute/visual');
const {localImage}=require('../containers.cjs');

function visualProfiles(image,approved) {
  if(!localImage(image)||approved!==true)throw Error('Review the worker licenses and enter an immutable image ID.');
  const list=[],bindings={};
  for(const [model,{workflow,...spec}] of Object.entries(profiles)){
    const id=spec.task;
    list.push({...spec,id,model,engine:'container',location:'local',seconds:spec.task==='document-analysis'?300:120,max_usd:0});
    bindings[id]={image,workflow,memory_mb:1536,cpus:2,license_reviewed:true};
  }
  return {profiles:list,bindings};
}
if(require.main===module){
  const [image,flag]=process.argv.slice(2);
  console.log(JSON.stringify(visualProfiles(image,flag==='--licenses-reviewed'),null,2));
}
module.exports={visualProfiles};
