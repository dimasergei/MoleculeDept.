'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {defaults}=require('../lib/studio-compute/policy');
const {hash}=require('../lib/studio-compute/protocol');
const {publishedFile}=require('../lib/studio-compute/weights');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {configs}=require('../scripts/studio-worker/local-comfy.cjs');
const {media}=require('../scripts/studio-worker/adapter.cjs');
const {recipe}=require('../scripts/studio-worker/creative.cjs');
const timeline=require('../scripts/studio-worker/video.cjs');
const files=require('../scripts/studio-worker/gateway/example.sd-files.json').map(file=>({...file,license_reviewed:true}));
function spec(workflow){
  const source=structuredClone(require('../scripts/studio-worker/gateway/example.cpu.json'));
  source.license_reviewed=source.recipe.assets.checkpoint.license_reviewed=true;
  source.mode='offline';
  source.workflow=workflow;
  const loop=workflow==='sd-loop-v1';
  source.profile.task=loop?'text-to-video':'video-to-video';
  source.profile.seconds=900;
  Object.assign(source.recipe,{frames:6,width:256,height:160,...(loop?{fps:3,steps:8}:{steps:4,denoise:0.47})});
  return source;
}
const video={width:256,height:160,fps:3,frames:6,constant_rate:true,audio_streams:1};

test('text loops sample three fixed keyframes and close the path without pausing on a duplicate',()=>{
  const loop=spec('sd-loop-v1');
  const binding={...loop.recipe,workflow:loop.workflow};
  const args={text:'Three scenes in one',id:randomUUID(),seed:42};
  const make=b=>recipe(loop.profile.task,b,args);
  const graph=Object.values(make(binding).graph);
  const nodes=name=>graph.filter(n=>n.class_type===name).map(n=>n.inputs);
  assert.equal(nodes('EmptyLatentImage')[0].batch_size,3);
  assert.equal(nodes('KSampler')[0].seed,42);
  assert.equal(nodes('LatentBatch').length,5);
  assert.deepEqual(nodes('LatentFromBatch').map(n=>n.batch_index),[0,1,2]);
  const ratios=nodes('LatentInterpolate').map(n=>n.ratio);
  assert.ok(ratios.length===3&&ratios.every(n=>n>0&&n<1));
  assert.equal(nodes('CreateVideo')[0].fps,3);
  for(const patch of [{frames:5},{frames:7},{frames:30},{width:800},{width:768,height:768,frames:24},{fps:0}])
    assert.throws(()=>make({...binding,...patch}));
});
test('diffusion restyling binds one common noise field and uses source timing and sound',()=>{
  const style=spec('sd-restyle-v1');
  const binding={...style.recipe,workflow:style.workflow};
  const make=(b,data)=>Object.values(recipe(style.profile.task,b,{video:data,input:'Studio_input.mp4',text:'ink wash',id:randomUUID()}).graph);
  const graph=make(binding,video);
  const fixed=graph.find(n=>n.class_type==='LatentBatchSeedBehavior');
  const components=String(graph.findIndex(n=>n.class_type==='GetVideoComponents')+1);
  assert.equal(fixed.inputs.seed_behavior,'fixed');
  const {audio,fps}=graph.find(n=>n.class_type==='CreateVideo').inputs;
  assert.deepEqual(audio,[components,1]);
  assert.deepEqual(fps,[components,2]);
  for(const patch of [{constant_rate:false},{width:321},{height:16,frames:7},{frames:25},{fps:0},{fps:NaN},{audio_streams:2}])
    assert.throws(()=>make(binding,{...video,...patch}));
  assert.throws(()=>make({...binding,fps:25},video));
  assert.throws(()=>make(binding));
});
test('cloud bindings freeze dimensions and restrict both input and output before provisioning',()=>{
  const check=(flow,rule,v,workload={width:512,height:320,frames:6})=>{
    const b={video:timeline.settings(flow,rule),workflow:flow,workload};
    const p={engine:'runpod',workflow:flow};
    return timeline.plan(p,b,v);
  };
  const loop=spec('sd-loop-v1').recipe,style=spec('sd-restyle-v1').recipe;
  assert.equal(check('sd-loop-v1',loop).audio_streams,0);
  assert.equal(check('sd-restyle-v1',style,video).audio_streams,1);
  assert.equal(check('upscale-v1',{scale:2},video).width,512);
  assert.equal(check('reframe-v1',{width:320,height:240},video).fps,3);
  assert.equal(check('wan-v1',{frames:5,width:384,height:256,fps:12}).frames,5);
  for(const op of [()=>check('sd-loop-v1',{...loop,width:640}),()=>check('sd-restyle-v1',style,{...video,width:768}),
    ()=>check('upscale-v1',{scale:3},video),()=>check('wan-v1',{frames:6}),()=>check('upscale-v1',{assets:{upscale:{}}},video)])
    assert.throws(op);
  const expected=check('sd-restyle-v1',style,video);
  timeline.verifyInterpolation(expected,video);
  for(const patch of [{constant_rate:false},{frames:5},{width:512},{fps:3.01},{audio_streams:0}])
    assert.throws(()=>timeline.verifyInterpolation(expected,{...video,...patch}));
});

