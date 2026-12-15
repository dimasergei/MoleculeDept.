'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const {spawnSync}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {server,fixture}=require('./helpers/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {configuration,profile}=require('../lib/studio-compute/profiles');
const {describe,capabilities}=require('../scripts/studio-worker/adapter.cjs');
const image='sha256:'+'a'.repeat(64);
const images=Object.fromEntries(['mesh','vision','media','browser','tabular'].map(k=>[k,image]));
const review={worker:'personal',server,images,speech:['en-us','es'],sandbox:['node','python','shell']};
function verify(config){
  const verified=configure(config);
  const env={STUDIO_COMPUTE_WORKERS:JSON.stringify({personal:randomBytes(32).toString('base64url')}),
    STUDIO_COMPUTE_PROFILES:JSON.stringify(verified.profiles)};
  const state=configuration(env);
  assert.ok(!state.invalid&&state.configured);
  assert.deepEqual(state.profiles,verified.profiles.map(profile));
  return state.profiles;
}
test('immutable CPU packs expose typed profiles through the same Studio allowlist',()=>{
  const result=assemble(review,[],true);
  const rows=verify(result);
  assert.equal(rows.length,23);
  assert.equal(new Set(rows.map(p=>p.id)).size,rows.length);
  assert.equal(rows.every(p=>p.location==='local'&&p.max_usd===0),true);
  const whisper=rows.find(r=>r.id==='whisper-auto');
  assert.equal(whisper.model.bytes,77691713);
  assert.equal(whisper.model.sha256,require('../scripts/studio-worker/media/pins.json').at(-1)[2]);
  assert.match(whisper.model.source,/huggingface\.co\/ggerganov\/whisper\.cpp\/blob\/[0-9a-f]{40}\/ggml-tiny\.bin/);
  for(const row of rows.filter(r=>r.engine!=='sandbox'))assert.equal(describe(row,result.bindings[row.id]).task,row.task);
  assert.deepEqual(rows.filter(p=>p.requires_voice_consent).map(p=>p.id),
    ['speak-en-us','speak-es','speaker-separation','pitch-raise-3','pitch-lower-3']);
  assert.equal(JSON.stringify(rows).includes(image),false);
  assert.deepEqual(assemble({server,worker:'cpu',images:{media:image},speech:[]},[],true)
    .profiles.filter(p=>p.task==='text-to-speech'),[]);
});
test('audio discovery reuses only exact tested workflows from the pinned media pack',()=>{
  const setup=assemble(review,[],true);
  const voices=verify(setup).filter(p=>p.engine==='audio').map(row=>describe(row,setup.bindings[row.id]));
  const weights=require('../scripts/studio-worker/media/pins.json').at(-1)[2];
  const info={schema:1,action:'audio-capabilities',state:'ready',weights,profiles:voices};
  const supports=capabilities(info);
  assert.ok(voices.every(supports));
  const test=voices.find(row=>row.workflow==='speak-es');
  for(const patch of [{workflow:'speak-de'},{model:'espeak'},{version:'unknown'},{task:'voice-cloning'}])
    assert.equal(supports({...test,...patch}),false);
  for(const change of [{action:'describe'},{weights:'c'.repeat(64)},{profiles:[test,test]},
    {profiles:[{...test,secret:'invalid'}]},{profiles:[{...test,workflow:'../invalid'}]},
    {profiles:[{...test,schema:3}]},{profiles:[null]},{profiles:{}}])
    assert.throws(()=>capabilities({...info,...change}));
});
test('setup never silently accepts unknown fields, mutable images, bad voices, remote engines or secrets',()=>{
  assert.throws(()=>assemble(review));
  for(const patch of [{worker:'__proto__'},{server:'http://private.test'},{storage_origin:'https://user:pass@example.test'},
    {profiles:[]},{secret:'secret'},{images:{media:'vendor:latest'}},{images:{foo:image}},{images:{browser:image}},
    {speech:['en']},{speech:['es','es']},{sandbox:['custom']},{parallel:0},{parallel:17},{model_directory:'/proc'}]){
    assert.throws(()=>assemble({...review,...patch},[],true));
  }
  for(const part of [{profiles:[],bindings:{unused:{}}},{profiles:[],bindings:{},server},
    {profiles:[{engine:'sandbox',id:'test',location:'local',max_usd:0}],bindings:{}},
    {profiles:[{engine:'comfy',id:'remote',location:'local',max_usd:0}],bindings:{remote:{url:server}}}]){
    assert.throws(()=>assemble(review,[part],true));
  }
});
function fragments(){
  const spec=structuredClone(require('../scripts/studio-worker/gateway/example.rife.json'));
  const files=require('../scripts/studio-worker/gateway/example.rife.files.json').map(file=>({...file,license_reviewed:true}));
  spec.license_reviewed=spec.recipe.assets.interpolation.license_reviewed=true;
  const {configs}=require('../scripts/studio-worker/local-comfy.cjs');
  const first=configs(spec,files,image,image,4096,'double');
  spec.recipe.multiplier=3;
  const second=configs(spec,files,image,image,4096,'triple');
  const chat=structuredClone(require('../scripts/studio-worker/gateway/example.gguf.json'));
  chat.license_reviewed=chat.recipe.files[0].license_reviewed=true;
  const third=require('../scripts/studio-worker/local-gguf.cjs').configs(chat,image,4096,'chat',true);
  return [first,second,third];
}
test('the same reviewed cache may support two creative recipes while different approvals remain separate',()=>{
  const parts=fragments(),base={...review,model_directory:'/opt/models'};
  const rows=verify(assemble(base,parts,true));
  assert.equal(rows.filter(r=>r.engine==='cache').length,4);
  assert.deepEqual(rows.filter(r=>r.task==='frame-interpolation').map(p=>p.frame_multiplier),[2,3]);
  assert.ok(rows.some(r=>r.engine==='compatible'&&r.model.id==='studio-qwen'));
  assert.throws(()=>assemble(review,parts,true));
  assert.throws(()=>assemble({...base,parallel:2},parts,true));
  assert.throws(()=>assemble(base,[parts[0],parts[0]],true));
  const changed=structuredClone(parts);
  changed[1].profiles[1].seconds--;
  assert.throws(()=>assemble(base,changed,true));
  const altered=structuredClone(parts);
  altered[1].bindings.triple.files[0].size=5;
  assert.throws(()=>assemble(base,altered,true));
  const orphan=structuredClone(parts[0]);
  orphan.profiles.shift();
  delete orphan.bindings.double;
  assert.throws(()=>assemble(base,[orphan],true));
});
test('offline compiler writes only new private files and never prints the bindings',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-packed-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const source=path.join(dir,'manifest.json'),target=path.join(dir,'worker.json');
  const run=flag=>spawnSync(process.execPath,[require.resolve('../scripts/studio-worker/cpu.cjs'),source,target,flag],{encoding:'utf8'});
  await fs.writeFile(source,JSON.stringify(review));
  assert.equal(run('').status,1);
  const result=run('--licenses-reviewed');
  assert.equal(result.status,0,result.stderr);
  assert.ok(!result.stdout.includes(image));
  assert.equal(JSON.parse(result.stdout).worker,'personal');
  assert.equal((await fs.stat(target)).mode&0o777,0o600);
  const bytes=await fs.readFile(target,'utf8');
  assert.deepEqual(JSON.parse(bytes),assemble(review,[],true));
  assert.equal(run('--licenses-reviewed').status,1);
  assert.equal(await fs.readFile(target,'utf8'),bytes);
});
if(process.env.STUDIO_MEDIA_IMAGE)test('the assembled offline worker advertises measured media profiles to signed Work',async t=>{
  const speech=Object.keys(require('../lib/studio-compute/media-intent').voices);
  const config=assemble({worker:'personal',server,images:{media:process.env.STUDIO_MEDIA_IMAGE},speech},[],true);
  const f=await fixture(t,config);
  const start=Date.now();
  const ready=await f.worker.probe(true);
  t.diagnostic(JSON.stringify({voices:speech.length,profiles:Object.keys(ready).length,probe_ms:Date.now()-start}));
  assert.deepEqual(Object.keys(ready).sort(),config.profiles.map(p=>p.id).sort());
  const task=await f.start('Buenos días.',{id:'speak-es'});
  assert.equal(task.pending.route.workflow,'speak-es');
  assert.equal((await task.confirm()).code,400);
  const {job,run}=await task.execute({voice_consent:true});
  assert.equal(job.state,'completed');
  assert.equal(run.spent_usd,0);
  assert.equal(run.model_calls,0);
  const wav=[...f.storage.objects.values()].at(-1);
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.ok(wav.length>4096);
  const request=await f.start('Narrate in Spanish: Buenos días.',{auto:'local'});
  assert.equal(request.pending.route.profile,'speak-es');
  assert.match(request.pending.route.reason,/spanish/);
  assert.equal((await request.execute({voice_consent:true})).job.state,'completed');
  assert.deepEqual([...f.storage.objects.values()].at(-1),wav);
});

