'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const os=require('node:os');
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {configuration,profile,digest}=require('../lib/studio-compute/profiles');
const {publishedFile}=require('../lib/studio-compute/weights');
const {defaults}=require('../lib/studio-compute/policy');
const {hash}=require('../lib/studio-compute/protocol');
const {overview}=require('../lib/studio-compute/work');
const {guidance}=require('../lib/studio-compute/guidance');
const {configs,localComfy}=require('../scripts/studio-worker/local-comfy.cjs');
const {recipe,interpolate,verifyInterpolation}=require('../scripts/studio-worker/creative.cjs');
const {creativeManifest}=require('../scripts/studio-worker/gateway/runtime.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/manifest.cjs');
const {media}=require('../scripts/studio-worker/adapter.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');

const marker=require('../scripts/studio-worker/gateway/creative.json');
const example=require('../scripts/studio-worker/gateway/example.rife.json');
const files=require('../scripts/studio-worker/gateway/example.rife.files.json');
const approval=()=>{
  const spec=structuredClone(example);
  spec.license_reviewed=spec.recipe.assets.interpolation.license_reviewed=true;
  return [spec,files.map(f=>({...f,license_reviewed:true}))];
};
const pinned='sha256:'+'c'.repeat(64),decoder='sha256:'+'d'.repeat(64);
const pan={mode:'offline',stack:'cpu',workflow:'pan-v1',license_reviewed:true,
  profile:{model:'camera',version:'v1',engine:'comfy',task:'image-to-video',license:'GPL-3.0',seconds:180},
  recipe:{storage:'image',width:384,height:256,fps:6,frames:12,assets:{}}};

test('a shared offline creative image checks the reviewed workflow, exact file set, media decoder and immutable image',()=>{
  assert.deepEqual(manifest(marker),{creative:true,cpu:true});
  assert.throws(()=>manifest({...marker,base:pinned}));
  const [spec,set]=approval();
  assert.throws(()=>configs(example,set,pinned,decoder));
  assert.throws(()=>configs(spec,files,pinned,decoder));
  assert.throws(()=>configs(spec,undefined,pinned,decoder));
  for(const [image,media,mb] of [['runtime:latest',decoder,4096],[pinned,'media',4096],[pinned,null,4096],
    [pinned,decoder,65537],[pinned,decoder,1024]])assert.throws(()=>configs(spec,set,image,media,mb));
  assert.equal(configs(spec,set,pinned,decoder,16384).bindings.creative.memory_mb,16384);
  assert.throws(()=>configs(pan,undefined,pinned,decoder,16384));
  for(const patch of [{slot:'checkpoint'},{license:'unknown'},{revision:'b'.repeat(40)},{sha256:'1'.repeat(64)},
    {size:1},{path:'/tmp/model'},{license_reviewed:false}])
    assert.throws(()=>configs(spec,[{...set[0],...patch}],pinned,decoder));
  const projected=configs(spec,set,pinned,decoder,4096,'smooth');
  const bind=projected.bindings.smooth;
  const load=config=>configure({server,worker:'media',model_directory:'/tmp/studio',...config});
  const config=load(projected);
  assert.equal(config.profiles.length,3);
  assert.throws(()=>load({...projected,model_directory:'/dev/null'}));
  const env={STUDIO_COMPUTE_PROFILES:JSON.stringify(config.profiles),STUDIO_COMPUTE_WORKERS:JSON.stringify({media:'a'.repeat(43)})};
  const result=configuration(env).profiles[0];
  assert.equal(result.model.sha256,set[0].sha256);
  assert.equal(result.workflow,spec.workflow);
  assert.match(guidance(result),/constant-frame-rate/);
  assert.doesNotMatch(env.STUDIO_COMPUTE_PROFILES,/\/tmp\/|sha256:|memory_mb|\.recipe|manifest_sha256|127\.0\.0\.1/);
  for(const patch of [{image:'comfy:latest'},{media_image:0},{worker:'new'},{manifest_sha256:'1'.repeat(64)},
    {files},{volume_set:'b'.repeat(64)},{origin:'http://localhost:8189'},{spec:{...spec,mode:'pod'}},
    {spec:{...spec,recipe:{...spec.recipe,multiplier:3}}},{spec:{...spec,profile:{...spec.profile,required_vram_mb:1024}}}])
    assert.throws(()=>load({...projected,bindings:{...projected.bindings,smooth:{...bind,...patch}}}));
  for(const patch of [{model:'other'},{version:'stale'},{task:'text-to-video'},{license:'other'},{max_usd:1}])
    assert.throws(()=>load({...projected,profiles:[{...projected.profiles[0],...patch}]}));
  const {manifest_sha256}=bind;
  const packet={spec:bind.spec,manifest_sha256};
  assert.equal(digest(creativeManifest(packet)),manifest_sha256);
  for(const patch of [{origin:'https://example.org'},{manifest_sha256:'e'.repeat(64)},{job:{manifest_sha256:'c'.repeat(64)}},
    {spec:{...bind.spec,stack:'cu129'}},{spec:{...bind.spec,workflow:'other'}},{spec:{...bind.spec,api_key:'no'}}])
    assert.throws(()=>creativeManifest({...packet,...patch}));
});

