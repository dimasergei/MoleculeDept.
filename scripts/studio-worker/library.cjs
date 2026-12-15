'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const cache=require('../studio-model-cache.cjs');
const {identity,verifyPath}=require('./weights-file.cjs');
const {acquire}=require('./library-lock.cjs');
const weights=require('../../lib/studio-compute/weights');
const {publishedFile}=weights;
const exists=async name=>fs.lstat(name,{bigint:true}).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
const descriptor=(root,id)=>path.join(root,'.studio-set-'+id+'.json');
const stamp=s=>s.dev+':'+s.ino;
const fail=code=>{throw Object.assign(Error('Model library verification failed.'),{workerCode:code});};

async function readSet(root,id) {
  const name=descriptor(root,id);
  const stat=await exists(name);
  if(!stat?.isFile()||stat.size>65536n)fail('INVALID_MANIFEST');
  const row=JSON.parse(await fs.readFile(name,'utf8'));
  const set=weights.bundle(row.model,row.version,row.files);
  if(id!==set.id||!Array.isArray(row.stamps)||row.stamps.length!==set.files.length||
     !Number.isFinite(Date.parse(row.verified_at)))fail('INVALID_MANIFEST');
  let current=true;
  for(const [index,file] of set.files.entries()) {
    const {filename,key}=publishedFile(file);
    const original=await exists(path.join(root,filename));
    const link=await exists(path.join(root,key));
    if(!original?.isFile()||!link?.isFile()||original.size!==BigInt(file.size)||stamp(original)!==stamp(link)||
       identity(link)!==row.stamps[index]||await fs.realpath(path.join(root,key))!==path.join(root,key))
      current=false;
  }
  return {...set,verified_at:row.verified_at,current};
}

async function inventory(directory) {
  const root=await fs.realpath(directory);
  const installed=[],packages=[],sets=[],seen=new Set();
  let used=0,count=0;
  async function walk(dir,depth) {
    const entries=await fs.opendir(dir);
    for await(const f of entries) {
      if(++count>25000||depth>8) fail('INVENTORY_LIMIT');
      const name=path.join(dir,f.name);
      const stat=await exists(name);
      if(!stat)continue;
      if(stat.isDirectory()) {await walk(name,depth+1);continue;}
      if(!stat.isFile())fail('UNSAFE_LIBRARY_PATH');
      if(!seen.has(stamp(stat))) {used+=Number(stat.size);seen.add(stamp(stat));}
      if(depth)continue;
      const extension=/^\.studio-package-([0-9a-f]{64})$/.exec(f.name);
      if(extension&&packages.length<200){
        const proof=await require('./package-cache.cjs').inspect(name,extension[1]);
        if(proof)packages.push(proof);
      }
      const match=/^([0-9a-f]{64})\.(gguf|safetensors)$/.exec(f.name);
      if(match)installed.push({sha256:match[1],format:match[2],bytes:Number(stat.size)});
      const id=/^\.studio-set-([0-9a-f]{64})\.json$/.exec(f.name)?.[1];
      if(id)sets.push(await readSet(root,id));
    }
  }
  await walk(root,0);
  const disk=await fs.statfs(root);
  return {storage_bytes:used,available_bytes:disk.bavail*disk.bsize,installed,packages,sets};
}

