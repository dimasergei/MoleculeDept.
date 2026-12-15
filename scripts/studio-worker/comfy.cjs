'use strict';

const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {bytes,metadata}=require('../../lib/studio-response-limit');
const {validate,limit}=require('../../lib/studio-compute/artifacts');
const {UUID}=require('../../lib/studio-compute/protocol');
const {recipe,verifyInterpolation}=require('./creative.cjs');
const timeline=require('./video.cjs');
const {transport,fail,verifier,discover}=require('./comfy-dependencies.cjs');
const {media}=require('./adapter.cjs');

function progress(base,client,id,Socket) {
  let socket,percent;
  try {
    if(Socket) {
      socket=new Socket(base.replace(/^http/,'ws')+'/ws?clientId='+client);
      socket.addEventListener('message',e=>{
        if(typeof e.data!=='string'||e.data.length>8192)return;
        try {
          const {type,data}=JSON.parse(e.data);
          if(type==='progress'&&data.prompt_id===id&&Number.isInteger(data.value)&&
            Number.isInteger(data.max)&&data.max>0&&data.value>=0&&data.value<=data.max)
            percent=Math.floor(100*data.value/data.max);
        } catch { /* Durable history, not an event, is the completion signal. */ }
      });
      socket.addEventListener('error',()=>{});
    }
  } catch { /* Keep polling the exact job. */ }
  return {read:()=>percent,close:()=>{try{socket?.close();}catch{}}};
}
async function upload(io,{id,input,route,signal}) {
  const mime=route.input.mime;
  const ext={'image/png':'png','image/jpeg':'jpg','video/mp4':'mp4'}[mime];
  if(!ext)fail('INVALID_MEDIA');
  if(mime==='video/mp4')await validate(input,mime);
  const name='Studio_'+id+'_input.'+ext;
  const form=new FormData();
  form.set('image',new Blob([input],{type:mime}),name);
  form.set('type','input');
  form.set('overwrite','false');
  const response=await metadata(await io.request('/upload/image',signal,{method:'POST',body:form}));
  if(response.type!=='input'||response.name!==name||response.subfolder!=='')fail('INVALID_UPLOAD');
  return name;
}
async function retrieve(io,job,plan,ctx,decoder) {
  const {signal}=ctx;
  const [field,ext,mime]=({image:['images','png','image/png'],video:['images','mp4','video/mp4'],
    file:['files','safetensors',require('../../lib/studio-compute/lora').mime],audio:['audio','flac','audio/wav']})[plan.target];
  const outputs=job.outputs?.[plan.output]?.[field];
  const item=outputs?.[0];
  if(!Array.isArray(outputs)||outputs.length!==1||item?.type!=='output'||item.subfolder!==''||
    typeof item.filename!=='string'||!item.filename.startsWith(plan.prefix+'_')||
    !/^[\w-]{1,150}\.(?:[a-z0-9]{3,4}|safetensors)$/.test(item.filename)||!item.filename.endsWith('.'+ext))fail('INVALID_RENDER');
  await ctx.report({stage:'checking',percent:null});
  const result=await bytes(await io.request('/view?type=output&filename='+encodeURIComponent(item.filename),signal),limit);
  const data=ext==='flac'?await decoder.wav(ctx.binding.media_image,result,signal):
    ext==='safetensors'?require('../../lib/studio-compute/lora').label(result,{
      base:plan.dependencies[0].sha256,rank:ctx.binding.rank??1,steps:ctx.binding.steps??16}):result;
  await validate(data,mime,ctx.profile.task);
  await require('../../lib/studio-compute/image-size').verifyOutput(ctx,data,mime);
  return {data,mime};
}

