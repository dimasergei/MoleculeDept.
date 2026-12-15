'use strict';

const {createStudioStore}=require('../studio-store');
const {problem}=require('../studio-network');
const {UUID}=require('./protocol');
const {configuration,digest,ID,SHA}=require('./profiles');
const {inspectSource}=require('../studio-capabilities/sources');
const policy=require('./library-policy');
const creative=require('./creative-library');
const actions=new Set(['model_plan','model_stage','model_change']);
const store=ctx=>ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
function check(value){
  if(!value)throw problem('INVALID_MODEL_PLAN','Choose a permitted public model, revision, file, license, recipe and local worker.');
}
function stale(){throw problem('CONFLICT','The model, worker policy or approval changed. Review the current version.',409);}
function compile(p,plan) {
  const rows=policy.entries(p,plan).map(row=>row.profile);
  const [run,install,remove]=rows;
  const contract={profile:run.id,set:install.weights.id,run:run.fingerprint,install:install.fingerprint,remove:remove.fingerprint};
  return {digest:digest(plan),plan,contract,rows};
}
function allowed(p){
  return !p.acquisition||((p.engine!=='cache')===(p.acquisition.state==='enabled'));
}
function current(p,route) {
  if(!p||p.fingerprint!==route.fingerprint||p.id!==route.profile||!allowed(p))return false;
  if(!p.acquisition)return !route.acquisition;
  return !!route.acquisition&&digest(route.acquisition)===digest(p.acquisition);
}
function expand(config,registry) {
  const profiles=config.profiles.slice(),plans=new Map();
  const ids=new Set(profiles.map(r=>r.id));
  for(const p of config.libraries){
    const records=registry.versions.filter(v=>v.worker_id===p.worker&&v.plan.policy===digest(p)&&v.state!=='archived');
    check(records.length<=p.slots);
    const active=[];
    for(const {id,version,state,plan,digest:sha,contract} of records){
      const compiled=compile(p,plan);
      check(compiled.digest===sha&&digest(compiled.contract)===digest(contract)&&UUID.test(id)&&
        Number.isSafeInteger(version)&&version>=1&&['staged','enabled','disabled'].includes(state));
      active.push(plan);
      for(const r of compiled.rows){
        check(!ids.has(r.id));
        ids.add(r.id);
        profiles.push({...r,acquisition:{id,version,state,digest:sha}});
      }
    }
    plans.set(p.worker,active);
  }
  return {...config,profiles,registry,plans};
}
async function resolve(ctx,config=configuration(ctx.env||process.env),worker=null) {
  if(!config.libraries?.length||worker&&!config.libraries.some(p=>p.worker===worker))return config;
  return expand(config,await store(ctx).modelRegistry(worker));
}
function synced(w,v){
  return w?.online===true&&Date.parse(w.health?.library_reported_at)>Date.now()-60000&&w.health?.library===v.plan.policy&&
    w.health?.library_profiles?.[v.contract.profile]===v.digest&&Array.isArray(w.health.sets);
}
function status(row,workers,versions){
  if(!row.acquisition)return row;
  const v=versions.find(v=>v.id===row.acquisition.id);
  const worker=workers.find(w=>w.id===row.worker);
  const known=synced(worker,v);
  const verified=known&&worker.health.sets.some(s=>s.current&&s.id===v.contract.set);
  const state=!known&&row.state!=='offline'?'not_verified':
    !allowed(row)?'disabled':row.engine!=='cache'&&!verified?'not_verified':row.state;
  const ready=state==='ready';
  return {...row,state,model:{...row.model,name:row.model.id,installed:known?verified:null,available:ready,status:ready?'available':'unavailable'}};
}
function summary(config,workers,profiles,jobs=[]) {
  if(!config.registry)return null;
  const {events,versions}=config.registry;
  const policies=config.libraries.map(p=>{
    const w=workers.find(w=>w.id===p.worker);
    return {...policy.choices(p),online:w?.online===true&&w.health?.library===digest(p),
      available:p.slots-config.plans.get(p.worker).length};
  });
  const items=versions.filter(v=>v.state!=='archived').map(v=>{
    const w=workers.find(w=>w.id===v.worker_id);
    const {id,worker_id,plan,state,digest,version,tested_at,updated_at}=v;
    const known=synced(w,v)&&!jobs.some(j=>j.route.acquisition?.id===id&&j.route.engine==='cache'&&
      (!j.finished_at||Date.parse(j.finished_at)>Date.parse(w.health.library_reported_at)));
    const registration=known&&w.health.sets.find(s=>s.id===v.contract.set);
    const verified=!!registration?.current&&w.health.ready?.[v.contract.profile]===v.contract.run;
    const rows=profiles.filter(p=>p.acquisition?.id===id&&p.state==='ready');
    const pick=task=>rows.find(r=>r.task===task)?.id||null;
    return {id,worker_id,plan,state,digest,version,tested_at,updated_at,
      configured:policies.some(p=>p.policy===plan.policy),synced:known,installed:known?!!registration?.current:null,
      verified,can_enable:state!=='enabled'&&verified,can_archive:known&&!registration&&state!=='enabled',
      run:pick(plan.task),install:pick('model-install'),remove:pick('model-remove')};
  });
  return {policies,versions:items,events};
}
async function proposal(args,ctx,config,s) {
  const {worker,repository:id,revision,file,projector,task,recipe,context_length,max_output}=args;
  const p=config.libraries?.find(v=>v.worker===worker);
  const rule=p?.engine==='comfy'&&creative.match(p,id,file,task,recipe);
  if(p?.engine==='comfy')check(rule&&projector===undefined&&context_length===null&&max_output===null);
  else check(p&&p.tasks.includes(task)&&policy.recipes[task].includes(recipe)&&
    typeof id==='string'&&(p.repositories.includes(id)||p.repositories.includes(id.split('/')[0]+'/*'))&&
    typeof file==='string'&&file.endsWith('.gguf')&&
    (task==='vision'?typeof projector==='string'&&projector.endsWith('.gguf')&&projector!==file:projector===undefined));
  // Metadata and documentation are pinned to the same public commit. No file
  // URL, size, checksum, cost, license or CLI option is accepted from the UI.
  const inputs=rule?creative.required(rule):[{slot:'gguf',file},...(projector?[{slot:'projector',file:projector}]:[])];
  const card=await inspectSource({source:'huggingface',id,revision},ctx,inputs.map(f=>f.file));
  const license=card.license?.toLowerCase();
  check(license&&(rule?license===rule.license:policy.offered(p,id,license)));
  const files=inputs.map(({file:name,slot})=>{
    const rows=card.weights.filter(w=>w.file===name);
    check(rows.length===1);
    return {...rows[0],license,slot};
  });
  const plan={schema:rule?2:1,worker,policy:digest(p),document_sha256:card.document_sha256,files,task,recipe,
    context_length,max_output,...(rule?{settings:rule.settings}:{})};
  let compiled;
  try{compiled=compile(p,plan);}catch{check(false);}
  const registry=await s.modelRegistry();
  const previous=registry.versions.find(v=>v.worker_id===worker&&v.digest===compiled.digest);
  const set=compiled.rows[1].weights;
  return {...compiled,previous:previous?.version||0,slots:p.slots,
    evidence:{provider_cost_usd:0,storage_bytes:set.bytes,largest_bytes:set.largest,
      memory_mb:p.memory_mb,seconds:p.seconds,link:card.link,existing:previous?.state||null}};
}
async function api(action,req,ctx) {
  if(req.method!=='POST')throw problem('METHOD_NOT_ALLOWED','Use POST to review a model version.',405);
  const body=require('../studio-connections').input(req);
  const s=store(ctx),config=configuration(ctx.env||process.env);
  const fields=(...keys)=>check(Object.keys(body).every(k=>keys.includes(k)));
  if(action==='model_change'){
    fields('id','version','state','confirm');
    check(body.confirm===true&&typeof body.id==='string'&&UUID.test(body.id)&&Number.isSafeInteger(body.version)&&body.version>0&&
      ['enabled','disabled','archived'].includes(body.state));
    if(body.state!=='disabled'){
      const data=await require('./work').overview({...ctx,store:s});
      const v=data.library?.versions.find(item=>item.id===body.id&&item.version===body.version);
      if(!v?.configured||!(body.state==='enabled'?v.can_enable:v.can_archive))stale();
    }
    return s.modelChange(body);
  }
  const stage=action==='model_stage';
  check(stage||action==='model_plan');
  fields('worker','repository','revision','file','projector','task','recipe','context_length','max_output',
    ...(stage?['digest','license_reviewed','confirm','previous']:[]));
  check(typeof body.worker==='string'&&ID.test(body.worker));
  if(stage)check(body.confirm===true&&body.license_reviewed===true&&typeof body.digest==='string'&&
    SHA.test(body.digest)&&Number.isSafeInteger(body.previous)&&body.previous>=0);
  const result=await proposal(body,ctx,config,s);
  const {digest,plan,previous,evidence}=result;
  if(!stage)return {digest,plan,previous,evidence};
  if(body.digest!==digest||(body.previous!==previous&&(!previous||evidence.existing==='archived')))stale();
  return s.modelStage({...result,worker:body.worker,previous:body.previous});
}
module.exports={actions,api,compile,resolve,expand,summary,status,current,allowed};
