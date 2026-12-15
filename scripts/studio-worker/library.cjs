'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createReadStream}=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const cache=require('../studio-model-cache.cjs');

async function inventory(directory) {
  const root=await fs.realpath(directory);
  const files=await fs.readdir(root,{withFileTypes:true});
  const installed=[],packages=[];
  let used=0;
  for (const f of files) {
    if (!f.isFile()) continue;
    const stat=await fs.lstat(path.join(root,f.name));
    used+=stat.size;
    const extension=/^\.studio-package-([0-9a-f]{64})$/.exec(f.name);
    if(extension&&packages.length<200)packages.push(extension[1]);
    const match=/^([0-9a-f]{64})\.(gguf|safetensors)$/.exec(f.name);
    if (match&&installed.length<100) installed.push({sha256:match[1],format:match[2],bytes:stat.size});
  }
  const disk=await fs.statfs(root);
  return {storage_bytes:used,available_bytes:disk.bavail*disk.bsize,installed,packages};
}
function manifest(p,binding) {
  cache.validate(binding);
  if (p.model.sha256!==binding.sha256 || p.model.bytes!==binding.size ||
      p.model.source!=='https://huggingface.co/'+binding.repository+'/tree/'+binding.revision ||
      p.model.license!==binding.license||binding.license_reviewed!==true) throw Error('Manifest or license mismatch.');
  return {sha256:binding.sha256,revision:binding.revision,repository:binding.repository,file:binding.file,size:binding.size};
}

async function verifyPath(target,spec,signal) {
  const stat=await fs.lstat(target);
  if (!stat.isFile() || stat.size!==spec.size) throw Error('File identity changed.');
  const hash=createHash('sha256');
  for await (const block of createReadStream(target,{signal})) hash.update(block);
  if (hash.digest('hex')!==spec.sha256) throw Error('Unverified weights.');
}

function library(directory,fetchImpl=fetch) {
  return {
    async probe(p,binding) {
      const spec=manifest(p,binding);
      const state=await inventory(directory);
      return p.task==='model-remove'?state.installed.some(m=>m.sha256===spec.sha256&&m.bytes===spec.size):
        state.available_bytes>=spec.size+1024**3||state.installed.some(m=>m.sha256===spec.sha256);
    },
    async run({profile:p,binding,signal,report,route}) {
      const spec=manifest(p,binding);
      const root=await fs.realpath(directory);
      const lock=path.join(root,'.studio-library-lock');
      const target=path.join(root,spec.sha256+path.extname(spec.file));
      await fs.mkdir(lock,{mode:0o700});
      try {
        signal.throwIfAborted();
        if (p.task==='model-remove') {
          await report({stage:'checking'});
          await verifyPath(target,spec,signal);
          signal.throwIfAborted();
          await fs.unlink(target);
          await fs.unlink(target+'.json').catch(e=>{if(e.code!=='ENOENT') throw e;});
          return {state:'completed',text:JSON.stringify({removed:spec.sha256}),metrics:{storage_bytes:(await inventory(root)).storage_bytes}};
        }
        const prior=await inventory(root);
        const exists=prior.installed.some(m=>m.sha256===spec.sha256);
        const record=JSON.stringify({...spec,license:p.model.license,model:p.model.id,version:p.version});
        if (!Number.isSafeInteger(route.storage_limit)||prior.storage_bytes+(exists?0:spec.size)+Buffer.byteLength(record)>route.storage_limit)
          throw Object.assign(Error('Disk quota.'),{workerCode:'STORAGE_LIMIT'});
        await report({stage:exists?'checking':'downloading'});
        const result=await cache.install({...spec,directory:root,signal},fetchImpl);
        const temp=path.join(root,'.record-'+randomUUID());
        await fs.writeFile(temp,record,{flag:'wx',mode:0o600});
        await fs.rename(temp,target+'.json');
        return {state:'completed',text:JSON.stringify(result),metrics:{download_bytes:result.cached?0:spec.size,
          storage_bytes:(await inventory(root)).storage_bytes}};
      } finally { await fs.rmdir(lock); }
    }
  };
}
module.exports={library,inventory,verifyPath};
