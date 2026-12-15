'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {configs}=require('../scripts/studio-worker/local-gguf.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const {publishedFile}=require('../lib/studio-compute/weights');
const examples={bge:require('../scripts/studio-worker/gateway/example.bge.json'),
  ms:require('../scripts/studio-worker/gateway/example.ms.json'),smol:require('../scripts/studio-worker/gateway/example.smol.json')};
function approved(key){
  const spec=structuredClone(examples[key]);
  spec.license_reviewed=true;
  for(const file of spec.recipe.files)file.license_reviewed=true;
  return spec;
}

test('model examples require review of every file, including the image projector',()=>{
  for(const key of Object.keys(examples)){
    assert.throws(()=>manifest(examples[key]));
    const spec=approved(key);
    manifest(spec);
    spec.recipe.files.at(-1).license_reviewed=false;
    assert.throws(()=>manifest(spec));
  }
});
async function setup(t,key,staticImage){
  const image=staticImage||process.env.STUDIO_SHARED_GGUF_IMAGE;
  const spec=approved(key);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-semantic-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const file of spec.recipe.files){
    const {filename}=publishedFile(file);
    await fs.copyFile(path.join(process.env.STUDIO_SEMANTIC_FILES,filename),path.join(root,filename),fs.constants.COPYFILE_EXCL);
  }
  const f=await fixture(t,{server,worker:'offline',model_directory:root,...configs(spec,image,2048,'llama',!staticImage)},
    {modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,runtime_seconds:900,download_bytes:0}});
  const install=await f.start('Verify the local version.',{id:'llama-install'});
  const ready=await install.execute();
  assert.equal(ready.job.state,'completed');
  assert.equal(ready.job.metrics.download_bytes,0);
  async function execute(text,file){
    const pending=await f.start(text,{...(key==='ms'?{auto:'local'}:{id:'llama'}),file});
    assert.equal(pending.pending.route.operation,spec.profile.task);
    const {job,run,output}=await pending.execute();
    assert.equal(job.state,'completed',JSON.stringify(job));
    assert.equal(run.model_calls,0);
    assert.equal(run.spent_usd,0);
    t.diagnostic(JSON.stringify({model:job.route.model,task:job.route.operation,ms:job.metrics.runtime_ms}));
    return {job,output,data:job.artifact_ids?.length?[...f.storage.objects.values()].at(-1):null};
  }
  return {execute,attachment:f.attachment};
}
const {STUDIO_BGE_IMAGE:bge,STUDIO_MS_IMAGE:ms,STUDIO_SMOL_IMAGE:smol}=process.env;
if(bge||process.env.STUDIO_SHARED_GGUF_IMAGE)test('signed CPU embeddings are finite, private and place related text closer together',async t=>{
  const {execute}=await setup(t,'bge',bge);
  const vectors=[];
  for(const q of ['Which train goes to London?','Take the next train to London.','Strawberries grow on plants.']){
    const {job,data}=await execute(q);
    assert.equal(job.artifact_ids.length,1);
    const {model,vector}=JSON.parse(data);
    assert.equal(model,'studio-bge');
    assert.ok(vector.length===384&&vector.every(Number.isFinite));
    vectors.push(vector);
  }
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  const cos=(a,b)=>dot(a,b)/Math.sqrt(dot(a,a)*dot(b,b));
  const positive=cos(vectors[0],vectors[1]),negative=cos(vectors[0],vectors[2]);
  assert.ok(positive>negative+0.1);
  t.diagnostic(JSON.stringify({positive,negative,dimensions:vectors[0].length}));
});
if(ms||process.env.STUDIO_SHARED_GGUF_IMAGE)test('signed CPU cross-encoder ranks an answer ahead of two distractors without echoing document text',async t=>{
  const {execute}=await setup(t,'ms',ms);
  const query='What is the capital of Italy?';
  const documents=['Madrid is in Spain.','Rome is the capital city of Italy.','Rain falls in winter.'];
  const {output}=await execute(JSON.stringify({query,documents}));
  const ranked=JSON.parse(output);
  assert.deepEqual(ranked.map(r=>r.index).sort(),[0,1,2]);
  assert.equal(ranked[0].index,1);
  assert.ok(ranked[0].relevance_score>ranked[1].relevance_score);
  assert.doesNotMatch(output,/italy|madrid|winter/i);
  t.diagnostic(JSON.stringify(ranked));
});
if(smol||process.env.STUDIO_SHARED_GGUF_IMAGE)test('signed CPU visual questions load a matching projector and distinguish red from blue pixels',async t=>{
  const {execute,attachment}=await setup(t,'smol',smol);
  for(const color of ['blue','red']){
    const buf=await require('sharp')({create:{width:160,height:160,channels:3,background:color}}).png().toBuffer();
    const file=await attachment('sample.png','image/png',buf);
    const {output}=await execute('What is the solid color of this image? Answer with one word.',file);
    t.diagnostic(JSON.stringify({color,answer:output.slice(0,70)}));
    assert.match(output.trim().toLowerCase(),new RegExp('^'+color+'[.!]?$'));
  }
});

