'use strict';

// Each newly installed version must actually load and execute before the
// worker offers it for activation. Only public synthetic inputs are used.
// The result stays in memory and is never attached to an owner conversation.
const {randomUUID}=require('node:crypto');
const {readFile}=require('node:fs/promises');
const {join}=require('node:path');
const {hash}=require('../../lib/studio-compute/protocol');
const {TASKS}=require('../../lib/studio-compute/registry');
const {image}=require('../../lib/studio-compute/raster');
const {media}=require('./adapter.cjs');
const timeline=require('./video.cjs');
function check(ok){if(!ok)throw Error('Local creative inference check failed.');}

async function sample(p,b){
  const kind=TASKS[p.task][0];
  if(kind==='video'){
    // Two 128px frames at 4 fps. A white square disappears on blue.
    const input=await readFile(join(__dirname,'fixtures','creative-sample.mp4'));
    check(hash(input)==='e3e23103e36d86dcc3e188253adbfd108c657c65a1af831435411cf451d9d630');
    return {input,mime:'video/mp4'};
  }
  if(kind==='image'){
    const bytes=Buffer.alloc(128*128*4);
    for(let i=0;i<128*128;i++){
      const d=Math.hypot(i%128-64,Math.floor(i/128)-64);
      bytes.writeUInt32BE(d>40?0xf6f6f6ff:d<=20&&b.workflow==='inpaint-v1'?0x88114400:0x881144ff,i*4);
    }
    const input=await require('studio-sharp')(bytes,{raw:{width:128,height:128,channels:4}}).png().toBuffer();
    return {input,mime:'image/png'};
  }
  check(kind==='text');
  return {};
}
async function exercise(profile,binding,signal,run,decoder=media){
  const {task,workflow,version}=profile;
  const {input,mime}=await sample(profile,binding);
  const args={task,seed:17,text:task==='text-to-audio'?'A clear bell rings.':'A red circle on a white background.'};
  const route={operation:task,model:profile.model.id};
  if(input)route.input={mime,bytes:input.length,sha256:hash(input)};
  const video=mime==='video/mp4'?await decoder.video(binding.media_image,input,signal):undefined;
  const expected=timeline.plan(profile,binding,video);
  signal.throwIfAborted();
  const output=await run({id:randomUUID(),profile,binding,route,input,video,args,signal,report:async()=>{}});
  signal.throwIfAborted();
  const {artifact}=output;
  check(output.state==='completed'&&artifact&&Buffer.isBuffer(artifact.data));
  await require('../../lib/studio-compute/artifacts').validate(artifact.data,artifact.mime,task);
  if(expected){
    check(artifact.mime==='video/mp4');
    timeline.verifyInterpolation(expected,await decoder.video(binding.media_image,artifact.data,signal));
  }else if(task==='text-to-audio'){
    check(artifact.mime==='audio/wav'&&workflow==='stable-audio-v1');
    const {channels,bits,rate,offset,size}=require('../../lib/studio-compute/artifacts').wav(artifact.data);
    check(channels===1&&bits===16&&rate===16000&&Math.abs(size/2/rate-binding.spec.recipe.duration)<0.5);
    let low=32767,high=-32768;
    for(let n=offset;n<offset+size;n+=2){
      const sample=artifact.data.readInt16LE(n);
      low=Math.min(low,sample);high=Math.max(high,sample);
    }
    check(high-low>20);
  }else{
    check(artifact.mime==='image/png');
    const raster=image(artifact.data,artifact.mime);
    const {width,height,hasAlpha}=await raster.metadata();
    const size=['matte-v1','inpaint-v1'].includes(workflow)?{width:128,height:128}:binding.spec.recipe;
    check(width===size.width&&height===size.height&&(workflow!=='matte-v1'||hasAlpha));
    await raster.raw().toBuffer();
  }
  return {workflow,version,sha256:hash(artifact.data)};
}
module.exports={sample,exercise};