test('weightless camera moves need no mount, and dedicated servers retain their original execution path',async()=>{
  const data=configs(pan,undefined,pinned,decoder);
  const entry=configure({server,worker:'media',...data});
  assert.equal(entry.profiles.length,1);
  assert.equal(entry.bindings.creative.volume_set,undefined);
  const args={profile:profile(entry.profiles[0]),binding:{dedicated:true}};
  const one=localComfy(undefined,{probe:(p,b)=>b,run:ctx=>ctx.profile});
  assert.equal(await one.run(args),args.profile);
  assert.equal(await one.probe(args.profile,args.binding),args.binding);
  assert.throws(()=>configs(pan,approval()[1],pinned,decoder));
  assert.throws(()=>configs({...pan,profile:{...pan.profile,seconds:10}},undefined,pinned,decoder));
});

test('RIFE inserts frames between adjacent pairs, retains the final interval and rejects ambiguous or unsafe timing',()=>{
  const [spec]=approval();
  const source={width:384,height:256,frames:12,fps:24000/1001,constant_rate:true,audio_streams:1};
  const args={id:randomUUID(),input:'Studio_input.mp4',video:source};
  for(const multiplier of [2,3,4]){
    const b={workflow:spec.workflow,...spec.recipe,multiplier};
    const plan=recipe(spec.profile.task,b,args);
    const nodes=Object.values(plan.graph);
    const find=type=>nodes.find(n=>n.class_type===type)?.inputs;
    assert.equal(find('FrameInterpolate').multiplier,multiplier);
    assert.equal(find('ImageFromBatch').batch_index,-1);
    assert.equal(find('RepeatImageBatch')?.amount??1,multiplier-1);
    assert.equal(find('CreateVideo').fps,source.fps*multiplier);
    assert.equal(find('CreateVideo').audio[1],1);
    const expected=interpolate(source,multiplier);
    assert.equal(expected.frames/expected.fps,source.frames/source.fps);
    const output={...expected,constant_rate:true,fps:Math.round(expected.fps*1000)/1000};
    verifyInterpolation(expected,output);
    for(const patch of [{fps:1},{width:512},{frames:expected.frames-1},{constant_rate:false},{audio_streams:0}])
      assert.throws(()=>verifyInterpolation(expected,{...output,...patch}));
    assert.throws(()=>recipe(spec.profile.task,{...b,fps:16},args));
    assert.throws(()=>recipe(spec.profile.task,b,{...args,video:undefined}));
    for(const patch of [{fps:NaN},{height:121},{width:-1},{frames:1},{frames:3.1},{constant_rate:false},{frames:2000},
      {width:4096,height:2048},{audio_streams:2},{fps:61}])
      assert.throws(()=>recipe(spec.profile.task,b,{...args,video:{...source,...patch}}));
  }
});