test('ranking is classified from structured input and context applies to query and each document individually',()=>{
  const {ranking,context,scores,ranked}=require('../lib/studio-compute/semantic');
  const {classify}=require('../lib/studio-compute/registry');
  const {fits}=require('../lib/studio-compute/profiles');
  const body={query:'Capital of Italy?',documents:['Rome '.repeat(40),'Toronto '.repeat(38)]};
  const request=JSON.stringify(body);
  assert.equal(classify(request),'reranking');
  assert.deepEqual(ranking(request),body);
  assert.equal(context('reranking',request),Buffer.byteLength(body.query)+Buffer.byteLength(body.documents[1]));
  const profile={engine:'compatible',task:'reranking',model:{id:'rank',context_length:512}};
  assert.equal(fits(profile,request),true);
  assert.equal(fits(profile,request,140),false);
  const high={index:0,relevance_score:3.5},low={index:1,relevance_score:-1};
  const route={engine:'compatible',operation:'reranking'};
  const verify=(rows,file)=>ranked(route,request,JSON.stringify(rows),file);
  verify([high,low]);
  assert.deepEqual(scores([{...low,document:'private info'},high],2),[high,low]);
  assert.throws(()=>verify([high,low],{}));
  for(const data of [[high,high],[low,high],[high],[low],[],[high,{...low,index:2}],[high,{...low,explanation:'extra'}],
    [high,{...low,relevance_score:null}],[high,{...low,relevance_score:Infinity}]])assert.throws(()=>verify(data));
  for(const text of ['Rerank','{}','{"query":"x","query":"y","documents":["a"]}',
    JSON.stringify({...body,url:'example.com'}),JSON.stringify({...body,documents:['']}),
    JSON.stringify({...body,documents:Array(51).fill('answer')}),JSON.stringify({...body,query:'api_key=1234567890'}),
    '{"query":"\\\\u0061","documents":["test"]}'])assert.equal(ranking(text),null);
});
test('embedding receipts reject a wrong model, forged shape, degenerate vectors and extra fields',()=>{
  const {embedding}=require('../lib/studio-compute/semantic');
  const route={model:'studio-bge',operation:'embeddings',workflow:'gguf-embed-v1'};
  const ok={model:route.model,vector:[0,1,-1]};
  const verify=doc=>embedding(route,Buffer.from(JSON.stringify(doc)),'application/json');
  verify(ok);
  for(const bad of [null,{},[],{...ok,model:'other'},{...ok,code:'unexpected'},{...ok,vector:[0,0]},
    {...ok,vector:[1,null]},{...ok,vector:[NaN,0]},{...ok,vector:Array(32769).fill(1)}])
    assert.throws(()=>verify(bad),/embedding/);
  assert.throws(()=>embedding(route,null,'application/json'));
  assert.throws(()=>embedding(route,Buffer.from(JSON.stringify(ok)),'text/plain'));
});
