'use strict';

// This contract is rebuilt independently by the control plane and the
// operator's worker. A registry or a stored plan cannot choose a URL, program,
// Docker option, chat template file, host path, device or account.
const {createHmac,timingSafeEqual}=require('node:crypto');
const {ID,SHA,digest,profile}=require('./profiles');
const {SECRET}=require('./payload');
const {bundle,maxModelMiB}=require('./weights');
const creative=require('./creative-library');
const {chat}=require('./gguf');
const templates=['chatml','llama3','mistral-v1','gemma'];
const recipes=Object.freeze({
  'text-generation':templates,reasoning:templates,coding:templates,
  vision:[...templates,'smolvlm'],embeddings:['mean','last','cls'],reranking:['rank']
});
const workflows={vision:'gguf-vision-v1',embeddings:'gguf-embed-v1',reranking:'gguf-rank-v1'};
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const string=(s,re)=>typeof s==='string'&&re.test(s)&&!SECRET.test(s);
const repo=/^[A-Za-z0-9][\w-]{0,61}\/(?:\*|[\w-][\w.-]{0,63})$/;
const spdx=/^[a-z0-9][a-z0-9.+-]{0,62}$/;
const sha=v=>string(v,SHA);
const list=(a,accept,max)=>Array.isArray(a)&&a.length>0&&a.length<=max&&a.every(accept)&&new Set(a).size===a.length;
function check(ok){if(!ok)throw Error('Review the approved local model library policy and immutable model files.');}
function exact(d,keys){
  check(d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k)));
}
function policy(p) {
  if(p?.engine==='comfy')return creative.policy(p);
  exact(p,['worker','image','repositories','licenses','tasks','memory_mb','max_bytes','max_context','max_output','seconds','slots']);
  check(string(p.worker,ID)&&string(p.image,/^sha256:[a-f0-9]{64}$/)&&
    list(p.repositories,s=>string(s,repo),64)&&list(p.licenses,s=>string(s,spdx)&&!['unknown','other','noassertion'].includes(s),32)&&
    list(p.tasks,t=>typeof t==='string'&&Object.hasOwn(recipes,t),6)&&
    int(p.memory_mb,1024,maxModelMiB)&&int(p.max_bytes,1,(Math.floor(p.memory_mb/2)-64)*1024**2)&&
    int(p.max_context,128,32768)&&int(p.max_output,1,Math.min(8192,p.max_context-64))&&
    int(p.seconds,30,900)&&int(p.slots,1,8));
  return p;
}
function capacity(rows,profiles) {
  check(Array.isArray(rows)&&rows.length<=16&&new Set(rows.map(p=>policy(p).worker)).size===rows.length&&
    profiles.length+rows.reduce((n,p)=>n+3*p.slots,0)<=80);
  return rows;
}
function policies(env,keys,profiles) {
  const rows=capacity(require('./worker-config').decode(env.STUDIO_COMPUTE_LIBRARIES||'[]'),profiles);
  check(rows.every(p=>Object.hasOwn(keys,p.worker)&&
      typeof keys[p.worker]==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(keys[p.worker])));
  return rows;
}
const offered=(p,id,license,file)=>p.engine==='comfy'?
  p.rules.some(r=>r.repository===id&&r.file===file&&r.license===license):
  p.licenses.includes(license)&&(p.repositories.includes(id)||
  p.repositories.includes(id.split('/')[0]+'/*'));
