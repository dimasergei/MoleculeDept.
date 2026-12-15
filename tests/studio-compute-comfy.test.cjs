'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {tmpdir}=require('node:os');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {hash}=require('../lib/studio-compute/protocol');
const {profile}=require('../lib/studio-compute/profiles');
const {configure}=require('../scripts/studio-worker.cjs');
const {recipe,templates}=require('../scripts/studio-worker/creative.cjs');
const {comfy,cancel,progress}=require('../scripts/studio-worker/comfy.cjs');
const {transport,validateGraph}=require('../scripts/studio-worker/comfy-dependencies.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');

const assetsFor={
  'render-lora-v1':['checkpoint'],'train-sd-v1':['checkpoint'],'sd-v1':['checkpoint'],'sdxl-v1':['checkpoint'],'flux-v1':['clip','clip2','unet','vae'],
  'character-v1':['checkpoint','lora'],'product-v1':['checkpoint'],'inpaint-v1':['checkpoint'],
  'matte-v1':['matte'],'interpolate-v1':['interpolation'],'interpolate-v2':['interpolation'],'stable-audio-v1':['checkpoint','clip'],
  'wan-v1':['unet','vae','clip'],'upscale-v1':['upscale'],'sd-restyle-v1':['checkpoint'],'sd-loop-v1':['checkpoint']
};
const file=Buffer.from('model weights for transport tests only');
const checkpoint={sha256:hash(file),size:file.length,source:'org/repo@'+'a'.repeat(40),license:'MIT',license_reviewed:true};
const id=randomUUID(),text='a "quote" }}\n{"class_type":"Other"}';
const base={workflow:'sd-v1',width:96,height:64,origin:'http://127.0.0.1:8188',comfy_version:'0.49.0',dedicated:true,license_reviewed:true,
  retention:'ephemeral',assets:{checkpoint}};
const config={server,worker:'creative',profiles:[{id:'photo',engine:'comfy',model:'test',task:'text-to-image',version:'r1',
  license:'MIT',location:'local',max_usd:0,seconds:90}],bindings:{photo:base}};

test('creative templates bind typed values, require the exact dependencies and preserve deterministic seeds',()=>{
  for(const [workflow,tasks] of Object.entries(templates))for(const task of tasks) {
    const keys=[...(assetsFor[workflow]||[]),...(workflow==='wan-v1'&&task==='image-to-video'?['vision']:[])];
    const assets=Object.fromEntries(keys.map((key,i)=>[key,{...checkpoint,sha256:hash(String(i))}]));
    const opts={id,text,seed:13,input:'Studio_input.png',video:{width:128,height:64,frames:8,fps:5,constant_rate:true,audio_streams:0}};
    const plan=recipe(task,{workflow,assets,...(workflow==='upscale-v1'?{scale:2}:{})},opts);
    const nodes=Object.values(plan.graph);
    assert.deepEqual(plan,recipe(task,{workflow,assets,...(workflow==='upscale-v1'?{scale:2}:{})},opts));
    assert.equal(plan.dependencies.length,keys.length);
    assert.equal(plan.graph[plan.output].class_type,{image:'SaveImage',video:'SaveVideo',audio:'SaveAudio',file:'SaveLoRA'}[plan.target]);
    assert.ok(nodes.every(node=>node.class_type!=='Other'));
    for(const node of nodes.filter(n=>n.class_type==='KSampler'))assert.equal(node.inputs.seed,13);
    assert.throws(()=>recipe(task,{workflow,assets,width:81000},opts));
    assert.throws(()=>recipe(task,{workflow,assets:{...assets,something:checkpoint}},opts));
  }
  for(const patch of [{license_reviewed:false},{size:0},{filename:'name.ckpt'},{filename:'../m.safetensors'},{sha256:'x'}])
    assert.throws(()=>recipe('text-to-image',{...base,assets:{checkpoint:{...checkpoint,...patch}}},{id}));
  for(const patch of [{dedicated:false},{origin:'https://host.example'},{origin:'http://key@127.0.0.1'},{retention:null}])
    assert.throws(()=>transport({...base,...patch},assert.fail));
  const projected=configure({...config,bindings:{photo:{...base,model_directory:'/private/root'}}}).profiles[0];
  assert.doesNotMatch(JSON.stringify(projected),/private|127\.0|model_directory/);
  assert.equal(projected.workflow,'sd-v1');
  assert.equal(projected.sha256,checkpoint.sha256);
});

