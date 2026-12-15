'use strict';

// Only immutable public artifacts can become installed models. A slot is a
// known runtime directory, never an arbitrary path supplied by a tool call.
const {createHash}=require('node:crypto');
// Only locked, isolated model runtimes can request this larger allocation.
const maxModelMiB=64*1024;
const folders=Object.freeze({checkpoint:'checkpoints',unet:'diffusion_models',vae:'vae',clip:'text_encoders',clip2:'text_encoders',
  lora:'loras',vision:'clip_vision',matte:'background_removal',upscale:'upscale_models',interpolation:'frame_interpolation',
  gguf:'gguf',projector:'projectors',weights:'weights'});
const SHA=/^[a-f0-9]{64}$/;
function check(ok) { if(!ok)throw Error('Invalid model manifest'); }
function validate({repository,revision,file,sha256,size}) {
  check(typeof repository==='string'&&/^[\w-][\w.-]{0,95}\/[\w-][\w.-]{0,95}$/.test(repository)&&
    typeof revision==='string'&&/^[a-f0-9]{40}$/.test(revision)&&typeof file==='string'&&
    /^(?:[\w-][\w.-]{0,95}\/){0,4}[\w-][\w.-]{0,150}\.(gguf|safetensors)$/.test(file)&&
    typeof sha256==='string'&&SHA.test(sha256)&&Number.isSafeInteger(size)&&size>0&&size<=64*1024**3);
}
function normalize(entry) {
  validate(entry);
  const {repository,revision,file,sha256,size,license}=entry;
  const slot=entry.slot??(file.endsWith('.gguf')?'gguf':'weights');
  check(typeof slot==='string'&&Object.hasOwn(folders,slot)&&(['gguf','projector'].includes(slot)===file.endsWith('.gguf'))&&
    typeof license==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_+ .():/@-]{0,127}$/.test(license));
  return {slot,repository,revision,file,sha256,size,license};
}
function publishedFile(entry) {
  const {slot,sha256}=normalize(entry);
  const filename=sha256+(['gguf','projector'].includes(slot)?'.gguf':'.safetensors');
  return {folder:folders[slot],filename,key:'models/'+folders[slot]+'/'+filename};
}
function reviewed(binding) {
  const dependencies=binding?.dependencies??[];
  check(Array.isArray(dependencies)&&dependencies.length<=10);
  return [binding,...dependencies].map(e=>{
    check(e?.license_reviewed===true);
    return normalize(e);
  });
}
function bundle(model,version,files) {
  check(Array.isArray(files)&&files.length>=1&&files.length<=11);
  for(const k of [model,version])check(typeof k==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_+ .():/@-]{0,127}$/.test(k));
  const rows=files.map(normalize);
  check(new Set(rows.map(f=>f.slot)).size===rows.length&&new Set(rows.map(f=>f.sha256)).size===rows.length);
  const descriptor={model,version,files:rows};
  const id=createHash('sha256').update(JSON.stringify(descriptor)).digest('hex');
  return {...descriptor,id,bytes:rows.reduce((n,f)=>n+f.size,0),largest:Math.max(...rows.map(f=>f.size))};
}
function identity(model,version,files,primary) {
  const result=bundle(model,version,files);
  const first=result.files[0];
  check(primary.sha256===first.sha256&&primary.bytes===first.size&&primary.license===first.license&&
    primary.source==='https://huggingface.co/'+first.repository+'/tree/'+first.revision);
  return result;
}
function recordKey(id,pending=false) {
  check(typeof id==='string'&&SHA.test(id));
  return 'studio/'+(pending?'retiring/':'versions/')+id+'.json';
}
function recordBytes(set) {
  return Buffer.from(JSON.stringify({schema:1,...bundle(set.model,set.version,set.files)}));
}
// Validate the signed receipt against the precise set in the owner's approval.
// A job may find new cache hits while queued but cannot acquire more files.
function validResult(route,{text,metrics}){
  const set=route.weights;
  let value;
  try{value=JSON.parse(text);}catch{return false;}
  if(!set||!value||value.version!==set.version||!Number.isSafeInteger(metrics.download_bytes)||
    !Number.isSafeInteger(metrics.storage_bytes))return false;
  const downloaded=metrics.download_bytes;
  if(route.operation==='model-remove')return Object.keys(value).length===3&&value.removed===set.id&&downloaded===0&&
    Number.isSafeInteger(value.retained_shared_files)&&value.retained_shared_files>=0&&value.retained_shared_files<=set.files.length;
  if(route.operation!=='model-install'||Object.keys(value).length!==4||value.installed!==set.id||
    value.files!==set.files.length||value.cached!==(downloaded===0)||downloaded>route.storage_bytes||
    metrics.storage_bytes<set.bytes||metrics.storage_bytes>route.storage_limit)return false;
  const amounts=new Set([0]);
  for(const {size} of set.files)if(size<=Math.min(route.download_bytes,route.download_limit))
    for(const n of [...amounts])if(n+size<=downloaded)amounts.add(n+size);
  return amounts.has(downloaded);
}
module.exports={maxModelMiB,validResult,folders,validate,publishedFile,reviewed,bundle,identity,recordKey,recordBytes};
