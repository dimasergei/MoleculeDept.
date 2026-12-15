'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {recordKey,recordBytes,publishedFile,bundle}=require('../../../lib/studio-compute/weights');
const {recipe}=require('../creative.cjs');

const {createHash}=require('node:crypto');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {identity}=require('../weights-file.cjs');

// Use a private snapshot. The shared volume may change while the model is
// running, so a successful hash of its path alone is insufficient.
async function snapshot(root,file,directory,signal) {
  const {key,filename}=publishedFile(file);
  return copy(path.join(root,key),file,path.join(directory,filename),signal);
}
async function copy(source,file,target,signal) {
  check(await fs.realpath(source)===source);
  const handle=await fs.open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const first=await handle.stat({bigint:true});
    check(first.isFile()&&Number(first.size)===file.size);
    const hash=createHash('sha256');
    let size=0;
    const stream=new Transform({transform(chunk,encoding,done){
      size+=chunk.length;
      if(size>file.size)return done(Error('The weight file changed.'));
      hash.update(chunk);
      done(null,chunk);
    }});
    await pipeline(handle.createReadStream({autoClose:false}),stream,
      require('node:fs').createWriteStream(target,{mode:0o400,flags:'wx'}),{signal});
    check(size===file.size&&hash.digest('hex')===file.sha256&&
      identity(first)===identity(await fs.lstat(source,{bigint:true})));
    return target;
  }finally{await handle.close();}
}
function check(ok){if(!ok)throw Error('Unverified volume version.');}
async function mounted(profile,binding,root='/runpod-volume') {
  const id=binding.volume_set;
  if(!id)return;
  // The reviewed image pins a complete library version. A retirement
  // marker takes precedence, even if every file is still on the volume.
  const marker=path.join(root,recordKey(id,true));
  const present=await fs.lstat(marker).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  check(!present);
  const name=path.join(root,recordKey(id));
  check(await fs.realpath(name)===name);
  const handle=await fs.open(name,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let bytes;
  try{
    const stat=await handle.stat();
    check(stat.isFile()&&stat.size>0&&stat.size<=65536);
    const data=Buffer.alloc(stat.size+1);
    const {bytesRead}=await handle.read(data,0,data.length,0);
    check(bytesRead===stat.size);
    bytes=data.subarray(0,stat.size);
  }finally{await handle.close();}
  const row=JSON.parse(bytes.toString('utf8'));
  const set=bundle(row.model,row.version,row.files);
  check(set.id===id&&recordBytes(set).equals(bytes)&&profile.model.id===set.model&&profile.version===set.version);
  if(profile.engine==='comfy'){
    const {dependencies}=recipe(profile.task,binding,{id:'00000000-0000-0000-0000-000000000000'});
    check(dependencies.length===set.files.length);
    for(const file of set.files) {
      const asset=dependencies.find(d=>d.key===file.slot);
      check(asset&&asset.sha256===file.sha256&&asset.size===file.size&&asset.license===file.license&&
        asset.filename===publishedFile(file).filename&&asset.source===file.repository+'@'+file.revision);
    }
  }else if(profile.engine==='compatible'&&binding.gguf){
    check(set.files[0].slot==='gguf'&&set.files[0].sha256===profile.model.sha256&&
      set.files[0].license===profile.model.license&&
      (profile.task==='vision'?set.files.length===2&&set.files[1].slot==='projector':set.files.length===1));
    return set;
  }else throw Error('Unsupported volume runtime.');
}

// ComfyUI may load models well after the initial probe and create directories
// below its model root. Expose only private, verified copies to the graph.
async function comfyModels(profile,binding,signal,root='/runpod-volume'){
  check(profile.engine==='comfy'&&binding.model_directory==='/runpod-volume/models');
  const {dependencies}=recipe(profile.task,binding,{id:'00000000-0000-0000-0000-000000000000'});
  const directory=await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(),'studio-models-'));
  const clear=()=>fs.rm(directory,{force:true,recursive:true});
  try{
    const disk=await fs.statfs(directory,{bigint:true});
    const bytes=dependencies.reduce((n,f)=>n+BigInt(f.size),0n);
    check(disk.bavail*disk.bsize>=bytes+(128n<<20n));
    for(const file of dependencies){
      signal.throwIfAborted();
      const folder=path.join(directory,file.folder);
      const source=path.join(root,'models',file.folder,file.filename);
      await fs.mkdir(folder,{mode:0o700,recursive:true});
      await copy(source,file,path.join(folder,file.filename),signal);
    }
    await mounted(profile,binding,root);
    signal.throwIfAborted();
    return {directory,clear};
  }catch(error){await clear();throw error;}
}
module.exports={mounted,snapshot,comfyModels};
