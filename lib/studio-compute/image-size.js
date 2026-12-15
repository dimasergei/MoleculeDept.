'use strict';

// Binding fields are private. The owner can review the exact output size
// without seeing paths, hosts or credentials. Matte and inpaint preserve
// the dimensions of the oriented source, so they have no fixed size.
const fixed=new Set(['sd-v1','sdxl-v1','render-lora-v1','flux-v1','product-v1','character-v1']);
const preserve=new Set(['inpaint-v1','matte-v1']);
function check(ok){
  if(!ok)throw Object.assign(Error('The image size does not match the approved workflow.'),{workerCode:'IMAGE_SIZE_MISMATCH'});
}
function size(workflow,settings={}) {
  if(!fixed.has(workflow))return null;
  const {width=1024,height=1024}=settings;
  check([width,height].every(v=>Number.isSafeInteger(v)&&v>=64&&v<=2048&&v%16===0));
  return {width,height};
}
function matches(value,text){
  if(!value)return true;
  const {width,height}=value;
  for(const match of text.matchAll(/\b(\d{2,5})\s*(?:x|×|by)\s*(\d{2,5})(?:px)?\b/gi)){
    if(+match[1]!==width||+match[2]!==height)return false;
  }
  for(const m of text.matchAll(/\b(?:aspect(?: ratio)?|ratio|format)\s*(?:of\s+)?(\d{1,3})\s*:\s*(\d{1,3})\b/gi)){
    if(!+m[1]||!+m[2]||+m[1]*height!==+m[2]*width)return false;
  }
  for(const m of text.matchAll(/\b(portrait|landscape|square)\s+(?:format|orientation|aspect ratio|dimensions)\b/gi)){
    if(Math.sign(width-height)!==({portrait:-1,landscape:1,square:0})[m[1].toLowerCase()])return false;
  }
  return true;
}
function fields(workflow,settings) {
  const value=size(workflow,settings);
  return value?{image_size:value}:{};
}
function project(row){
  if(row.image_size===undefined)return {};
  check(['runpod','comfy'].includes(row.engine)&&fixed.has(row.workflow)&&
    ['text-to-image','image-to-image','lora-to-image'].includes(row.task)&&
    row.image_size&&Object.keys(row.image_size).length===2&&
    Object.hasOwn(row.image_size,'width')&&Object.hasOwn(row.image_size,'height')&&
    Number.isSafeInteger(row.image_size.width)&&Number.isSafeInteger(row.image_size.height));
  return fields(row.workflow,row.image_size);
}
function remote(binding) {
  const {image_size:value,workflow,workload}=binding;
  if(!fixed.has(workflow))return check(value===undefined);
  check(value&&Number.isSafeInteger(value.width)&&Number.isSafeInteger(value.height));
  const expected=size(workflow,value);
  for(const k of ['width','height'])check(Number.isSafeInteger(workload?.[k])&&workload[k]>=expected[k]);
}
// Called after full raster decoding, never as a substitute for decoding.
// A PNG has big-endian width and height in its mandatory first IHDR.
function verify(value,bytes,mime) {
  if(!value)return;
  check(mime==='image/png'&&Buffer.isBuffer(bytes)&&bytes.length>=24&&
    bytes.readUInt32BE(16)===value.width&&bytes.readUInt32BE(20)===value.height);
}
async function verifyOutput(ctx,bytes,mime) {
  const {binding:b,profile:p}=ctx;
  if(!['comfy','runpod'].includes(p?.engine))return;
  if(preserve.has(b.workflow)){
    const meta=await require('./raster').image(ctx.input,ctx.route.input.mime).metadata();
    verify(meta.autoOrient||meta,bytes,mime);
  }else{
    const value=size(b.workflow,b.spec?.recipe||b.image_size||b);
    verify(value,bytes,mime);
    verify(p.image_size,bytes,mime);
  }
}
module.exports={size,matches,fields,project,remote,verify,verifyOutput};
