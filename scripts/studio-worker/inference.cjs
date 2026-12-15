'use strict';

const {origin}=require('./client.cjs');
const {metadata}=require('../../lib/studio-response-limit');
const {installedOllama}=require('../../lib/studio-compute/registry');
const {validate}=require('../../lib/studio-compute/artifacts');
const {SHA}=require('../../lib/studio-compute/profiles');

function fail(code='INFERENCE_UNAVAILABLE') {
  throw Object.assign(Error('Review the self-hosted model binding.'),{workerCode:code});
}
function target(p,b,env) {
  const host=origin(b.origin);
  const loopback=new URL(host).hostname==='127.0.0.1';
  if (b.self_hosted!==true || b.no_provider_charge!==true || b.license_reviewed!==true || !p.model.license ||
      (p.location==='local'&&!loopback) || (!loopback&&!host.startsWith('https://')) ||
      !['local','private'].includes(p.location) || !['compatible','ollama'].includes(p.engine)) fail();
  const headers={'Content-Type':'application/json'};
  if (b.key_env) {
    if (typeof b.key_env!=='string'||!/^STUDIO_INFERENCE_[A-Z0-9_]{1,36}$/.test(b.key_env)||
        typeof env[b.key_env]!=='string'||!/^[\x21-\x7e]{8,4096}$/.test(env[b.key_env])) fail();
    headers.Authorization='Bearer '+env[b.key_env];
  }
  if (!loopback&&!headers.Authorization) fail();
  if (!p.model.context_length||p.model.context_length>1000000||
      (!['reranking','embeddings'].includes(p.task) && (!p.model.max_output||p.model.max_output>8192||p.model.max_output>=p.model.context_length))) fail();
  return {host,headers};
}

async function inspectModel(p,b,request) {
  const model=p.model.id;
  if (p.engine==='ollama') {
    if (!SHA.test(p.model.sha256||'')||/(?:-cloud|:cloud)(?:$|:)/i.test(model)) fail();
    const row=(await request('/api/tags')).models?.find(m=>m.name===model);
    if (!row||row.remote_model||row.remote_host||row.digest!==p.model.sha256) fail('MODEL_CHANGED');
    const info=await request('/api/show',{model});
    const caps=info.capabilities||[];
    const details=info.model_info||{};
    const family=details['general.architecture'];
    const max=details[family+'.context_length'];
    if (info.remote_model||info.remote_host||!Array.isArray(caps)||
        !caps.includes(p.task==='embeddings'?'embedding':'completion') || (p.task==='vision'&&!caps.includes('vision'))||
        !Number.isSafeInteger(max)||p.model.context_length>max||
        (info.serving_context_length>0&&info.serving_context_length<p.model.context_length)) fail();
    return installedOllama({id:model,digest:row.digest,bytes:row.size,available:true,family,
      context_length:Math.min(max,info.serving_context_length||max),parameters:details['general.parameter_count'],
      inputs:caps.includes('vision')?['text','image']:['text'],outputs:p.task==='embeddings'?['embedding']:['text'],
      quantization:row.details?.quantization_level,capabilities:{tools:caps.includes('tools')},verified_at:new Date().toISOString()});
  }
  // OpenAI-compatible self-hosted servers do not standardize a capability
  // catalogue. Require both a live listing and a reviewed compatibility test.
  if (b.verified_task!==p.task || !SHA.test(b.test_sha256||'')) fail();
  const rows=(await request('/v1/models')).data;
  if (!Array.isArray(rows)||!rows.some(r=>r?.id===model)) fail('MODEL_CHANGED');
  return {id:model};
}

function inference({fetchImpl=fetch,env=process.env}={}) {
  function connect(p,b,signal) {
    const {host,headers}=target(p,b,env);
    return async(path,body)=>{
      signal.throwIfAborted();
      const res=await fetchImpl(host+path,{headers,signal,cache:'no-store',redirect:'error',
        ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
      if (!res.ok) {await res.body?.cancel();fail();}
      const result=await metadata(res);
      if (!result||typeof result!=='object'||result.error) fail();
      return result;
    };
  }
  async function discover(p,b,signal) {
    return inspectModel(p,b,connect(p,b,signal));
  }
  return {
    discover,
    probe:async(p,b,signal)=>!!await discover(p,b,signal),
    async run({profile:p,binding:b,signal,args,input,route,report}) {
      const model=p.model.id, ollama=p.engine==='ollama';
      const request=connect(p,b,signal);
      const text=args.text||'Describe the image.';
      if (Buffer.byteLength(text)+(p.model.max_output||0)+64>p.model.context_length) fail('CONTEXT_LIMIT');
      await report({stage:'validating'});
      if (!await inspectModel(p,b,request)) fail();
      await report({stage:'running'});
      if (p.task==='embeddings') {
        const row=await request(ollama?'/api/embed':'/v1/embeddings',{model,input:text,...(ollama?{truncate:false}:{})});
        const vector=ollama?row.embeddings?.[0]:row.data?.[0]?.embedding;
        if (!Array.isArray(vector)||!vector.length||vector.length>32768||!vector.every(Number.isFinite)) fail();
        return {state:'completed',artifact:{mime:'application/json',data:Buffer.from(JSON.stringify({model,vector}))}};
      }
      if (p.task==='reranking') {
        const {query,documents}=JSON.parse(text);
        if (typeof query!=='string'||!query.trim()||!Array.isArray(documents)||!documents.length||
            documents.length>50||!documents.every(s=>typeof s==='string'&&s.trim())) fail();
        const {results}=await request('/v1/rerank',{model,query,documents});
        if (!Array.isArray(results)||results.length!==documents.length||new Set(results.map(r=>r.index)).size!==results.length||
            results.some(r=>!Number.isInteger(r.index)||r.index<0||r.index>=documents.length||!Number.isFinite(r.relevance_score))) fail();
        return {state:'completed',text:JSON.stringify(results.map(({index,relevance_score})=>({index,relevance_score})))};
      }
      const message={role:'user',content:text};
      if (p.task==='vision') {
        const mime=route.input?.mime;
        if (!['image/png','image/jpeg'].includes(mime)) fail('INVALID_IMAGE');
        await validate(input,mime);
        if (ollama) message.images=[input.toString('base64')];
        else message.content=[{type:'text',text},{type:'image_url',image_url:{url:'data:'+mime+';base64,'+input.toString('base64')}}];
      }
      const row=await request(ollama?'/api/chat':'/v1/chat/completions',{model,stream:false,messages:[message],
        ...(ollama?{options:{num_predict:p.model.max_output,num_ctx:p.model.context_length,temperature:0}}:{max_tokens:p.model.max_output})});
      if (row.model!==model|| (ollama?row.done!==true:!Array.isArray(row.choices))) fail('MODEL_CHANGED');
      const answer=ollama?row.message:row.choices[0]?.message;
      if (typeof answer?.content!=='string'||!answer.content.trim()||answer.tool_calls?.length) fail();
      const metrics={};
      const count=ollama?row.prompt_eval_count:row.usage?.prompt_tokens;
      const generated=ollama?row.eval_count:row.usage?.completion_tokens;
      if (Number.isSafeInteger(count)&&count>=0) metrics.input_tokens=count;
      if (Number.isSafeInteger(generated)&&generated>=0) metrics.output_tokens=generated;
      return {state:'completed',text:answer.content,metrics};
    }
  };
}
module.exports={inference};
