'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {mounted}=require('../scripts/studio-worker/gateway/volume.cjs');
const {snapshot,placement}=require('../scripts/studio-worker/gateway/llama.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {profile,configuration,digest}=require('../lib/studio-compute/profiles');
const gguf=require('../lib/studio-compute/gguf');
const {recordBytes,publishedFile,recordKey}=require('../lib/studio-compute/weights');
const {configs}=require('../scripts/studio-worker/local-gguf.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {overview}=require('../lib/studio-compute/work');
const {defaults}=require('../lib/studio-compute/policy');
const example=require('../scripts/studio-worker/gateway/example.gguf.json');
function approved(){
  const spec=structuredClone(example);
  spec.license_reviewed=spec.recipe.files[0].license_reviewed=true;
  return spec;
}
test('the GGUF manifest requires a licensed model, explicit context, fixed chat format and exact version',()=>{
  const spec=approved();
  const {binding:b}=manifest(spec);
  assert.equal(b.gguf.device,'cpu');
  assert.equal(b.volume_set,gguf.deployment(spec.profile,spec.recipe.files).id);
  assert.throws(()=>manifest(example));
  for(const patch of [{template:'{{request}}'},{path:'/tmp/model'},{url:'https://example.invalid/'},{files:[]},
    {files:[{...spec.recipe.files[0],license_reviewed:false}]},{files:[{...spec.recipe.files[0],slot:'weights'}]}])
    assert.throws(()=>manifest({...spec,recipe:{...spec.recipe,...patch}}));
  for(const patch of [{sha256:'0'.repeat(64)},{license:'other'},{context_length:8},{task:'vision'},{model:'-alias'}])
    assert.throws(()=>manifest({...spec,profile:{...spec.profile,...patch}}));
  const gpu=manifest({...spec,mode:'serverless',stack:'cu128'});
  assert.equal(gpu.binding.gguf.device,'CUDA0');
  const embedding={...spec,workflow:'gguf-embed-v1',profile:{...spec.profile,task:'embeddings',max_output:undefined},
    recipe:{files:spec.recipe.files,pooling:'mean'}};
  assert.equal(manifest(embedding).binding.gguf.pooling,'mean');
  assert.throws(()=>manifest({...embedding,workflow:'gguf-rank-v1'}));
  const vision={...spec,workflow:'gguf-vision-v1',profile:{...spec.profile,task:'vision'}};
  assert.throws(()=>manifest(vision));
  const projector={...spec.recipe.files[0],slot:'projector',file:'mmproj.gguf',sha256:'f'.repeat(64)};
  const multi=manifest({...vision,recipe:{...spec.recipe,files:[...spec.recipe.files,projector]}});
  assert.notEqual(multi.binding.volume_set,b.volume_set);
  assert.equal(publishedFile(projector).key,'models/projectors/'+'f'.repeat(64)+'.gguf');
});
test('a paid GGUF deployment has matching context, file set, VRAM, scratch storage and exactly one GPU',()=>{
  const spec=approved();
  const {binding,profile:row}=manifest({...spec,stack:'cu128'});
  const b={...binding,volume:'test',files:spec.recipe.files,authorized:[{count:1}],
    workload:{context:2048,weightBytes:spec.recipe.files[0].size,cacheBytesPerToken:8192},disk_gb:12};
  const p=profile({...row,engine:'runpod',location:'cloud',account:'test',estimate_usd:0.12,max_usd:0.20,binding_hash:digest(b)});
  gguf.remote(p,b);
  for(const patch of [{volume_set:'a'.repeat(64)},{disk_gb:4},{workload:{...b.workload,context:1000}},
    {workload:{...b.workload,weightBytes:1}},{authorized:[{count:2}]},{volume:null}])assert.throws(()=>gguf.remote(p,{...b,...patch}));
  const init=placement();
  init.observe('CUDA0: Model');init.observe(' offloaded 22/23 layers to GPU');
  assert.equal(init.ready(),false);
  const ok=placement();
  ok.observe('CUDA0 compute');ok.observe(' offloaded 23/23 layers');ok.observe(' to GPU');
  assert.equal(ok.ready(),true);
});
test('the GGUF image pins provenance and private copies survive volume changes while unverifiable new loads fail',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-readonly-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const spec=approved(),file=spec.recipe.files[0];
  const bytes=Buffer.from('example weight fixture');
  spec.profile.sha256=file.sha256=hash(bytes);
  file.size=bytes.length;
  const {profile:row,binding}=manifest(spec);
  const p=profile({...row,binding_hash:digest(binding)});
  const set=gguf.deployment(spec.profile,spec.recipe.files);
  const filename=path.join(root,publishedFile(file).key);
  const version=path.join(root,recordKey(set.id));
  const marker=path.join(root,recordKey(set.id,true));
  const staging=path.join(root,'copy');
  for(const dir of [path.dirname(filename),path.dirname(version),path.dirname(marker),staging])
    await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(version,recordBytes(set));
  assert.deepEqual(await mounted(p,binding,root),set);
  await fs.writeFile(filename,bytes);
  const source=await snapshot(root,file,staging,AbortSignal.timeout(5000));
  await fs.writeFile(filename,Buffer.alloc(bytes.length,65));
  assert.deepEqual(await fs.readFile(source),bytes);
  await assert.rejects(snapshot(root,file,root,AbortSignal.timeout(5000)));
  await fs.writeFile(marker,'pending');
  await assert.rejects(mounted(p,binding,root));
});
test('the local model profile pins the same image, license and approved dependencies while keeping mount paths private',()=>{
  const image='sha256:'+'c'.repeat(64),directory='/tmp/approved';
  const result=configs(approved(),image);
  const load=bindings=>configure({server,worker:'models',...result,model_directory:directory,bindings});
  const input=load(result.bindings);
  assert.equal(input.profiles[0].workflow,'gguf-chat-v1');
  assert.ok(!JSON.stringify(input.profiles).includes(directory));
  assert.ok(!JSON.stringify(input.profiles).includes(image));
  for(const patch of [{memory_mb:250},{volume_set:'f'.repeat(64)},{image:'server:latest'},{url:'http://localhost:8888'},
    {license_reviewed:false},{files:[{...result.bindings.llama.files[0],license:'unknown'}]}])
    assert.throws(()=>load({...result.bindings,llama:{...result.bindings.llama,...patch}}));
  const env={STUDIO_COMPUTE_PROFILES:JSON.stringify(input.profiles),STUDIO_COMPUTE_WORKERS:JSON.stringify({models:'a'.repeat(43)})};
  assert.equal(configuration(env).profiles.length,3);
});
const image=process.env.STUDIO_GGUF_IMAGE;
if(image)test('Work installs a verified local model version, uses it in a fresh offline CPU gateway, then retires the isolated copy',async t=>{
  const source=process.env.STUDIO_GGUF_SAMPLE;
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-gguf-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const spec=approved();
  const {filename}=publishedFile(spec.recipe.files[0]);
  await fs.copyFile(source,path.join(root,filename),fs.constants.COPYFILE_EXCL);
  const f=await fixture(t,{server,worker:'private',model_directory:root,...configs(spec,image,2048)},
    {modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,runtime_seconds:900,download_bytes:0}});
  const install=await f.start('Install the verified local file.',{id:'llama-install'});
  const ready=await install.execute();
  assert.equal(ready.job.state,'completed');
  assert.equal(ready.job.metrics.download_bytes,0);
  const pending=await f.start('What is six multiplied by seven? Respond with only the number.',{auto:'local'});
  assert.equal(pending.pending.route.profile,'llama');
  const {job,run,output}=await pending.execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.model_calls,0);assert.equal(run.spent_usd,0);
  assert.match(output.trim(),/^42[.!]?$/);
  t.diagnostic(JSON.stringify({model:job.route.model,answer:output,metrics:job.metrics}));
  const retire=await f.start('Remove this test version.',{id:'llama-remove'});
  assert.equal((await retire.execute()).job.state,'completed');
  await f.worker.poll({claim:false});
  assert.notEqual((await overview(f)).profiles.find(p=>p.id==='llama').state,'ready');
  await assert.rejects(fs.stat(path.join(root,filename)),{code:'ENOENT'});
});

test('a fixed CPU profile can share the offline binary without giving jobs a model, template or policy selector',()=>{
  const image='sha256:'+'c'.repeat(64);
  const fixed=configs(approved(),image,2048,'chat');
  const shared=configs(approved(),image,2048,'chat',true);
  const load=setup=>configure({server,worker:'models',...setup,model_directory:'/tmp/models'});
  const p=load(shared).profiles[0],preset=load(fixed).profiles[0];
  assert.equal(p.sha256,preset.sha256);
  assert.notEqual(p.binding_hash,preset.binding_hash);
  assert.equal(shared.bindings.chat.shared_recipe,'chatml');
  assert.doesNotMatch(JSON.stringify(p),/chatml|shared_recipe|library|\/tmp/);
  for(const patch of [{shared_recipe:'guess'},{shared_recipe:null},{shared_recipe:{exec:'bad'}},
    {library:{recipe:'chatml'}},{template:'unreviewed'},{files:[]}])
    assert.throws(()=>load({...shared,bindings:{...shared.bindings,chat:{...shared.bindings.chat,...patch}}}));
});
