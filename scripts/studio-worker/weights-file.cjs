'use strict';

const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {constants}=require('node:fs');

function identity(stat) {
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}
async function verifyPath(target,spec,signal) {
  const handle=await fs.open(target,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const stat=await handle.stat({bigint:true});
    if (!stat.isFile() || Number(stat.size)!==spec.size) throw Error('File identity changed.');
    const hash=createHash('sha256');
    for await (const block of handle.createReadStream({signal,autoClose:false}))hash.update(block);
    if(hash.digest('hex')!==spec.sha256||identity(stat)!==identity(await fs.lstat(target,{bigint:true})))
      throw Error('Unverified weights.');
    return identity(stat);
  } finally {await handle.close();}
}
module.exports={identity,verifyPath};