const node=(input,output)=>({input:{required:input},output});
function schemas() {
  return {
    CheckpointLoaderSimple:node({ckpt_name:[[checkpoint.sha256+'.safetensors']]},['MODEL','CLIP','VAE']),
    CLIPTextEncode:node({text:['STRING'],clip:['CLIP']},['CONDITIONING']),
    EmptyLatentImage:node({width:['INT'],height:['INT'],batch_size:['INT']},['LATENT']),
    KSampler:node({model:['MODEL'],positive:['CONDITIONING'],negative:['CONDITIONING'],latent_image:['LATENT'],
      steps:['INT'],cfg:['FLOAT'],seed:['INT'],denoise:['FLOAT'],sampler_name:[['euler']],scheduler:[['normal']]},['LATENT']),
    VAEDecode:node({samples:['LATENT'],vae:['VAE']},['IMAGE']),
    SaveImage:node({images:['IMAGE'],filename_prefix:['STRING']},[])
  };
}
test('incompatible nodes, missing weights and renamed required ports stop routing',()=>{
  const {graph}=recipe('text-to-image',base,{id});
  const info=schemas();
  const check=()=>validateGraph(graph,new Map(Object.entries(info)));
  check();
  info.KSampler.output=['AUDIO'];
  assert.throws(check,{workerCode:'INCOMPATIBLE_NODE'});
  info.KSampler.output=['LATENT'];
  info.CheckpointLoaderSimple.input.required.ckpt_name=[['fake.safetensors']];
  assert.throws(check,{workerCode:'MISSING_NODE_OPTION'});
  info.CheckpointLoaderSimple.input.required.unknown=['INT'];
  assert.throws(check,{workerCode:'MISSING_NODE_INPUT'});
});

async function environment(t,width=96,height=64) {
  const root=await fs.mkdtemp(path.join(tmpdir(),'studio-comfy-'));
  const target=path.join(root,'checkpoints',checkpoint.sha256+'.safetensors');
  await fs.mkdir(path.dirname(target));
  await fs.writeFile(target,file);
  t.after(async()=>{await fs.unlink(target);await fs.rmdir(path.dirname(target));await fs.rmdir(root);});
  const b={...base,width,height,model_directory:root};
  const ledger={prompts:0,files:0,history:0,mode:'ok'};
  const cfg={...config,bindings:{photo:b}};
  const p=profile(configure(cfg).profiles[0]);
  const png=await require('sharp')({create:{width,height,channels:3,background:'teal'}}).png().toBuffer();
  let key,filename;
  async function request(url,init) {
    assert.equal(init.redirect,'error');
    assert.equal(new URL(url).origin,b.origin);
    const path=new URL(url).pathname;
    if(path==='/system_stats')return Response.json({devices:ledger.devices,system:{comfyui_version:'0.49.0',
      argv:['--disable-all-custom-nodes','--offline',ledger.mode==='unsafe'?'--enable-manager':'--disable-metadata']}});
    if(path.startsWith('/object_info/'))return Response.json(schemas());
    if(path.endsWith('/cancel')){ledger.cancelled=path;return Response.json({cancelled:true});}
    if(path.startsWith('/api/jobs/'))return new Response(null,{status:404});
    if(path==='/prompt') {
      ledger.prompts++;
      const body=JSON.parse(init.body);
      key=body.prompt_id;
      filename=Object.values(body.prompt).find(n=>n.class_type==='SaveImage').inputs.filename_prefix+'_00001_.png';
      if(ledger.mode==='lost')throw Error('Disconnected');
      return Response.json({prompt_id:key,node_errors:{}});
    }
    if(path==='/history/'+key)return Response.json({[key]:{prompt:[1,key],status:{status_str:'success',completed:true},
      outputs:{7:{images:[{type:'output',filename:ledger.mode==='escape'?'../other.png':filename,subfolder:''}]}}}});
    if(path==='/history'){assert.deepEqual(JSON.parse(init.body),{delete:[key]});ledger.history++;return new Response(null);}
    assert.equal(path,'/view');
    assert.equal(new URL(url).searchParams.get('filename'),filename);
    ledger.files++;
    if(ledger.mode==='wrong_size')return new Response(await require('studio-sharp')(png).resize(64,64).png().toBuffer());
    return new Response(ledger.mode==='corrupt'?file:png);
  }
  const opts={fetchImpl:request,pause:async()=>{},Socket:null};
  const ctx={profile:p,binding:b,report:async()=>{},id,args:{text},signal:AbortSignal.timeout(30000)};
  return {cfg,engine:comfy(opts),ctx,opts,ledger,target,png};
}

test('ComfyUI preflight rehashes modified dependencies and rejects unsafe servers and invalid output',async t=>{
  const {engine,ctx,ledger,target}=await environment(t);
  for(const mode of ['unsafe','escape','corrupt','lost']) {
    ledger.mode=mode;
    await assert.rejects(engine.run(ctx));
  }
  assert.equal(ledger.prompts,3);
  assert.equal(ledger.files,1);
  assert.equal(ledger.cancelled,'/api/jobs/'+id+'/cancel');
  ledger.mode='wrong_size';
  await assert.rejects(engine.run(ctx),{workerCode:'IMAGE_SIZE_MISMATCH'});
  ledger.mode='ok';
  await fs.writeFile(target,Buffer.alloc(file.length));
  await assert.rejects(engine.run(ctx));
  assert.equal(ledger.prompts,4);
});