const image=process.env.STUDIO_CREATIVE_IMAGE;
if(image)test('signed CPU Work moves a still, installs RIFE, interpolates the private video and retires the model',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-interpolate-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const [spec,source]=approval();
  const mediaImage=process.env.STUDIO_MEDIA_IMAGE;
  const {filename}=publishedFile(source[0]);
  await fs.copyFile(process.env.STUDIO_RIFE_SAMPLE,path.join(root,filename),fs.constants.COPYFILE_EXCL);
  const smooth=configs(spec,source,image,mediaImage,4096,'smooth');
  const move=configs(pan,undefined,image,mediaImage,4096,'pan');
  const f=await fixture(t,{worker:'creative',model_directory:root,profiles:[...move.profiles,...smooth.profiles],
    bindings:{...move.bindings,...smooth.bindings}},
    {modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,runtime_seconds:3600,download_bytes:0}});
  const state=async()=>(await overview(f)).profiles.find(p=>p.id==='smooth').state;
  const render=async(text,file,id)=>{
    const action=await f.start(text,{file,auto:'local'});
    assert.equal(action.pending.route.profile,id);
    const {run,job}=await action.execute();
    assert.equal(job.state,'completed',JSON.stringify(job));
    assert.equal(run.status,'completed');
    assert.equal(run.model_calls,0);
    assert.equal(run.spent_usd,0);
    const fileInfo=await f.store.computeFile(run.id,job.artifact_ids[0]);
    const content=[...f.storage.objects.values()].at(-1);
    assert.equal(fileInfo.mime,'video/mp4');
    assert.equal(fileInfo.sha256,hash(content));
    const facts=await media.video(mediaImage,content,AbortSignal.timeout(90000));
    assert.equal(job.metrics.frames,facts.frames);
    t.diagnostic(JSON.stringify({id,sha256:fileInfo.sha256,bytes:content.length,...facts,ms:job.metrics.runtime_ms}));
    return {fileInfo,facts,content};
  };
  const data=Buffer.alloc(480*256*3);
  for(let i=0;i<480*256;i++){
    const x=i%480,y=Math.floor(i/480);
    data[i*3]=x%97<45?200:40;
    data[i*3+1]=y;
    data[i*3+2]=(x+y)%255;
  }
  const photo=await require('studio-sharp')(data,{raw:{width:480,height:256,channels:3}}).png().toBuffer();
  const file=await f.attachment('stripes.png','image/png',photo);
  const previous=await render('Animate this image into a video.',file,'pan');
  assert.deepEqual(previous.facts,{frames:12,width:384,height:256,constant_rate:true,fps:6,audio_streams:0});
  assert.notEqual(await state(),'ready');
  const request=await f.start('Install the cached model.',{id:smooth.profiles[1].id});
  const installed=await request.execute();
  assert.equal(installed.job.state,'completed');
  assert.equal(installed.job.metrics.download_bytes,0);
  const result=await render('Interpolate the frames of this clip.',previous.fileInfo,'smooth');
  assert.deepEqual(result.facts,{...previous.facts,frames:24,fps:12});
  assert.equal(await state(),'ready');
  // Optionally check the actual first synthesized frame against both
  // neighbors using a second independent decoder on this synthetic clip.
  if(process.env.STUDIO_FFMPEG_TEST==='1'){
    const {status,stdout}=require('node:child_process').spawnSync('ffmpeg',['-v','error','-i','pipe:0',
      '-pix_fmt','rgb24','-frames:v','3','-f','rawvideo','pipe:1'],{input:result.content,timeout:30000});
    assert.equal(status,0);
    const size=384*256*3;
    assert.equal(stdout.length,size*3);
    const delta=(a,b)=>{
      let total=0;
      for(let i=0;i<size;i++)total+=Math.abs(stdout[a*size+i]-stdout[b*size+i]);
      return total/size;
    };
    const left=delta(0,1),right=delta(1,2),span=delta(0,2);
    t.diagnostic(JSON.stringify({left,right,span}));
    assert.ok(left>1&&right>1&&left<span&&right<span);
  }
  const containers=()=>require('node:child_process').execFileSync('docker',
    ['ps','-aq','--no-trunc','--filter','ancestor='+image,'--filter','name=^/studio-'],{encoding:'utf8',timeout:5000})
    .split('\n').filter(Boolean).sort();
  const baseline=containers();
  const stop=await f.start('Interpolate this clip again.',{file:previous.fileInfo,id:'smooth'});
  assert.equal((await stop.confirm()).code,200);
  assert.equal((await stop.slice()).run.status,'waiting');
  const lookup=async()=>(await f.store.computeOverview()).jobs.find(j=>j.run_id===stop.run.id);
  const active=f.worker.poll();
  const delay=require('node:timers/promises').setTimeout;
  try{
    const until=Date.now()+90000;
    let job;
    do{
      await delay(150);
      job=await lookup();
    }while(Date.now()<until&&job.progress?.stage!=='loading'&&!job.finished_at);
    assert.equal(job.progress.stage,'loading');
    await delay(1200);
    await f.store.cancelRun({runId:stop.run.id,requestId:randomUUID()});
  }finally{await active;}
  const cancelled=await lookup();
  assert.equal(cancelled.state,'cancelled',JSON.stringify(cancelled));
  assert.ok(!cancelled.artifact_ids?.length);
  assert.equal(f.storage.objects.size,3);
  assert.deepEqual(containers(),baseline,'cancellation must release the container and the model lock');
  const retire=await f.start('Remove only this temporary model version.',{id:smooth.profiles[2].id});
  assert.equal((await retire.execute()).job.state,'completed');
  await f.worker.poll({claim:false});
  assert.notEqual(await state(),'ready');
  await assert.rejects(fs.stat(path.join(root,filename)),{code:'ENOENT'});
});

