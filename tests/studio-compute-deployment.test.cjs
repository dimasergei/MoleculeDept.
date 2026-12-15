'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {configure}=require('../scripts/studio-worker.cjs');
const {simulation}=require('./helpers/studio-runpod.cjs');
const {profile,digest}=require('../lib/studio-compute/profiles');
const {recordBytes}=require('../lib/studio-compute/weights');
const {prepare,link,main}=require('../scripts/studio-worker/gateway/deployment.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {context,execute}=require('../scripts/studio-worker/gateway/server.cjs');
const {packet,unpack}=require('../scripts/studio-worker/job-format.cjs');
const example=require('../scripts/studio-worker/gateway/example.gguf.json');
const sd=require('../scripts/studio-worker/gateway/example.cpu.json');
const dependencies=require('../scripts/studio-worker/gateway/example.sd-files.json');
function reviewed(input=example){
  const spec=structuredClone(input);
  spec.license_reviewed=true;
  spec.stack=spec.profile.engine==='comfy'?'cu129':'cu128';
  if(spec.profile.engine==='comfy')spec.profile.required_vram_mb=6144;
  for(const file of spec.recipe.files||Object.values(spec.recipe.assets))file.license_reviewed=true;
  return spec;
}
function policy(spec,files) {
  const {manifest,set}=prepare(spec,files);
  return {id:'compute',account:'owner',image:'studio/gateway@sha256:'+'a'.repeat(64),manifest,key_sha256:'b'.repeat(64),
    license_reviewed_for_cloud:true,region:'US-CA-2',billing_mode:'PREPAID',disk_gb:20,volume:'my-volume',
    volume_gb:50,volume_tier:'STANDARD',verify_at_mount:true,idle_seconds:10,startup_seconds:90,
    max_usd:0.25,estimate_usd:0.08,storage_usd:0.01,other_usd:0.001,
    workload:{architectures:['Ampere'],minimumMiB:8000,weightBytes:set.bytes,
      ...(spec.profile.context_length?{context:spec.profile.context_length}:{width:384,height:256,frames:1})},
    authorized:[{id:'NVIDIA A40',count:1,seconds:100,architecture:'Ampere',maxHourly:1.2}]};
}
test('the cache, Pod, model version and serverless queue pin the same dependencies and runtime',()=>{
  const files=dependencies.map(f=>({...f,license_reviewed:true}));
  for(const [spec,rows] of [[reviewed(),undefined],[reviewed(sd),files]]){
    const plan=prepare(spec,rows);
    assert.equal(plan.gateway.recipe.volume_set||manifest(spec).binding.volume_set,plan.set.id);
    assert.equal(digest(manifest(plan.gateway)),plan.manifest);
    assert.equal(plan.set.id,prepare(plan.gateway,rows).set.id);
    const config=configure({worker:'cache',server:'https://studio.example',...plan.cache});
    for(const p of config.profiles)assert.deepEqual(profile(p).weights,plan.set);
    for(const mode of ['pod','serverless']){
      const model={...spec,mode};
      const limits=policy(model,rows);
      if(mode==='serverless')Object.assign(limits,{endpoint:'myendpoint',endpoint_version:2});
      const linked=link(model,limits,rows);
      const bound=configure({worker:'remote',server:config.server,...linked});
      const p=profile(bound.profiles[0]);
      assert.equal(p.engine,'runpod');
      assert.equal(linked.bindings.compute.min_cuda,spec.stack==='cu128'?'12.8':'12.9');
      assert.equal(p.model_set,plan.set.id);
      assert.equal(p.workflow,model.workflow);
      assert.equal(p.model.sha256,plan.set.files[0].sha256);
      assert.equal(p.binding_hash,digest(linked.bindings.compute));
      assert.equal(linked.bindings.compute.manifest_sha256,plan.manifest);
      assert.equal(linked.bindings.compute.volume_set,plan.set.id);
      for(const privateValue of [limits.key_sha256,limits.image,limits.volume])
        assert.ok(!JSON.stringify(bound.profiles).includes(privateValue));
    }
  }
});
test('the offline operator refuses incomplete asset lists, drift, non-CUDA production and invalid pricing',()=>{
  const spec=reviewed(),limits=policy(spec);
  assert.throws(()=>prepare(example));
  assert.throws(()=>prepare(reviewed(sd)));
  assert.throws(()=>prepare({...reviewed(sd),stack:'cu128'},dependencies.map(f=>({...f,license_reviewed:true}))));
  assert.throws(()=>prepare(reviewed(sd),dependencies));
  assert.throws(()=>prepare(reviewed(sd),[{...dependencies[0],license_reviewed:true,revision:'c'.repeat(40)}]));
  const insufficient=reviewed(sd);
  delete insufficient.profile.required_vram_mb;
  assert.throws(()=>prepare(insufficient,dependencies.map(f=>({...f,license_reviewed:true}))));
  const cpu={...spec,stack:'cpu'};
  assert.throws(()=>link(cpu,policy(cpu)));
  for(const change of [{license_reviewed_for_cloud:false},{volume:null},{volume_gb:0},{max_usd:0.001},{disk_gb:1},
    {key:'secret'},{image:'studio:tag'},{key_sha256:'pwd'},{manifest:'a'.repeat(64)},{authorized:[]},
    {workload:{...limits.workload,weightBytes:1}},{workload:{...limits.workload,context:1}},
    {authorized:[{...limits.authorized[0],maxHourly:0}]},{authorized:[...limits.authorized,...limits.authorized]}])
    assert.throws(()=>link(spec,{...limits,...change}),JSON.stringify(change));
  assert.throws(()=>link({...spec,recipe:{...spec.recipe,template:'llama3'}},limits));
});
test('new cloud links require a matching signed inventory or explicit verification after startup',()=>{
  const spec=reviewed(),{set}=prepare(spec);
  const {verify_at_mount,...base}=policy(spec);
  const now=new Date().toISOString();
  const volume_guard={version:1,account:base.account,volume:base.volume,region:base.region,tier:base.volume_tier,
    volume_gb:base.volume_gb,set:set.id,verified_at:now,inventory:'4'.repeat(64),signature:'5'.repeat(64)};
  assert.equal(verify_at_mount,true);
  for(const patch of [{},{verify_at_mount:false},{volume_guard,verify_at_mount},{volume_guard:null},
    {volume_guard:{...volume_guard,set:'6'.repeat(64)}},{volume_guard:{...volume_guard,volume:'other'}}])
    assert.throws(()=>link(spec,{...base,...patch}));
  const result=link(spec,{...base,volume_guard});
  const config=configure({worker:'gpu',server:'https://studio.example',...result});
  assert.deepEqual(result.bindings.compute.volume_guard,volume_guard);
  assert.equal(config.profiles[0].inventory_verified_at,now);
  for(const secret of [volume_guard.inventory,volume_guard.signature])
    assert.ok(!JSON.stringify(config.profiles).includes(secret));
});

test('a linked gateway challenge binds each queued request and response without forwarding the pin to the model',async()=>{
  const spec=reviewed(),limits=policy(spec);
  const {profiles,bindings}=link(spec,limits);
  const binding=bindings.compute;
  const p=profile({...profiles[0],worker:'gpu',binding_hash:digest(binding)});
  const job={id:randomUUID(),profile:p,binding,args:{task:p.task,text:'Hello.'},route:{operation:p.task,model:p.model.id}};
  const request=packet(job);
  const runtime=manifest(spec),model=profile({...runtime.profile,binding_hash:digest(runtime.binding)});
  assert.equal(request.manifest_sha256,digest(runtime));
  for(const pin of [undefined,'2'.repeat(64)])assert.throws(()=>context(model,runtime.binding,request,pin));
  const ctx=context(model,runtime.binding,request,digest(runtime));
  const reply=await execute({run:async u=>{
    assert.ok(!JSON.stringify(packet(u)).includes(limits.manifest));
    return {state:'completed',text:'Confirmed'};
  }},ctx,AbortSignal.timeout(5000),async()=>{});
  assert.equal((await unpack(job,reply)).text,'Confirmed');
  for(const pin of [undefined,'0'.repeat(64)])await assert.rejects(unpack(job,{...reply,manifest_sha256:pin}));
});
test('a changed Pod configuration stops the run before input submission and still performs cleanup',async t=>{
  const pin='4'.repeat(64);
  const s=await simulation(t,'pod',{deployment:{binding:{manifest_sha256:pin}},handle:(call,{pod})=>{
    if(call.url.endsWith('/ready')){
      assert.equal(pod.env.STUDIO_MANIFEST_SHA256,pin);
      return Response.json({state:'ready',workflow:'text',id:pod.env.STUDIO_JOB_ID,manifest_sha256:'5'.repeat(64)});
    }
  }});
  assert.equal((await s.engine.run(await s.context())).code,'DEPLOYMENT_CHANGED');
  assert.ok(!s.calls.some(c=>c.url.endsWith('/run')));
  assert.equal(s.pod,null);
});
test('offline preparation publishes an exact receipt and private cache fragment without overwriting a directory',async t=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),'studio-local-plan-'));
  t.after(()=>fs.rm(root,{force:true,recursive:true}));
  const spec=reviewed(),original=path.join(root,'source.json'),out=path.join(root,'out');
  await fs.writeFile(original,JSON.stringify(spec));
  const report=await main(['prepare',original,out]);
  const plan=prepare(spec);
  assert.equal(report.set,plan.set.id);
  assert.deepEqual(await fs.readFile(path.join(out,'version.json')),recordBytes(plan.set));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(out,'cache.json'))),plan.cache);
  assert.equal((await fs.stat(out)).mode&0o077,0);
  await assert.rejects(main(['prepare',original,out]),{code:'EEXIST'});
  const policyFile=path.join(root,'limits.json');
  await fs.writeFile(policyFile,JSON.stringify(policy(spec)));
  assert.deepEqual(await main(['link',path.join(out,'gateway.json'),policyFile]),link(spec,policy(spec)));
});

