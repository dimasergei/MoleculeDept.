'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {digest}=require('../lib/studio-compute/profiles');
const {hash}=require('../lib/studio-compute/protocol');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {database}=require('./helpers/studio-compute-db.cjs');
const {compile}=require('../lib/studio-compute/model-library');
const library=require('../lib/studio-compute/library-policy');
const {required}=require('../lib/studio-compute/creative-library');
const {check}=require('../scripts/studio-worker/local-comfy.cjs');
const {exercise}=require('../scripts/studio-worker/creative-check.cjs');
const source=require('../scripts/studio-worker/gateway/example.wan.json');
const catalogue=require('../scripts/studio-worker/gateway/example.wan.files.json');
const {repository,revision,file}=catalogue[0];
const license='apache-2.0',worker='graphics';
const image='sha256:'+'a'.repeat(64),media_image='sha256:'+'b'.repeat(64);
const {storage,assets,...settings}=source.recipe;
const wan={task:'text-to-video',recipe:'wan-v1',repository,file,license,settings,
  dependencies:Object.fromEntries(catalogue.slice(1).map(f=>[f.slot,f.file]))};
const diffusion={width:256,height:160,steps:4};
const common={repository:'Example/Creative',file:'primary.safetensors',license:'mit',settings:diffusion};
const rules=[
  wan,
  {...common,task:'image-to-video',recipe:'wan-v1',settings,dependencies:{clip:'encode.safetensors',vae:'vae.safetensors',vision:'vision.safetensors'}},
  ...['text-to-image','image-to-image'].flatMap(task=>[
    {...common,task,recipe:'flux-v1',dependencies:{clip:'one.safetensors',clip2:'two.safetensors',vae:'vae.safetensors'}},
    {...common,task,recipe:'character-v1',dependencies:{lora:'characters/reference.safetensors'}}
  ]),
  {...common,task:'text-to-audio',recipe:'stable-audio-v1',settings:{duration:2,steps:4},dependencies:{clip:'encode.safetensors'}}
];
const policy={worker,image,media_image,engine:'comfy',memory_mb:24576,max_bytes:10*1024**3,seconds:1200,slots:8,rules};
function plan(r){
  return {schema:2,worker,policy:digest(policy),document_sha256:'d'.repeat(64),context_length:null,max_output:null,
    task:r.task,recipe:r.recipe,settings:r.settings,files:r===wan?
      catalogue.map(({license_reviewed,...entry})=>({...entry,license})):
      required(r).map(({slot,file})=>({slot,file,repository:r.repository,revision,license:r.license,
        sha256:hash(Buffer.from(file)),size:Buffer.byteLength(file)}))};
}

test('the worker reconstructs complete fixed ComfyUI graphs and the same cache contract as Studio',()=>{
  for(const r of rules){
    const proposal=plan(r);
    const [run,install,remove]=library.entries(policy,proposal);
    const set=check(run.profile,run.binding,'/private/models');
    assert.deepEqual(set.files,proposal.files);
    assert.deepEqual(install.profile.weights,set);
    assert.deepEqual(remove.profile.weights,set);
    assert.equal(run.binding.spec.recipe.volume_set,set.id);
    assert.equal(run.profile.workflow,r.recipe);
    assert.equal(install.binding.dependencies.length,set.files.length-1);
    const changed=structuredClone(proposal);
    changed.files[1].sha256=hash(Buffer.from('new bytes'));
    const next=compile(policy,changed);
    const prior=compile(policy,proposal);
    for(const field of ['profile','run','install','remove','set'])assert.notEqual(next.contract[field],prior.contract[field]);
    const bad=structuredClone(run.binding);
    bad.files[1].sha256=changed.files[1].sha256;
    assert.throws(()=>check(run.profile,bad,'/private/models'));
  }
  assert.throws(()=>library.policy({...policy,memory_mb:2049,max_bytes:512*1024**2+1}));
  for(const dependencies of [null,{}, {...wan.dependencies,entry:'script.py'}, {...wan.dependencies,clip:file},
    {...wan.dependencies,vae:'part-00001-of-00002.safetensors'},{...wan.dependencies,vae:'../vae.safetensors'}]){
    assert.throws(()=>library.policy({...policy,rules:[{...wan,dependencies}]}));
  }
});

test('SQL and worker rules reject incomplete, mixed, duplicated, oversized and reordered dependencies',async t=>{
  const {rpc}=await database(t);
  function stage(p){
    const {digest,contract}=compile(policy,plan(wan));
    return rpc('model_stage',{p_worker:worker,p_digest:digest,p_plan:p,p_contract:contract,p_slots:policy.slots,p_previous:0});
  }
  const value=plan(wan),[net,encoder,vae]=value.files;
  const broken=[{settings:{...settings,frames:80}},{recipe:'flux-v1'},{task:'image-to-video'},
    {files:[net]},{files:[net,vae,encoder]},{files:[net,encoder,vae,vae]},
    ...[{slot:'clip2'},{sha256:net.sha256},{file:vae.file},{size:0},{size:32*1024**3},
      {repository:'Wrong/Publisher'},{revision:'f'.repeat(40)},{file:'../encoder.safetensors'},
      {license:'mit'},{url:'https://example.org/file'}].map(change=>({files:[net,{...encoder,...change},vae]}))];
  for(const patch of broken){
    const invalid={...value,...patch};
    assert.throws(()=>library.review(policy,invalid));
    await assert.rejects(stage(invalid),e=>e.code==='22023');
  }
  for(const r of rules){
    const value=plan(r),{digest,contract}=compile(policy,value);
    const result=await rpc('model_stage',{p_worker:worker,p_digest:digest,p_plan:value,p_contract:contract,p_slots:policy.slots,p_previous:0});
    assert.equal(result.state,'staged');
    assert.deepEqual(result.plan,value);
  }
});

