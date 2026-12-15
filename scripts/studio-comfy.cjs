'use strict';

// Local operator utility. Listing a filename never authorizes loading it.
// Rendering uses the same offline runtime, provenance, schema, prompt ID,
// cancellation and raster checks as the signed Studio Work engine.
const {metadata}=require('../lib/studio-response-limit');
const {validateInput}=require('../lib/studio-compute/payload');
const {hash}=require('../lib/studio-compute/protocol');
const {comfy}=require('./studio-worker/comfy.cjs');
const {discover}=require('./studio-worker/comfy-dependencies.cjs');
const {asset}=require('./studio-worker/creative.cjs');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const origin='http://127.0.0.1:8188';
const workflow='sdxl-v1',task='text-to-image';
const invalid=()=>{throw Error('Review the SDXL binding, checkpoint, prompt and seed.');};

async function run({checkpoint,prompt,seed=0,approved=false,binding},fetchImpl=fetch) {
  if(approved!==true){
    const signal=AbortSignal.timeout(15000);
    const names=await discover({get:async route=>metadata(await fetchImpl(origin+route,{
      method:'GET',credentials:'omit',cache:'no-store',redirect:'error',signal
    }))},signal,'CheckpointLoaderSimple');
    if(!names.CheckpointLoaderSimple)throw Error('Cannot inspect the installed checkpoints.');
    return {template:workflow,installed:names.CheckpointLoaderSimple,verified:false};
  }
  const b=structuredClone(binding);
  if(!b||b.origin!==origin||b.workflow!==workflow||b.isolated!==undefined||
    typeof b.model_directory!=='string'||!path.isAbsolute(b.model_directory)||
    !b.assets?.checkpoint||Object.keys(b.assets).length!==1||
    (b.width??1024)!==1024||(b.height??1024)!==1024||typeof prompt!=='string'||prompt.length>4000||
    !Number.isSafeInteger(seed)||seed<0||seed>2147483647)invalid();
  const spec=asset('checkpoint',b.assets.checkpoint);
  if(spec.filename!==checkpoint||b.model_directory!==await fs.realpath(b.model_directory))invalid();
  const args={task,text:prompt,seed};
  validateInput(args);
  const profile={task,engine:'comfy',version:workflow,model:{sha256:spec.sha256,license:spec.license}};
  const id=randomUUID(),signal=AbortSignal.timeout(180000);
  let review=false;
  try{
    const worker=comfy({fetchImpl,Socket:null});
    const result=await worker.run({id,binding:b,profile,args,signal,route:{operation:task},
      report:async()=>{},telemetry:event=>{if(event.state==='review_required')review=true;}});
    if(result.state!=='completed'||result.artifact?.mime!=='image/png')invalid();
    const {data}=result.artifact;
    return {id,data,sha256:hash(data),model_sha256:spec.sha256,...(review?{review_history:true}:{})};
  }catch(error){
    throw Object.assign(Error('Check local ComfyUI job '+id+' before retrying.'),{uncertain:error.uncertain===true});
  }
}

async function main([mode,checkpoint,output,config,...extra]=process.argv.slice(2)){
  if(mode==='list'&&!checkpoint)return run({});
  if(mode!=='render-approved-sdxl'||!output||extra.length||!/^[\w-][\w.-]{0,150}\.safetensors$/.test(checkpoint))
    throw Error('Use list or render-approved-sdxl CHECKPOINT OUTPUT BINDING.json with the prompt on stdin.');
  await fs.lstat(output).then(invalid,err=>{if(err.code!=='ENOENT')throw err;});
  const file=config||checkpoint+'.studio.json';
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.size>65536)invalid();
  const binding=JSON.parse(await fs.readFile(file,'utf8'));
  let prompt='';
  process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin){prompt+=chunk;if(prompt.length>4000)invalid();}
  const {data,...receipt}=await run({approved:true,checkpoint,prompt,binding});
  await fs.writeFile(output,data,{flag:'wx',mode:0o600});
  return receipt;
}
if(require.main===module)main().then(receipt=>console.log(JSON.stringify(receipt))).catch(error=>{
  // A file parser or HTTP library may attach private data to its message.
  console.error(/^Check local ComfyUI job [a-f0-9-]{36} before retrying\.$/.test(error.message)?error.message:
    'Check the dedicated offline server and the reviewed SDXL binding. Use list or render-approved-sdxl CHECKPOINT OUTPUT BINDING.json.');
  process.exitCode=1;
});
module.exports={run};
