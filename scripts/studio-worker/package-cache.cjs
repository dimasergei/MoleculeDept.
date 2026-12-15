'use strict';
const fs=require('node:fs/promises');
const {constants}=require('node:fs');
const {createHash}=require('node:crypto');
const {identity}=require('./weights-file.cjs');
const {proof}=require('../../lib/studio-capabilities/cache');

function changed(){throw Object.assign(Error('Review the cached adapter.'),{workerCode:'PACKAGE_CHANGED'});}
async function read(file,max=1024*1024){
  const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=await handle.stat({bigint:true});
    if(!stat.isFile()||stat.nlink!==1n||stat.size<=0n||stat.size>Math.min(max,1024*1024))changed();
    const data=Buffer.alloc(Number(stat.size));
    let pos=0;
    while(pos<data.length){
      const {bytesRead}=await handle.read(data,pos,data.length-pos,pos);
      if(!bytesRead)changed();
      pos+=bytesRead;
    }
    if(identity(stat)!==identity(await fs.lstat(file,{bigint:true})))changed();
    return data;
  } finally {await handle.close();}
}
async function inspect(file,digest){
  try{
    const bytes=await read(file);
    // The scanner admits Python wheels and gzip-compressed npm archives.
    const algorithm=bytes[0]===0x1f&&bytes[1]===0x8b?'sha512':'sha256';
    return proof(digest,algorithm,createHash(algorithm).update(bytes).digest('hex'));
  }catch{
    // A damaged/incomplete package only withholds its own readiness.
    return null;
  }
}
module.exports={read,inspect};
