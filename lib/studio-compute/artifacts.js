'use strict';
const {problem}=require('../studio-network');
const {TASKS}=require('./registry');
const {SHA}=require('./profiles');
const types={'image/png':'png','image/jpeg':'jpg','audio/wav':'wav','video/mp4':'mp4',
  'application/x-safetensors':'safetensors','application/json':'json','text/plain':'txt','text/csv':'csv','model/gltf-binary':'glb'};
const limit=20*1024*1024;
// Worker artifacts use a fixed filename and a single immutable storage slot.
function info(jobId,operation,spec) {
  const mime=spec?.mime, size=spec?.size, type=TASKS[operation]?.[1];
  if (!Object.hasOwn(types,mime)||!Number.isSafeInteger(size)||size<1||size>limit||
      !SHA.test(spec.sha256||'')||!(operation==='lora-training'?mime===require('./lora').mime:allowed(type,mime)))
    throw problem('INVALID_ARTIFACT','The worker output does not match this task.');
  return {mime,size,name:'studio-'+jobId+'.'+types[mime],sha256:spec.sha256};
}
function allowed(type,mime) {
  if (['image','video','audio'].includes(type)) return mime.startsWith(type+'/');
  if (type==='mesh') return mime==='model/gltf-binary';
  return ['application/json','text/plain','text/csv'].includes(mime);
}
function invalid() { throw problem('INVALID_ARTIFACT','The returned media could not be verified.'); }
function wav(buffer) {
  if (!Buffer.isBuffer(buffer)||buffer.length<44 || buffer.toString('latin1',0,4)!=='RIFF'||buffer.toString('latin1',8,12)!=='WAVE'||
      buffer.readUInt32LE(4)+8!==buffer.length) invalid();
  let frame=0, format, data, offset=12;
  while (offset+8<=buffer.length) {
    const id=buffer.toString('latin1',offset,offset+4);
    const size=buffer.readUInt32LE(offset+4);
    offset+=8;
    if (offset+size>buffer.length) invalid();
    if (id==='fmt ') {
      if (format || size<16 || buffer.readUInt16LE(offset)!==1) invalid();
      const channels=buffer.readUInt16LE(offset+2);
      const rate=buffer.readUInt32LE(offset+4);
      const bits=buffer.readUInt16LE(offset+14);
      if (channels<1 || channels>8 || rate<8000 || rate>192000 || ![8,16,24,32].includes(bits)) invalid();
      format={channels,bits,rate};
      frame=channels*bits/8;
      if (buffer.readUInt16LE(offset+12)!==frame || buffer.readUInt32LE(offset+8)!==rate*frame) invalid();
    }
    if (id==='data') {
      if(!format||data||!size||size%frame)invalid();
      data={offset,size};
    }
    offset+=size+size%2;
  }
  if (!data || offset!==buffer.length) invalid();
  return {...format,...data};
}

// Check the container structure as well as the extension. The dedicated
// media worker does a decode check before issuing an output receipt.
function mp4(buffer) {
  let count=0;
  function boxes(start,end) {
    const result=[];
    while(start<end) {
      if (++count>10000 || start+8>end) invalid();
      let length=buffer.readUInt32BE(start), header=8;
      const type=buffer.toString('ascii',start+4,start+8);
      if (length===1) {
        if (start+16>end) invalid();
        length=Number(buffer.readBigUInt64BE(start+8));
        header=16;
      }
      if (!length || length<header || start+length>end) invalid();
      result.push({type,start:start+header,end:start+length});
      start+=length;
    }
    return result;
  }
  const root=boxes(0,buffer.length);
  const movies=root.filter(x=>x.type==='moov');
  if (root[0]?.type!=='ftyp' || movies.length!==1 || !root.some(x=>x.type==='mdat' && x.end>x.start)) invalid();
  const children=box=>boxes(box.start,box.end);
  const video=children(movies[0]).filter(x=>x.type==='trak')
    .some(track=>children(track).filter(x=>x.type==='mdia').some(media=>children(media)
      .some(h=>h.type==='hdlr' && h.end-h.start>=12 && buffer.toString('ascii',h.start+8,h.start+12)==='vide')));
  if (!video) invalid();
}

async function validate(buffer,mime,operation,request) {
  const cutout=operation==='background-removal';
  if(cutout&&mime!=='image/png')invalid();
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length>limit) invalid();
  try {
    if(mime===require('./lora').mime){require('./lora').inspect(buffer);return;}
    if (mime==='audio/wav') {wav(buffer);return;}
    if (mime==='video/mp4') return mp4(buffer);
    if (mime==='image/png' || mime==='image/jpeg') {
      const image=require('./raster').image(buffer,mime);
      const meta=await image.metadata();
      if(meta.format!==mime.slice(6)||(meta.pages??1)!==1)invalid();
      if(cutout){
        if(!meta.hasAlpha)invalid();
        const alpha=await image.extractChannel('alpha').raw().toBuffer();
        let clear=false,visible=false;
        for(const value of alpha){
          if(value<64)clear=true;
          if(value>=128)visible=true;
          if(clear&&visible)break;
        }
        if(!clear||!visible)invalid();
      }else await image.raw().toBuffer();
    } else if (mime==='model/gltf-binary') {
      const mesh=require('./mesh');
      const plan=request?.model===mesh.model?mesh.parse(request.text):null;
      if(request?.model===mesh.model&&(!plan||(plan.shape==='relief'?'image-to-3d':'text-to-3d')!==operation))invalid();
      require('./glb').inspect(buffer,plan);
    } else if (mime==='application/json') JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buffer));
    else if (mime==='text/plain'||mime==='text/csv') new TextDecoder('utf8',{fatal:true}).decode(buffer);
    else invalid();
  } catch { invalid(); }
}
module.exports={info,validate,limit,types,wav};
