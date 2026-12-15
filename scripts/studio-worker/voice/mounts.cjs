'use strict';

// No directories are exposed to the container. Only these reviewed regular
// model files can cross the boundary. Check every digest again in the guest.
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {files}=require('./weights.json');
function invalid(){throw Error('Check the private Chatterbox directory and locked file digests.');}
function validPath(root) {
  return process.platform==='linux'&&typeof root==='string'&&/^\/[A-Za-z0-9_./-]{1,480}$/.test(root)&&
    root===path.resolve(root)&&!/^\/(?:dev|sys|proc|run)(?:\/|$)/.test(root);
}
async function mounts(root,signal) {
  if(!validPath(root))invalid();
  const args=[];
  for(const dir of [root,path.join(root,'onnx')]){
    const stat=await fs.lstat(dir);
    if(!stat.isDirectory()||stat.uid!==process.geteuid()||(stat.mode&0o777)!==0o700||await fs.realpath(dir)!==dir)invalid();
  }
  for(const [name,pin] of Object.entries(files)){
    signal?.throwIfAborted();
    const source=path.join(root,name);
    const stat=await fs.lstat(source);
    if(!stat.isFile()||stat.nlink!==1||stat.uid!==process.geteuid()||(stat.mode&0o777)!==0o444||
      stat.size!==pin.size||await fs.realpath(source)!==source)invalid();
    const handle=await fs.open(source,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
    try {
      const digest=createHash('sha256');
      for await(const chunk of handle.createReadStream({autoClose:false,signal,highWaterMark:1024*1024}))digest.update(chunk);
      const current=await fs.lstat(source);
      if(digest.digest('hex')!==pin.sha256||current.ino!==stat.ino||current.dev!==stat.dev||current.ctimeMs!==stat.ctimeMs)invalid();
    } finally {await handle.close();}
    args.push('--mount=type=bind,source='+source+',target=/opt/weights/'+name+',readonly');
  }
  return args;
}
module.exports={validPath,mounts};
