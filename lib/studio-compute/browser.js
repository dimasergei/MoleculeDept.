'use strict';

// A deliberately small, deterministic vocabulary for a sanitized saved
// document. Selectors never become Playwright selectors or JavaScript.
const model='studio-browser',version='158.0.1',task='browser-automation',workflow='saved-html-v1';
const operations=['read','count','assert','fill','check','select','expand','table'];
const identifier=/^[A-Za-z][\w-]{0,63}$/;
const selector=/^(?:[#.][a-zA-Z][\w-]{0,63}|[a-z][a-z0-9]{0,23})$/;
const maxBytes=1024*1024;
const clean=(value,n)=>typeof value==='string'&&value.length<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
const exact=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));

function profile(row){
  if(row.model!==model&&row.task!==task)return;
  if(row.location!=='local'||row.engine!=='container'||row.model!==model||row.task!==task||
     row.version!==version||row.workflow!==workflow||row.seconds<30||row.seconds>120)
    throw Error('Choose a reviewed local browser image for saved HTML.');
}
function parse(text){
  if(!text)return [{op:'read',target:'body'}];
  if(!clean(text,8000))return null;
  const raw=text.trim();
  if(!raw.startsWith('{')){
    if(/https?:|www\.|\b(?:login|navigate|visit|send|upload|submit|delete|click|sign in|log in|download|checkout|purchase)\b/i.test(raw))return null;
    if(/^(?:(?:please )?(?:show|extract|read|inspect|list|copy|parse|get|check)\s+)?(?:(?:me|the|this|that|a|saved|attached|html|web|page|static|file|document|visible|plain|browser|from|in|of)\s+)*(?:body|text|page|document|html|table)(?:\s+(?:from|in|of|the|this|saved|attached|page|document|file|html|text|data))*[.!?]?$/i.test(raw))
      return /\btable\b/i.test(raw)?[{op:'table',target:'table'}]:[{op:'read',target:'body'}];
    return null;
  }
  let obj;
  try{obj=JSON.parse(raw);}catch{return null;}
  if(!exact(obj,['steps'])||!Array.isArray(obj.steps)||!obj.steps.length||obj.steps.length>24)return null;
  let keys=1;
  for(const step of obj.steps){
    const hasValue=['fill','select','assert'].includes(step?.op);
    if(!exact(step,hasValue?['op','target','value']:['op','target'])||
      !operations.includes(step.op)||typeof step.target!=='string'||!selector.test(step.target)||
      hasValue&&(!clean(step.value,240)||!step.value.trim()||require('./patterns').SECRET.test(step.value)))return null;
    keys+=hasValue?3:2;
  }
  if(raw.includes('\\')||raw.match(/"[a-z]*"\s*:/g)?.length!==keys)return null;
  return obj.steps;
}
function accepts(p,file,text) {
  if(p.model?.id!==model&&p.task!==task)return true;
  return p.model?.id===model&&p.task===task&&file?.mime==='text/html'&&!(file.bytes>maxBytes)&&!!parse(text);
}
const safeTable=rows=>Array.isArray(rows)&&rows.length>0&&rows.length<=250&&
  rows.every(row=>Array.isArray(row)&&row.length>0&&row.length<=32&&row.every(c=>clean(c,1024)));
function result(route,bytes,mime,text){
  if(route.model!==model&&route.operation!==task)return;
  const fail=()=>{throw require('../studio-network').problem('INVALID_ARTIFACT','Check the saved HTML browser result.');};
  if(route.model!==model||route.operation!==task||mime!=='application/json'||!Buffer.isBuffer(bytes)||bytes.length>256*1024)fail();
  let doc;
  const raw=bytes.toString('utf8');
  try{doc=JSON.parse(raw);}catch{fail();}
  const steps=parse(text);
  if(!steps||!exact(doc,['schema','source_sha256','engine','results'])||doc.schema!==1||
     !/^[a-f0-9]{64}$/.test(doc.source_sha256)||doc.source_sha256!==route.input?.sha256||
     !/^158\.\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(doc.engine)||!Array.isArray(doc.results)||
     doc.results.length!==steps.length||raw!==JSON.stringify(doc)||require('./patterns').SECRET.test(raw))fail();
  for(const [i,r] of doc.results.entries()){
    const s=steps[i];
    if(!exact(r,['op','target','observed'])||s.op!==r.op||r.target!==s.target)fail();
    const v=r.observed;
    switch(r.op){
      case 'read':if(!clean(v,32000)||!v.trim())fail();break;
      case 'count':if(!Number.isSafeInteger(v)||v<0||v>10000)fail();break;
      case 'table':if(!safeTable(v))fail();break;
      default:if(v!==true)fail();
    }
  }
}
module.exports={model,version,task,workflow,maxBytes,identifier,profile,parse,accepts,result};
