#!/usr/bin/env node
'use strict';

// Compare a metadata-only Studio snapshot with the exact checkout tested by
// studio-database-review. No provider client, connection string or remote DDL.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {migrations,directory}=require('../tests/helpers/studio-compute-migrations.cjs');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const query=()=>fs.readFile(path.join(__dirname,'studio-schema.sql'),'utf8');
const validName=/^(?:table\.studio_|routine\.(?:public\.pure_admin_studio_|pure_admin\.(?:studio_|work_)))[a-z0-9_]{1,63}$/;
const legacy=new Set(['routine.public.pure_admin_studio_run_cancel','routine.pure_admin.studio_device_receipt_wake']);
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const check=value=>{if(!value)throw Error('Invalid Studio database review.');};

function split(){
  const files=migrations();
  const first=files.indexOf('20261215001500_studio_resource_policy.sql');
  check(first>0&&files[first-1].endsWith('_studio_admin_mcp.sql'));
  return {before:files.slice(0,first),release:files.slice(first)};
}
async function inputs(){
  const {before,release}=split();
  const entries=await Promise.all([...before,...release].map(async file=>[file,hash(await fs.readFile(path.join(directory,file)))]));
  return {schema:1,query_sha256:hash(await query()),base_sha256:hash(JSON.stringify(entries.slice(0,before.length))),
    release:Object.fromEntries(entries.slice(before.length))};
}
function validate(value){
  check(object(value)&&value.schema===1&&Number.isInteger(value.postgres)&&object(value.objects)&&
    object(value.formatting)&&Array.isArray(value.exposed)&&Object.keys(value.objects).length>0&&
    Object.keys(value.objects).length<=1000&&value.exposed.length<=1000);
  for(const fields of [value.objects,value.formatting]){
    for(const [name,digest] of Object.entries(fields)){
      check(validName.test(name)&&typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest));
      if(fields===value.formatting)check(legacy.has(name)&&Object.hasOwn(value.objects,name));
    }
  }
  check(value.exposed.every(name=>typeof name==='string'&&Object.hasOwn(value.objects,name)));
  return value;
}
function compare(reference,current){
  const expected=validate(reference),observed=validate(current);
  check(!expected.exposed.length);
  const want=expected.objects,have=observed.objects;
  const missing=Object.keys(want).filter(k=>!Object.hasOwn(have,k)).sort();
  const unexpected=Object.keys(have).filter(k=>!Object.hasOwn(want,k)).sort();
  const changed=Object.keys(want).filter(k=>Object.hasOwn(have,k)&&want[k]!==have[k]).sort();
  const formatting=Object.keys(expected.formatting).filter(k=>want[k]===have[k]&&
    expected.formatting[k]!==observed.formatting[k]).sort();
  check(formatting.every(k=>Object.hasOwn(observed.formatting,k)));
  const exposed=observed.exposed.slice().sort();
  return {matches:expected.postgres===observed.postgres&&![missing,unexpected,changed,exposed].some(list=>list.length),
    expected_postgres:expected.postgres,observed_postgres:observed.postgres,objects:Object.keys(have).length,
    missing,unexpected,changed,exposed,formatting};
}
async function save(folder,before,after){
  check(compare(before,before).matches&&compare(after,after).matches);
  check(before.postgres===17&&after.postgres===17);
  const release=await inputs();
  await fs.mkdir(folder,{mode:0o700});
  for(const [key,value] of Object.entries({before,after,release}))
    await fs.writeFile(path.join(folder,key+'.json'),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
}
async function read(filename){
  const stat=await fs.lstat(filename);
  check(stat.isFile()&&stat.size>0&&stat.size<=262144);
  return JSON.parse(await fs.readFile(filename,'utf8'));
}
async function verify(folder,mode,filename){
  check(['before','after'].includes(mode));
  const manifest=await read(path.join(folder,'release.json'));
  check(JSON.stringify(manifest)===JSON.stringify(await inputs()));
  const reference=await read(path.join(folder,mode+'.json'));
  const actual=await read(filename);
  // Accept either psql's unaligned result or a single JSON result row.
  const value=Array.isArray(actual)&&actual.length===1?actual[0]:actual;
  check(reference.postgres===17);
  return compare(reference,value?.studio_metadata??value);
}
async function main([folder,mode,file,...extra]){
  check(!extra.length&&folder&&file);
  const report=await verify(folder,mode,file);
  console.log(JSON.stringify(report,null,2));
  if(!report.matches)process.exitCode=1;
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('Use REVIEW_DIRECTORY before|after SNAPSHOT.json from the same checkout and SQL query.');
  process.exitCode=1;
});
module.exports={compare,inputs,query,save,split,verify};
