'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {createHash}=require('node:crypto');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {digest}=require('../../../lib/studio-compute/profiles');
const gguf=require('../../../lib/studio-compute/gguf');
const {publishedFile}=require('../../../lib/studio-compute/weights');
const {metadata}=require('../../../lib/studio-response-limit');
const {identity}=require('../weights-file.cjs');
const origin='http://127.0.0.1:8189';
function ensure(ok) {if(!ok)throw Error('The local GGUF runtime could not be verified.');}
function options(spec) {
  const {profile:p,workflow,stack,recipe}=spec;
  ensure(gguf.known(workflow)&&['cpu','cu128'].includes(stack)&&p.engine==='compatible'&&
    recipe&&Object.keys(recipe).every(k=>['files','template','pooling'].includes(k)));
  const set=gguf.deployment(p,recipe.files);
  const {template,pooling}=recipe;
  ensure(gguf.chat(p.task)?(['chatml','llama3','gemma','mistral-v1'].includes(template)||template==='smolvlm'&&p.task==='vision')&&pooling===undefined:
    template===undefined&&(p.task==='embeddings'?['mean','last','cls'].includes(pooling):pooling==='rank'));
  return {origin,self_hosted:true,no_provider_charge:true,volume_set:set.id,
    gguf:{template,pooling,device:stack==='cpu'?'cpu':'CUDA0'}};
}

// Use a private snapshot. The shared volume may change while the model is
// running, so a successful hash of its path alone is insufficient.
async function snapshot(root,file,directory,signal) {
  const {key,filename}=publishedFile(file);
  const source=path.join(root,key);
  ensure(await fs.realpath(source)===source);
  const handle=await fs.open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const first=await handle.stat({bigint:true});
    ensure(first.isFile()&&Number(first.size)===file.size);
    const target=path.join(directory,filename);
    const hash=createHash('sha256');
    let size=0;
    const stream=new Transform({transform(chunk,encoding,done){
      size+=chunk.length;
      if(size>file.size)return done(Error('The weight file changed.'));
      hash.update(chunk);
      done(null,chunk);
    }});
    await pipeline(handle.createReadStream({autoClose:false}),stream,
      require('node:fs').createWriteStream(target,{mode:0o400,flags:'wx'}),{signal});
    ensure(size===file.size&&hash.digest('hex')===file.sha256&&
      identity(first)===identity(await fs.lstat(source,{bigint:true})));
    return target;
  }finally{await handle.close();}
}
async function launch(profile,b,set,signal,root='/runpod-volume') {
  ensure(set?.id===b.volume_set&&set?.files[0]?.sha256===profile.model.sha256&&set.files[0].slot==='gguf');
  const directory=await fs.mkdtemp('/tmp/studio-inference-');
  const clear=()=>fs.rm(directory,{recursive:true,force:true});
  try{
    const files=[];
    for(const file of set.files)files.push(await snapshot(root,file,directory,signal));
    const {device,template,pooling}=b.gguf;
    const gpu=device==='CUDA0';
    ensure(gpu||device==='cpu');
    const argv=['--offline','--no-ui','--no-ui-mcp-proxy','--no-agent','--no-jinja','--no-cache-prompt',
      '--no-context-shift','--host','127.0.0.1','--port','8189','--parallel','1','--threads','2','--fit','off',
      '--model',files[0],'--alias',profile.model.id,'--ctx-size',String(profile.model.context_length),
      '--device',gpu?device:'none','--gpu-layers',gpu?'all':'0'];
    if(template)argv.push('--chat-template',template,'--temp','0','--predict',String(profile.model.max_output));
    else argv.push('--pooling',pooling,pooling==='rank'?'--reranking':'--embeddings');
    if(profile.task==='vision'){
      ensure(files.length===2&&set.files[1].slot==='projector');
      argv.push('--mmproj',files[1]);
    }
    return {argv,clear,gpu};
  }catch(error){await clear();throw error;}
}

// Only look at initialization lines. Neither logs nor model prompts are sent
// to Studio. Requiring every layer on CUDA prevents silent CPU fallback.
function placement() {
  let recent='',device=false,complete=false;
  return {observe(chunk) {
    if(device&&complete)return;
    recent=(recent+chunk).slice(-32768);
    if(/\bCUDA0\b/.test(recent))device=true;
    const match=/offloaded\s+(\d+)\/(\d+)\s+layers to GPU/i.exec(recent);
    if(match&&Number(match[1])>0&&match[1]===match[2])complete=true;
  },ready:()=>device&&complete};
}
async function exercise(p,b,signal) {
  const model=p.model.id;
  async function request(endpoint,body){
    const res=await fetch(origin+endpoint,{redirect:'error',signal,cache:'no-store',
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(!res.ok){await res.body?.cancel();throw Error('Incompatible GGUF operation.');}
    return metadata(res);
  }
  const listing=await request('/v1/models');
  const item=listing.data?.find(row=>row.id===model);
  const props=await request('/props');
  ensure(item?.meta?.n_ctx_train>=p.model.context_length&&
    props.default_generation_settings?.n_ctx===p.model.context_length);
  let evidence;
  if(p.task==='embeddings'){
    const row=await request('/v1/embeddings',{model,input:'Studio verification'});
    const vector=row.data?.[0]?.embedding;
    ensure(Array.isArray(vector)&&vector.length===item.meta.n_embd&&vector.length>0&&
      vector.every(Number.isFinite)&&vector.some(x=>x!==0));
    evidence={dimensions:vector.length};
  }else if(p.task==='reranking'){
    const {results}=await request('/v1/rerank',{model,query:'paper',documents:['notebook paper','a bicycle']});
    ensure(Array.isArray(results)&&results.length===2&&results[0].index===0&&results[1].index===1&&
      results.every(row=>Number.isFinite(row.relevance_score))&&results[0].relevance_score>results[1].relevance_score);
    evidence={first:0};
  }else{
    let content='Say OK.';
    if(p.task==='vision'){
      const sample=await require('sharp')({create:{width:128,height:128,channels:3,background:'#ca3131'}}).png().toBuffer();
      content=[{type:'image_url',image_url:{url:'data:image/png;base64,'+sample.toString('base64')}},{type:'text',text:'Name the color.'}];
    }
    const row=await request('/v1/chat/completions',{model,stream:false,max_tokens:Math.min(12,p.model.max_output),
      temperature:0,messages:[{role:'user',content}]});
    const reply=row.choices?.[0]?.message;
    ensure(row.model===model&&typeof reply?.content==='string'&&reply.content.trim()&&!reply.tool_calls?.length);
    if(p.task==='vision')ensure(/\bred\b/i.test(reply.content));
    evidence={response:true};
  }
  b.verified_task=p.task;
  b.test_sha256=digest({model,task:p.task,set:b.volume_set,evidence});
  return true;
}
module.exports={options,snapshot,placement,launch,exercise};
