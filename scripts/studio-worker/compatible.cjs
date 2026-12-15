'use strict';

// A separate operator process reviews an existing self-hosted deployment.
// Never import provider settings, credentials or endpoints from a Work turn.
const fs=require('node:fs/promises');
const {origin}=require('./client.cjs');
const {headers,modelId,listing,proof}=require('./self-hosted.cjs');
const {inference}=require('./inference.cjs');
const {configure}=require('../studio-worker.cjs');
const {ID,SHA,ENGINES,digest,profile}=require('../../lib/studio-compute/profiles');
const {SECRET}=require('../../lib/studio-compute/patterns');
const {metadata}=require('../../lib/studio-response-limit');
function check(ok){if(!ok)throw Error('Review the self-hosted server, model and compatibility evidence.');}
function fields(value,allowed){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)));
}
function address(value){
  check(typeof value==='string'&&origin(value)===value.replace(/\/$/,''));
  return origin(value);
}
function connect(value,env){
  fields(value,['origin','owner_authorized','self_hosted','no_provider_charge','upstream_disabled','key_env','key_sha256']);
  const config={...value,origin:address(value.origin)};
  // Commercial inference accounts have separate pricing and consent flows.
  check(!/(^|\.)(openai\.com|venice\.ai|openrouter\.ai|api\.runpod\.(?:ai|io))\.?$/i.test(new URL(config.origin).hostname));
  check(config.owner_authorized===true&&config.self_hosted===true&&config.no_provider_charge===true&&config.upstream_disabled===true);
  headers(config,env);
  return config;
}
async function discover(connection,{env=process.env,fetchImpl=fetch,signal=AbortSignal.timeout(15000)}={}){
  const b=connect(connection,env);
  const res=await fetchImpl(b.origin+'/v1/models',{signal,credentials:'omit',redirect:'error',
    headers:headers(b,env),cache:'no-store'});
  if(!res.ok){await res.body?.cancel();check(false);}
  return listing(await metadata(res),b,env);
}
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const label=v=>typeof v==='string'&&ID.test(v)&&!SECRET.test(v);
async function prepare(review,{env=process.env,fetchImpl=fetch,signal=AbortSignal.timeout(600000)}={}){
  fields(review,['server','worker','connection','profiles','storage_origin']);
  const {worker,connection}=review;
  const endpoint=connect(connection,env),server=address(review.server);
  check(label(worker)&&server!==endpoint.origin&&Array.isArray(review.profiles)&&integer(review.profiles.length,1,80));
  const settings={worker,server,profiles:[],bindings:{}};
  if(review.storage_origin!==undefined){
    settings.storage_origin=address(review.storage_origin);
    check(settings.storage_origin!==endpoint.origin);
  }
  const location=new URL(endpoint.origin).hostname==='127.0.0.1'?'local':'private';
  for(const row of review.profiles){
    fields(row,['id','model','listing_sha256','task','version','license','license_reviewed','seconds','context_length','max_output']);
    const {id,model,listing_sha256,task,version,license,seconds,context_length,max_output}=row;
    const vector=task==='embeddings'||task==='reranking';
    check(label(id)&&!Object.hasOwn(settings.bindings,id)&&modelId(model)&&ENGINES.compatible.includes(task)&&
      typeof listing_sha256==='string'&&SHA.test(listing_sha256)&&row.license_reviewed===true&&
      typeof version==='string'&&/^[a-z0-9][a-z0-9_.+-]{0,63}$/i.test(version)&&!SECRET.test(version)&&
      typeof license==='string'&&/^[a-z0-9][a-z0-9_.+ -]{0,79}$/i.test(license)&&!SECRET.test(license)&&
      integer(seconds,10,600)&&integer(context_length,256,1000000)&&
      (vector?max_output==null:integer(max_output,1,Math.min(context_length-128,8192)))&&
      (!['embeddings','vision'].includes(task)||settings.storage_origin));
    const item={id,model,engine:'compatible',task,version,license,seconds,location,max_usd:0,
      metadata:{context_length,...(max_output?{max_output}:{})}};
    if(endpoint.key_env)check(!JSON.stringify(item).includes(env[endpoint.key_env]));
    settings.profiles.push(item);
    settings.bindings[id]={...endpoint,license_reviewed:true,listing_sha256};
  }
  const engine=inference({env,fetchImpl});
  for(const row of settings.profiles){
    const binding=settings.bindings[row.id];
    const p=profile({...row,worker,binding_hash:digest(binding)});
    const observed=await engine.exercise(p,binding,signal);
    Object.assign(binding,{observed,verified_task:p.task,test_sha256:proof(p,binding,observed)});
    // Detect listing drift during the test before issuing a deployment.
    await engine.discover(p,binding,signal);
  }
  configure(settings);
  return settings;
}
async function main([mode,file,target,...extra]){
  check(file&&!extra.length&&(mode==='discover'&&!target||mode==='prepare'&&target));
  const stat=await fs.lstat(file);
  check(stat.isFile()&&stat.size>0&&stat.size<=131072);
  const value=JSON.parse(await fs.readFile(file,'utf8'));
  if(mode==='discover')return console.log(JSON.stringify(await discover(value),null,2));
  const result=await prepare(value);
  await fs.writeFile(target,JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({worker:result.worker,verified:result.profiles.map(r=>r.id)}));
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('Use discover CONNECTION.json or prepare REVIEW.json NEW_WORKER.json. Check authorization, identity, limits and model tests.');
  process.exitCode=1;
});
module.exports={discover,prepare};
