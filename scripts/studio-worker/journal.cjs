'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {createHmac,randomUUID,timingSafeEqual}=require('node:crypto');
const {UUID,TOKEN}=require('../../lib/studio-compute/protocol');
const {stable}=require('../../lib/studio-compute/profiles');

// Private directory on durable local storage, independent from any mounted
// model volume. Files hold resource identifiers, never inputs or credentials.
function journal(directory,secret) {
  if (!TOKEN.test(secret||'')||!path.isAbsolute(directory||'')) throw Error('Private journal required.');
  function file(id) {
    if(!UUID.test(id))throw Error('Invalid job ID.');
    return path.join(directory,id+'.json');
  }
  const sign=data=>createHmac('sha256',secret).update('studio-compute-journal-v1\n'+stable(data)).digest();
  async function check() {
    const stat=await fs.lstat(directory);
    if(!stat.isDirectory()||(stat.mode&0o077)||stat.uid!==process.getuid())throw Error('Unsafe worker journal.');
    return true;
  }
  async function read(id) {
    await check();
    const target=file(id),stat=await fs.lstat(target);
    if(!stat.isFile()||stat.size>8192||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('Unsafe worker record.');
    const {record,mac}=JSON.parse(await fs.readFile(target,'utf8'));
    if(record?.id!==id||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac,'hex'),sign(record)))
      throw Error('Untrusted worker record.');
    return record;
  }
  async function write(record,create=false) {
    await check();
    const target=file(record.id),temp=path.join(directory,'.tmp-'+randomUUID());
    const contents=JSON.stringify({record,mac:sign(record).toString('hex')});
    if(Buffer.byteLength(contents)>8192) throw Error('Oversized worker record.');
    const handle=await fs.open(temp,'wx',0o600);
    try {
      await handle.writeFile(contents);await handle.sync();await handle.close();
      if(create) await fs.link(temp,target);
      else {
        const before=await read(record.id);
        if (before.fingerprint!==record.fingerprint||before.name!==record.name||before.created!==record.created||
            before.closed&&!record.closed) throw Error('Worker record changed.');
        await fs.rename(temp,target);
      }
      const dir=await fs.open(directory,'r');
      try {await dir.sync();} finally {await dir.close();}
    } finally {await handle.close();await fs.unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  }
  async function* entries(invalid) {
    await check();
    for (const name of await fs.readdir(directory)) {
      if(!name.endsWith('.json'))continue;
      let record;
      try {record=await read(name.slice(0,-5));}
      catch(error){
        if(!invalid)throw error;
        invalid(error);continue;
      }
      yield record;
    }
  }
  return {check,read,write,entries};
}
module.exports={journal};