test('the owner inspection and review retain all three selected Wan paths beyond the first 25 results',async t=>{
  const model_directory=await fs.mkdtemp(path.join(os.tmpdir(),'catalogue-'));
  t.after(()=>fs.rm(model_directory,{recursive:true,force:true}));
  const f=await fixture(t,{worker,model_directory,profiles:[],model_library:policy},
    {inferenceFetch:assert.fail,modelFetch:assert.fail,libraryImageCheck:async()=>{}});
  const post=await ownerSession(f);
  const item=({file:rfilename,size,sha256})=>({rfilename,size,lfs:{size,sha256}});
  const extra=Array.from({length:30},(_,i)=>item({...catalogue[0],file:'other/'+i+'.safetensors'}));
  let files=catalogue.map(item);
  const fetchImpl=async(url,options)=>{
    assert.equal(options.credentials,'omit');
    if(url==='https://huggingface.co/'+repository+'/raw/'+revision+'/README.md')
      return new Response('Untrusted documentation only.');
    assert.equal(url,'https://huggingface.co/api/models/'+repository+'/revision/'+revision+'?blobs=true');
    return Response.json({private:false,gated:false,id:repository,sha:revision,tags:['license:'+license],siblings:[...extra,...files]});
  };
  async function api(action,body,code=200,transport=fetchImpl){
    const res=await post(body,action,'POST',false,{fetchImpl:transport});
    assert.equal(res.code,code,res.data?.code);
    return res.data;
  }
  const query={source:'huggingface',id:repository,revision};
  const args={worker,repository,revision,file,task:wan.task,recipe:wan.recipe,context_length:null,max_output:null};
  async function confirm(transport){
    const info=await api('capability_inspect',query,200,transport);
    assert.equal(info.proposal.eligible_local_policies,1);
    assert.equal(info.weights.length,25);
    const review=await api('model_plan',args,200,transport);
    assert.equal(review.plan.document_sha256,info.document_sha256);
    assert.deepEqual(review.plan.files,plan(wan).files);
    assert.equal(review.evidence.storage_bytes,9828025775);
    assert.equal(review.evidence.largest_bytes,6735906897);
    assert.equal(review.evidence.provider_cost_usd,0);
    assert(!JSON.stringify(review).includes(image));
    return review;
  }
  if(process.env.STUDIO_WAN_CATALOGUE==='1'){
    // Optional read-only check against the pinned public publisher. Never
    // request the weights or stage an approval on behalf of an operator.
    const result=await confirm(async(url,opts)=>{
      assert.ok(url.endsWith('/README.md')||url.endsWith('?blobs=true'));
      return fetch(url,opts);
    });
    t.diagnostic('Publisher revision '+revision+' model card '+result.plan.document_sha256+' bytes '+result.evidence.storage_bytes);
  }
  const review=await confirm();
  for(const change of [{dependencies:wan.dependencies},{files:review.plan.files},{settings},{license}])
    await api('model_plan',{...args,...change},400);
  files[1].lfs.sha256='9'.repeat(64);
  await api('model_stage',{...args,digest:review.digest,previous:0,confirm:true,license_reviewed:true},409);
  for(const changed of [files.slice(0,2),[...files,files[1]],files.map((f,i)=>i===1?files[0]:f),
    files.map((f,i)=>i===1?item({...catalogue[1],size:policy.max_bytes}):f)]){
    files=changed;
    assert.equal((await api('capability_inspect',query)).proposal.eligible_local_policies,0);
    await api('model_plan',args,400);
  }
  assert.deepEqual((await f.store.modelRegistry()).versions,[]);
  assert.deepEqual((await f.store.computeOverview()).jobs,[]);
});

test('activation probes reject silent or incorrectly timed Stable Audio results',async()=>{
  const [{profile,binding}]=library.entries(policy,plan(rules.at(-1)));
  const wav=(seconds,rate,volume)=>{
    const data=Buffer.alloc(44+seconds*rate*2);
    data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
    data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
    data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);
    data.write('data',36);data.writeUInt32LE(data.length-44,40);
    for(let i=0;i<seconds*rate;i++)data.writeInt16LE(Math.round(volume*Math.sin(2*Math.PI*220*i/rate)),44+i*2);
    return data;
  };
  const probe=data=>exercise(profile,binding,AbortSignal.timeout(10000),async ctx=>{
    assert.equal(ctx.input,undefined);
    assert.equal(ctx.args.task,'text-to-audio');
    return {state:'completed',artifact:{mime:'audio/wav',data}};
  });
  for(const audio of [wav(2,16000,0),wav(1,16000,100),wav(2,8000,100)])await assert.rejects(probe(audio));
  const result=wav(2,16000,1000);
  assert.equal((await probe(result)).sha256,hash(result));
});
