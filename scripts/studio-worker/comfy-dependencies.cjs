'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {origin}=require('./client.cjs');
const {verifyPath}=require('./weights-file.cjs');
const {recipe}=require('./creative.cjs');
const {metadata}=require('../../lib/studio-response-limit');

function fail(workerCode='WORKFLOW_UNAVAILABLE') {
  throw Object.assign(Error('ComfyUI dependency or execution check failed.'),{workerCode});
}
function transport(binding,fetchImpl) {
  const base=origin(binding.origin);
  if(new URL(base).hostname!=='127.0.0.1'||binding.dedicated!==true||binding.license_reviewed!==true||
    !/^\d+\.\d+\.\d+$/.test(binding.comfy_version)||!['ephemeral','managed'].includes(binding.retention))
    fail('INVALID_WORKFLOW');
  const request=(url,signal,opts={})=>fetchImpl(base+url,{...opts,redirect:'error',credentials:'omit',cache:'no-store',
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  const get=async(url,signal)=>metadata(await request(url,signal));
  const send=async(url,body,signal)=>metadata(await request(url,signal,{method:'POST',body:JSON.stringify(body),
    headers:{'content-type':'application/json'}}));
  return {base,request,get,send};
}
function options(spec) {
  const [kind,settings]=spec;
  if(Array.isArray(kind))return kind;
  if(kind==='COMBO')return settings.options;
  if(kind==='COMFY_DYNAMICCOMBO_V3')return settings.options.map(o=>o.key);
  return null;
}
function validateGraph(graph,schemas,{deferAdapter=false}={}) {
  for(const [index,{class_type,inputs}] of Object.entries(graph)) {
    const schema=schemas.get(class_type);
    const required=schema?.input?.required;
    if(!required||schema.api_node||Object.keys(required).some(k=>!Object.hasOwn(inputs,k)))fail('MISSING_NODE_INPUT');
    for(const [name,value] of Object.entries(inputs)) {
      const spec=required[name]||schema.input.optional?.[name];
      if(!Array.isArray(spec))fail('INVALID_NODE_INPUT');
      if(Array.isArray(value)){
        const [from,slot]=value;
        const actual=schemas.get(graph[from]?.class_type)?.output?.[slot];
        if(+from>=+index||!actual||actual!==spec[0])fail('INCOMPATIBLE_NODE');
        continue;
      }
      if(['LoadVideo','LoadImage'].includes(class_type))continue;
      const choices=options(spec);
      if(deferAdapter&&class_type==='LoraLoaderModelOnly'&&name==='lora_name'&&
        value==='studio-jobs/00000000-0000-0000-0000-000000000000.safetensors'&&choices)continue;
      if(choices&&!choices.includes(value))fail('MISSING_NODE_OPTION');
      if(['INT','FLOAT'].includes(spec[0])&&(!Number.isFinite(value)||value<spec[1]?.min||value>spec[1]?.max||
        spec[0]==='INT'&&!Number.isInteger(value)))fail('INVALID_NODE_INPUT');
    }
  }
}

// Rehash if any identity, size or change-time field differs. A changed file
// cannot inherit an earlier healthy check, even if its modification time was restored.
function verifier() {
  const verified=new Map();
  async function file(root,spec,signal) {
    const target=path.join(root,spec.folder,spec.filename);
    if((await fs.realpath(target))!==target)fail('MODEL_CHANGED');
    const stamp=async()=>{
      const s=await fs.lstat(target,{bigint:true});
      if(!s.isFile()||Number(s.size)!==spec.size)fail('MODEL_CHANGED');
      return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,spec.sha256].join(':');
    };
    const before=await stamp();
    if(verified.get(target)===before)return;
    await verifyPath(target,spec,signal);
    if(before!==await stamp())fail('MODEL_CHANGED');
    verified.set(target,before);
  }
  return async function inspect(p,b,io,signal,jobId) {
    if(!p.model.license)fail('LICENSE_REVIEW_REQUIRED');
    const workflow=recipe(p.task,b,{id:jobId||'00000000-0000-0000-0000-000000000000'});
    const stats=await io.get('/system_stats',signal);
    const argv=stats?.system?.argv;
    if(stats?.system?.comfyui_version!==b.comfy_version||!Array.isArray(argv)||
      !['--offline','--disable-all-custom-nodes','--disable-metadata'].every(k=>argv.includes(k))||
      argv.some(v=>/^--(?:whitelist-custom-nodes|enable-manager|extra-model-paths-config)(?:=|$)/.test(v))) fail('RUNTIME_CHANGED');
    const total=p.model.hardware?.required_vram_mb;
    if(b.require_cuda){
      const devices=stats.devices?.filter(d=>d.type==='cuda')||[],card=devices[0];
      if(devices.length!==1||!Number.isSafeInteger(total)||total<=0||
        !Number.isSafeInteger(card.vram_total)||!Number.isSafeInteger(card.vram_free)||
        card.vram_free>card.vram_total||card.vram_free<total*1024**2)fail('HARDWARE_UNAVAILABLE');
    }else if(total&&!stats.devices?.some(d=>d.type!=='cpu'&&d.vram_total>=total*1024**2))fail('HARDWARE_UNAVAILABLE');
    if(workflow.dependencies.length) {
      const root=await fs.realpath(b.model_directory);
      for(const spec of workflow.dependencies)await file(root,spec,signal);
      const primary=workflow.dependencies[0];
      if(p.model.sha256&&p.model.sha256!==primary.sha256)fail('MODEL_CHANGED');
    }
    const names=[...new Set(Object.values(workflow.graph).map(x=>x.class_type))];
    const schemas=new Map();
    for(let offset=0;offset<names.length;offset+=4) {
      await Promise.all(names.slice(offset,offset+4).map(async name=>{
        const schema=(await io.get('/object_info/'+name,signal))[name];
        if(!schema?.input||schema.api_node)fail('MISSING_WORKFLOW_NODE');
        schemas.set(name,schema);
      }));
    }
    validateGraph(workflow.graph,schemas,{deferAdapter:!jobId&&p.task==='lora-to-image'});
    return {workflow:b.workflow,version:p.version,nodes:names,dependencies:workflow.dependencies.map(
      ({key,sha256,size,license,source})=>({key,sha256,size,license,source}))};
  };
}

async function discover(io,signal,only) {
  const result={};
  for(const [node,name] of [['CheckpointLoaderSimple','ckpt_name'],['UNETLoader','unet_name'],['CLIPLoader','clip_name'],
    ['VAELoader','vae_name'],['LoraLoader','lora_name'],['UpscaleModelLoader','model_name'],
    ['FrameInterpolationModelLoader','model_name'],['LoadBackgroundRemovalModel','bg_removal_name'],['CLIPVisionLoader','clip_name']]) {
    if(only&&node!==only)continue;
    const data=await io.get('/object_info/'+node,signal);
    const input=data[node]?.input?.required?.[name];
    if(!input||data[node].api_node)continue;
    result[node]=(options(input)||[]).filter(s=>typeof s==='string'&&/^[\w-][\w.-]{0,150}\.safetensors$/.test(s)).slice(0,500);
  }
  return result;
}
module.exports={transport,fail,verifier,discover,validateGraph};
