'use strict';

// Both encoders run entirely in-process. No inference requests, credentials,
// native libraries or model-supplied code are needed to search private text.
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {problem}=require('../studio-network');
const weights=Object.freeze({repository:'minishlab/potion-base-2M',
  revision:'389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da',file:'model.safetensors',
  sha256:'f95ffde02ad06f63ae38eb9d400038cd5ccaf8411ec3cb650c6025113f96cbb8',size:7559256});
const tokens=Object.freeze({file:'tokenizer.json',size:683666,
  sha256:'e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50'});
const pinned='potion-base-2M@'+weights.revision;
const fallback='studio-concepts-v1';
const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const words=s=>fold(s).match(/[\p{L}\p{N}]+/gu)||[];
const stop=new Set('a an the for it to of and is if or i in that my we our as at be by can this who what how will do would was does from on here there you your should are with which why when were'.split(' '));
function norm(v) {
  let length=0;
  for(const x of v)length+=x*x;
  if(!Number.isFinite(length))throw Error('Invalid embedding');
  length=Math.sqrt(length)||1;
  return Array.from(v,x=>Math.round(x/length*1e6)/1e6);
}

// Built-in signed feature hashing with a small explicit concept vocabulary.
// Designed for an unconfigured installation. No implicit switch on error.
const concepts=new Map();
for(const group of [
  'delivery shipment deliveries shipping dispatch courier freight distribution',
  'price cost costs rate charge fee fees pricing expense spending budget',
  'procurement supplier sourcing suppliers vendor vendors purchasing',
  'picture image photo photograph photography pictures images photos',
  'sales revenue turnover earnings income', 'security protection safeguards hardening',
  'film video footage movie clip motion', 'speech voice recording sound audio',
  'bug error fault errors failure incident failures', 'reply response answers responses',
  'fast quick speed latency runtime duration performance', 'stock inventory supplies quantities',
  'workflows workflow pipeline automation process recipe', 'test testing verification validation regression',
  'model models checkpoint weights', 'client customer buyer customers clients',
  'document file papers documents files', 'meeting event appointment conference',
  'billing invoice bills invoices payment payments', 'short concise brief compact succinct',
  'location address headquarters city office', 'start launch begin release rollout'
])for(const word of group.split(' '))concepts.set(word,group.split(' ')[0]);
function hashed(text) {
  const v=new Float64Array(256);
  const seen=new Map();
  function add(token,weight) {
    const n=seen.get(token)||0;
    if(n>=6)return;
    seen.set(token,n+1);
    const key=createHash('sha256').update(token).digest();
    for(let j=0;j<6;j+=2)v[key[j]]+=((key[j+1]&1)?-1:1)*weight/(1+n);
  }
  for (const w of words(text).slice(0,2048))if(!stop.has(w)){
    add('word/'+w,1);
    if(concepts.has(w))add('concept/'+concepts.get(w),1.45);
    if(w.length>=5)for(let i=0;i<Math.min(w.length-2,24);i++)add('trigram/'+w.slice(i,i+3),0.18);
  }
  return norm(v);
}

// BERT lower-case preprocessing and greedy WordPiece for the pinned static
// model. Standalone punctuation and CJK characters are separate tokens.
// As in Model2Vec, skip unknown tokens and pool by normalized mean.
function tokenize(text,vocab) {
  const segments=fold(text.replace(/[\u0000\ufffd]/g,'').replace(/[^\S ]/g,' ').replace(/\p{C}/gu,'')
    .replace(/(\p{Script=Han})/gu,' $1 ')).match(/[!-/:-@[-\x60{-~\p{P}]|[^!-/:-@[-\x60{-~\p{P}\s]+/gu)||[];
  const ids=[];
  for(const w of segments){
    const chars=[...w];
    if(chars.length>100)continue;
    const parts=[];
    let start=0;
    while(start<chars.length){
      let end=chars.length;
      while(end>start){
        const token=(start?'##':'')+chars.slice(start,end).join('');
        if(Object.hasOwn(vocab,token)){parts.push(vocab[token]);break;}
        end--;
      }
      if(end===start)break;
      start=end;
    }
    if(start===chars.length)ids.push(...parts);
  }
  return ids;
}
function verify(data,pin) {
  if(data.length!==pin.size||createHash('sha256').update(data).digest('hex')!==pin.sha256)
    throw Error('Unexpected embedding file');
  return data;
}
async function load(directory){
  async function read(name,pin) {
    const file=path.join(directory,name);
    const stat=await fs.lstat(file);
    if(!stat.isFile()||stat.size!==pin.size)throw Error('Invalid model file');
    return verify(await fs.readFile(file),pin);
  }
  const [model,json]=await Promise.all([read(weights.sha256+'.safetensors',weights),read(tokens.file,tokens)]);
  const {vocab}=JSON.parse(json.toString('utf8')).model;
  const offset=8+Number(model.readBigUInt64LE(0));
  const spec=JSON.parse(model.subarray(8,offset)).embeddings;
  if(spec.dtype!=='F32'||spec.shape.join(',')!=='29528,64'||spec.data_offsets.join(',')!=='0,7559168'||
    offset+7559168!==model.length||Object.keys(vocab).length!==29528)throw Error('Unexpected embedding format');
  return {name:pinned,encode(s){
    const values=new Float64Array(64);
    for(const id of tokenize(s,vocab))for(let j=0;j<64;j++)values[j]+=model.readFloatLE(offset+4*(id*64+j));
    return norm(values);
  }};
}
let cached;
async function encoder(env=process.env) {
  const dir=env.STUDIO_KNOWLEDGE_DIR;
  if(!dir)return {name:fallback,encode:hashed};
  try{
    if(!cached||cached.dir!==dir)cached={dir,ready:load(dir)};
    return await cached.ready;
  }catch{
    cached=null;
    throw problem('ENCODER_UNAVAILABLE','The selected local embedding files could not be verified. Check the pinned model installation.',503);
  }
}
module.exports={encoder,load,weights,tokens,pinned,fallback,verify,words,stop,fold};
