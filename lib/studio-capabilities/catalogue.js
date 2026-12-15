'use strict';

const {problem}=require('../studio-network');
const {configuration,digest,ID}=require('../studio-compute/profiles');
const {UUID}=require('../studio-compute/protocol');
const {createStudioStore}=require('../studio-store');
const {search,validate}=require('./sources');
const {check,generate,key}=require('./manifest');

const actions=new Set(['capability_search','capability_inspect','capability_plan','capability_stage','capability_change','capabilities']);
function pair(profiles,worker,plan) {
  const entries=profiles.filter(p=>p.engine==='extension'&&p.worker===worker&&p.packages.includes(key(plan.source,plan.id)));
  return {test:entries.find(p=>p.task==='capability-test'),run:entries.find(p=>p.task==='custom')};
}
function list(catalogue,profiles,workers,now=Date.now(),policy) {
  return catalogue.versions.map(v=>{
    const worker=workers.find(w=>w.id===v.worker_id);
    const {test,run}=pair(profiles,v.worker_id,v.plan);
    const age=now-Date.parse(v.tested_at);
    const current=!!v.tested_at&&age>=-60000&&age<=30*86400000;
    const expected=require('./cache').proof(v.digest,v.plan.archive?.algorithm,v.plan.archive?.checksum);
    const installed=worker?.online?!!expected&&worker.health.packages?.includes(expected)===true:null;
    const bytes=worker?.health?.storage_bytes;
    const permitted=!policy||Number.isSafeInteger(bytes)&&bytes>=0&&bytes<=policy.storage_bytes;
    const usable=permitted&&current&&installed===true&&run?.state==='ready';
    const operational=v.state==='enabled'&&usable;
    return {...v,test_profile:test?.id||null,run_profile:run?.id||null,current,installed,operational,
      can_test:['candidate','verified','failed','disabled'].includes(v.state)&&test?.state==='ready'&&!!run,
      can_enable:['verified','disabled'].includes(v.state)&&usable};
  });
}
function route(row,args,overview) {
  if(row.engine!=='extension') {
    validate(args.capability_id===undefined);
    return {};
  }
  const entry=overview.capabilities?.versions.find(v=>v.id===args.capability_id);
  const testing=row.task==='capability-test';
  validate(entry&&entry.worker_id===row.worker&&entry.digest===digest(check(entry.plan))&&
    row.packages.includes(key(entry.plan.source,entry.plan.id))&&(testing?
      entry.can_test&&entry.test_profile===row.id:entry.operational&&entry.run_profile===row.id),
    'Review and enable this exact adapter on a healthy worker.');
  const extra=testing?entry.plan.archive.max_bytes:0;
  const usage=overview.workers.find(w=>w.id===row.worker)?.health;
  const limits=overview.billing.policy;
  const storage=entry.installed?0:extra;
  if(extra>limits.download_bytes||!Number.isSafeInteger(usage?.storage_bytes)||usage.storage_bytes+storage>limits.storage_bytes)
    throw problem('BUDGET_EXCEEDED','Review the download and storage limits for this package.',409);
  const {id,version,plan}=entry;
  return {extension:{id,version,plan,digest:entry.digest},download_bytes:extra,storage_bytes:storage,
    source:plan.link,license:plan.license};
}

function evidence(raw,{id,digest,version}){
  let value;
  try{value=JSON.parse(raw);}catch{ /* A missing receipt is never a passing test. */ }
  if(!value||typeof value!=='object'||Object.keys(value).length!==6||
    value.status!=='verified'||value.version!==version||value.digest!==digest||value.capability!==id||
    value.tests_passed!==2||!Number.isSafeInteger(value.inspected)||value.inspected<1||value.inspected>192)
    throw problem('INVALID_WORKER_RECEIPT','Check the adapter version and both offline tests.',409);
  return value;
}
async function api(action,req,ctx) {
  const store=ctx.store||createStudioStore({db:ctx.db,ownerHash:ctx.actor.owner_hash});
  if(req.method==='GET'&&action==='capabilities')return store.capabilities();
  if(req.method!=='POST'||action==='capabilities')throw problem('METHOD_NOT_ALLOWED','Use the correct method for the capability action.',405);
  const body=require('../studio-connections').input(req);
  const fields=(...keys)=>validate(Object.keys(body).every(k=>keys.includes(k)));
  if(action==='capability_search'){
    fields('source','query','category');
    return search(body,ctx);
  }
  if(action==='capability_inspect'){
    fields('source','id','version','revision');
    return require('./planner').inspect(body,ctx);
  }
  const config=configuration(ctx.env);
  if(action==='capability_change') {
    fields('id','version','enable','confirm');
    validate(UUID.test(body.id||'')&&body.confirm===true&&typeof body.enable==='boolean'&&Number.isInteger(body.version));
    if(body.enable) {
      const {capabilities}=await require('../studio-compute/work').overview({...ctx,store});
      validate(capabilities?.versions.some(v=>v.id===body.id&&v.version===body.version&&v.can_enable),
        'Verify this exact version on its worker before enabling it.');
    }
    return store.capabilityChange(body);
  }
  const keys=['id','source','version','entry','sample','expected','template'];
  const draft=async()=>{
    const {checkTemplate}=require('./intent');
    checkTemplate(body);
    const proposal=await generate(body,ctx);
    checkTemplate(body,proposal.plan);
    return proposal;
  };
  if(action==='capability_plan') {
    fields(...keys);
    const result=await draft();
    const workers=[...new Set(config.profiles.map(p=>p.worker))].filter(worker=>{
      const {test,run}=pair(config.profiles,worker,result.plan);
      return test&&run;
    });
    return {...result,workers};
  }
  validate(action==='capability_stage');
  fields(...keys,'worker','digest','confirm','license_reviewed');
  validate(body.confirm===true&&body.license_reviewed===true&&ID.test(body.worker||''));
  const generated=await draft();
  const {test,run}=pair(config.profiles,body.worker,generated.plan);
  if(!test||!run||generated.digest!==body.digest)throw problem('CONFLICT','The installed policy or package changed. Review the plan again.',409);
  return store.capabilityStage({...generated,worker:body.worker});
}
module.exports={actions,api,list,route,pair,evidence};
