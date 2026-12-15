'use strict';

// Public contracts for the reviewed numeric worker. The selected version also
// fixes the tensor framework, compute backend and visible device count.
const workflows=Object.freeze({'ridge-v1':'training','logistic-v1':'training','predict-v1':'batch-inference',
  'numeric-summary-v1':'data-processing'});
const model='studio-tabular';
const cpu='torch-2.15.0-cpu';
const version=count=>count===0?cpu:'torch-2.13.0-cu129-x'+count;
function deviceCount(value) {
  if(value===cpu)return 0;
  const match=/^torch-2\.13\.0-cu129-x(1|2|4|8)$/.exec(value);
  return match?Number(match[1]):-1;
}
function check(ok){
  if(!ok)throw Object.assign(Error('Check the numeric worker and dataset.'),{workerCode:'INVALID_TABLE'});
}
function profile(p) {
  if(p.model!==model)return;
  const count=deviceCount(p.version);
  check((count<=1||p.task==='training')&&Object.hasOwn(workflows,p.workflow)&&workflows[p.workflow]===p.task&&p.seconds>=60&&p.seconds<=3600&&
    (count===0?p.engine==='container'&&p.location==='local':count>0&&p.engine==='runpod'&&p.location==='cloud'));
}
// These two trainers use the final column as the target and fixed settings.
// Do not approximate a different algorithm, a named target or extra actions.
function training(text){
  if(typeof text!=='string'||text.length>320)return;
  const spec=text.toLowerCase().trim().replace(/\s+/g,' ').replace(/[.!]$/,'')
    .replace(/^(?:please |can you |could you )?(?:fit|train)(?: me)? /,'')
    .replace(/^(?:a |the |my )/,'')
    .replace(/ (?:on|from|using|with) (?:(?:the |my |this )?(?:attached |uploaded )?)(?:csv|json|table|data|dataset|file)(?: file)?$/,'');
  if(/^(?:(?:binary )?(?:logistic(?: regression)?(?: model| classifier| classification)?|classifier|classification(?: model)?))$/.test(spec))
    return 'logistic-v1';
  if(/^(?:(?:ridge |linear )?regression(?: model)?|(?:linear|ridge) model|ridge)$/.test(spec))return 'ridge-v1';
}
function prediction(raw){
  if(typeof raw!=='string'||raw.length>16000)return;
  const m=raw.trim().match(/^(?:please )?(?:predict|score)(?: (?:for|on))?(?: (?:these |the )?rows)?\s*:?\s*(\[\s*\[.*\]\s*\])\.?$/is);
  if(!m)return;
  const text='{"rows":'+m[1]+'}';
  if(input({workflow:'predict-v1'},{bytes:1,mime:'application/json'},text))return text;
}
function fits(p,text) {
  if(p.model?.id!==model)return true;
  // A summary must never stand in for a transformation or a partial
  // match on the first clause of a longer request.
  if(p.task==='data-processing')return !text?.trim()||
    /^(?:please )?(?:(?:analy[sz]e|summari[sz]e|measure|profile)(?: (?:the |this |my )?(?:numeric )?(?:data|csv|json|file|dataset|table|columns|spreadsheet))?|(?:numeric |descriptive )?(?:summary|statistics))[.!]?$/i.test(text.trim());
  if(p.task==='training')return training(text)===p.workflow;
  return true;
}
function input(row,file,text) {
  if(!file||file.bytes>8*1024**2)return false;
  if(row.workflow!=='predict-v1')return ['text/csv','application/json'].includes(file.mime);
  if(file.mime!=='application/json')return false;
  try{
    const v=JSON.parse(text);
    return !text.includes('\\')&&text.match(/"rows"\s*:/g)?.length===1&&Object.keys(v).length===1&&Array.isArray(v.rows)&&v.rows.length>0&&v.rows.length<=2048&&v.rows.every(
      r=>Array.isArray(r)&&r.length===v.rows[0].length&&r.length>0&&r.length<=256&&r.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e9));
  }catch{return false;}
}
const finite=x=>Number.isFinite(x)&&Math.abs(x)<=1e24;
const label=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,47}$/.test(x);
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
function result(route,buffer,mime) {
  if(route.model!==model)return;
  check(mime==='application/json'&&Buffer.isBuffer(buffer)&&buffer.length<=2*1024*1024);
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
  const data=JSON.parse(raw);
  const fields=(value,keys)=>Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
  const keys=['schema','features','workflow','kind','version','rows','source_sha256','devices'];
  // Reject unknown fields, duplicate JSON keys and hidden instructions even
  // when a result is reattached later as a plain JSON prediction model.
  const extra=route.operation==='training'?['target','coefficients','bias','center','scale','evaluation']:
    route.operation==='batch-inference'?['unit','predictions']:['minimum','maximum','mean','stddev'];
  check(fields(data,[...keys,...extra])&&!raw.includes('\\')&&raw.match(/"[^"]*"\s*:/g)?.length===
    keys.length+extra.length+(route.operation==='training'?4:0));
  const {features,rows,kind}=data;
  check(deviceCount(route.version)>=0&&/^[a-f0-9]{64}$/.test(data.source_sha256)&&data.schema===1&&data.workflow===route.workflow&&data.source_sha256===route.input.sha256&&
    data.version===route.version&&data.devices===deviceCount(route.version)&&
    Number.isInteger(rows)&&rows>0&&rows<=100000&&Array.isArray(features)&&features.length>0&&features.length<=256&&
    features.every(label)&&new Set(features).size===features.length);
  const n=features.length;
  if(route.operation==='training') {
    const {evaluation,center,scale,coefficients,bias}=data;
    check(rows>=10&&kind==='linear-model'&&label(data.target)&&!features.includes(data.target)&&vector(center,n)&&
      vector(scale,n)&&scale.every(x=>x>1e-12)&&vector(coefficients,n)&&finite(bias)&&
      Number.isInteger(evaluation?.training_rows)&&evaluation.training_rows>0&&
      Number.isInteger(evaluation.test_rows)&&evaluation.test_rows>0&&evaluation.test_rows+evaluation.training_rows===rows);
    if(route.workflow==='ridge-v1')check(evaluation.test_rows===Math.floor(rows/5)&&finite(evaluation.rmse)&&evaluation.rmse>=0&&finite(evaluation.mae)&&evaluation.mae>=0);
    else check(evaluation.test_rows>=Math.max(2,Math.floor(rows/5)-1)&&evaluation.test_rows<=Math.floor(rows/5)&&finite(evaluation.accuracy)&&evaluation.accuracy>=0&&evaluation.accuracy<=1&&
      finite(evaluation.log_loss)&&evaluation.log_loss>=0);
  }else if(route.operation==='batch-inference') {
    check(kind==='predictions'&&rows<=2048&&vector(data.predictions,rows)&&
      ['probability','value'].includes(data.unit)&&(data.unit!=='probability'||data.predictions.every(x=>x>=0&&x<=1)));
  }else {
    check(route.operation==='data-processing'&&kind==='numeric-summary'&&
      ['minimum','maximum','mean','stddev'].every(key=>vector(data[key],n))&&data.stddev.every(x=>x>=0)&&
      data.minimum.every((x,i)=>x<=data.maximum[i]));
  }
}
module.exports={workflows,model,cpu,version,deviceCount,profile,training,prediction,fits,input,result};
