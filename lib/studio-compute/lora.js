'use strict';

// This is a deliberately narrow subset of Safetensors. No pickle, executable
// model code, external paths, comments, training prompts or free-form metadata.
const {createHash}=require('node:crypto');
const mime='application/x-safetensors';
// SHA-256 of [name, dimensions] in the pinned ComfyUI 0.49 SD 1.x export.
// Replace the single variable rank axis with "r" before hashing. Other base
// architectures require a separate reviewed schema and memory bounds.
const layoutId='54af10e0923c3ebd47b06dfa0a5281719bed85984162a6217c7f90d87fe99fec';
function check(value) {
  if(!value)throw Object.assign(Error('Check the Studio LoRA, base model and training settings.'),{workerCode:'INVALID_ADAPTER'});
}
function metadata(base,steps,rank) {
  check(typeof base==='string'&&/^[0-9a-f]{64}$/.test(base)&&Number.isInteger(steps)&&steps>0&&steps<=256&&[1,2].includes(rank));
  return {format:'pt',studio_workflow:'train-sd-v1',studio_base:base,studio_steps:String(steps),studio_rank:String(rank)};
}
function inspect(buffer,{raw=false,base,rank}={}) {
  check(Buffer.isBuffer(buffer)&&buffer.length>=100&&buffer.length<=20*1024**2);
  const n=Number(buffer.readBigUInt64LE(0));
  check(n>0&&n%8===0&&n<=256*1024&&8+n<buffer.length);
  const source=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(8,8+n));
  const header=JSON.parse(source);
  // Enforce the exporter's canonical JSON. In particular reject duplicate keys.
  check(source===JSON.stringify(header).padEnd(n,' '));
  const {__metadata__:info,...tensors}=header;
  if(raw)check(info===undefined);
  else {
    check(info&&JSON.stringify(info)===JSON.stringify(metadata(info.studio_base,Number(info.studio_steps),Number(info.studio_rank))));
    check(!base||base===info.studio_base);
    rank=Number(info.studio_rank);
  }
  check([1,2].includes(rank)&&Object.keys(tensors).length===1250);
  const layout=[];
  let offset=0,active=0;
  for(const [name,entry] of Object.entries(tensors)) {
    const {shape,dtype,data_offsets:range}=entry;
    check(Object.keys(entry).length===3&&dtype==='F32'&&Array.isArray(shape)&&shape.length<=2&&
      shape.every(d=>Number.isInteger(d)&&d>0&&d<=32768)&&Array.isArray(range)&&range.length===2&&range[0]===offset);
    const end=offset+4*shape.reduce((x,y)=>x*y,1);
    check(end===range[1]&&8+n+end<=buffer.length);
    const down=name.endsWith('.lora_down.weight'),up=name.endsWith('.lora_up.weight');
    if(up||down)check(shape.length===2&&shape[down?0:1]===rank);
    layout.push([name,down?['r',shape[1]]:up?[shape[0],'r']:shape]);
    let changed=false;
    for(let i=8+n+offset;i<8+n+end;i+=4){
      const value=buffer.readFloatLE(i);
      check(Number.isFinite(value)&&Math.abs(value)<32);
      if(value!==0)changed=true;
    }
    if(up&&changed)active++;
    offset=end;
  }
  check(8+n+offset===buffer.length&&active>0&&createHash('sha256').update(JSON.stringify(layout)).digest('hex')===layoutId);
  return {rank,active,info,tensors,offset:8+n};
}
function label(raw,{base,rank,steps}) {
  const {tensors,offset}=inspect(raw,{raw:true,rank});
  const text=JSON.stringify({__metadata__:metadata(base,steps,rank),...tensors});
  const n=Math.ceil(text.length/8)*8;
  const header=Buffer.alloc(8+n,32);
  header.writeBigUInt64LE(BigInt(n));header.write(text,8);
  return Buffer.concat([header,raw.subarray(offset)]);
}
module.exports={inspect,label,mime};
