'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {constants}=require('node:fs');

// An advisory lock on an inherited descriptor is released by the OS after a
// crash. On hosts without flock use a private directory and fail closed on
// contention. Never decide that a lock is stale based on its age alone.
async function acquire(root) {
  const handle=await fs.open(path.join(root,'.studio-library.lock'),constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
  try {
    if(!(await handle.stat()).isFile())throw Error('Invalid lock file.');
    await new Promise((resolve,reject)=>{
      const proc=spawn('flock',['-n','3'],{
        env:{PATH:'/usr/bin:/bin'},stdio:['ignore','ignore','ignore',handle.fd],timeout:3000});
      proc.once('error',reject);
      proc.once('exit',code=>code===0?resolve():reject(Object.assign(Error('Library busy.'),{workerCode:'LIBRARY_BUSY'})));
    });
    return ()=>handle.close();
  } catch(error) {
    await handle.close();
    if(error.code!=='ENOENT')throw error;
    const folder=path.join(root,'.studio-library-lock');
    await fs.mkdir(folder,{mode:0o700});
    return ()=>fs.rmdir(folder);
  }
}
module.exports={acquire};
