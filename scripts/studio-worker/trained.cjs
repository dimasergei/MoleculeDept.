'use strict';

// A Studio-trained adapter stays in private Files. Temporarily expose a verified
// copy to one dedicated local renderer. Never enroll it as a shared model.
const fs=require('node:fs/promises');
const path=require('node:path');
const {acquire}=require('./library-lock.cjs');
const {inventory}=require('./library.cjs');
const {inspect,mime}=require('../../lib/studio-compute/lora');
const {UUID,hash}=require('../../lib/studio-compute/protocol');
const exists=file=>fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
function check(ok,workerCode='INVALID_ADAPTER'){
  if(!ok)throw Object.assign(Error('Check the private adapter directory, base and limits.'),{workerCode});
}
function binding(config,b){
  check(typeof config.model_directory==='string'&&path.resolve(config.model_directory)===config.model_directory&&
    b.model_directory===path.join(config.model_directory,'models')&&b.temporary_loras===true&&b.dedicated===true&&
    b.workflow==='render-lora-v1'&&b.retention==='ephemeral'&&b.assets?.checkpoint?.license_reviewed===true);
}
async function privateFolder(dir) {
  const stat=await fs.lstat(dir);
  check(stat.isDirectory()&&stat.uid===process.geteuid()&&(stat.mode&0o077)===0&&await fs.realpath(dir)===dir);
}
async function clear(dir,marker) {
  const match=/^\.([a-f0-9-]{36})\.([0-9a-f]{64})\.tmp$/.exec(marker);
  check(match&&UUID.test(match[1]));
  const source=path.join(dir,marker);
  const spec=await exists(source);
  check(spec?.isFile()&&spec.uid===process.geteuid()&&(spec.mode&0o077)===0&&spec.size<=20*1024**2);
  const target=path.join(dir,match[1]+'.safetensors');
  const file=await exists(target);
  // A second hard link is the receipt that this precise alias belongs to us.
  if(file) {
    check(file.isFile()&&file.ino===spec.ino&&file.dev===spec.dev&&spec.nlink===2&&
      hash(await fs.readFile(source))===match[2]);
    await fs.unlink(target);
  } else check(spec.nlink===1);
  await fs.unlink(source);
}
async function locked(config,b,fn) {
  binding(config,b);
  const root=config.model_directory,folder=path.join(b.model_directory,'loras');
  for(const dir of [root,b.model_directory,folder])await privateFolder(dir);
  const release=await acquire(root);
  try {
    const scratch=path.join(folder,'studio-jobs');
    if(!await exists(scratch))await fs.mkdir(scratch,{mode:0o700});
    await privateFolder(scratch);
    // No other renderer holds this library lock. Recover only our own private
    // temporary copies. Never unlink an unmatched, changed or foreign alias.
    for(const marker of await fs.readdir(scratch))if(marker.startsWith('.')&&marker.endsWith('.tmp'))await clear(scratch,marker);
    check(!(await fs.readdir(scratch)).length);
    return await fn(scratch);
  }finally{await release();}
}
const recover=(config,b)=>locked(config,b,()=>true);
function render(config,ctx,fn){
  const {id,binding:b,profile:p,route,input,signal}=ctx;
  return locked(config,b,async dir=>{
    check(UUID.test(id)&&p.engine==='comfy'&&p.location==='local'&&p.task==='lora-to-image'&&
      b.assets.checkpoint.sha256===p.model.sha256&&route.sha256===p.model.sha256&&
      route.input.mime===mime&&input.length===route.input.bytes&&hash(input)===route.input.sha256);
    inspect(input,{base:route.sha256});
    const state=await inventory(config.model_directory);
    check(Number.isSafeInteger(route.storage_limit)&&input.length===route.storage_bytes&&
      state.storage_bytes+input.length<=route.storage_limit&&state.available_bytes>=input.length+1048576,'STORAGE_LIMIT');
    signal.throwIfAborted();
    const marker='.'+id+'.'+route.input.sha256+'.tmp',source=path.join(dir,marker);
    const handle=await fs.open(source,'wx',0o400);
    try{
      try{await handle.writeFile(input,{signal});await handle.sync();}finally{await handle.close();}
      check(hash(await fs.readFile(source))===route.input.sha256);
      signal.throwIfAborted();
      await fs.link(source,path.join(dir,id+'.safetensors'));
      return await fn();
    }finally{
      try{await clear(dir,marker);}
      catch{throw Object.assign(Error('Review adapter cleanup.'),{uncertain:true,workerCode:'CLEANUP_UNCONFIRMED'});}
    }
  });
}
module.exports={binding,recover,render};
