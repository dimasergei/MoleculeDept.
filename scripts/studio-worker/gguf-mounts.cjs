'use strict';

const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {validPath}=require('./voice/mounts.cjs');
const {acquire}=require('./library-lock.cjs');
const {readSet}=require('./library.cjs');
const {recordBytes,recordKey,publishedFile}=require('../../lib/studio-compute/weights');

function check(ok){if(!ok)throw Error('Use a verified local model library.');}

async function current(root,set){
  check(validPath(root)&&process.geteuid()>0&&await fs.realpath(root)===root);
  const dir=await fs.lstat(root);
  check(dir.isDirectory()&&dir.uid===process.geteuid()&&(dir.mode&0o777)===0o700);
  const version=await readSet(root,set.id);
  check(version.current&&recordBytes(version).equals(recordBytes(set)));
  return version;
}
async function withMounts(root,set,signal,run,creative){
  const mount=(source,key)=>'--mount=type=bind,source='+source+',target=/runpod-volume/'+key+',readonly';
  await current(root,set);
  const release=await acquire(root);
  let dir;
  try{
    signal?.throwIfAborted();
    await current(root,set);
    const mounts=[];
    for(const file of set.files){
      check(creative?!['gguf','projector','weights'].includes(file.slot):['gguf','projector'].includes(file.slot));
      const {key}=publishedFile(file);
      const source=path.join(root,key);
      const stat=await fs.lstat(source);
      check(stat.isFile()&&stat.uid===process.geteuid()&&(stat.mode&0o022)===0&&
        stat.size===file.size&&await fs.realpath(source)===source);
      mounts.push(mount(source,key));
    }
    // The receipt contains public model metadata only. Local filesystem
    // stamps, paths and all other versions stay outside the guest.
    dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-set-'));
    check(validPath(dir)&&await fs.realpath(dir)===dir);
    const receipt=path.join(dir,'receipt');
    await fs.writeFile(receipt,recordBytes(set),{flag:'wx'});
    await fs.chmod(receipt,0o444);
    mounts.push(mount(receipt,recordKey(set.id)));
    return await run(mounts);
  } finally {
    try{if(dir)await fs.rm(dir,{recursive:true,force:true});}finally{await release();}
  }
}
const withFiles=(root,set,signal,run)=>withMounts(root,set,signal,run,false);
const withCreativeFiles=(root,set,signal,run)=>withMounts(root,set,signal,run,true);
module.exports={current,withFiles,withCreativeFiles};
