'use strict';
// Explicit deployment-time operation only. Never invoked from a request.
const path=require('node:path');
const fs=require('node:fs/promises');
const {install}=require('./studio-model-cache.cjs');
const {load,weights,tokens,verify}=require('../lib/studio-knowledge/encoder');
const {bytes}=require('../lib/studio-response-limit');
async function setup(directory) {
  const receipt=await install({directory,...weights});
  const dest=path.join(directory,tokens.file);
  try{await fs.lstat(dest);}
  catch(error){
    if(error.code!=='ENOENT')throw error;
    const response=await fetch('https://huggingface.co/'+weights.repository+'/raw/'+weights.revision+'/'+tokens.file,
      {credentials:'omit',redirect:'error',signal:AbortSignal.timeout(30000)});
    await fs.writeFile(dest,verify(await bytes(response,tokens.size),tokens),{flag:'wx',mode:0o600});
  }
  const model=await load(directory);
  const sample=model.encode('Studio knowledge');
  if(sample.length!==64||!sample.some(Boolean))throw Error('Empty embeddings');
  return {encoder:model.name,dimensions:sample.length,receipt,tokenizer_sha256:tokens.sha256};
}
if(require.main===module){
  if(process.argv[2]!=='install-approved'||!process.argv[3])throw Error('Expected install-approved DIRECTORY');
  setup(process.argv[3]).then(r=>console.log(JSON.stringify(r))).catch(()=>{
    console.error('Could not verify the reviewed local embedding model and tokenizer.');process.exitCode=1;
  });
}
module.exports={setup};
