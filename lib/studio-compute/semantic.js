'use strict';

const {problem}=require('../studio-network');
const typed=r=>['ollama','compatible'].includes(r.engine)||require('./gguf').known(r.workflow);
const text=s=>typeof s==='string'&&s.trim()&&s.length<=16000&&!s.includes('\0')&&!require('./payload').SECRET.test(s);
function ranking(value){
  if(!text(value)||!value.trimStart().startsWith('{'))return null;
  try{
    const obj=JSON.parse(value);
    // Reject duplicate keys and escaped aliases. Quotes and newlines in the
    // documents remain valid, so the payload can contain normal prose.
    if(/\\u[\da-f]{4}/i.test(value)||Object.keys(obj).sort().join(',')!=='documents,query'||
      value.match(/"(?:query|documents)"\s*:/g)?.length!==2||!text(obj.query)||
      !Array.isArray(obj.documents)||obj.documents.length<1||obj.documents.length>50||
      !obj.documents.every(text))return null;
    return obj;
  }catch{return null;}
}
function context(task,value) {
  if(task!=='reranking')return Buffer.byteLength(value||'');
  const data=ranking(value);
  if(!data)return Infinity;
  // The cross encoder sees a separate query + passage pair for each score.
  return Buffer.byteLength(data.query)+Math.max(...data.documents.map(s=>Buffer.byteLength(s)));
}
const validVector=v=>Array.isArray(v)&&v.length>0&&v.length<=32768&&v.every(Number.isFinite)&&v.some(n=>n!==0);
function scores(list,length){
  if(!length||!Array.isArray(list)||list.length!==length||new Set(list.map(i=>i?.index)).size!==length||
    list.some(i=>!Number.isSafeInteger(i?.index)||i.index<0||i.index>=length||!Number.isFinite(i.relevance_score)))return null;
  return list.map(({index,relevance_score})=>({index,relevance_score})).sort((a,b)=>b.relevance_score-a.relevance_score||a.index-b.index);
}
function check(ok){if(!ok)throw problem('INVALID_ARTIFACT','The returned embedding or document scores do not match the task.');}
function embedding(route,bytes,mime){
  if(route.operation!=='embeddings'||!typed(route))return;
  check(mime==='application/json'&&Buffer.isBuffer(bytes)&&bytes.length<1024*1024);
  let data;
  try{data=JSON.parse(bytes);}catch{check(false);}
  check(data?.model===route.model&&validVector(data.vector)&&
    Buffer.from(JSON.stringify({model:route.model,vector:data.vector})).equals(bytes));
}
function ranked(route,input,output,artifact){
  if(route.operation!=='reranking'||!typed(route))return;
  const data=ranking(input);
  check(!artifact&&data&&typeof output==='string'&&output.length<16000);
  let rows;
  try{rows=JSON.parse(output);}catch{check(false);}
  const verified=scores(rows,data.documents.length);
  check(verified&&JSON.stringify(verified)===output);
}
module.exports={ranking,context,validVector,scores,embedding,ranked,typed};