function choices(p){
  if(p?.engine==='comfy')return creative.choices(p);
  const {image,...fields}=policy(p);
  return {...fields,policy:digest(p),recipes:Object.fromEntries(p.tasks.map(t=>[t,recipes[t]]))};
}
function review(p,plan){
  if(p?.engine==='comfy')return creative.review(p,plan);
  policy(p);
  exact(plan,['schema','worker','policy','document_sha256','files','task','recipe','context_length','max_output']);
  const {task,recipe,files,context_length:context,max_output:output}=plan;
  check(plan.schema===1&&plan.worker===p.worker&&plan.policy===digest(p)&&sha(plan.document_sha256)&&
    p.tasks.includes(task)&&recipes[task].includes(recipe)&&int(context,128,p.max_context)&&
    (chat(task)?int(output,1,Math.min(context-64,p.max_output)):output===null)&&
    Array.isArray(files)&&files.length===(task==='vision'?2:1));
  const first=files[0];
  for(const [i,f] of files.entries()){
    exact(f,['slot','repository','revision','file','sha256','size','license']);
    check(f.slot===(i?'projector':'gguf')&&string(f.repository,repo)&&!f.repository.endsWith('/*')&&
      f.repository===first.repository&&f.revision===first.revision&&f.license===first.license&&
      offered(p,f.repository,f.license)&&!SECRET.test(f.file)&&
      !/-\d{5}-of-\d{5}\.gguf$/i.test(f.file)&&!/(?:^|\/)\./.test(f.file));
  }
  const model=first.repository;
  // Distinct formats and executions can share content-addressed files. Each
  // has its own version marker so retiring one cannot remove the other.
  const hash=digest(plan),version=first.revision.slice(0,16)+'-'+hash.slice(0,16);
  const set=bundle(model,version,files);
  check(set.bytes<=p.max_bytes);
  return {set,digest:hash,id:'hf-'+hash.slice(0,24),workflow:workflows[task]||'gguf-chat-v1'};
}
function spec(p,plan){
  check(p.engine!=='comfy');
  const {set,workflow}=review(p,plan);
  const file=set.files[0],task=plan.task;
  return {stack:'cpu',mode:'pod',workflow,license_reviewed:true,profile:{
    engine:'compatible',model:set.model,version:set.version,license:file.license,seconds:p.seconds,
    task,sha256:file.sha256,context_length:plan.context_length,...(chat(task)?{max_output:plan.max_output}:{})
  },recipe:{files:set.files.map(f=>({...f,license_reviewed:true})),
    [chat(task)?'template':'pooling']:plan.recipe}};
}
function language(p,plan,{set,workflow}){
  const {profile:runtime,recipe}=spec(p,plan);
  const {context_length,max_output,...fields}=runtime;
  return {profile:{...fields,workflow,metadata:{context_length,max_output}},
    binding:{image:p.image,workflow,license_reviewed:true,memory_mb:p.memory_mb,files:recipe.files,
      volume_set:set.id,library:{recipe:plan.recipe}}};
}
function entries(p,plan) {
  const approved=review(p,plan);
  const {set,id}=approved;
  const run=(p.engine==='comfy'?creative.runtime:language)(p,plan,approved);
  const [first,...dependencies]=run.binding.files;
  const source='https://huggingface.co/'+first.repository+'/tree/'+first.revision;
  const base={worker:p.worker,location:'local',max_usd:0,model:set.model,version:set.version,
    source,sha256:first.sha256,license:first.license,bytes:first.size,seconds:p.seconds};
  const cache={...base,engine:'cache',files:set.files};
  const binding={...first,dependencies};
  const make=(raw,b)=>({profile:profile({...raw,binding_hash:digest(b)}),binding:b});
  return [
    make({...base,id,...run.profile},run.binding),
    make({...cache,id:id+'-install',task:'model-install'},binding),
    make({...cache,id:id+'-remove',task:'model-remove'},binding)
  ];
}
// Bind a registry reply to one worker challenge. The worker still enforces its
// own image, publisher, file, license, task, duration and resource limits.
function signature(secret,worker,challenge,plans){
  check(string(worker,ID)&&string(challenge,/^[a-zA-Z0-9_-]{43}$/)&&
    typeof secret==='string'&&/^[a-zA-Z0-9_-]{43}$/.test(secret)&&Array.isArray(plans));
  return createHmac('sha256',secret).update('pure-studio-models-v1\n'+worker+'\n'+challenge+'\n'+digest(plans)).digest('hex');
}
function accept(p,secret,challenge,reply){
  const plans=reply?.plans;
  check(sha(reply?.signature)&&Array.isArray(plans)&&plans.length<=p.slots&&
    timingSafeEqual(Buffer.from(reply.signature),Buffer.from(signature(secret,p.worker,challenge,plans))));
  const result=plans.flatMap(plan=>entries(p,plan));
  check(new Set(result.map(r=>r.profile.id)).size===result.length);
  return result;
}
module.exports={policy,policies,capacity,choices,offered,recipes,review,spec,entries,signature,accept};
