'use strict';

// The ComfyUI frame graph, host-side cost check and returned MP4 share
// one timebase. Never trust metadata from the prompt or a file extension.
const {digest}=require('../../lib/studio-compute/profiles');
const known=new Set(['interpolate-v2','sd-restyle-v1','sd-loop-v1','pan-v1','wan-v1','reframe-v1','upscale-v1']);
const transform=new Set(['interpolate-v2','sd-restyle-v1','reframe-v1','upscale-v1']);
const fail=()=>{throw Object.assign(Error('Check the reviewed creative workflow.'),{workerCode:'INVALID_WORKFLOW'});};
function bounded(value,min,max,step=0) {
  if(!Number.isFinite(value)||value<min||value>max||step&&value%step!==0)fail();
  return value;
}
function sourceInfo(video) {
  if(!video||video.constant_rate!==true)fail();
  const {width,height,frames,fps,audio_streams}=video;
  bounded(width,16,4096,2);
  bounded(height,16,4096,2);
  bounded(frames,2,3600,1);
  bounded(audio_streams,0,1,1);
  bounded(fps,1,120);
  if(width*height*frames>100000000)fail();
  return {width,height,frames,fps,audio_streams};
}
function interpolate(video,multiplier=2) {
  bounded(multiplier,2,4,1);
  const {width,height,frames,fps,audio_streams}=sourceInfo(video);
  if(frames*multiplier>3600||fps*multiplier>120||width*height*frames*multiplier>100000000)fail();
  return {width,height,frames:frames*multiplier,fps:fps*multiplier,audio_streams};
}
function dimensions(flow,b){
  const small=['sd-restyle-v1','sd-loop-v1'].includes(flow);
  const wan=flow==='wan-v1';
  const width=bounded(b.width??(small?384:wan?832:1024),64,small?768:2048,16);
  const height=bounded(b.height??(small?256:wan?480:1024),64,small?768:2048,16);
  return {width,height};
}
// Projection for paid bindings. Omit paths, weights, graph nodes and input.
function settings(flow,b){
  if(!known.has(flow))return;
  if(flow==='interpolate-v2')return {multiplier:bounded(b.multiplier??2,2,4,1)};
  if(flow==='upscale-v1'){
    const learned=!!b.assets?.upscale||b.learned===true;
    if(learned&&b.scale==null)fail();
    return {scale:bounded(b.scale??2,1.1,4),...(learned?{learned:true}:{})};
  }
  const {width,height}=dimensions(flow,b);
  if(flow==='reframe-v1')return {width,height};
  if(flow==='sd-restyle-v1'){
    if(b.fps!=null)fail();
    const frames=bounded(b.frames??12,2,24,1);
    if(width*height*frames>4800000)fail();
    return {width,height,frames};
  }
  const fps=bounded(b.fps??(flow==='sd-loop-v1'?6:16),1,60,1);
  const frames=flow==='sd-loop-v1'?bounded(b.frames??12,6,24,3):
    flow==='wan-v1'?bounded(b.frames??81,5,161,1):bounded(b.frames??24,2,60,1);
  if(flow==='wan-v1'&&(frames-1)%4||flow==='sd-loop-v1'&&width*height*frames>4800000)fail();
  return {width,height,frames,fps};
}
function expected(flow,b,video){
  if(!known.has(flow))return;
  const config=settings(flow,b);
  if(!transform.has(flow))return {...config,audio_streams:0};
  if(flow==='interpolate-v2')return interpolate(video,config.multiplier);
  const src=sourceInfo(video);
  let {width,height}=config;
  if(flow==='sd-restyle-v1'&&src.frames>config.frames)fail();
  if(flow==='upscale-v1'){
    // ImageScaleBy uses Python's round to nearest, ties to even.
    const round=n=>n%1===0.5?2*Math.round(n/2):Math.round(n);
    width=round(src.width*config.scale);
    height=round(src.height*config.scale);
  }
  return sourceInfo({...src,width,height,constant_rate:true});
}
function verifyInterpolation(expected,actual) {
  // The pinned ComfyUI MP4 writer rounds the rate to 1/1000 fps.
  if(!expected||actual?.constant_rate!==true||!Number.isFinite(actual.fps)||
    Math.abs(expected.fps-actual.fps)>0.000501||
    ['width','height','frames','audio_streams'].some(key=>actual[key]!==expected[key]))
    throw Object.assign(Error('Unexpected video duration or format.'),{workerCode:'INVALID_RENDER'});
}
function approved(flow,b){
  if(!known.has(flow))return;
  const values=flow==='interpolate-v2'?b:b.video;
  if(!values||typeof values!=='object')fail();
  const contract=settings(flow,values);
  if(flow!=='interpolate-v2'&&digest(contract)!==digest(values))fail();
  for(const key of ['width','height','frames']){
    const bound=bounded(b.workload?.[key],1,key==='frames'?20000:32768,1);
    if(contract[key]>bound)fail();
  }
  return contract;
}
function plan(p,b,video){
  const flow=p.workflow;
  if(!known.has(flow)||!['comfy','runpod'].includes(p.engine))return;
  const cloud=p.engine==='runpod';
  const rule=cloud?approved(flow,b):b.isolated?b.spec.recipe:b;
  const output=expected(flow,rule,video);
  if(cloud)for(const key of ['width','height','frames']){
    if(output[key]>b.workload[key]||video?.[key]>b.workload[key])fail();
  }
  return output;
}
module.exports={known,transform,settings,expected,interpolate,verifyInterpolation,approved,plan};
