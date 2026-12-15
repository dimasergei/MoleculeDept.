'use strict';

// These versioned recipes are the only source of node names and graph edges.
// Prompts are bound to string inputs, never interpolated into JSON or paths.
const {hash}=require('../../lib/studio-compute/protocol');
const {TASKS}=require('../../lib/studio-compute/registry');
const {SHA}=require('../../lib/studio-compute/profiles');

const templates=Object.freeze({
  'train-sd-v1':['lora-training'],
  'render-lora-v1':['lora-to-image'],
  'sd-v1':['text-to-image','image-to-image'],
  'sdxl-v1':['text-to-image','image-to-image'],
  'flux-v1':['text-to-image','image-to-image'],
  'character-v1':['text-to-image','image-to-image'],
  'product-v1':['image-to-image'],
  'inpaint-v1':['image-to-image'],
  'matte-v1':['background-removal'],
  'wan-v1':['text-to-video','image-to-video'],
  'sd-loop-v1':['text-to-video'],
  'sd-restyle-v1':['video-to-video'],
  'pan-v1':['image-to-video'],
  'upscale-v1':['video-upscale'],
  'interpolate-v1':['frame-interpolation'],
  'interpolate-v2':['frame-interpolation'],
  'reframe-v1':['video-to-video'],
  'stable-audio-v1':['text-to-audio']
});
const {folders}=require('../../lib/studio-compute/weights');
const fail=()=>{throw Object.assign(Error('Check the reviewed creative workflow.'),{workerCode:'INVALID_WORKFLOW'});};
function bounded(value,min,max,step=0) {
  if(!Number.isFinite(value)||value<min||value>max||step&&value%step!==0)fail();
  return value;
}
function asset(key,value) {
  if(!Object.hasOwn(folders,key)||!SHA.test(value?.sha256||'')||!Number.isSafeInteger(value?.size)||
    value.size<=0||value.size>64*1024**3||value.license_reviewed!==true||
    !/^[\w][\w+. ():\/-]{0,127}$/.test(value.license||'')||
    !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(value.source||'')) fail();
  const filename=value.filename??value.sha256+'.safetensors';
  if(!/^[\w-][\w.-]{0,150}\.safetensors$/.test(filename))fail();
  return {...value,key,folder:folders[key],filename};
}
const timeline=require('./video.cjs');
const {interpolate,verifyInterpolation}=timeline;
function recipe(task,b,{text='',seed,id,input,video}={}) {
  const workflow=b.workflow;
  if(!Object.hasOwn(templates,workflow)||!templates[workflow].includes(task)||!b.assets||
    typeof b.assets!=='object'||Array.isArray(b.assets)||typeof text!=='string'||text.length>12000)fail();
  const graph={},dependencies=new Map();
  const add=(class_type,inputs)=>{
    const n=String(Object.keys(graph).length+1);
    graph[n]={class_type,inputs};
    return [n,0];
  };
  const load=key=>{
    if(!Object.hasOwn(b.assets,key))fail();
    const entry=asset(key,b.assets[key]);
    dependencies.set(key,entry);
    return entry.filename;
  };
  const slot=([n],i)=>[n,i];
  const number=(key,defaultValue,min,max,step=1)=>bounded(b[key]??defaultValue,min,max,step);
  const training=workflow==='train-sd-v1';
  const clip=timeline.settings(workflow,b);
  const width=number('width',training?512:clip?.width??1024,training?128:64,training?768:2048,16);
  const height=number('height',training?512:clip?.height??1024,training?128:64,training?768:2048,16);
  const fps=number('fps',clip?.fps??16,1,60);
  const [source,target]=TASKS[task];
  const prefix='Studio_'+id.replaceAll('-','');
  const saveImage=images=>add('SaveImage',{images,filename_prefix:prefix});
  const saveVideo=(images,rate,audio)=>{
    const video=add('CreateVideo',{images,fps:rate,...(audio?{audio}:{})});
    return add('SaveVideo',{video,filename_prefix:prefix,format:'mp4',codec:'h264'});
  };
  const resize=(image,w=width,h=height)=>add('ImageScale',{image,upscale_method:'lanczos',width:w,height:h,crop:'center'});
  const image=source==='image'||training?add('LoadImage',{image:input||'Studio_input.png'}):null;
  const sampleSeed=bounded(seed??parseInt(hash(id).slice(0,7),16),0,2147483647,1);
  function condition(clip,prompt=text) {
    return [add('CLIPTextEncode',{text:prompt,clip}),add('CLIPTextEncode',{text:'',clip})];
  }
  function sample(model,positive,negative,latent_image,{cfg=7,steps=25,denoise=1,sampler='euler',scheduler='normal'}={}) {
    return add('KSampler',{model,positive,negative,latent_image,seed:sampleSeed,
      steps:number('steps',steps,1,100),cfg:number('cfg',cfg,0,30,0),sampler_name:sampler,scheduler,
      denoise:number('denoise',denoise,0.01,1,0)});
  }
  function lora(model) {
    return b.assets.lora?add('LoraLoaderModelOnly',{model,lora_name:load('lora'),
      strength_model:number('lora_strength',0.8,-2,2,0)}):model;
  }

  let output;
  if(training) {
    const model=add('CheckpointLoaderSimple',{ckpt_name:load('checkpoint')});
    const positive=add('CLIPTextEncode',{text,clip:slot(model,1)});
    const latents=add('VAEEncode',{pixels:resize(image),vae:slot(model,2)});
    // A single captioned reference, fixed optimizer and bounded adapter size.
    const trained=add('TrainLoraNode',{model,latents,positive,batch_size:1,grad_accumulation_steps:1,
      steps:number('steps',16,1,256),rank:number('rank',1,1,2),learning_rate:number('learning_rate',0.0003,0.000001,0.001,0),
      optimizer:'AdamW',loss_function:'MSE',seed:sampleSeed,training_dtype:'bf16',lora_dtype:'fp32',
      quantized_backward:false,algorithm:'LoRA',gradient_checkpointing:true,checkpoint_depth:1,
      offloading:false,existing_lora:'[None]',bucket_mode:false,bypass_mode:false});
    output=add('SaveLoRA',{lora:trained,steps:slot(trained,2),prefix});
  } else if(workflow==='matte-v1') {
    const bg_removal_model=add('LoadBackgroundRemovalModel',{bg_removal_name:load('matte')});
    const mask=add('RemoveBackground',{image,bg_removal_model});
    output=saveImage(add('JoinImageWithAlpha',{image,alpha:add('InvertMask',{mask})}));
  } else if(workflow==='sd-loop-v1') {
    // Three jointly sampled keyframes. Interpolate their latent directions
    // and lengths along a closed path, then decode every frame. The last
    // transition ends one frame before the first to avoid a playback pause.
    const base=add('CheckpointLoaderSimple',{ckpt_name:load('checkpoint')});
    const [positive,negative]=condition(slot(base,1));
    const keys=sample(lora(base),positive,negative,add('EmptyLatentImage',{width,height,batch_size:3}),{steps:12});
    const anchors=[0,1,2].map(batch_index=>add('LatentFromBatch',{samples:keys,batch_index,length:1}));
    const period=clip.frames/3;
    const series=Array.from({length:clip.frames},(_,i)=>{
      const k=Math.floor(i/period),phase=(i%period)/period;
      return phase===0?anchors[k]:add('LatentInterpolate',{samples1:anchors[k],samples2:anchors[(k+1)%3],ratio:0.5+0.5*Math.cos(Math.PI*phase)});
    });
    while(series.length>1){
      const next=[];
      for(let i=0;i<series.length;i+=2)next.push(series[i+1]?add('LatentBatch',{samples1:series[i],samples2:series[i+1]}):series[i]);
      series.splice(0,series.length,...next);
    }
    output=saveVideo(add('VAEDecode',{samples:series[0],vae:slot(base,2)}),fps);
  } else if(workflow==='pan-v1') {
    // A deterministic camera pan for a supplied still. No generative model.
    const frames=number('frames',24,2,60);
    const edge=Math.floor(width/4);
    const still=resize(image,width+edge,height);
    const series=Array.from({length:frames},(_,index)=>add('ImageCrop',{image:still,width,height,
      x:Math.floor(edge*index/(frames-1)),y:0}));
    // Balance the batch tree instead of retaining successively larger tensors.
    while(series.length>1) {
      const joined=[];
      for(let i=0;i<series.length;i+=2)joined.push(series[i+1]?add('ImageBatch',{image1:series[i],image2:series[i+1]}):series[i]);
      series.splice(0,series.length,...joined);
    }
    output=saveVideo(series[0],fps);
  } else if(source==='video') {
    const components=add('GetVideoComponents',{video:add('LoadVideo',{file:input||'Studio_input.mp4'})});
    let images=components,rate=slot(components,2);
    if(workflow==='sd-restyle-v1'){
      if(input||video)timeline.expected(workflow,b,video);
      const base=add('CheckpointLoaderSimple',{ckpt_name:load('checkpoint')});
      const [positive,negative]=condition(slot(base,1)),vae=slot(base,2);
      // Keep the same noise field across frames. Motion still comes from
      // the uploaded video. This is frame-wise diffusion, not a temporal UNet.
      const latent=add('VAEEncode',{pixels:resize(images),vae});
      const fixed=add('LatentBatchSeedBehavior',{samples:latent,seed_behavior:'fixed'});
      const styled=sample(lora(base),positive,negative,fixed,{steps:8,denoise:0.5});
      images=add('VAEDecode',{samples:styled,vae});
    } else if(workflow==='upscale-v1') {
      if(b.assets.upscale) {
        const upscale_model=add('UpscaleModelLoader',{model_name:load('upscale')});
        images=add('ImageUpscaleWithModel',{upscale_model,image:images});
      } else images=add('ImageScaleBy',{image:images,upscale_method:'lanczos',scale_by:number('scale',2,1.1,4,0)});
    } else if(workflow==='interpolate-v1'||workflow==='interpolate-v2') {
      const interp_model=add('FrameInterpolationModelLoader',{model_name:load('interpolation')});
      const multiplier=number('multiplier',2,2,4);
      images=add('FrameInterpolate',{images,interp_model,multiplier});
      rate=fps;
      if(workflow==='interpolate-v2'){
        if(b.fps!==undefined)fail();
        // Only the schema discovery graph has no source. A submitted
        // graph always uses the decoder's measurements.
        rate=input||video?interpolate(video,multiplier).fps:multiplier;
        // RIFE emits (frames - 1) * multiplier + 1. Hold the last source
        // frame for its original interval so video and sound stay in sync.
        const last=add('ImageFromBatch',{image:components,batch_index:-1,length:1});
        const tail=multiplier===2?last:add('RepeatImageBatch',{image:last,amount:multiplier-1});
        images=add('ImageBatch',{image1:images,image2:tail});
      }
    } else images=resize(images);
    output=saveVideo(images,rate,slot(components,1));
  } else if(workflow==='wan-v1') {
    const model=lora(add('UNETLoader',{unet_name:load('unet'),weight_dtype:'default'}));
    const clip=add('CLIPLoader',{clip_name:load('clip'),type:'wan'});
    const vae=add('VAELoader',{vae_name:load('vae')});
    const length=number('frames',81,5,161);
    if((length-1)%4)fail();
    let [positive,negative]=condition(clip),latent;
    if(image) {
      const clip_vision=add('CLIPVisionLoader',{clip_name:load('vision')});
      const clip_vision_output=add('CLIPVisionEncode',{clip_vision,image,crop:'center'});
      const bundle=add('WanImageToVideo',{positive,negative,vae,width,height,length,batch_size:1,start_image:image,clip_vision_output});
      positive=bundle;negative=slot(bundle,1);latent=slot(bundle,2);
    } else latent=add('EmptyHunyuanLatentVideo',{width,height,length,batch_size:1});
    const shifted=add('ModelSamplingSD3',{model,shift:number('shift',8,1,20,0)});
    const samples=sample(shifted,positive,negative,latent,{cfg:6,steps:30,sampler:'uni_pc',scheduler:'simple'});
    output=saveVideo(add('VAEDecodeTiled',{samples,vae,tile_size:512,overlap:64,temporal_size:64,temporal_overlap:8}),fps);
  } else if(workflow==='stable-audio-v1') {
    const model=add('CheckpointLoaderSimple',{ckpt_name:load('checkpoint')});
    const clip=add('CLIPLoader',{clip_name:load('clip'),type:'stable_audio'});
    const [positive,negative]=condition(clip);
    const seconds=number('duration',10,1,47);
    const cond=add('ConditioningStableAudio',{positive,negative,seconds_start:0,seconds_total:seconds});
    const latent=add('EmptyLatentAudio',{seconds,batch_size:1});
    const samples=sample(model,cond,slot(cond,1),latent,{steps:50,cfg:4,sampler:'dpmpp_3m_sde',scheduler:'exponential'});
    const audio=add('VAEDecodeAudio',{samples,vae:slot(model,2)});
    output=add('SaveAudio',{audio,filename_prefix:prefix});
  } else {
    const flux=workflow==='flux-v1';
    let model,clip,vae;
    if(flux) {
      const base=add('UNETLoader',{unet_name:load('unet'),weight_dtype:'default'});
      model=add('ModelSamplingFlux',{model:lora(base),width,height,max_shift:1.15,base_shift:0.5});
      clip=add('DualCLIPLoader',{clip_name1:load('clip'),clip_name2:load('clip2'),type:'flux'});
      vae=add('VAELoader',{vae_name:load('vae')});
    } else {
      const base=add('CheckpointLoaderSimple',{ckpt_name:load('checkpoint')});
      model=base;clip=slot(base,1);vae=slot(base,2);
      if(workflow==='render-lora-v1') {
        // The runner derives this relative name from the immutable job id.
        if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))fail();
        model=add('LoraLoaderModelOnly',{model,lora_name:'studio-jobs/'+id+'.safetensors',
          strength_model:number('lora_strength',0.8,0.05,1.5,0)});
      } else if(b.assets.lora||workflow==='character-v1') {
        const strength=number('lora_strength',0.8,-2,2,0);
        model=add('LoraLoader',{model,clip,lora_name:load('lora'),strength_model:strength,strength_clip:strength});
        clip=slot(model,1);
      }
    }
    const subject=workflow==='product-v1'?'Studio product photography, neutral seamless backdrop, softbox lighting. '+text:text;
    let [positive,negative]=condition(clip,subject);
    if(flux)positive=add('FluxGuidance',{conditioning:positive,guidance:number('guidance',3.5,0,20,0)});
    const latent=image?workflow==='inpaint-v1'?add('VAEEncodeForInpaint',{pixels:image,mask:slot(image,1),vae,grow_mask_by:6}):
      add('VAEEncode',{pixels:resize(image),vae}):add(flux?'EmptySD3LatentImage':'EmptyLatentImage',{width,height,batch_size:1});
    const samples=sample(model,positive,negative,latent,{denoise:image&&workflow!=='inpaint-v1'?0.55:1,cfg:flux?1:7,scheduler:flux?'simple':'normal'});
    output=saveImage(add('VAEDecode',{samples,vae}));
  }
  if(dependencies.size!==Object.keys(b.assets).length)fail();
  return {graph,output:output[0],prefix,dependencies:[...dependencies.values()],target,seed:sampleSeed};
}
module.exports={recipe,templates,folders,asset,interpolate,verifyInterpolation};