test('operator compiler requires an explicit package list and a private serial cache for offline adapters',()=>{
  const packages=['pypi:inflection','npm:escape-string-regexp'];
  const spec={worker:'studio',server,model_directory:'/opt/private',packages};
  const result=assemble(spec,[],true);
  assert.deepEqual(result.profiles.map(p=>p.task),['capability-test','custom']);
  assert.deepEqual(configure(result).profiles.map(p=>p.packages),[[...packages].sort(),[...packages].sort()]);
  for(const p of result.profiles){
    assert.equal(p.location,'local');
    assert.equal(p.max_usd,0);
    assert.equal(p.engine,'extension');
    assert.equal(result.bindings[p.id].isolation,'offline-v1');
  }
  for(const patch of [{parallel:2},{model_directory:undefined},...[
    [],packages.concat(packages),['npm:'],['npm:*'],['github:tool'],['npm:alpha:beta'],['pypi:@private'],
    ['pypi:hello/../file'],['npm:bad.'],['npm:hello:1'],['npm:sk-'+'a'.repeat(23)],Array.from({length:65},(_,i)=>'npm:t'+i)
  ].map(packages=>({packages}))])assert.throws(()=>assemble({...spec,...patch},[],true));
});

test('an operator can build a library-only worker or combine it with offline jobs without editing generated configuration',()=>{
  const {worker,...policy}=require('./helpers/studio-models.cjs').policy();
  const spec={worker,server,model_directory:'/srv/models',model_library:policy};
  const creative={engine:'comfy',memory_mb:6144,max_bytes:2*1024**3,image,seconds:300,slots:1,
    rules:[{repository:'Example/Matte',file:'model.safetensors',license:'mit',task:'background-removal',recipe:'matte-v1',settings:{}}]};
  for(const library of [policy,creative]){
    for(const sandbox of [[],['node']]){
      const built=assemble({...spec,model_library:library,sandbox},[],true);
      assert.deepEqual(built.model_library,{worker,...library});
      assert.equal(built.profiles.length,sandbox.length);
      assert.notEqual(built.model_library.rules||built.model_library.tasks,library.rules||library.tasks);
      const {env,report}=require('../scripts/studio-worker/catalogue.cjs').compile([built]);
      const result=configuration({...env,STUDIO_COMPUTE_WORKERS:JSON.stringify({[worker]:randomBytes(32).toString('base64url')})});
      assert.equal(report.slots,library.slots);
      assert.deepEqual(result.libraries,[built.model_library]);
      assert.equal(result.profiles.length,sandbox.length);
    }
  }
  assert.throws(()=>assemble(spec));
  for(const patch of [{parallel:2},{model_directory:undefined},{model_directory:'/proc'},...[
    null,[],{...policy,worker:'another'},{...policy,image:'examples:latest'},{...policy,licenses:['unknown']},
    {...creative,command:'extra'},{...creative,rules:[{...creative.rules[0],file:'../private'}]},
    {...policy,slots:9},{...policy,price:1}
  ].map(model_library=>({model_library}))])assert.throws(()=>assemble({...spec,...patch},[],true));
});
