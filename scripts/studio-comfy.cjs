'use strict';
// For a dedicated local ComfyUI worker. No arbitrary graphs or remote hosts.
const {bytes,metadata} = require('../lib/studio-response-limit');
const {createHash,randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const fs = require('node:fs/promises');

function graph(checkpoint, prompt, seed) {
  return {
    1:{class_type:'CheckpointLoaderSimple',inputs:{ckpt_name:checkpoint}},
    2:{class_type:'CLIPTextEncode',inputs:{text:prompt,clip:['1',1]}},
    3:{class_type:'CLIPTextEncode',inputs:{text:'',clip:['1',1]}},
    4:{class_type:'EmptyLatentImage',inputs:{width:1024,height:1024,batch_size:1}},
    5:{class_type:'KSampler',inputs:{seed,steps:25,cfg:7,sampler_name:'euler',scheduler:'normal',
      denoise:1,model:['1',0],positive:['2',0],negative:['3',0],latent_image:['4',0]}},
    6:{class_type:'VAEDecode',inputs:{samples:['5',0],vae:['1',2]}},
    7:{class_type:'SaveImage',inputs:{images:['6',0],filename_prefix:'Studio'}}
  };
}

async function run({checkpoint,prompt,seed=0,approved=false},fetchImpl=fetch) {
  const signal = AbortSignal.timeout(180000);
  const request = (path,init={}) => fetchImpl('http://127.0.0.1:8188/'+path,{...init,redirect:'error',signal});
  const workflow = graph(checkpoint,prompt,seed);
  const names = [...new Set(Object.values(workflow).map(n=>n.class_type))];
  const infos = await Promise.all(names.map(async name => (await metadata(await request('object_info/'+name)))[name]));
  if (infos.some(info=>!info?.input?.required)) throw Error('Missing workflow dependency');
  const choices = infos[0].input.required.ckpt_name?.[0];
  if (!Array.isArray(choices)) throw Error('Cannot verify installed checkpoints');
  const installed = choices.filter(s=>typeof s==='string' && /^[\w-][\w.-]{0,150}\.safetensors$/.test(s));
  if (!approved) return {template:'sdxl-v1',installed};
  if (!installed.includes(checkpoint) || typeof prompt!=='string' || !prompt.trim() || prompt.length>4000 ||
      !Number.isSafeInteger(seed) || seed<0) throw Error('Check the checkpoint, prompt and seed');
  const submission = await metadata(await request('prompt',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({prompt:workflow,client_id:randomUUID()})}));
  const id = submission.prompt_id;
  if (!/^[a-f0-9-]{36}$/.test(id) || Object.keys(submission.node_errors || {}).length) throw Error('Workflow rejected');
  try {
    while (!signal.aborted) {
      const job = (await metadata(await request('history/'+id)))[id];
      if (!job) { await delay(1000,undefined,{signal}); continue; }
      const image = job.outputs?.['7']?.images?.[0];
      if (job.status?.status_str!=='success' || job.status.completed!==true || image?.type!=='output' ||
          image.subfolder!=='' || !/^Studio_[a-zA-Z0-9_-]+\.png$/.test(image.filename)) throw Error();
      const data = await bytes(await request('view?type=output&filename='+encodeURIComponent(image.filename)), 16*1024*1024);
      const {info} = await require('sharp')(data,{limitInputPixels:1024*1024,failOn:'warning'}).raw().toBuffer({resolveWithObject:true});
      if (data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' || info.width!==1024 || info.height!==1024) throw Error();
      return {id,data,sha256:createHash('sha256').update(data).digest('hex')};
    }
  } catch { /* Never resubmit an uncertain job or interrupt another owner's queue. */ }
  throw Error('Check local ComfyUI job ' + id + ' before retrying');
}

if (require.main===module) {
  const [, , mode,checkpoint,output] = process.argv;
  (async()=>{
    if (mode==='list') return console.log(JSON.stringify(await run({})));
    if (mode!=='render-approved-sdxl' || !output) throw Error('Use list or render-approved-sdxl CHECKPOINT OUTPUT with prompt on stdin');
    await fs.access(output).then(()=>{throw Error('Output exists');},err=>{if(err.code!=='ENOENT') throw err;});
    let prompt='';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) { prompt+=chunk; if(prompt.length>4000) throw Error('Prompt too long'); }
    const {data,...receipt}=await run({approved:true,checkpoint,prompt});
    await fs.writeFile(output,data,{flag:'wx',mode:0o600});
    console.log(JSON.stringify(receipt));
  })().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={run};