async function cancel(io,id,pause) {
  // This API cancels exactly one pending or running prompt atomically. A
  // global /interrupt can stop another user's job and is never a fallback.
  const signal=AbortSignal.timeout(10000);
  try {
    const ack=await io.send('/api/jobs/'+id+'/cancel',{},signal);
    if(typeof ack?.cancelled!=='boolean')return false;
    for(let n=0;n<8;n++) {
      const state=await io.request('/api/jobs/'+id,signal);
      if(state.status===404){await state.body?.cancel();return ack.cancelled;}
      const job=await metadata(state);
      if(job.id===id&&['completed','failed','cancelled'].includes(job.status))return true;
      await pause(400,undefined,{signal});
    }
  }catch { /* A lost cancellation receipt needs review. */ }
  return false;
}
function comfy({fetchImpl=fetch,Socket=globalThis.WebSocket,pause=delay,decoder=media}={}) {
  const inspect=verifier();
  const probe=(p,b,signal)=>inspect(p,b,transport(b,fetchImpl),signal);
  return {
    probe,
    discover:(b,signal)=>discover(transport(b,fetchImpl),signal),
    async run(ctx) {
      const {id,profile:p,binding:b,args,input,signal,report}=ctx;
      if(!UUID.test(id))fail();
      const io=transport(b,fetchImpl);
      await report({stage:'validating'});
      await require('./creative-input.cjs').preflight(ctx);
      await inspect(p,b,io,signal,p.task==='lora-to-image'?id:null);
      const previous=await io.request('/api/jobs/'+id,signal);
      await previous.body?.cancel();
      if(previous.status!==404)fail('PROMPT_ALREADY_EXISTS');
      const video=timeline.transform.has(b.workflow)?ctx.video||await decoder.video(b.media_image,input,signal):null;
      const expected=timeline.expected(b.workflow,b,video);
      const name=input&&p.task!=='lora-to-image'?await upload(io,ctx):null;
      const plan=recipe(p.task,b,{id,input:name,text:args.text,seed:args.seed,video});
      const client=randomUUID();
      const monitor=progress(io.base,client,id,Socket);
      let submitted=false,terminal=false;
      try {
        await report({stage:'loading',remote:{job:id}});
        submitted=true;
        const res=await io.request('/prompt',signal,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({prompt:plan.graph,prompt_id:id,client_id:client})});
        if(res.status===400){submitted=false;await res.body?.cancel();fail('PROMPT_REJECTED');}
        const accepted=await metadata(res);
        if(accepted.prompt_id!==id||Object.keys(accepted.node_errors||{}).length)fail('PROMPT_REJECTED');
        let last;
        await report({stage:'rendering'});
        while(!signal.aborted) {
          const job=(await io.get('/history/'+id,signal))[id];
          if(job) {
            if(job.prompt?.[1]!==id)fail('INVALID_RENDER');
            terminal=true;
            if(job.status?.status_str!=='success'||job.status.completed!==true)fail('RENDER_FAILED');
            const artifact=await retrieve(io,job,plan,ctx,decoder);
            if(expected)verifyInterpolation(expected,await decoder.video(b.media_image,artifact.data,signal));
            if(p.task==='lora-training'){
              const {rank,active,info}=require('../../lib/studio-compute/lora').inspect(artifact.data,{base:p.model.sha256});
              return {state:'completed',artifact,text:'Saved a rank '+rank+' LoRA after '+info.studio_steps+
                ' training steps. Verified '+active+' nonzero output matrices. Base SHA-256 '+info.studio_base+'.'};
            }
            return {state:'completed',artifact};
          }
          if(monitor.read()!==last) {
            last=monitor.read();
            await report({stage:'rendering',percent:last});
          }
          await pause(1000,undefined,{signal});
        }
        signal.throwIfAborted();
      } catch(error) {
        if(submitted&&!terminal&&!(await cancel(io,id,pause)))
          throw Object.assign(Error('Inspect original prompt before retry.'),{uncertain:true});
        throw error;
      } finally {
        monitor.close();
        if(terminal) {
          const signal=AbortSignal.timeout(3000);
          try {
            const response=await io.request('/history',signal,{method:'POST',headers:{'content-type':'application/json'},
              body:JSON.stringify({delete:[id]})});
            await response.body?.cancel();
            if(!response.ok)fail();
          }catch {ctx.telemetry?.({id,state:'review_required',code:'HISTORY_RETENTION'});}
        }
      }
    }
  };
}
module.exports={comfy,cancel,progress};