function manifest(p,binding) {
  const set=weights.identity(p.model.id,p.version,weights.reviewed(binding),p.model);
  if(set.id!==p.weights?.id)fail('INVALID_MANIFEST');
  return set;
}
async function folder(root,name) {
  const dir=path.join(root,name);
  try{await fs.mkdir(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  if(!(await fs.lstat(dir)).isDirectory()||await fs.realpath(dir)!==dir)fail('UNSAFE_LIBRARY_PATH');
  return dir;
}
async function publish(root,file) {
  const {folder:sub,filename}=publishedFile(file);
  const target=path.join(await folder(await folder(root,'models'),sub),filename);
  const source=path.join(root,filename);
  try{await fs.link(source,target);}catch(e){if(e.code!=='EEXIST')throw e;}
  const [a,b]=await Promise.all([exists(source),exists(target)]);
  if(!a?.isFile()||!b?.isFile()||stamp(a)!==stamp(b)||Number(a.size)!==file.size)fail('WEIGHT_CONFLICT');
  return identity(a);
}
async function materialize(root,set,state,ctx,fetchImpl) {
  const {signal,report,route}=ctx;
  const same=state.sets.find(v=>v.model===set.model&&v.version===set.version);
  if(same&&same.id!==set.id)fail('VERSION_CONFLICT');
  const missing=set.files.filter(file=>!state.installed.some(m=>m.sha256===file.sha256&&m.bytes===file.size));
  const needed=missing.reduce((n,f)=>n+f.size,0);
  if(route.weights?.id!==set.id||!Number.isSafeInteger(route.download_limit)||!Number.isSafeInteger(route.storage_bytes)||
    !Number.isSafeInteger(route.download_bytes)||needed>route.storage_bytes||
    missing.some(f=>f.size>Math.min(route.download_limit,route.download_bytes)))fail('DOWNLOAD_LIMIT');
  // Reserve space for the largest possible serialized receipt during publish.
  const receiptBytes=Buffer.byteLength(JSON.stringify(set))+1024+set.files.length*160;
  if(!Number.isSafeInteger(route.storage_limit)||state.storage_bytes+needed+receiptBytes>route.storage_limit)
    fail('STORAGE_LIMIT');
  if(state.available_bytes<needed+receiptBytes+(needed?1024**3:0))fail('INSUFFICIENT_STORAGE');
  let downloaded=0;
  // A failed download may leave individually verified blobs. The version
  // record is the commit point. A resumed installation rechecks and reuses them.
  for(const [index,spec] of set.files.entries()) {
    signal.throwIfAborted();
    await report({stage:missing.includes(spec)?'downloading':'checking',percent:Math.floor(index*100/set.files.length)});
    const allow=missing.includes(spec);
    const result=await cache.install({...spec,directory:root,signal},allow?fetchImpl:()=>fail('DOWNLOAD_LIMIT'));
    if(!result.cached)downloaded+=spec.size;
  }
  const stamps=[];
  for(const file of set.files) {
    signal.throwIfAborted();
    stamps.push(await publish(root,file));
  }
  const record=JSON.stringify({...set,verified_at:new Date().toISOString(),stamps});
  if(Buffer.byteLength(record)>receiptBytes)fail('STORAGE_LIMIT');
  const temp=path.join(root,'.record-'+randomUUID());
  await fs.writeFile(temp,record,{flag:'wx',mode:0o600});
  try {
    signal.throwIfAborted();
    await fs.rename(temp,descriptor(root,set.id));
  } finally {await fs.unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  if(!(await readSet(root,set.id)).current)fail('WEIGHT_CONFLICT');
  return {summary:{installed:set.id,version:set.version,files:set.files.length,cached:downloaded===0},downloaded};
}

async function remove(root,set,state,ctx) {
  const {report,signal}=ctx;
  await report({stage:'checking'});
  const record=state.sets.find(m=>m.id===set.id);
  if(!record?.current)fail('MODEL_CHANGED');
  const others=state.sets.filter(x=>x.id!==set.id);
  const targets=[];
  let retained=0;
  for(const file of set.files) {
    const {filename,key}=publishedFile(file);
    const source=path.join(root,filename);
    await verifyPath(source,file,signal);
    // A version can share any number of immutable dependencies with another.
    // Only remove an alias or blob after the very last reference is released.
    const matches=others.flatMap(x=>x.files).filter(x=>x.sha256===file.sha256);
    if(!matches.some(x=>publishedFile(x).key===key))targets.push(path.join(root,key));
    if(!matches.length)targets.push(source);
    else retained++;
  }
  signal.throwIfAborted();
  await report({stage:'cleanup'});
  signal.throwIfAborted();
  try {
    for(const target of targets)await fs.unlink(target);
    await fs.unlink(descriptor(root,set.id));
  }catch{
    throw Object.assign(Error('Removal interrupted.'),{uncertain:true});
  }
  return {summary:{removed:set.id,version:set.version,retained_shared_files:retained},downloaded:0};
}
function library(directory,fetchImpl=fetch) {
  return {
    async probe(p,binding) {
      const set=manifest(p,binding);
      const state=await inventory(directory);
      const match=state.sets.find(m=>m.model===set.model&&m.version===set.version);
      if(p.task==='model-remove')return match?.id===set.id&&match.current;
      if(match&&match.id!==set.id)return false;
      const missing=set.files.filter(f=>!state.installed.some(m=>m.sha256===f.sha256&&m.bytes===f.size));
      return !missing.length||state.available_bytes>=missing.reduce((n,f)=>n+f.size,1024**3);
    },
    async run(ctx) {
      const set=manifest(ctx.profile,ctx.binding);
      if(ctx.route.weights?.id!==set.id)fail('INVALID_MANIFEST');
      const root=await fs.realpath(directory),release=await acquire(root);
      try {
        ctx.signal.throwIfAborted();
        const state=await inventory(root);
        const {summary,downloaded}=ctx.profile.task==='model-remove'?
          await remove(root,set,state,ctx):await materialize(root,set,state,ctx,fetchImpl);
        const after=await inventory(root);
        return {state:'completed',text:JSON.stringify(summary),metrics:{download_bytes:downloaded,storage_bytes:after.storage_bytes}};
      }finally{await release();}
    }
  };
}
module.exports={library,inventory,verifyPath,readSet};