function cutout(){
  const spec=structuredClone(require('../scripts/studio-worker/gateway/example.matte.json'));
  const files=structuredClone(require('../scripts/studio-worker/gateway/example.matte.files.json'));
  spec.license_reviewed=spec.recipe.assets.matte.license_reviewed=files[0].license_reviewed=true;
  return {spec,files};
}
test('the background-removal template pins an exact MIT model and has no unrelated decoder or upload target',()=>{
  const {spec,files}=cutout();
  const data=configs(spec,files,pinned,undefined,6144,'matte');
  const p=configure({server,worker:'cutout',...data,model_directory:'/tmp/studio'}).profiles[0];
  assert.equal(p.sha256,files[0].sha256);
  assert.match(guidance(profile(p)),/visible foreground/);
  assert.throws(()=>configs(spec,files,pinned,decoder));
  assert.throws(()=>configs(spec,files,pinned,undefined,1200));
});
if(image&&process.env.STUDIO_MATTE_SAMPLE)test('signed Work removes a real background with BiRefNet and returns a verified private PNG',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-cutout-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const {spec,files}=cutout();
  const setup=configs(spec,files,image,undefined,6144,'matte');
  await fs.copyFile(process.env.STUDIO_MATTE_SAMPLE,path.join(root,publishedFile(files[0]).filename),fs.constants.COPYFILE_EXCL);
  const f=await fixture(t,{worker:'cutout',model_directory:root,...setup},
    {modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,runtime_seconds:3600,download_bytes:0}});
  const install=await f.start('Install the reviewed cached model.',{id:setup.profiles[1].id});
  const installed=await install.execute();
  assert.equal(installed.job.state,'completed');
  assert.equal(installed.job.metrics.download_bytes,0);
  const source=await fs.readFile(process.env.STUDIO_CUTOUT_SOURCE);
  const file=await f.attachment('subject.png','image/png',source);
  const task=await f.start('Remove the background.',{auto:'local',file});
  assert.equal(task.pending.route.profile,'matte');
  const {job,run}=await task.execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.spent_usd,0);
  assert.equal(run.model_calls,0);
  const saved=await f.store.computeFile(run.id,job.artifact_ids[0]);
  const out=[...f.storage.objects.values()].at(-1);
  assert.equal(saved.sha256,hash(out));
  assert.equal(saved.mime,'image/png');
  const read=require('../lib/studio-compute/raster').image;
  const original=await read(source,'image/png').metadata();
  const result=read(out,'image/png');
  const {hasAlpha,width,height}=await result.metadata();
  assert.ok(hasAlpha&&width===original.width&&height===original.height);
  const mask=await result.extractChannel('alpha').raw().toBuffer();
  const clear=mask.filter(v=>v<64).length,visible=mask.filter(v=>v>=128).length;
  assert.ok(clear>mask.length*0.01&&visible>mask.length*0.01);
  t.diagnostic(JSON.stringify({model:job.route.model,width,height,clear,visible,sha256:saved.sha256,bytes:out.length,ms:job.metrics.runtime_ms}));
});