test('ComfyUI cancellation and WebSocket progress remain scoped to one prompt',async()=>{
  let event;
  class Socket {addEventListener(name,fn){if(name==='message')event=fn;}close(){}}
  const listener=progress(base.origin,'client',id,Socket);
  for(const prompt_id of [randomUUID(),id]) {
    event({data:JSON.stringify({type:'progress',data:{value:3,max:5,prompt_id}})});
    assert.equal(listener.read(),prompt_id===id?60:undefined);
  }
  listener.close();
  const io={send:async path=>{assert.equal(path,'/api/jobs/'+id+'/cancel');return {cancelled:true};},
    request:async path=>{assert.equal(path,'/api/jobs/'+id);return Response.json({id,status:'cancelled'});}};
  assert.equal(await cancel(io,id,assert.fail),true);
  assert.equal(await cancel({...io,send:async()=>{throw Error();}},id,assert.fail),false);
});

test('Work transfers only the approved prompt into the reviewed graph and receives the private artifact',async t=>{
  const {cfg,opts,png,ledger}=await environment(t);
  const f=await fixture(t,cfg,{comfyOptions:opts});
  const job=await f.start('Draw an image of a teapot.',{auto:'local'});
  assert.equal(job.pending.route.workflow,'sd-v1');
  assert.deepEqual(job.pending.route.image_size,{width:96,height:64});
  assert.equal(ledger.prompts,0);
  const result=await job.execute();
  assert.equal(result.run.status,'completed',JSON.stringify(result.job));
  assert.equal(result.run.model_calls,0);
  assert.deepEqual([...f.storage.objects.values()],[png]);
  assert.equal(ledger.prompts,1);
  assert.equal(ledger.history,1);
});

test('a CUDA ComfyUI profile requires one actual device with enough free memory before a prompt can be submitted',async t=>{
  const {engine,ctx,ledger}=await environment(t);
  const binding={...ctx.binding,require_cuda:true};
  const model={...ctx.profile.model,hardware:{required_vram_mb:4096}};
  const p={...ctx.profile,model};
  const card={type:'cuda',vram_total:8192*1024**2,vram_free:5000*1024**2};
  for(const devices of [[],[{...card,type:'cpu'}],[{...card,type:'mps'}],[{...card,vram_free:10}],
    [{...card,vram_free:card.vram_total+1}],[{...card,vram_free:undefined}],[card,card]]){
    ledger.devices=devices;
    await assert.rejects(engine.run({...ctx,binding,profile:p}),{workerCode:'HARDWARE_UNAVAILABLE'});
  }
  assert.equal(ledger.prompts,0);
  ledger.devices=[card];
  assert.ok(await engine.probe(p,binding,ctx.signal));
});

test('standalone SDXL shares Work provenance, privacy, prompt identity, cleanup and output checks',async t=>{
  const {run}=require('../scripts/studio-comfy.cjs');
  const {ctx,opts,ledger,png,target}=await environment(t,1024,1024);
  const binding={...ctx.binding,workflow:'sdxl-v1'};
  const name=path.basename(target);
  const args={binding,approved:true,checkpoint:name,prompt:'blue'};
  const execute=patch=>run({...args,...patch},opts.fetchImpl);
  for(const change of [{checkpoint:'different.safetensors'},{prompt:'password: simulatedcredential'},
    {seed:2147483648},{binding:{...binding,origin:'https://external.invalid'}},{binding:{...binding,dedicated:false}},
    {binding:{...binding,license_reviewed:false}},{binding:{...binding,assets:{checkpoint:{...checkpoint,license_reviewed:false}}}},
    {binding:{...binding,width:768}}])await assert.rejects(execute(change));
  ledger.mode='unsafe';
  await assert.rejects(execute());
  assert.equal(ledger.prompts,0);
  ledger.mode='ok';
  const rendered=await execute();
  assert.deepEqual(rendered.data,png);
  assert.equal(rendered.model_sha256,checkpoint.sha256);
  assert.equal(rendered.sha256,hash(png));
  assert.equal(ledger.prompts,1);
  assert.equal(ledger.history,1);
  for(const mode of ['corrupt','wrong_size','lost']){
    ledger.mode=mode;
    await assert.rejects(execute(),/Check local ComfyUI job/);
  }
  assert.equal(ledger.prompts,4);
  assert.match(ledger.cancelled,/^\/api\/jobs\/[a-f0-9-]{36}\/cancel$/);
  ledger.mode='ok';
  await fs.writeFile(target,Buffer.alloc(file.length));
  await assert.rejects(execute(),/Check local ComfyUI job/);
  assert.equal(ledger.prompts,4);
});

