'use strict';

// A worker may accept new revisions of an explicitly approved public file.
// Keep the path, license, task and numeric recipe together. An inspected
// repository cannot supply a graph, program, download URL or image.
const {digest,ID,SHA}=require('./profiles');
const {SECRET}=require('./payload');
const {TASKS}=require('./registry');
const {bundle}=require('./weights');
const recipes=Object.freeze({
  'background-removal':['matte-v1'],
  'frame-interpolation':['interpolate-v2'],
  'video-upscale':['upscale-v1'],
  'text-to-image':['sd-v1','sdxl-v1'],
  'image-to-image':['sd-v1','sdxl-v1','product-v1','inpaint-v1'],
  'text-to-video':['sd-loop-v1'],
  'video-to-video':['sd-restyle-v1']
});
const slot=task=>({'background-removal':'matte','frame-interpolation':'interpolation','video-upscale':'upscale'})[task]||'checkpoint';
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const string=(s,re)=>typeof s==='string'&&re.test(s)&&!SECRET.test(s);
const image=s=>string(s,/^sha256:[a-f0-9]{64}$/);
function check(value){if(!value)throw Error('Check the approved local creative library and single-file workflow.');}
function exact(d,keys){
  check(d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k)));
}
function rule(r){
  exact(r,['repository','file','license','task','recipe','settings']);
  const {repository,file,license,task,recipe,settings:s}=r;
  check(string(repository,/^[A-Za-z0-9][\w-]{0,61}\/[\w-][\w.-]{0,63}$/)&&
    string(file,/^(?:[\w-][\w.-]{0,95}\/){0,4}[\w-][\w.-]{0,150}\.safetensors$/)&&
    !/-\d{5}-of-\d{5}\.safetensors$/i.test(file)&&
    string(license,/^[a-z0-9][a-z0-9.+-]{0,62}$/)&&!['unknown','other','noassertion'].includes(license)&&
    typeof task==='string'&&Object.hasOwn(recipes,task)&&recipes[task].includes(recipe));
  if(recipe==='matte-v1')return exact(s,[]);
  if(recipe==='interpolate-v2'){
    exact(s,['multiplier']);
    return check(integer(s.multiplier,2,4));
  }
  if(recipe==='upscale-v1'){
    exact(s,['scale']);
    return check(integer(s.scale,2,4));
  }
  if(recipe==='inpaint-v1'){
    exact(s,['steps']);
    return check(integer(s.steps,1,40));
  }
  const loop=recipe==='sd-loop-v1',clip=recipe==='sd-restyle-v1';
  exact(s,['width','height','steps',...(loop?['frames','fps']:clip?['frames']:[])]);
  check([s.width,s.height].every(n=>integer(n,128,768)&&n%16===0)&&integer(s.steps,1,40));
  if(loop||clip)check(integer(s.frames,loop?6:2,24)&&s.width*s.height*s.frames<=4800000);
  if(loop)check(s.frames%3===0&&integer(s.fps,1,60));
}
function policy(p){
  const keys=['engine','worker','image','memory_mb','max_bytes','seconds','slots','rules'];
  check(p?.engine==='comfy'&&string(p.worker,ID)&&image(p.image)&&integer(p.memory_mb,2048,8192)&&
    integer(p.max_bytes,1,(p.memory_mb/2-512)*1024**2)&&integer(p.seconds,60,900)&&integer(p.slots,1,8)&&
    Array.isArray(p.rules)&&p.rules.length>0&&p.rules.length<=32);
  const seen=new Set();
  for(const r of p.rules){
    rule(r);
    const key=[r.repository,r.file,r.task,r.recipe].join(':');
    check(!seen.has(key));
    seen.add(key);
  }
  if(p.rules.some(r=>TASKS[r.task].includes('video'))){
    keys.push('media_image');
    check(image(p.media_image)&&p.media_image!==p.image);
  }
  exact(p,keys);
  return p;
}
function choices(p){
  const {image,media_image,...fields}=policy(p);
  const values=k=>[...new Set(p.rules.map(r=>r[k]))];
  const tasks=values('task');
  return {...fields,policy:digest(p),tasks,licenses:values('license'),repositories:values('repository'),
    recipes:Object.fromEntries(tasks.map(t=>[t,[...new Set(p.rules.filter(r=>r.task===t).map(r=>r.recipe))]]))};
}
function match(p,repository,file,task,recipe){
  return p.rules.find(r=>r.repository===repository&&r.file===file&&r.task===task&&r.recipe===recipe);
}
function review(p,plan){
  policy(p);
  exact(plan,['schema','worker','policy','document_sha256','files','task','recipe','context_length','max_output','settings']);
  const {files,task,recipe}=plan;
  check(plan.schema===2&&plan.worker===p.worker&&plan.policy===digest(p)&&string(plan.document_sha256,SHA)&&
    plan.context_length===null&&plan.max_output===null&&Array.isArray(files)&&files.length===1);
  const first=files[0];
  exact(first,['slot','repository','revision','file','sha256','size','license']);
  const r=match(p,first.repository,first.file,task,recipe);
  check(r&&r.license===first.license&&first.slot===slot(task)&&digest(r.settings)===digest(plan.settings));
  const hash=digest(plan),version=first.revision.slice(0,16)+'-'+hash.slice(0,16);
  const set=bundle(first.repository,version,files);
  check(set.bytes<=p.max_bytes);
  return {set,digest:hash,id:'hf-'+hash.slice(0,24),workflow:recipe};
}
function runtime(p,plan,{set,workflow}){
  const {task,settings}=plan;
  const [file]=set.files;
  const {sha256,size,license,slot,repository,revision}=file;
  const asset={sha256,size,license,license_reviewed:true,source:repository+'@'+revision};
  const spec={mode:'offline',stack:'cpu',workflow,license_reviewed:true,
    profile:{engine:'comfy',model:set.model,version:set.version,task,seconds:p.seconds,license,sha256},
    recipe:{storage:'volume',volume_set:set.id,...settings,assets:{[slot]:asset}}};
  const binding={isolated:true,registry:true,workflow,image:p.image,memory_mb:p.memory_mb,spec,
    ...(TASKS[task].includes('video')?{media_image:p.media_image}:{}),
    volume_set:set.id,files:[{...file,license_reviewed:true}]};
  return {profile:{engine:'comfy',task,workflow,...require('./image-size').fields(workflow,settings),...(settings.multiplier?{frame_multiplier:settings.multiplier}:{})},binding};
}
module.exports={policy,choices,review,match,slot,runtime};
