'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {recordKey,recordBytes,publishedFile,bundle}=require('../../../lib/studio-compute/weights');
const {recipe}=require('../creative.cjs');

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
module.exports={mounted};
