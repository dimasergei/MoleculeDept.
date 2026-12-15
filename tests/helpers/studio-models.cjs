'use strict';
const {digest}=require('../../lib/studio-compute/profiles');
const images={chat:require('../../scripts/studio-worker/gateway/example.gguf.json'),
  embedding:require('../../scripts/studio-worker/gateway/example.bge.json'),
  rank:require('../../scripts/studio-worker/gateway/example.ms.json'),
  vision:require('../../scripts/studio-worker/gateway/example.smol.json')};
function policy(){
  return {worker:'cpu',image:process.env.STUDIO_LIBRARY_IMAGE||'sha256:'+'6'.repeat(64),
    repositories:['Qwen/*',...new Set(Object.values(images).slice(1).map(s=>s.recipe.files[0].repository))],
    licenses:['mit','apache-2.0'],tasks:['text-generation','vision','embeddings','reranking'],
    memory_mb:2048,max_bytes:800*1024**2,max_context:4096,max_output:512,seconds:300,slots:4};
}
function plans(p){
  return Object.fromEntries(Object.entries(images).map(([key,spec])=>{
    const {task,context_length,max_output}=spec.profile;
    const {files,pooling,template}=spec.recipe;
    return [key,{schema:1,worker:p.worker,policy:digest(p),document_sha256:'c'.repeat(64),task,recipe:template||pooling,
      context_length,max_output:max_output??null,
      files:files.map(({license_reviewed,...f})=>({...f,license:f.license.toLowerCase()}))}];
  }));
}
module.exports={policy,plans};
