'use strict';

// Optional public acquisition test. The database, worker credentials, Work
// approvals and object storage exist only for this process. The only live
// requests are anonymous HTTPS reads of the selected public model.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {fixture,ownerSession}=require('../../tests/helpers/studio-worker.cjs');
const {defaults}=require('../../lib/studio-compute/policy');
const {overview}=require('../../lib/studio-compute/work');
const {verify}=require('./model-sync.cjs');

const examples={
  matte:require('./gateway/example.matte.json'),
  gguf:require('./gateway/example.gguf.json'),bge:require('./gateway/example.bge.json'),
  ms:require('./gateway/example.ms.json'),smol:require('./gateway/example.smol.json')
};
async function main([approval,key,image,...other]){
  assert(approval==='--reviewed'&&Object.hasOwn(examples,key)&&/^sha256:[a-f0-9]{64}$/.test(image)&&!other.length);
  const {profile:p,recipe:r,workflow}=structuredClone(examples[key]);
  const creative=key==='matte';
  if(creative)r.files=require('./gateway/example.matte.files.json');
  const [first,second]=r.files;
  const {repository,revision,file}=first,license=p.license.toLowerCase();
  const worker='offline';
  const model_library=creative?{worker,image,engine:'comfy',rules:[{repository,file,license,task:p.task,recipe:workflow,settings:{}}],
    memory_mb:6144,max_bytes:first.size,seconds:300,slots:1}:{worker,image,repositories:[repository],licenses:[license],tasks:[p.task],
    memory_mb:2048,max_bytes:r.files.reduce((n,f)=>n+f.size,0),max_context:p.context_length,
    max_output:p.max_output||32,seconds:300,slots:1};
  const args={worker,repository,revision,file,task:p.task,recipe:creative?workflow:r.template||r.pooling,
    context_length:p.context_length??null,max_output:p.max_output??null,...(second?{projector:second.file}:{})};
  const after=[];
  await verify(image,AbortSignal.timeout(30000),model_library);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-model-smoke-'));
  try{
    const f=await fixture({after:fn=>after.push(fn)},{worker,model_directory:root,profiles:[],model_library},
      {inferenceFetch:assert.fail,modelFetch:fetch});
    const request=await ownerSession(f);
    const api=async (name,body)=>{
      const res=await request(body,name);
      if(res.code!==200)console.error('Acquisition step',name,'HTTP',res.code,/^[A-Z_]{1,60}$/.test(res.data?.code)?res.data.code:'UNAVAILABLE');
      assert.equal(res.code,200,res.data?.code);
      return res.data;
    };
    const read=async()=>{
      await f.worker.poll({claim:false});
      return (await overview(f)).library.versions[0];
    };
    const change=({id,version},state)=>api('model_change',{id,version,state,confirm:true});
    const run=async(text,options)=>{
      const wait=await f.start(text,options);
      assert.equal(wait.pending.route.worker,worker);
      assert.equal(wait.pending.route.max_usd,0);
      const receipt=await wait.execute();
      assert.equal(receipt.job.state,'completed',receipt.job.code);
      assert.equal(receipt.run.spent_usd,0);
      assert.equal(receipt.run.model_calls,0);
      return receipt;
    };
    const checked=await api('capability_inspect',{source:'huggingface',id:repository,revision});
    assert.equal(checked.license.toLowerCase(),license);
    const review=await api('model_plan',args);
    assert.equal(review.plan.document_sha256,checked.document_sha256);
    assert.deepEqual(review.plan.files,r.files.map(({license_reviewed,...entry})=>({...entry,license})));
    assert.equal(review.evidence.storage_bytes,model_library.max_bytes);
    await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:model_library.max_bytes+65536,
      download_bytes:Math.max(...r.files.map(f=>f.size))}});
    const staged=await api('model_stage',{...args,previous:review.previous,digest:review.digest,confirm:true,license_reviewed:true});
    console.log(JSON.stringify({model:repository,revision,state:staged.state,card:checked.document_sha256,plan:review.digest}));
    const before=await read();
    assert.equal(before.run,null);
    assert(before.install);
    const installed=await run('Verify these reviewed model files.',{id:before.install});
    assert.equal(installed.job.metrics.download_bytes,model_library.max_bytes);
    const result=await read();
    assert(result.verified&&result.can_enable&&!result.run);
    const retry=await run('Check cache reuse.',{id:result.install});
    assert.equal(retry.job.metrics.download_bytes,0);
    console.log(JSON.stringify({installed:installed.job.metrics,reused:retry.job.metrics,verified:result.verified}));
    // A second install invalidates the earlier inventory, even on a cache hit.
    const fresh=await read();
    assert(fresh.can_enable);
    const active=await change(fresh,'enabled');
    const current=await read();
    assert(current.run);
    let body='What is six multiplied by seven? Respond with only the number.',input;
    if(key==='ms')body=JSON.stringify({query:'What is the capital of Italy?',documents:['Madrid is in Spain.','Rome is in Italy.']});
    if(key==='bge')body='Find a train to London.';
    if(creative){
      const {input:source}=await require('./creative-check.cjs').sample(p,{workflow});
      input=await f.attachment('example.png','image/png',source);
      body='Remove the background.';
    }
    if(key==='smol'){
      const source=await require('studio-sharp')({create:{width:160,height:160,channels:3,background:'blue'}}).png().toBuffer();
      input=await f.attachment('example.png','image/png',source);
      body='What is the solid color of this image? Answer with one word.';
    }
    const {output,job}=await run(body,{...(creative?{auto:'local'}:{id:current.run}),file:input});
    assert.equal(job.route.profile,current.run);
    const proof={operation:p.task,metrics:job.metrics,cost_usd:job.cost_usd};
    if(creative){
      const png=[...f.storage.objects.values()].at(-1);
      const alpha=await require('../../lib/studio-compute/raster').image(png,'image/png').extractChannel('alpha').raw().toBuffer();
      proof.foreground=alpha.filter(v=>v>=160).length;
      proof.background=alpha.filter(v=>v<=32).length;
      assert(proof.foreground>200&&proof.background>200);
      proof.sha256=require('../../lib/studio-compute/protocol').hash(png);
    }
    if(key==='gguf'){assert.match(output.trim(),/^42[.!]?$/);proof.answer='42';}
    if(key==='ms'){assert.equal(JSON.parse(output)[0].index,1);proof.first=1;}
    if(key==='smol'){assert.match(output.trim(),/^blue[.!]?$/i);proof.answer='blue';}
    if(key==='bge'){
      assert.equal(job.artifact_ids.length,1);
      const {model,vector}=JSON.parse([...f.storage.objects.values()].at(-1));
      assert.equal(model,repository);
      assert(vector.length===384&&vector.every(Number.isFinite)&&vector.some(x=>x!==0));
      proof.dimensions=vector.length;
    }
    console.log(JSON.stringify(proof));
    await change(active,'disabled');
    const off=await read();
    assert(!off.run&&off.remove);
    await run('Remove the temporary model.',{id:off.remove});
    const retired=await change(await read(),'archived');
    assert.equal(await read(),undefined);
    console.log(JSON.stringify({state:retired.state,remaining_models:0}));
  }finally{
    for(const fn of after)await fn();
    await fs.rm(root,{recursive:true,force:true});
  }
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{
  console.error('Acquisition test failed. Verify the local image, reviewed public source and worker limits.',
    e.code==='ERR_ASSERTION'?e.stack.split('\n').find(line=>line.includes('library-smoke.cjs:'))?.trim():'');
  process.exitCode=1;
});