if(image&&process.env.STUDIO_FFMPEG_TEST==='1')test('RIFE preserves sound and fractional frame rates and rejects an uneven timeline before rendering',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-timeline-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const [spec,source]=approval();
  spec.recipe.multiplier=3;
  const mediaImage=process.env.STUDIO_MEDIA_IMAGE;
  await fs.copyFile(process.env.STUDIO_RIFE_SAMPLE,path.join(root,publishedFile(source[0]).filename),fs.constants.COPYFILE_EXCL);
  const setup=configs(spec,source,image,mediaImage,4096,'triple');
  const f=await fixture(t,{worker:'timing',model_directory:root,...setup},
    {modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  const generate=async irregular=>{
    const name=path.join(root,irregular?'uneven.mp4':'sound.mp4');
    require('node:child_process').execFileSync('ffmpeg',['-v','error','-nostdin','-f','lavfi','-i',
      'testsrc2=size=160x96:rate=24000/1001:duration=0.5','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=0.5',
      ...(irregular?['-vf','setpts=if(gte(N\\,5)\\,PTS+3\\,PTS)','-fps_mode','vfr']:[]),
      '-threads','1','-c:v','libx264','-c:a','aac','-movflags','faststart',name],{timeout:30000});
    const data=await fs.readFile(name);
    await fs.unlink(name);
    const info=await media.video(mediaImage,data,AbortSignal.timeout(90000));
    assert.equal(info.constant_rate,!irregular);
    return {info,file:await f.attachment(path.basename(name),'video/mp4',data)};
  };
  const even=await generate(false),uneven=await generate(true);
  assert.equal(even.info.audio_streams,1);
  assert.equal(even.info.frames,12);
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:1024**3,runtime_seconds:3600,download_bytes:0}});
  const request=await f.start('Install the cached model.',{id:setup.profiles[1].id});
  assert.equal((await request.execute()).job.state,'completed');
  const render=async file=>(await f.start('Interpolate frames.',{file,auto:'local'})).execute();
  const rejected=await render(uneven.file);
  assert.equal(rejected.job.state,'failed');
  assert.ok(!rejected.job.artifact_ids?.length);
  assert.equal(f.storage.objects.size,2);
  const {run,job}=await render(even.file);
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.spent_usd,0);
  const data=[...f.storage.objects.values()].at(-1);
  const info=await media.video(mediaImage,data,AbortSignal.timeout(90000));
  verifyInterpolation(interpolate(even.info,3),info);
  assert.equal(job.metrics.frames,36);
  const pcm=require('node:child_process').execFileSync('ffmpeg',['-v','error','-i','pipe:0','-map','0:a:0',
    '-ac','1','-ar','48000','-f','s16le','pipe:1'],{input:data,timeout:30000});
  const audioSeconds=pcm.length/96000;
  assert.ok(audioSeconds>=0.5&&audioSeconds<0.54);
  // Check every 100 ms window for the original 440 Hz tone, ignoring only AAC
  // encoder padding. Counting zero crossings is sensitive to near-silent noise.
  const tone=[];
  for(let start=0;start<24000;start+=4800){
    let sin=0,cos=0,power=0;
    for(let i=start;i<start+4800;i++){
      const y=pcm.readInt16LE(i*2),phase=2*Math.PI*440*i/48000;
      sin+=Math.sin(phase)*y;
      cos+=Math.cos(phase)*y;
      power+=y*y;
    }
    tone.push({fraction:2*(sin*sin+cos*cos)/(4800*power),rms:Math.sqrt(power/4800)});
  }
  t.diagnostic(JSON.stringify({input:even.info,output:info,sha256:hash(data),audioSeconds,tone}));
  assert.ok(tone.every(({fraction,rms})=>fraction>0.9&&rms>1000&&rms<5000),JSON.stringify(tone));
});
