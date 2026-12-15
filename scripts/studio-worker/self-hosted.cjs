'use strict';

// Model IDs from /v1/models are claims by an operator-approved server. A
// listing fingerprint detects changes and is never a weight-file checksum.
const {digest,SHA}=require('../../lib/studio-compute/profiles');
const {SECRET}=require('../../lib/studio-compute/patterns');

const {hash}=require('../../lib/studio-compute/protocol');
const {origin}=require('./client.cjs');
const format='studio-compatible-v1';
const check=ok=>{if(!ok)throw Error('Check the approved inference server and model listing.');};
function headers(b,env){
  const result={'Content-Type':'application/json'};
  if(b.key_env!==undefined||b.key_sha256!==undefined){
    check(typeof b.key_env==='string'&&/^STUDIO_INFERENCE_[A-Z0-9_]{1,36}$/.test(b.key_env));
    const credential=env[b.key_env];
    check(typeof credential==='string'&&/^[\x21-\x7e]{8,4096}$/.test(credential)&&
      typeof b.key_sha256==='string'&&hash(credential)===b.key_sha256);
    result.Authorization='Bearer '+credential;
  }
  if(new URL(origin(b.origin)).hostname!=='127.0.0.1')check(result.Authorization);
  return result;
}

function modelId(value){
  return typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_+.():/@-]{0,127}$/.test(value)&&
    !/\/{2}|\.\.|(?:-cloud|:cloud|:remote)(?:$|:)/i.test(value)&&!SECRET.test(value);
}
function listing(payload,b,env){
  check(Array.isArray(payload?.data)&&payload.data.length<=5000&&payload.has_more!==true&&!payload.error);
  const names=new Map();
  for(const item of payload.data){
    const id=item?.id;
    if(!modelId(id)||b.key_env&&id.includes(env[b.key_env]))continue;
    const normalized=id.toLowerCase();
    if(names.has(normalized)||item.object!=null&&item.object!=='model'||item.remote_host||item.remote_model||item.remote||item.cloud){
      names.set(normalized,null);
      continue;
    }
    const attributes={};
    for(const name of ['id','created','owned_by','root','parent','version','revision','digest','sha256','max_model_len','context_length']){
      const value=item[name];
      if(value==null)continue;
      check(typeof value==='string'&&value.length<=1024||Number.isSafeInteger(value)&&value>=0);
      attributes[name]=value;
    }
    const context=attributes.max_model_len??attributes.context_length;
    check(context===undefined||Number.isSafeInteger(context)&&context>0);
    names.set(normalized,{model:id,listing_sha256:digest({origin:b.origin,attributes}),
      ...(context?{context_length:context}:{})});
  }
  return [...names.values()].filter(Boolean);
}
function proof(p,b,observed){
  check(b.upstream_disabled===true&&b.owner_authorized===true&&typeof b.listing_sha256==='string'&&SHA.test(b.listing_sha256));
  const {id,worker,model,version,task,location,seconds}=p;
  const expected=task==='embeddings'?{dimensions:observed?.dimensions}:task==='reranking'?{orders:2}:
    task==='vision'?{colors:2}:{answer_checked:true};
  if(task==='embeddings')check(Number.isSafeInteger(expected.dimensions)&&expected.dimensions>0&&expected.dimensions<=32768);
  check(observed&&digest(expected)===digest(observed));
  return digest({format,id,worker,model,version,task,location,seconds,origin:b.origin,listing:b.listing_sha256,
    key_env:b.key_env,key_sha256:b.key_sha256,observed});
}
module.exports={headers,listing,modelId,proof};
