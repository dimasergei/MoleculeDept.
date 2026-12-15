'use strict';

// A .json extension or output modality alone is not proof of interchange.
// Restrict each edge to a known producer, format and compatible consumer.
const browser=require('./browser');
const tables=require('./tables');
const rows=require('./rows-plan');
const csv='text/csv',json='application/json';
const model=p=>p.model?.id||p.model;
const operation=p=>p.task||p.operation;
const numeric=p=>model(p)===tables.model&&p.version===tables.cpu&&p.engine==='container'&&p.location==='local';
function source(p,text){
  if(!p||p.location!=='local'||p.engine!=='container')return;
  if(operation(p)===rows.task&&model(p)===rows.model&&p.workflow===rows.workflow){
    const plan=rows.parse(text);
    if(plan)return {type:'table',mime:plan.format==='csv'?csv:json};
  }
  if(operation(p)===browser.task&&model(p)===browser.model&&p.workflow===browser.workflow){
    const steps=browser.parse(text);
    if(steps?.length===1&&steps[0].op==='table')return {type:'table',mime:json};
  }
  if(operation(p)==='training'&&numeric(p)&&['logistic-v1','ridge-v1'].includes(p.workflow))
    return {type:'fitted',mime:json};
}
function accepts(p,transfer,text){
  if(!transfer||p.location!=='local'||p.engine!=='container')return false;
  const file={mime:transfer.mime,bytes:1};
  if(transfer.type==='table'){
    if(model(p)===rows.model&&p.workflow===rows.workflow)return rows.accepts(p,file,text);
    // The numeric worker accepts strict CSV or a {columns,rows} JSON file.
    // Other JSON envelopes are not numeric training sets.
    return file.mime===csv&&numeric(p)&&['training',rows.task].includes(p.task)&&tables.fits(p,text)&&tables.input(p,file,text);
  }
  return transfer.type==='fitted'&&file.mime===json&&numeric(p)&&p.task==='batch-inference'&&
    p.workflow==='predict-v1'&&tables.input(p,file,text);
}
function prediction(raw){
  const m=raw.match(/^(?:please )?(?:predict|score)(?: (?:for|on))?(?: (?:these |the )?rows)?\s*:?\s*(\[\s*\[.*\]\s*\])\.?$/is);
  if(!m)return;
  const text='{"rows":'+m[1]+'}';
  if(tables.input({workflow:'predict-v1'},{bytes:1,mime:json},text))return text;
}
function sequence(parts,mime) {
  if(![csv,json,'text/html'].includes(mime)||parts.length<2)return;
  const nodes=[];
  const add=(role,task,text)=>{
    const i=nodes.length;
    nodes.push({role,id:'step'+(i+1),task,text,...(i?{file_from:'step'+i}:{attachment:true})});
  };
  const invalid=()=>({issue:'unsupported_handoff',source:'file',step:nodes.length+1,output:null});
  let next=0;
  if(mime==='text/html'){
    const plan=browser.parse(parts[0]);
    if(!plan)return;
    if(plan.length!==1||plan[0].op!=='table')return invalid();
    add('browser',browser.task,parts[next++]);
  }
  const train=parts.findIndex(s=>/^(?:please )?train\b/i.test(s));
  if(train<0&&!nodes.length)return; // One table job can handle its own chain.
  if(train<0||train>next){
    const end=train<0?parts.length:train;
    const request=parts.slice(next,end).join(' then ');
    const plan=rows.parse(request);
    if(!plan||train>=0&&plan.format!=='csv')return invalid();
    add('data',rows.task,request);
    next=end;
  }
  if(train>=0){
    const request=parts[next];
    if(train!==next||mime==='text/html'&&nodes.length===1||
      !/^(?:please )?train\b.{0,70}\b(?:regression|classifier|logistic|ridge|linear model)\b/i.test(request)||
      /\b(?:gpu|lora|cloud|runpod|upload|network|forest|tree|transformer|neural|svm)\b/i.test(request))return invalid();
    add('data','training',request);next++;
    if(next<parts.length){
      const text=prediction(parts[next++]);
      if(!text)return invalid();
      add('data','batch-inference',text);
    }
  }
  if(nodes.length<2||next!==parts.length||nodes.some(n=>n.text.length>8000))return invalid();
  return {source:'file',output:nodes.at(-1).task==='training'?'file':'data',steps:nodes};
}
module.exports={source,accepts,numeric,sequence};
