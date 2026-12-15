'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {defaults}=require('../lib/studio-compute/policy');
const {inventory,library}=require('../scripts/studio-worker/library.cjs');
const {acquire}=require('../scripts/studio-worker/library-lock.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const {publishedFile,reviewed,bundle}=require('../lib/studio-compute/weights');
const {overview}=require('../lib/studio-compute/work');
const hash=b=>createHash('sha256').update(b).digest('hex');
const payloads=new Map();
function file(slot,data) {
  const name='folder/'+data+'.safetensors';
  payloads.set(name,data);
  return {slot,repository:'example/open-model',revision:hash(data).slice(0,40),file:name,size:data.length,
    license:'MIT',license_reviewed:true,sha256:hash(data)};
}
const shared=file('vae','decoder');
const first={...file('checkpoint','first-checkpoint'),dependencies:[shared]};
const second={...file('checkpoint','second-checkpoint'),dependencies:[shared]};
const settings=(root,b=first)=>({server,worker:'storage',model_directory:root,profiles:['install','remove','update'].map(id=>({
  id,engine:'cache',task:id==='remove'?'model-remove':'model-install',version:id==='update'?'v2':'v1',
  location:'local',model:'Example',max_usd:0,seconds:90})),bindings:{install:b,remove:b,update:second}});
async function root(t) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-models-'));
  t.after(()=>fs.rm(directory,{force:true,recursive:true}));
  return directory;
}
function context(directory,fetchImpl,b=first){
  const config=configure(settings(directory,b)),p=profile(config.profiles[0]);
  const ctx={profile:p,binding:b,report:async()=>{},signal:AbortSignal.timeout(25000),route:{storage_limit:100000,
    download_limit:1000,storage_bytes:p.weights.bytes,download_bytes:p.weights.largest,weights:p.weights}};
  const engine=library(directory,fetchImpl);
  return {ctx,engine,run:()=>engine.run(ctx)};
}
function bytes(url) {
  const name=new URL(url).pathname.split('/').slice(-2).join('/');
  assert.ok(payloads.has(name));
  return payloads.get(name);
}

test('model sets verify every pin, reject ambiguous slots, path traversal, oversized files and license drift',async()=>{
  const set=bundle('Example','v1',reviewed(first));
  assert.equal(set.files.length,2);assert.equal(set.bytes,first.size+shared.size);
  assert.equal(publishedFile(first).key,'models/checkpoints/'+first.sha256+'.safetensors');
  const config=configure(settings('/private'));
  assert.equal(profile(config.profiles[0]).weights.id,set.id);
  assert.doesNotMatch(JSON.stringify(config.profiles),/private|license_reviewed/);
  for(const patch of [{license_reviewed:false},{file:'../model.safetensors'},{file:'x/../a.safetensors'},{file:'a.bin'},
    {file:'/root/a.safetensors'},{file:'%2e/model.safetensors'},{size:68719476737},{slot:'gguf'},{slot:'constructor'},
    {dependencies:[{...shared,license_reviewed:false}]},{dependencies:[{...shared,slot:'checkpoint'}]},
    {dependencies:[{...shared,sha256:first.sha256}]}])assert.throws(()=>configure(settings('/private',{...first,...patch})));
  assert.throws(()=>profile({...config.profiles[0],license:'Different'}));
});

test('Work freezes exact downloads, verifies reuse, installs a new version and removes only unshared files after approval',async t=>{
  const directory=await root(t);
  const seen=[];
  const f=await fixture(t,settings(directory),{modelFetch:async(url,opts)=>{
    seen.push(url);assert.equal(opts.redirect,'manual');assert.equal(opts.credentials,'omit');
    return new Response(bytes(url));
  }});
  await f.worker.poll({claim:false});
  assert.equal((await overview(f)).profiles.find(p=>p.id==='install').state,'policy_blocked');
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:100000,download_bytes:1000}});
  const begin=await f.start('Install v1.');
  assert.equal(seen.length,0);assert.equal(begin.pending.route.weights.files.length,2);
  assert.equal(begin.pending.route.storage_bytes,first.size+shared.size);
  assert.equal(begin.pending.route.download_bytes,first.size);
  assert.equal((await f.worker.poll()),null);
  const one=await begin.execute();
  assert.equal(one.run.status,'completed',JSON.stringify(one.job));
  assert.equal(one.job.metrics.download_bytes,first.size+shared.size);
  const proof=async item=>JSON.parse((await f.pg.query('select result from pure_admin.studio_compute_jobs where id=$1',[item.job.id])).rows[0].result.text);
  assert.equal((await proof(one)).installed,begin.pending.route.weights.id);
  assert.equal(one.output,'Installed and verified 2 model files.');
  assert.equal(seen.length,2);
  const source=await fs.stat(path.join(directory,publishedFile(first).filename));
  const alias=await fs.stat(path.join(directory,publishedFile(first).key));
  assert.equal(source.ino,alias.ino);
  const state=await inventory(directory);
  assert.equal(state.sets[0].current,true);
  const records=await Promise.all((await fs.readdir(directory)).filter(s=>s.endsWith('.json')).map(n=>fs.stat(path.join(directory,n))));
  assert.equal(state.storage_bytes,first.size+shared.size+records[0].size);
  await f.worker.poll({claim:false});
  const profiles=(await overview(f)).profiles;
  assert.equal(profiles.find(p=>p.id==='install').model.installed,true);
  assert.equal(profiles.find(p=>p.id==='remove').state,'ready');
  assert.equal(profiles.find(p=>p.id==='update').storage_bytes,second.size);
  const cached=await (await f.start('Verify v1.')).execute();
  assert.equal(cached.job.metrics.download_bytes,0);
  assert.match(cached.output,/from local storage/);
  assert.equal(seen.length,2);
  const two=await (await f.start('Install v2.',{id:'update'})).execute();
  assert.equal(two.run.status,'completed');
  assert.equal(seen.length,3);
  assert.equal(two.job.metrics.download_bytes,second.size);
  assert.equal((await inventory(directory)).sets.length,2);
  const deletion=await f.start('Remove v1.',{id:'remove'});
  assert.equal(deletion.pending.route.weights.id,begin.pending.route.weights.id);
  assert.equal((await inventory(directory)).sets.length,2);
  const deleted=await deletion.execute();
  assert.equal(deleted.run.status,'completed',JSON.stringify(deleted.job));
  assert.equal((await proof(deleted)).retained_shared_files,1);
  assert.match(deleted.output,/Kept 1 shared file/);
  const after=await inventory(directory);
  assert.deepEqual(after.sets.map(row=>row.id),[(await proof(two)).installed]);
  assert.equal(after.sets[0].current,true);
  await assert.rejects(fs.stat(path.join(directory,publishedFile(first).key)),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(directory,publishedFile(shared).key),'utf8'),'decoder');
  assert.doesNotMatch(JSON.stringify(await f.store.computeOverview()),/\.studio-set-|studio-models-|library\.lock/);
});

