'use strict';

// Compile several operator-owned configs into the exact server projection.
// Signing keys travel separately. Do not log env values, paths or bindings.
const fs=require('node:fs/promises');
const path=require('node:path');
const {configure}=require('../studio-worker.cjs');
const {origin}=require('./client.cjs');
const {encode,catalogue,configuration}=require('../../lib/studio-compute/worker-config');
const {digest}=require('../../lib/studio-compute/profiles');
const {SECRET}=require('../../lib/studio-compute/payload');
function check(ok){if(!ok)throw Error('Check active workers, origins, profile IDs and signing keys.');}
function summary({profiles,libraries=[]}){
  const workers=[...new Set([...profiles,...libraries].map(p=>p.worker))].sort();
  const slots=libraries.reduce((n,p)=>n+p.slots,0);
  const publicHash=digest({profiles:profiles.map(p=>p.fingerprint).sort(),libraries:libraries.map(digest).sort()});
  return {workers,profiles:profiles.length,libraries:libraries.length,slots,catalogue_sha256:publicHash};
}
function compile(inputs) {
  check(Array.isArray(inputs)&&inputs.length>0&&inputs.length<=80);
  const rows=inputs.map(configure);
  check(new Set(rows.map(r=>r.worker)).size===rows.length);
  for(const field of ['server','storage_origin']){
    const values=rows.filter(r=>r[field]!==undefined).map(r=>origin(r[field]));
    check(new Set(values).size<=1);
  }
  const profiles=rows.flatMap(r=>r.profiles),libraries=rows.map(r=>r.model_library).filter(Boolean);
  // A static public projection must not carry assignments or API keys.
  check(!SECRET.test(JSON.stringify([profiles,libraries])));
  const env={STUDIO_COMPUTE_PROFILES:encode(profiles),STUDIO_COMPUTE_LIBRARIES:encode(libraries)};
  const expected=summary(catalogue(env));
  check(expected.workers.length===rows.length);
  const bytes=Object.fromEntries(Object.entries(env).map(([k,v])=>[k,Buffer.byteLength(v)]));
  return {env,report:{...expected,bytes}};
}
function verify(env,expected){
  const config=configuration(env);
  check(config.configured&&!config.invalid);
  const status=summary(config);
  check(typeof expected==='string'&&expected===status.catalogue_sha256);
  return {...status,verified:true};
}
async function main([mode,target,...files]){
  if(mode==='check'){
    check(!files.length);
    return verify(process.env,target);
  }
  check(mode==='compile'&&target&&files.length>0&&files.length<=80);
  const inputs=[];
  for(const filename of files){
    const file=await fs.lstat(filename);
    check(file.isFile()&&file.size>0&&file.size<=1024*1024);
    inputs.push(JSON.parse(await fs.readFile(filename,'utf8')));
  }
  const {env,report}=compile(inputs);
  await fs.mkdir(target,{mode:0o700});
  for(const [name,value] of Object.entries(env))
    await fs.writeFile(path.join(target,name),value,{mode:0o600,flag:'wx'});
  await fs.writeFile(path.join(target,'inventory.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});
  return report;
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(()=>{
  console.error('Use compile NEW_DIRECTORY WORKER.json [...] or check CATALOGUE_SHA256 with the server variables provided privately. Check origins, profile IDs and distinct worker keys.');
  process.exitCode=1;
});
module.exports={compile,verify};
