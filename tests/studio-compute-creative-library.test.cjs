'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {digest}=require('../lib/studio-compute/profiles');
const {hash}=require('../lib/studio-compute/protocol');
const {overview}=require('../lib/studio-compute/work');
const {defaults}=require('../lib/studio-compute/policy');
const {fixture,ownerSession,server}=require('./helpers/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const library=require('../lib/studio-compute/library-policy');
const {slot}=require('../lib/studio-compute/creative-library');
const {compile}=require('../lib/studio-compute/model-library');
const {check}=require('../scripts/studio-worker/local-comfy.cjs');
const {exercise,sample}=require('../scripts/studio-worker/creative-check.cjs');
const {configure}=require('../scripts/studio-worker.cjs');

const image='sha256:'+'a'.repeat(64),media_image='sha256:'+'b'.repeat(64);
const worker='graphics',repository='Example/Creative',file='image/weights.safetensors';
const revision='1'.repeat(40),license='mit';
const data=Buffer.from('Fixture file for transport and authorization tests.');
const base={repository,file,license,task:'background-removal',recipe:'matte-v1',settings:{}};
const diffusion={width:256,height:160,steps:4};
const rules=[
  base,
  {task:'text-to-image',recipe:'sd-v1',settings:diffusion},
  {task:'text-to-image',recipe:'sdxl-v1',settings:diffusion},
  ...['sd-v1','sdxl-v1','product-v1'].map(recipe=>({task:'image-to-image',recipe,settings:diffusion})),
  {task:'image-to-image',recipe:'inpaint-v1',settings:{steps:4}},
  {task:'text-to-video',recipe:'sd-loop-v1',settings:{...diffusion,frames:6,fps:3}},
  {task:'video-to-video',recipe:'sd-restyle-v1',settings:{...diffusion,frames:12}},
  {task:'video-upscale',recipe:'upscale-v1',settings:{scale:2}},
  {task:'frame-interpolation',recipe:'interpolate-v2',settings:{multiplier:3}}
].map((r,i)=>({...base,...r,...(i?{file:'weights-'+i+'.safetensors'}:{})}));
const p={worker,image,engine:'comfy',memory_mb:6144,seconds:300,max_bytes:1024**3,slots:3,rules,media_image};
const plan=(r=base)=>({schema:2,worker,policy:digest(p),document_sha256:'d'.repeat(64),context_length:null,max_output:null,
  task:r.task,recipe:r.recipe,settings:r.settings,
  files:[{repository,revision,file:r.file,license,sha256:hash(data),size:data.length,slot:slot(r.task)}]});

test('all accepted single-file creative plans reconstruct the same private offline ComfyUI contract',async()=>{
  const options=library.choices(p);
  assert(!JSON.stringify(options).includes('sha256:'));
  assert.equal(options.engine,'comfy');
  assert.deepEqual(options.recipes['image-to-image'],['sd-v1','sdxl-v1','product-v1','inpaint-v1']);
  for(const r of rules){
    const spec=plan(r);
    const [run,install,remove]=library.entries(p,spec);
    const m=check(run.profile,run.binding,'/private/models');
    assert.equal(m.id,install.profile.weights.id);
    assert.equal(m.id,remove.profile.weights.id);
    assert.equal(m.id,run.binding.spec.recipe.volume_set);
    assert.equal(m.files[0].slot,slot(r.task));
    assert.equal(run.binding.spec.mode,'offline');
    assert.equal(run.binding.spec.stack,'cpu');
    assert.equal(run.profile.frame_multiplier,r.settings.multiplier);
    assert.equal(run.profile.model.sha256,hash(data));
    assert.equal(run.profile.max_usd,0);
    assert.throws(()=>check(run.profile,{...run.binding,image:media_image},'/private/models'));
    assert.throws(()=>check(run.profile,{...run.binding,extra:'option'},'/private/models'));
    assert.throws(()=>configure({worker,profiles:[{id:run.profile.id,engine:'comfy'}],model_directory:'/private/models',
      bindings:{[run.profile.id]:run.binding},server:'https://studio.example'}),/separately/);
    const {input,mime}=await sample(run.profile,run.binding);
    if(mime)await require('../lib/studio-compute/artifacts').validate(input,mime);
    if(r.recipe==='inpaint-v1')await require('../scripts/studio-worker/creative-input.cjs').preflight(
      {...run,route:{input:{mime}},input,args:{}});
    const changed=structuredClone(spec);
    changed.files[0].revision='2'.repeat(40);
    assert.notEqual(library.review(p,changed).id,run.profile.id);
    assert.notEqual(library.review(p,changed).set.id,m.id);
  }
});

test('worker policy prevents source, recipe, dependency and hardware substitutions even with signed replies',()=>{
  const secret=randomBytes(32).toString('base64url'),challenge=randomBytes(32).toString('base64url');
  const signed=plans=>({plans,signature:library.signature(secret,worker,challenge,plans)});
  assert.equal(library.accept(p,secret,challenge,signed([plan()])).length,3);
  const original=plan(),first=original.files[0];
  const accept=value=>library.accept(p,secret,challenge,signed([value]));
  for(const patch of [{schema:1},{engine:'runpod'},{settings:{steps:1}},{context_length:128},{max_output:32},
    {files:[]},{files:[first,first]},{task:'image-to-image'},{recipe:'product-v1'},{worker:'other'},{policy:'9'.repeat(64)}])
    assert.throws(()=>accept({...original,...patch}));
  for(const patch of [{license:'unknown'},{license:'apache-2.0'},{file:'bad.safetensors'},{slot:'checkpoint'},
    {repository:'Other/Creative'},{sha256:null},{revision:'main'},{size:p.max_bytes+1},{url:'https://invalid.example'}])
    assert.throws(()=>accept({...original,files:[{...first,...patch}]}));
  for(const patch of [{engine:'other'},{memory_mb:1024},{max_bytes:5*1024**3},{seconds:59},{image:'repo:tag'},
    {media_image:image},{rules:[base,base]},{slots:9},{rules:[]},{repositories:['Example/*']}])
    assert.throws(()=>library.policy({...p,...patch}));
  for(const patch of [{file:'../x.safetensors'},{repository:'Example/*'},{file:'part-00001-of-00003.safetensors'},
    {file:'model.gguf'},{task:'vision'},{settings:{command:'whoami'}},{license:'other'},{recipe:'untrusted'},
    {task:'text-to-video',recipe:'sd-loop-v1',settings:{...diffusion,frames:8,fps:2}},
    {task:'frame-interpolation',recipe:'interpolate-v2',settings:{multiplier:5}}])
    assert.throws(()=>library.policy({...p,rules:[{...base,...patch},rules.at(-2)]}));
});

test('the offline activation test checks actual output kind, dimensions, alpha and clip timing',async()=>{
  const approved=r=>library.entries(p,plan(r))[0];
  const run=(r,render,decoder)=>{
    const {profile,binding}=approved(r);
    return exercise(profile,binding,AbortSignal.timeout(3000),render,decoder);
  };
  const echo=async({input})=>({state:'completed',artifact:{data:input,mime:'image/png'}});
  const mask=(await sample({task:base.task},{workflow:'inpaint-v1'})).input;
  await assert.rejects(run(base,echo));
  assert.equal((await run(base,async()=>echo({input:mask}))).workflow,base.recipe);
  await assert.rejects(run(base,async()=>({state:'completed'})));
  await assert.rejects(run(rules[3],echo));
  await assert.rejects(run(base,async({input})=>({state:'completed',artifact:{
    mime:'image/png',data:await require('studio-sharp')(input).removeAlpha().png().toBuffer()}})));
  const timing={frames:2,width:128,height:128,fps:4,audio_streams:0,constant_rate:true};
  const video=async({input})=>({state:'completed',artifact:{data:input,mime:'video/mp4'}});
  await assert.rejects(run(rules.at(-1),video,{video:async()=>timing}),{workerCode:'INVALID_RENDER'});
  let n=0;
  await run(rules.at(-1),video,{video:async()=>n++?{...timing,frames:6,fps:12}:timing});
  assert.equal(n,2);
});

test('the SQL-backed owner API and Work require an installed set, successful probe and activation for an exact graph',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'creative-review-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const {media_image:decoder,...one}=p;
  one.rules=[base];
  const state={downloads:0,runs:0,probe:false,license};
  const config=assemble({worker,server,model_directory:directory,model_library:one},[],true);
  const f=await fixture(t,config,{
    libraryImageCheck:async digest=>assert.equal(digest,p.image),inferenceFetch:assert.fail,
    modelFetch:async url=>{
      assert.equal(String(url),'https://huggingface.co/'+repository+'/resolve/'+revision+'/'+file);
      state.downloads++;
      return new Response(data);
    },
    engines:{comfy:{
      probe:async()=>state.probe,
      run:async ctx=>{
        state.runs++;
        assert.equal(ctx.binding.registry,true);
        assert.equal(ctx.profile.workflow,'matte-v1');
        const {input}=await sample(ctx.profile,{workflow:'inpaint-v1'});
        return {state:'completed',artifact:{mime:'image/png',data:input}};
      }
    }}
  });
  const fetchImpl=async url=>{
    if(url==='https://huggingface.co/'+repository+'/raw/'+revision+'/README.md')return new Response('Test fixture');
    assert.equal(url,'https://huggingface.co/api/models/'+repository+'/revision/'+revision+'?blobs=true');
    const size=data.length;
    return Response.json({private:false,gated:false,id:repository,sha:revision,tags:['license:'+state.license],
      siblings:[{rfilename:file,size,lfs:{size,sha256:hash(data)}}]});
  };
  const post=await ownerSession(f);
  async function api(action,body,status=200){
    const res=await post(body,action,'POST',false,{fetchImpl});
    assert.equal(res.code,status,res.data?.code);
    return res.data;
  }
  const refresh=async()=>{await f.worker.poll({claim:false});return (await overview(f)).library.versions[0];};
  const change=({id,version},state,status)=>api('model_change',{id,version,state,confirm:true},status);
  const inspect=async()=>(await api('capability_inspect',{source:'huggingface',id:repository,revision})).proposal;
  const args={repository,revision,worker,file,task:base.task,recipe:base.recipe,context_length:null,max_output:null};
  for(const patch of [{task:'video-upscale'},{recipe:'sd-v1'},{file:'another.safetensors'},{context_length:128},
    {settings:{}},{graph:{}},{projector:file},{image},{sha256:hash(data)},{max_output:42}])
    await api('model_plan',{...args,...patch},400);
  state.license='other';
  assert.equal((await inspect()).eligible_local_policies,0);
  await api('model_plan',args,400);
  state.license=license;
  assert.equal((await inspect()).eligible_local_policies,1);
  const review=await api('model_plan',args);
  assert.equal(review.plan.schema,2);
  assert(!JSON.stringify(review).includes(image));
  const spec=compile(one,review.plan);
  for(const patch of [{schema:1},{engine:'runpod'},{files:[{...review.plan.files[0],slot:'checkpoint'}]},
    {recipe:'sd-v1'},{task:'text-to-image'},{settings:{url:'https://invalid.example'}}]){
    await assert.rejects(f.rpc('model_stage',{p_worker:worker,p_digest:review.digest,p_plan:{...review.plan,...patch},
      p_contract:spec.contract,p_slots:3,p_previous:0}),e=>e.code==='22023');
  }
  const saved=await api('model_stage',{...args,digest:review.digest,previous:0,confirm:true,license_reviewed:true});
  assert.equal(saved.state,'staged');
  assert.equal((await refresh()).run,null);
  await change(saved,'enabled',409);
  await f.store.resourceSettings({version:0,limits:{...defaults,download_bytes:1024,storage_bytes:1024**3}});
  const staged=await refresh();
  assert.equal(staged.verified,false);
  const install=await f.start('Install.',{id:staged.install});
  assert.equal(state.downloads,0);
  assert.equal((await install.execute()).job.state,'completed');
  assert.equal(state.downloads,1);
  const installed=await refresh();
  assert(installed.installed&&!installed.verified);
  await change(installed,'enabled',409);
  state.probe=true;
  await f.worker.probe(true);
  const verified=await refresh();
  assert(verified.can_enable&&!verified.run);
  await change(verified,'enabled');
  const active=await refresh();
  assert.equal(active.run,saved.contract.profile);
  assert(!active.remove);
  const input=(await sample({task:args.task},{workflow:args.recipe})).input;
  const source=await f.attachment('circle.png','image/png',input);
  const task=await f.start('Remove the background.',{auto:'local',file:source});
  assert.equal(task.pending.route.profile,active.run);
  assert.equal(task.pending.route.engine,'comfy');
  assert.equal(task.pending.route.workflow,'matte-v1');
  assert.equal(state.runs,0);
  const {run,job}=await task.execute();
  assert.equal(job.state,'completed',JSON.stringify({code:job.code,state:job.state,runs:state.runs,metrics:job.metrics}));
  assert.equal(job.route.acquisition.version,2);
  assert.equal(job.artifact_ids.length,1);
  assert.equal(state.runs,1);
  assert.equal(run.spent_usd,0);
  assert.equal(run.model_calls,0);
  const waiting=await f.start('Remove the background.',{id:active.run,file:source});
  assert.equal((await waiting.confirm()).code,200);
  await waiting.slice();
  await change(active,'disabled');
  await f.worker.poll();
  const stopped=(await f.store.computeOverview()).jobs.find(j=>j.run_id===waiting.run.id);
  assert.equal(stopped.code,'MODEL_DISABLED');
  assert.equal(state.runs,1);
  const disabled=await refresh();
  assert(disabled.remove&&!disabled.run);
  assert.equal((await (await f.start('Retire this version.',{id:disabled.remove})).execute()).job.state,'completed');
  await change(await refresh(),'archived');
  assert.equal(await refresh(),undefined);
  assert.equal((await f.store.modelRegistry()).events.length,4);
});