test('interrupted imports reuse only verified files, refuse changed contents and never silently expand a download',async t=>{
  const directory=await root(t);
  let downloads=0;
  const {run,ctx}=context(directory,async url=>new Response(++downloads===2?'corrupt':bytes(url)));
  await assert.rejects(run(),/checksum/);
  assert.equal((await inventory(directory)).sets.length,0);
  assert.equal((await inventory(directory)).installed.length,1);
  ctx.route.download_limit=0;
  await assert.rejects(run(),{workerCode:'DOWNLOAD_LIMIT'});
  ctx.route.download_limit=100;
  ctx.route.storage_limit=first.size+shared.size;
  await assert.rejects(run(),{workerCode:'STORAGE_LIMIT'});
  ctx.route.storage_limit=100000;
  ctx.route.download_bytes=0;
  await assert.rejects(run(),{workerCode:'DOWNLOAD_LIMIT'});
  ctx.route.download_bytes=shared.size;ctx.route.storage_bytes=shared.size;
  const answer=await run();
  assert.equal(answer.metrics.download_bytes,shared.size);
  assert.equal(downloads,3);
  const target=path.join(directory,publishedFile(first).key);
  await fs.writeFile(target,'x'.repeat(first.size));
  assert.equal((await inventory(directory)).sets[0].current,false);
  await assert.rejects(run(),/checksum/);
  assert.equal(downloads,3);
});

test('library locking, symlink and version collision checks protect unrelated files',async t=>{
  const directory=await root(t);
  const {run}=context(directory,async url=>new Response(bytes(url)));
  const release=await acquire(directory);
  await assert.rejects(run());
  await release();
  await run();
  await assert.rejects(context(directory,assert.fail,second).run(),{workerCode:'VERSION_CONFLICT'});
  await fs.symlink(directory,path.join(directory,'another'));
  await assert.rejects(run(),{workerCode:'UNSAFE_LIBRARY_PATH'});
  assert.ok((await fs.stat(path.join(directory,publishedFile(first).key))).isFile());
});

test('the broker rejects mismatched model receipts, extra fields, impossible transfers and artifacts',()=>{
  const {receipt}=require('../lib/studio-compute/broker');
  const weights=bundle('Example','v1',reviewed(first));
  const route={operation:'model-install',engine:'cache',max_usd:0,weights,storage_bytes:weights.bytes,
    download_bytes:weights.largest,storage_limit:10000,download_limit:10000};
  const summary={installed:weights.id,files:weights.files.length,version:weights.version,cached:false};
  const result=(change={},metrics={})=>({state:'completed',text:JSON.stringify({...summary,...change}),
    metrics:{storage_bytes:100,download_bytes:weights.bytes,...metrics}});
  const check=payload=>receipt(payload,route);
  assert.equal(check(result()).state,'completed');
  assert.equal(check(result({},{download_bytes:shared.size})).state,'completed');
  assert.equal(check(result({cached:true},{download_bytes:0})).state,'completed');
  for(const patch of [{cached:true},{installed:'0'.repeat(64)},{files:1},{version:'v2'},{name:'untrusted'}])
    assert.throws(()=>check(result(patch)));
  for(const patch of [{storage_bytes:1},{storage_bytes:10001},{download_bytes:1},{download_bytes:0}])
    assert.throws(()=>check(result({},patch)));
  assert.throws(()=>receipt(result(),route,{id:'unused'}));
  const remove={...route,operation:'model-remove'};
  const removed=n=>({...result({},{download_bytes:0}),text:JSON.stringify({removed:weights.id,version:'v1',retained_shared_files:n})});
  assert.equal(receipt(removed(1),remove).state,'completed');
  for(const n of [-1,3,0.1])assert.throws(()=>receipt(removed(n),remove));
  assert.throws(()=>receipt(removed(0),route));
  assert.throws(()=>receipt(result(),remove));
});
