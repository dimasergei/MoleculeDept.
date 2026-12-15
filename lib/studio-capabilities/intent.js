'use strict';
// A draft can suggest public coordinates and a synthetic check. Only an
// enabled record with its own verified bytes can become a Work action. Text
// after the first delimiter stays an opaque argument, including "then".
const {problem}=require('../studio-network');
const {SECRET,UUID}=require('../studio-compute/patterns');
const {route}=require('./catalogue');

const inflection={
  source:'pypi',id:'inflection',version:'0.5.1',license:'MIT',algorithm:'sha256',
  checksum:'f38b2b640938a4f35ade69ac3d053042959b62a0f1076a5bbaa1b9526605a8a2'
};
const escape={
  source:'npm',id:'escape-string-regexp',version:'4.0.0',license:'MIT',algorithm:'sha512',
  checksum:'4eda5c349dd7033c771aaf2c591cc96956a346cd2e57103660091d6f58e6d9890fcf81ba7a05050320379f9bed10865e7cf93959ae145db2ae4b97ca90959d80'
};
function recipe(packageInfo,title,method,sample,expected){
  const {source,id}=packageInfo;
  const entry=source==='pypi'?id+':'+method:method;
  return Object.freeze({...packageInfo,title,entry,sample,expected,key:[source,id,entry.replace(':','.')].join(':')});
}
const recipes=[
  [/^(?:convert (?:this )?to |make (?:this )?)?snake[ _-]?case$/i,
    recipe(inflection,'Convert an identifier to snake case','underscore','StudioWork','studio_work')],
  [/^(?:convert (?:this )?to |make (?:this )?)?pascal[ _-]?case$/i,
    recipe(inflection,'Convert an identifier to Pascal case','camelize','studio_work','StudioWork')],
  [/^(?:convert (?:this )?to |make (?:this )?)?title[ _-]?case$/i,
    recipe(inflection,'Convert an identifier to title case','titleize','studio_work','Studio Work')],
  [/^(?:slugify|make (?:a )?(?:url )?slug|convert (?:this )?to (?:a )?(?:url )?slug)$/i,
    recipe(inflection,'Make an ASCII URL slug','parameterize','Studio Work','studio-work')],
  [/^plurali[sz]e(?: in english)?$/i,recipe(inflection,'Pluralize an English noun','pluralize','story','stories')],
  [/^singulari[sz]e(?: in english)?$/i,recipe(inflection,'Singularize an English noun','singularize','stories','story')],
  [/^escape (?:this )?(?:for (?:a )?)?(?:regex|regexp|regular expression)$/i,
    recipe(escape,'Escape text for a JavaScript regular expression','default','Studio.Work','Studio\\.Work')]
];

// Exact, fully qualified names work for arbitrary reviewed Python or Node
// adapters. Do not infer matches from untrusted descriptions or model output.
const prefix=/^use adapter ((?:pypi|npm):[a-z0-9._-]{1,96}:[a-zA-Z0-9_.]{1,255})\s*:/i;
function parse(text){
  if(typeof text!=='string'||text.length>16000)return;
  const draft=text.trim().replace(/^please\s+/i,'');
  const exact=prefix.exec(draft);
  let hint,key,value;
  if(exact){
    key=exact[1];
    value=draft.slice(exact[0].length).trim();
  }else if(/^use adapter\b/i.test(draft)){
    return {issue:'invalid_adapter'};
  }else{
    const colon=draft.indexOf(':');
    if(colon<1||colon>64)return;
    const header=draft.slice(0,colon).trim().replace(/\s+/g,' ');
    hint=recipes.find(([pattern])=>pattern.test(header))?.[1];
    if(!hint)return;
    key=hint.key;
    value=draft.slice(colon+1).trim();
  }
  if(!value||value.includes('\0')||SECRET.test(draft))return {issue:'invalid_adapter'};
  return {key,value,hint};
}
function matches(plan,hint){
  return !hint||plan.key===hint.key&&plan.version===hint.version&&plan.license===hint.license&&
    plan.archive?.algorithm===hint.algorithm&&plan.archive.checksum===hint.checksum;
}
function checkTemplate(fields,plan){
  if(fields.template===undefined)return;
  const recipe=recipes.find(([,r])=>r.key===fields.template)?.[1];
  if(!recipe||!['source','id','version','entry'].every(k=>recipe[k]===fields[k])||plan&&!matches(plan,recipe))
    throw problem('CONFLICT','The reviewed adapter, license or checksum has changed. Check the package before continuing.',409);
}
function select(intent,data){
  const versions=(data?.capabilities?.versions||[]).filter(v=>v.state==='enabled'&&v.plan.key===intent.key);
  if(versions.length!==1)return;
  const [version]=versions;
  if(!version.operational||!matches(version.plan,intent.hint)||!UUID.test(version.id))return;
  const worker=data.profiles.find(p=>p.id===version.run_profile&&p.worker===version.worker_id&&
    p.task==='custom'&&p.engine==='extension'&&p.state==='ready'&&p.location==='local'&&p.max_usd===0);
  if(!worker)return;
  const args={task:'custom',local_only:true,profile:worker.id,capability_id:version.id,text:intent.value};
  try{
    route(worker,args,data); // Includes current cache, digest, permissions and storage policy.
    return {args,worker,version};
  }catch(err){
    if(!['INVALID_CAPABILITY','BUDGET_EXCEEDED'].includes(err.code))throw err;
  }
}
function action(intent,data){
  if(intent.issue)throw problem('INVALID_CAPABILITY','Enter the full adapter name and one text input after the delimiter.');
  const selected=select(intent,data);
  if(!selected)throw problem('COMPUTE_UNAVAILABLE','No enabled, verified adapter matches this request. Review the capability catalogue.',409);
  return selected.args;
}
function advise(intent,data,mime){
  const base={task:'custom',source:'text',output:'data',privacy:'local',ceiling_usd:0,
    choices:[],install:[],blocked:[],issue:null};
  if(mime||intent.issue)return {...base,issue:mime?'attachment_mismatch':intent.issue};
  const selected=select(intent,data);
  if(!selected){
    // Only a built-in template may prefill a public review. Neither the
    // request nor a user-supplied package name goes into that suggestion.
    const known=(data?.capabilities?.versions||[]).filter(v=>v.plan.key===intent.key&&matches(v.plan,intent.hint));
    const target=known.find(v=>v.state==='enabled')||known.find(v=>v.can_enable)||known.find(v=>v.can_test)||known[0];
    return {...base,issue:'adapter_required',...(target?{review_id:target.id}:
      intent.hint?{adapter:intent.hint}:{})};
  }
  const {worker,version}=selected;
  return {...base,choices:[{kind:'adapter',id:worker.id,model:version.plan.key,provider:worker.engine,
    location:'local',maximum_usd:0,estimate_usd:0,queue:worker.queue,expected_ms:worker.expected_ms,
    version:version.plan.version,verified_at:version.tested_at,
    reason:'Run one approved text function offline. Only the text after the delimiter is passed to the adapter.'}]};
}
module.exports={parse,action,advise,checkTemplate};
