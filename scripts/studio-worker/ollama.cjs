'use strict';

// Operator-only enrollment. No Studio secret, conversation, cloud account,
// pull or model mutation is used. Only the operator can choose the models.
const fs=require('node:fs/promises');
const {origin}=require('./client.cjs');
const {inference,localInventory,localName}=require('./inference.cjs');
const {configure}=require('../studio-worker.cjs');
const {ID,SHA,profile,digest}=require('../../lib/studio-compute/profiles');
const {SECRET}=require('../../lib/studio-compute/payload');
const {metadata}=require('../../lib/studio-response-limit');
const loopback='http://127.0.0.1:11434';
const label=id=>typeof id==='string'&&!SECRET.test(id)&&ID.test(id);
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const attribute=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9_+. -]{0,63}$/i.test(value)&&
  !SECRET.test(value)?value:undefined;
const check=ok=>{if(!ok)throw Error('Check the local model review and the answer to its compatibility test.');};
function fields(value,allowed){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)));
}
function local(value=loopback){
  check(typeof value==='string'&&/^https?:\/\/127\.0\.0\.1(?::\d{1,5})?\/?$/.test(value));
  return origin(value);
}

async function discover(value,{fetchImpl=fetch,signal=AbortSignal.timeout(15000)}={}){
  const host=local(value);
  const models=await localInventory(async path=>{
    const response=await fetchImpl(host+path,{signal,redirect:'error',cache:'no-store',credentials:'omit'});
    return metadata(response);
  });
  return models.filter(m=>!SECRET.test(m.id)).map(({id,digest:sha256,bytes,quantization})=>
    ({model:id,sha256,bytes,quantization:attribute(quantization),status:'installed'}));
}

async function exercise(engine,p,binding,signal){
  const run=async(text,input)=>{
    const answer=await engine.run({profile:p,binding,signal:AbortSignal.any([signal,AbortSignal.timeout(p.seconds*1000)]),
      report:async()=>{},args:{text},input,
      route:{input:input?{mime:'image/png'}:null}});
    check(answer.state==='completed');
    return answer;
  };
  // Ignore generated prose, never evaluate it or include it in the config.
  if(p.task==='embeddings'){
    const vectors=[];
    for(const text of ['A large blue ocean.','Coffee beans.']){
      const {artifact}=await run(text);
      vectors.push(JSON.parse(artifact.data.toString('utf8')).vector);
    }
    check(vectors[0].length===vectors[1].length&&vectors[0].some((v,i)=>v!==vectors[1][i]));
    return {dimensions:vectors[0].length};
  }
  if(p.task==='vision'){
    for(const color of ['red','blue']){
      const image=await require('studio-sharp')({create:{width:256,height:256,channels:3,background:color}}).png().toBuffer();
      const result=await run('What color is this square? Respond with only the color name.',image);
      check(result.text.trim().toLowerCase().replace(/[.!]$/,'')===color);
    }
    return {colors:2};
  }
  const coding=p.task==='coding';
  const result=await run(coding?'What does this Python statement print? print(sum(i*i for i in range(4))) Respond with only the number.':
    'What is six multiplied by seven? Respond with only the number.');
  check(result.text.trim().replace(/[.!]$/,'')===(coding?'14':'42'));
  return {answer_checked:true};
}

async function prepare(review,{fetchImpl=fetch,signal=AbortSignal.timeout(600000)}={}){
  fields(review,['origin','worker','server','profiles','storage_origin']);
  const {worker,server}=review;
  check(label(worker)&&typeof server==='string'&&origin(server)===server.replace(/\/$/,'')&&
    Array.isArray(review.profiles)&&integer(review.profiles.length,1,80));
  const host=local(review.origin);
  const settings={worker,server:origin(server),profiles:[],bindings:{}};
  if(review.storage_origin!==undefined){
    check(typeof review.storage_origin==='string'&&origin(review.storage_origin)===review.storage_origin.replace(/\/$/,''));
    settings.storage_origin=origin(review.storage_origin);
  }
  for(const row of review.profiles){
    fields(row,['id','model','sha256','task','license','license_reviewed','seconds','context_length','max_output']);
    const {id,model,sha256,task,license,seconds,context_length,max_output}=row;
    check(label(id)&&!Object.hasOwn(settings.bindings,id)&&localName(model)&&!SECRET.test(model)&&typeof sha256==='string'&&SHA.test(sha256)&&
      row.license_reviewed===true&&typeof license==='string'&&!SECRET.test(license)&&/^[a-z0-9][a-z0-9_.+ -]{0,79}$/i.test(license)&&
      ['text-generation','reasoning','coding','vision','embeddings'].includes(task)&&integer(seconds,10,600)&&integer(context_length,256,1000000)&&
      (task==='embeddings'?max_output==null:integer(max_output,1,Math.min(context_length-128,8192))));
    settings.profiles.push({id,engine:'ollama',task,model,version:sha256,sha256,location:'local',max_usd:0,license,seconds,
      metadata:{context_length,...(max_output?{max_output}:{})}});
    settings.bindings[id]={origin:host,self_hosted:true,no_provider_charge:true,license_reviewed:true};
  }
  const engine=inference({fetchImpl,env:{}});
  const config=configure(settings);
  for(const [index,row] of config.profiles.entries()){
    const p=profile(row),b=settings.bindings[row.id],raw=settings.profiles[index];
    const detail=await engine.discover(p,b,signal);
    const result=await exercise(engine,p,b,signal);
    const {parameters,bytes}=detail;
    const family=attribute(detail.family),quantization=attribute(detail.quantization);
    raw.bytes=bytes;
    Object.assign(raw.metadata,{...(parameters?{parameters}:{}),...(family?{family,architecture:family}:{}),
      ...(quantization?{quantization}:{})});
    b.compatibility={test:'studio-ollama-v1',sha256:digest({profile:raw,result})};
  }
  configure(settings);
  return settings;
}

async function main([mode,arg,...extra]){
  if(mode==='--help')return console.log('discover [http://127.0.0.1:11434]   List local digests without running a model.\nprepare REVIEW.json   Test the exact reviewed models and print a worker config.');
  check(!extra.length);
  if(mode==='discover')return console.log(JSON.stringify(await discover(arg),null,2));
  check(mode==='prepare'&&arg);
  const input=await fs.readFile(arg);
  check(input.length<=131072);
  console.log(JSON.stringify(await prepare(JSON.parse(input.toString('utf8'))),null,2));
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{
  console.error('No configuration issued. Verify the local-only server, review file, model digest, context and test results.');
  process.exitCode=1;
});
module.exports={discover,prepare};