test('ComfyUI runs against private checked files even if another process changes the network volume',async t=>{
  const {mounted,comfyModels}=require('../scripts/studio-worker/gateway/volume.cjs');
  const {hash}=require('../lib/studio-compute/protocol');
  const {recordKey,publishedFile}=require('../lib/studio-compute/weights');
  const root=await fs.mkdtemp(path.join(tmpdir(),'studio-comfy-source-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const original=Buffer.from('Approved model for a volume identity check.');
  const spec=reviewed(sd);
  const patch={size:original.length,sha256:hash(original),license_reviewed:true};
  const file={...dependencies[0],...patch};
  Object.assign(spec.recipe.assets.checkpoint,patch);
  const {gateway,set}=prepare(spec,[file]);
  const {binding:b,profile:row}=manifest(gateway);
  const p=profile({...row,binding_hash:digest(b)});
  const source=path.join(root,publishedFile(file).key);
  const marker=path.join(root,recordKey(set.id,true)),record=path.join(root,recordKey(set.id));
  for(const name of [source,marker,record])await fs.mkdir(path.dirname(name),{recursive:true});
  await fs.writeFile(source,original);
  await fs.writeFile(record,recordBytes(set));
  await mounted(p,b,root);
  const signal=AbortSignal.timeout(5000);
  const copy=await comfyModels(p,b,signal,root);
  t.after(copy.clear);
  const target=path.join(copy.directory,'checkpoints',publishedFile(file).filename);
  assert.equal((await fs.stat(target)).mode&0o777,0o400);
  await fs.writeFile(source,Buffer.alloc(original.length,'X'));
  assert.deepEqual(await fs.readFile(target),original);
  await assert.rejects(comfyModels(p,b,signal,root),/Unverified/);
  await fs.writeFile(source,original);
  await fs.writeFile(marker,recordBytes(set));
  await assert.rejects(comfyModels(p,b,signal,root),/Unverified/);
  await fs.unlink(marker);
  await fs.unlink(source);await fs.symlink(target,source);
  await assert.rejects(comfyModels(p,b,signal,root),/Unverified/);
  await copy.clear();
  await assert.rejects(fs.stat(target),{code:'ENOENT'});
});

test('image verification binds the actual digest, architecture, non-root user, launch command and runtime label',()=>{
  const {imageEvidence}=require('../scripts/studio-worker/gateway/deployment.cjs');
  const spec=reviewed(),hash=digest(manifest(spec));
  const image='sha256:'+'1'.repeat(64),registry='repo/name@sha256:'+'2'.repeat(64);
  const info={id:image,digests:[registry],os:'linux',arch:'amd64',user:'65534:65534',hash,
    volumes:null,entrypoint:['/usr/local/bin/node','/opt/studio/gateway.cjs']};
  assert.equal(imageEvidence(spec,image,info).manifest,hash);
  assert.equal(imageEvidence(spec,registry,info).manifest,hash);
  for(const patch of [{hash:'3'.repeat(64)},{arch:'arm64'},{os:'other'},{user:'0:0'},
    {volumes:{'/private':{}}},{entrypoint:['node','app.js']},{digests:[]}]){
    assert.throws(()=>imageEvidence(spec,registry,{...info,...patch}));
  }
  assert.throws(()=>imageEvidence({...spec,mode:'serverless'},image,info));
  assert.throws(()=>imageEvidence(spec,'repo/name:latest',info));
});
if(process.env.STUDIO_GGUF_IMAGE)test('operator CLI verifies the exact built Pod image and rejects a mismatched runtime',async()=>{
  const {verify}=require('../scripts/studio-worker/gateway/deployment.cjs');
  const spec={...reviewed(),stack:'cpu'};
  const value=await verify(spec,process.env.STUDIO_GGUF_IMAGE);
  assert.equal(value.manifest,digest(manifest(spec)));
  await assert.rejects(verify({...spec,mode:'serverless'},value.image));
  if(process.env.STUDIO_LIBRARY_IMAGE){
    const library=require('../scripts/studio-worker/gateway/library.json');
    assert.equal((await verify(library,process.env.STUDIO_LIBRARY_IMAGE)).mode,'offline');
    await assert.rejects(verify(spec,process.env.STUDIO_LIBRARY_IMAGE));
  }
});

test('GPU interpolation requires the reviewed multiplier, media image and bounded output dimensions before dispatch',()=>{
  const spec=reviewed(require('../scripts/studio-worker/gateway/example.rife.json'));
  spec.mode='pod';
  const files=require('../scripts/studio-worker/gateway/example.rife.files.json').map(f=>({...f,license_reviewed:true}));
  const limits=policy(spec,files);
  limits.workload.frames=24;
  assert.throws(()=>link(spec,limits,files));
  limits.media_image='sha256:'+'7'.repeat(64);
  const config=link(spec,limits,files);
  assert.equal(config.bindings.compute.multiplier,2);
  for(const field of ['frames','width','height']){
    const unsafe=structuredClone(limits);
    delete unsafe.workload[field];
    assert.throws(()=>link(spec,unsafe,files));
  }
  const {contract}=require('../scripts/studio-worker/runpod-plan.cjs');
  const row=profile(configure({worker:'remote',server:'https://studio.example',...config}).profiles[0]);
  for(const multiplier of [0,1,2.5,5,undefined])
    assert.throws(()=>contract(row,{...config.bindings.compute,multiplier}));
});

test('cloud diffusion loops and clip restyling sign the frame limits and require a local video decoder',()=>{
  const files=dependencies.map(f=>({...f,license_reviewed:true}));
  for(const [workflow,task] of [['sd-loop-v1','text-to-video'],['sd-restyle-v1','video-to-video']]){
    const spec=reviewed(sd);
    spec.workflow=workflow;
    spec.profile.task=task;
    spec.recipe.frames=6;
    const limits=policy(spec,files);
    limits.workload.frames=6;
    assert.throws(()=>link(spec,limits,files));
    limits.media_image='sha256:'+'7'.repeat(64);
    const config=link(spec,limits,files);
    const {video}=config.bindings.compute;
    assert.deepEqual(video,{width:384,height:256,frames:6,...(workflow==='sd-loop-v1'?{fps:6}:{})});
    for(const [key,limit] of [['frames',5],['width',undefined],['height',240]])
      assert.throws(()=>link(spec,{...limits,workload:{...limits.workload,[key]:limit}},files));
  }
});

test('RunPod sizing covers the real image defaults and the decoder rejects a valid but wrong-size result',async()=>{
  const rows=dependencies.map(f=>({...f,license_reviewed:true}));
  const {contract}=require('../scripts/studio-worker/runpod-plan.cjs');
  const {hash}=require('../lib/studio-compute/protocol');
  const spec=reviewed(sd);
  delete spec.recipe.width;delete spec.recipe.height;
  const limits=policy(spec,rows);
  assert.throws(()=>link(spec,limits,rows));
  limits.workload.width=limits.workload.height=1024;
  const linked=link(spec,limits,rows);
  const selection=configure({worker:'remote',server:'https://studio.example',...linked});
  const p=profile(selection.profiles[0]),binding=linked.bindings.compute;
  const size={width:1024,height:1024};
  assert.deepEqual(p.image_size,size);
  assert.deepEqual(binding.image_size,size);
  assert.throws(()=>contract(p,{...binding,image_size:undefined}));
  assert.throws(()=>contract(p,{...binding,image_size:{width:512,height:512}}));
  assert.throws(()=>contract(p,{...binding,workload:{...limits.workload,height:1000}}));
  const ctx={id:require('node:crypto').randomUUID(),profile:p,binding,args:{task:p.task,text:'Tangerine'},
    route:{operation:p.task,model:p.model.id}};
  const input=packet(ctx);
  for(const width of [512,1024]){
    const data=await require('studio-sharp')({create:{width,height:1024,channels:3,background:'orange'}}).png().toBuffer();
    const reply={...input,state:'completed',artifact:{base64:data.toString('base64'),mime:'image/png',sha256:hash(data)}};
    if(width===512)await assert.rejects(unpack(ctx,reply),{workerCode:'IMAGE_SIZE_MISMATCH'});
    else assert.deepEqual((await unpack(ctx,reply)).artifact.data,data);
  }
});

test('Wan 2.1 video keeps the exact three public dependency pins and blocks missing rights, VRAM or frame allowances',()=>{
  const source=require('../scripts/studio-worker/gateway/example.wan.json');
  const publicFiles=require('../scripts/studio-worker/gateway/example.wan.files.json');
  const spec=reviewed(source);
  const files=publicFiles.map(row=>({...row,license_reviewed:true}));
  assert.equal(source.license_reviewed,false);
  assert.equal(source.profile.required_vram_mb,undefined);
  assert.throws(()=>prepare(source,files));
  assert.throws(()=>prepare({...spec,profile:source.profile},files));
  assert.throws(()=>prepare(spec,publicFiles));
  for(let index=0;index<files.length;index++){
    assert.throws(()=>prepare(spec,files.filter((_,i)=>i!==index)));
    const changed=structuredClone(files);changed[index].revision='0'.repeat(40);
    assert.throws(()=>prepare(spec,changed));
  }
  const plan=prepare(spec,files);
  assert.deepEqual(plan.set.files.map(f=>f.slot),['unet','clip','vae']);
  assert.equal(plan.set.bytes,9828025775);
  const limits=policy(spec,files);
  limits.media_image='sha256:'+'6'.repeat(64);
  // Synthetic memory for policy tests. This is not a measurement.
  limits.workload.minimumMiB=24576;
  assert.throws(()=>link(spec,limits,files));
  Object.assign(limits.workload,{width:832,height:480,frames:81});
  const linked=link(spec,limits,files);
  assert.deepEqual(linked.bindings.compute.video,{width:832,height:480,frames:81,fps:16});
  assert.equal(linked.bindings.compute.volume_set,plan.set.id);
  assert.equal(linked.bindings.compute.manifest_sha256,plan.manifest);
  for(const field of ['width','height','frames','weightBytes']){
    const policy=structuredClone(limits);policy.workload[field]--;
    assert.throws(()=>link(spec,policy,files));
  }
});

test('the private RunPod compiler checks every local image and protects unpaid or active recovery records',async t=>{
  const {main:write,prepare:worker}=require('../scripts/studio-worker/runpod-config.cjs');
  const root=await fs.mkdtemp(path.join(tmpdir(),'studio-cloud-config-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=id=>path.join(root,id+'.json');
  const put=(id,row)=>fs.writeFile(file(id),JSON.stringify(row));
  const journal_directory=path.join(root,'journal');
  await fs.mkdir(journal_directory,{mode:0o700});
  const folders={server:'https://studio.example',storage_origin:'https://storage.example',
    worker:'accelerator',journal_directory};
  const files=dependencies.map(row=>({...row,license_reviewed:true}));
  const graphics=prepare(reviewed(sd),files).gateway;
  const text=reviewed(),render={...policy(graphics,files),id:'render'};
  const limits={...policy(text),id:'chat',image:'studio/gateway@sha256:'+'2'.repeat(64)};
  const jobs=[{gateway:'gguf.json',policy:'chat.json'},{gateway:'sd.json',policy:'render.json',files:'files.json'}];
  const review={...folders,deployments:jobs};
  await Promise.all([put('review',review),put('gguf',text),put('sd',graphics),put('files',files),
    put('chat',limits),put('render',render)]);
  const secret=require('node:crypto').randomBytes(32).toString('base64url');
  const jobsLog=require('../scripts/studio-worker/journal.cjs').journal(journal_directory,secret);
  const seen=[];
  const inspect=async(spec,image)=>{
    seen.push([spec.profile.task,image]);
    return {image,mode:spec.mode,workflow:spec.workflow,manifest:digest(manifest(spec)),stack:spec.stack};
  };
  const options={inspect,secret};
  const result=await write([file('review'),file('worker')],options);
  const config=JSON.parse(await fs.readFile(file('worker')));
  assert.equal((await fs.stat(file('worker'))).mode&0o777,0o600);
  assert.equal(seen.length,2);
  assert.deepEqual(seen.map(a=>a[1]),[limits.image,render.image]);
  assert.equal(result.profiles,2);
  assert.ok(!JSON.stringify(result).includes(limits.image));
  assert.ok(!JSON.stringify(config).includes(secret));
  assert.equal(config.bindings.render.manifest_sha256,render.manifest);
  assert.equal(config.bindings.chat.key_sha256,limits.key_sha256);
  assert.deepEqual(result,require('../scripts/studio-worker/catalogue.cjs').compile([config]).report);
  await assert.rejects(write([file('review'),file('worker')],options),{code:'EEXIST'});
  await assert.rejects(write([file('review'),path.join(journal_directory,'config.json')],options));
  for(const patch of [{image:render.image},{manifest:'9'.repeat(64)},{mode:'serverless'},{workflow:'bad'},{stack:'cpu'}]){
    await assert.rejects(write([file('review'),file('wrong')],{
      inspect:async(...args)=>({...await inspect(...args),...patch})}));
    await assert.rejects(fs.access(file('wrong')));
  }
  for(const patch of [{storage_origin:undefined},{server:'https://token@studio.example'},{worker:'test/test'},
    {deployments:[]},{deployments:[jobs[0],jobs[0]]},{deployments:[{...jobs[0],command:'bad'}]},{key:'extra'}]){
    await put('bad',{...review,...patch});
    await assert.rejects(worker(file('bad'),options));
  }
  const p=profile(configure(config).profiles[0]);
  const entry={id:randomUUID(),pod:'owned',profile:p.id,fingerprint:p.fingerprint,account:p.account,
    created:Date.now()-1000,name:'studio-0123',cleanupAfter:Date.now()+60000};
  await jobsLog.write(entry,true);
  await assert.rejects(worker(file('review'),{inspect}));
  await assert.rejects(worker(file('review'),{inspect,secret:'0'.repeat(43)}));
  assert.deepEqual((await worker(file('review'),options)).config,config);
  await put('chat',{...limits,max_usd:0.24});
  await assert.rejects(worker(file('review'),options));
  entry.closed=Date.now();
  await jobsLog.write(entry);
  await assert.rejects(worker(file('review'),options));
  await jobsLog.write({...entry,settled:Date.now()});
  assert.equal((await worker(file('review'),options)).config.profiles[0].max_usd,0.24);
  await fs.chmod(journal_directory,0o755);
  await assert.rejects(worker(file('review'),options));
});