const creativeImage=process.env.STUDIO_CREATIVE_IMAGE;
if(creativeImage)test('all built-in recipes match the live offline ComfyUI node and sampler contracts',async t=>{
  const {execute}=require('../scripts/studio-worker/containers.cjs');
  await require('../scripts/studio-worker/gateway/deployment.cjs').verify(
    require('../scripts/studio-worker/gateway/creative.json'),creativeImage);
  const plans=new Map(),names=new Set();
  for(const [workflow,tasks] of Object.entries(templates))for(const task of tasks){
    const keys=[...(assetsFor[workflow]||[]),...(workflow==='wan-v1'&&task==='image-to-video'?['vision']:[])];
    const variants=[{keys}];
    if(['sd-v1','sdxl-v1','flux-v1','sd-loop-v1','sd-restyle-v1','wan-v1','product-v1','inpaint-v1'].includes(workflow))
      variants.push({keys:[...keys,'lora']});
    if(workflow==='upscale-v1')variants.push({keys:[]});
    if(workflow==='interpolate-v2')variants.push({keys,multiplier:3});
    for(const {keys,multiplier} of variants){
      const assets=Object.fromEntries(keys.map(key=>[key,{...checkpoint,sha256:hash(key)}]));
      const plan=recipe(task,{workflow,assets,multiplier,...(workflow==='upscale-v1'?{scale:2}:{})},{id:'00000000-0000-0000-0000-000000000000',text:'Still life'});
      plans.set([workflow,task,...keys,multiplier].filter(Boolean).join(' '),plan);
      for(const node of Object.values(plan.graph))names.add(node.class_type);
    }
  }
  const probe=await execute({image:creativeImage,entrypoint:'/usr/local/bin/node',command:['-',JSON.stringify([...names].sort())],
    input:await fs.readFile(path.join(__dirname,'helpers/studio-comfy-schemas.cjs')),maxBuffer:4*1024*1024,
    memory:4096,seconds:240,cpus:2,signal:AbortSignal.timeout(260000)});
  assert.equal(probe.exitCode,0,probe.stderr.toString().slice(-600));
  const result=JSON.parse(probe.stdout);
  assert.equal(result.version,base.comfy_version);
  assert.equal(Object.keys(result.schemas).length,names.size);
  for(const [label,{graph,dependencies}] of plans){
    const schemas=new Map(Object.entries(structuredClone(result.schemas)));
    // Only the verified-file menu is synthetic. Never adjust a node, port,
    // type, sampler or numeric limit to make the runtime appear compatible.
    for(const {class_type,inputs} of Object.values(graph))for(const [key,value] of Object.entries(inputs)){
      if(!dependencies.some(d=>d.filename===value))continue;
      const {required,optional}=schemas.get(class_type).input;
      const spec=required[key]||optional?.[key];
      const choices=spec?.[0]==='COMBO'?spec[1]?.options:spec?.[0];
      assert.ok(Array.isArray(choices),label+' '+class_type+'.'+key);
      choices.push(value);
    }
    assert.doesNotThrow(()=>validateGraph(graph,schemas,{deferAdapter:true}),label);
  }
  t.diagnostic(Object.keys(templates).length+' templates, '+plans.size+' graphs, '+names.size+' built-ins, ComfyUI '+result.version);
});

test('a signed result with the wrong dimensions closes the local lease and cannot publish a private file',async t=>{
  const {cfg}=await environment(t);
  const data=await require('studio-sharp')({create:{width:32,height:32,channels:3,background:'blue'}}).png().toBuffer();
  const engine={probe:async()=>true,run:async()=>({state:'completed',artifact:{mime:'image/png',data}})};
  const f=await fixture(t,cfg,{engines:{comfy:engine}});
  const job=await f.start('Draw an image of a teapot.',{auto:'local'});
  assert.deepEqual(job.pending.route.image_size,{width:96,height:64});
  await assert.rejects(job.execute(),{status:400});
  const row=(await f.store.computeOverview()).jobs.find(j=>j.run_id===job.run.id);
  assert.equal(row.state,'failed');
  assert.equal(row.code,'OUTPUT_REJECTED');
  assert.equal(row.cost_usd,0);
  assert.ok(!row.artifact_ids?.length);
  const file=await f.store.fileByRequest({requestId:row.id});
  assert.equal(file.status,'failed');
  await assert.rejects(f.files.download({id:file.id}));
  assert.equal((await job.slice()).run.status,'failed');
});
