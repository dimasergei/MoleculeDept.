'use strict';

const {problem}=require('../studio-network');
const {SECRET}=require('./payload');
const language={
  license:'Apache-2.0',source:'tesseract-ocr/tessdata_fast',bytes:4113088,
  sha256:'7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
  metadata:{family:'Tesseract',architecture:'LSTM'}
};
const profiles=Object.freeze({
  'tesseract-fast-eng':{...language,task:'ocr',version:'5.5.4-eng-4.1.0',workflow:'english-ocr-v1',title:'English OCR'},
  'pdfium-eng':{...language,license:'BSD-3-Clause and Apache-2.0',task:'document-analysis',version:'5.15.2-ocr-5.5.4',
    workflow:'pdf-extract-v1',title:'PDF text and scanned pages'},
  'clip-vit-base-patch32':{task:'image-classification',version:'6b7c5237-int8',workflow:'classify-v1',
    source:'Xenova/clip-vit-base-patch32',license:'MIT',bytes:89117001,
    sha256:'583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299',
    metadata:{family:'CLIP',architecture:'ViT-B/32',quantization:'INT8',context_length:77},
    title:'CLIP image classification'}
});
const known=name=>Object.hasOwn(profiles,name);
function verify(row) {
  if(!known(row.model))return;
  const spec=profiles[row.model];
  if(row.engine!=='container'||row.location!=='local'||row.seconds<60||row.seconds>300||
     ['task','version','workflow','sha256','license','source','bytes'].some(k=>spec[k]!==row[k]))throw Error('Check the local vision profile.');
}
function validLabel(v){
  return typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9 .'-]{0,63}$/.test(v)&&v.trim()===v&&!SECRET.test(v);
}
function labels(value) {
  if(!String(value||'').trimStart().startsWith('{'))return null;
  try{
    const doc=JSON.parse(value),list=doc.labels;
    if(!value.includes('\\')&&value.match(/"labels"\s*:/g)?.length===1&&Object.keys(doc).length===1&&
       Array.isArray(list)&&list.length>=2&&list.length<=24&&list.every(validLabel)&&
       new Set(list.map(x=>x.toLowerCase())).size===list.length)return list;
  }catch{ /* Never reinterpret malformed structured input as defaults. */ }
  return false;
}
function accepts(p,file,text){
  if(!known(p.model?.id))return true;
  if(file?.bytes>12*1024**2)return false;
  if(p.task==='document-analysis')return file?.mime==='application/pdf';
  return ['image/png','image/jpeg','image/webp'].includes(file?.mime)&&(p.task!=='image-classification'||labels(text)!==false);
}
function result(route,buffer,mime,requestText){
  if(!known(route.model))return;
  const invalid=()=>{throw problem('INVALID_ARTIFACT','The visual result could not be verified.');};
  if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>800000)invalid();
  const text=new TextDecoder('utf8',{fatal:true}).decode(buffer);
  if(SECRET.test(text)||text.includes('\0'))invalid();
  if(route.operation!=='image-classification'){
    if(mime!=='text/plain'||!/^Page 1 · (?:embedded|no text|OCR \d{1,3}\/100)\n/.test(text)||text.length>200000||
      !text.replace(/^Page [1-9]\d? · (?:embedded|no text|OCR (?:100|\d{1,2})\/100)$/gm,'').trim())invalid();
    return;
  }
  if(mime!=='application/json'||text.length>8192)invalid();
  let item;
  try{item=JSON.parse(text);}catch{invalid();}
  if(item?.schema!==1||item.model!==route.model||item.version!==route.version||item.source_sha256!==route.input.sha256||
     Object.keys(item).length!==5||!Array.isArray(item.ranked)||item.ranked.length<2||item.ranked.length>24||
     !item.ranked.every((r,i,list)=>validLabel(r?.label)&&Number.isFinite(r.cosine)&&Math.abs(r.cosine)<=1&&
       Object.keys(r).length===2&&(!i||list[i-1].cosine>=r.cosine))||
     new Set(item.ranked.map(r=>r.label.toLowerCase())).size!==item.ranked.length)invalid();
  const requested=labels(requestText);
  if(requested===false||requested&&(requested.length!==item.ranked.length||item.ranked.some(r=>!requested.includes(r.label))))invalid();
}
module.exports={profiles,known,verify,labels,accepts,result};