const sample=process.env.STUDIO_CREATIVE_SD_SAMPLE;
if(sample)test('signed CPU Work renders a diffusion loop and restyles the private video without paid calls',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-motion-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const {filename}=publishedFile(files[0]);
  await fs.copyFile(sample,path.join(root,filename),fs.constants.COPYFILE_EXCL);
  const image=process.env.STUDIO_CREATIVE_IMAGE,decoder=process.env.STUDIO_MEDIA_IMAGE;
  const parts=['sd-loop-v1','sd-restyle-v1'].map(name=>configs(spec(name),files,image,decoder,8192,name));
  const config=assemble({worker:'cinema',server,model_directory:root},parts,true);
  const f=await fixture(t,config,{modelFetch:assert.fail,inferenceFetch:assert.fail,telemetry:m=>t.diagnostic(JSON.stringify(m))});
  await f.store.resourceSettings({version:0,limits:{...defaults,storage_bytes:4*1024**3,runtime_seconds:3600,download_bytes:0}});
  const install=await f.start('Install the reviewed local file.',{id:parts[0].profiles[1].id});
  const result=await install.execute();
  assert.equal(result.job.state,'completed',JSON.stringify(result.job));
  assert.equal(result.job.metrics.download_bytes,0);
  const render=async (id,text,file)=>{
    const task=await f.start(text,{auto:'local',file});
    assert.equal(task.pending.route.profile,id);
    const {job,run}=await task.execute();
    assert.equal(job.state,'completed',JSON.stringify(job));
    assert.equal(run.status,'completed');
    assert.equal(run.spent_usd,0);
    assert.equal(run.model_calls,0);
    const item=await f.store.computeFile(run.id,job.artifact_ids[0]);
    const bytes=[...f.storage.objects.values()].at(-1);
    assert.equal(item.sha256,hash(bytes));
    assert.equal(item.mime,'video/mp4');
    const info=await media.video(decoder,bytes,AbortSignal.timeout(90000));
    assert.deepEqual(info,{...video,audio_streams:0});
    assert.equal(job.metrics.frames,info.frames);
    t.diagnostic(JSON.stringify({id,sha256:item.sha256,bytes:bytes.length,...info,runtime_ms:job.metrics.runtime_ms}));
    return {item,bytes};
  };
  const original=await render('sd-loop-v1','Generate a looping video, abstract morph of luminous coral, sea glass, ink, cobalt blue ocean, detailed photography.');
  const styled=await render('sd-restyle-v1','Restyle the video as a watercolor painting of warm amber and gold reflections.',original.item);
  assert.notEqual(hash(original.bytes),hash(styled.bytes));
  if(process.env.STUDIO_FFMPEG_TEST==='1'){
    const decode=input=>execFileSync('ffmpeg',['-v','error','-i','pipe:0','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{input,timeout:30000});
    const n=video.width*video.height*3,source=decode(original.bytes),output=decode(styled.bytes);
    assert.equal(source.length,n*video.frames);
    assert.equal(output.length,source.length);
    const gap=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
    const frames=Array.from({length:video.frames},(_,i)=>source.subarray(i*n,(i+1)*n));
    const transitions=frames.map((frame,i)=>gap(frame,frames[(i+1)%frames.length]));
    const difference=gap(source,output);
    t.diagnostic(JSON.stringify({transitions,difference}));
    assert.ok(transitions.every(value=>value>1));
    assert.ok(difference>2);
  }
});
