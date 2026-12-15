'use strict';

// Offline operator tool. No environment secrets, provider clients, installs or
// purchases. Project one reviewed manifest into the cache and worker formats.
const fs=require('node:fs/promises');
const path=require('node:path');
const {ID,SHA,digest,profile}=require('../../../lib/studio-compute/profiles');
const {bundle,publishedFile,recordBytes}=require('../../../lib/studio-compute/weights');
const {memory,micros}=require('../../../lib/studio-compute/hardware');
const gguf=require('../../../lib/studio-compute/gguf');
const {manifest}=require('./manifest.cjs');
const {contract}=require('../runpod-plan.cjs');
const {recipe}=require('../creative.cjs');

function check(ok){if(!ok)throw Error('Check the reviewed image, weights, hardware and spending limits.');}
function fields(row,names){
  check(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>names.includes(k)));
}
function version(spec,files) {
  const {model,version}=spec.profile;
  check(Array.isArray(files)&&files.length>0);
  for(const row of files){
    fields(row,['repository','revision','slot','file','license','sha256','size','license_reviewed']);
    check(row.license_reviewed===true);
  }
  const set=bundle(model,version,files);
  check(set.files[0].license===spec.profile.license);
  return set;
}
function prepare(input,files) {
  const spec=structuredClone(input);
  check((['pod','serverless'].includes(spec.mode)||spec.mode==='offline'&&spec.profile?.engine==='comfy'&&spec.stack==='cpu')&&['cu128','cu129','cpu'].includes(spec.stack));
  const {profile:row,recipe:options,workflow}=spec;
  let set;
  if(gguf.known(workflow)){
    check(files===undefined);
    set=version(spec,options.files);
  }else if(row.engine==='comfy'&&options.storage==='volume'){
    set=version(spec,files);
    const graph=recipe(row.task,{...options,workflow},{id:'00000000-0000-0000-0000-000000000000'});
    check(graph.dependencies.length===set.files.length&&Object.keys(options.assets).length===set.files.length);
    for(const file of set.files){
      const asset=graph.dependencies.find(d=>d.key===file.slot);
      check(asset&&asset.sha256===file.sha256&&asset.size===file.size&&asset.source===file.repository+'@'+file.revision&&
        asset.filename===publishedFile(file).filename&&asset.license===file.license);
    }
    check(graph.dependencies[0].sha256===set.files[0].sha256&&(!options.volume_set||options.volume_set===set.id));
    check(!row.sha256||row.sha256===set.files[0].sha256);
    row.sha256=set.files[0].sha256;
    options.volume_set=set.id;
  }else check(files===undefined);
  const runtime=manifest(spec);
  check(runtime.binding.volume_set===set?.id);
  const result={gateway:spec,manifest:digest(runtime)};
  if(set){
    const [first,...dependencies]=set.files.map(f=>({...f,license_reviewed:true}));
    const profiles=[],bindings={};
    for(const action of ['install','remove']){
      const id=action+'-'+set.id.slice(0,24);
      profiles.push({id,task:'model-'+action,model:set.model,version:set.version,engine:'cache',
        location:'local',max_usd:0,seconds:action==='install'?3600:300});
      bindings[id]={...first,dependencies};
    }
    Object.assign(result,{set,cache:{profiles,bindings}});
  }
  return result;
}

function link(input,policy,files) {
  const plan=prepare(input,files);
  const {gateway:spec,set}=plan;
  const {profile:base,binding:runtime,cpu}=manifest(spec);
  fields(policy,['id','account','image','manifest','key_sha256','key_env','billing_mode','region','volume','volume_gb','volume_tier',
    'monitor_storage','monitor_endpoint','volume_guard','verify_at_mount','media_image','disk_gb','idle_seconds','startup_seconds','storage_usd','other_usd','max_usd','estimate_usd',
    'endpoint','endpoint_version','queue_sha256','authorized','workload','license_reviewed_for_cloud']);
  const {id,account,image,manifest:expected,max_usd,estimate_usd,license_reviewed_for_cloud,verify_at_mount,...options}=policy;
  check(!cpu&&ID.test(id)&&typeof id==='string'&&expected===plan.manifest&&license_reviewed_for_cloud===true);
  check(SHA.test(policy.key_sha256||'')&&typeof policy.key_sha256==='string');
  check(!!set===!!options.volume&&
    (set?Number.isSafeInteger(options.volume_gb)&&options.volume_gb*1e9>set.bytes&&options.disk_gb>=Math.ceil(set.bytes/1e9)+5:
      options.volume_gb==null&&options.volume_tier==null&&options.monitor_storage==null));
  // Existing bindings can still run. New volume links explicitly choose
  // between a verified inventory receipt and accepting startup charges.
  check(set?(options.volume_guard!==undefined?verify_at_mount===undefined:verify_at_mount===true):
    verify_at_mount===undefined&&options.volume_guard===undefined);
  check(options.monitor_storage==null||typeof options.monitor_storage==='boolean');
  if(require('../../../lib/studio-compute/registry').TASKS[base.task].includes('video'))
    check(require('../containers.cjs').localImage(options.media_image));
  else check(options.media_image===undefined);
  const video=base.engine==='comfy'?require('../video.cjs').settings(spec.workflow,runtime):undefined;
  const binding={...options,image,mode:spec.mode,workflow:spec.workflow,license_reviewed:true,manifest_sha256:expected,
    min_cuda:spec.stack==='cu128'?'12.8':'12.9',
    ...(base.engine==='comfy'?require('../../../lib/studio-compute/image-size').fields(spec.workflow,runtime):{}),
    ...(set?{volume_set:set.id}:{}),...(runtime.gguf?{files:spec.recipe.files}:{}),
    ...(spec.workflow==='interpolate-v2'?{multiplier:video.multiplier}:video?{video}:{})};
  const first=set?.files[0];
  const raw={...base,id,engine:'runpod',account,location:'cloud',max_usd,estimate_usd,
    ...(binding.image_size?{image_size:binding.image_size}:{}),
    ...(first?{bytes:first.size,source:'https://huggingface.co/'+first.repository+'/tree/'+first.revision}:{})};
  delete raw.worker;
  const p=profile({...raw,worker:'remote',binding_hash:digest(binding)});
  require('../../../lib/studio-compute/tables').profile(raw);
  contract(p,binding);
  const w=options.workload;
  fields(w,['architectures','context','weightBytes','cacheBytesPerToken','minimumMiB','parameters','bitsPerParameter',
    'workspaceMiB','width','height','frames','bytesPerPixel','batch','concurrent','headroomPercent','parallel']);
  check(Array.isArray(w.architectures)&&w.architectures.every(a=>typeof a==='string'&&/^[a-zA-Z0-9 ._-]{1,48}$/.test(a))&&
    Number.isSafeInteger(w.minimumMiB)&&w.minimumMiB>=Math.max(1,base.metadata.hardware.required_vram_mb||0));
  if(first)check(w.weightBytes>=set.bytes);
  if(base.engine==='comfy'){
    check(options.authorized.every(a=>a.count===1));
    for(const k of ['width','height','frames'])if(spec.recipe[k])check(w[k]>=spec.recipe[k]);
  }
  if(w.parallel)for(const [k,v] of Object.entries(w.parallel)){
    check(/^[1-9]\d?$/.test(k)&&options.authorized.some(a=>a.count===Number(k)));
    fields(v,['mode','peakMiB']);
  }
  const seen=new Set();
  for(const a of options.authorized){
    fields(a,['id','architecture','count','seconds','maxHourly']);
    const key=JSON.stringify([a.id,a.count]);
    check(!seen.has(key)&&typeof a.id==='string'&&/^[A-Za-z0-9 ._()+-]{1,120}$/.test(a.id)&&
      w.architectures.includes(a.architecture)&&micros(a.maxHourly)>0&&memory(w,a.count)>0);
    seen.add(key);
  }
  check(micros(options.storage_usd)+micros(options.other_usd)<micros(max_usd));
  return {profiles:[raw],bindings:{[id]:binding}};
}

// Docker may have a registry image and a local-only build. Compare the
// requested digest, runtime label and entry point without reading Env.
function imageEvidence(spec,image,info){
  const hash=digest(manifest(spec));
  const expected=spec.mode==='offline'?['/usr/local/bin/node','/opt/studio/gateway.cjs',spec.workflow==='comfy-library-v1'?'comfy-queue':'library-queue']:
    spec.mode==='serverless'?['python','-Bs','/opt/studio/runpod_handler.py']:
    ['/usr/local/bin/node','/opt/studio/gateway.cjs'];
  check((spec.mode!=='offline'||['gguf-library-v1','comfy-library-v1'].includes(spec.workflow))&&
    require('../containers.cjs').localImage(image)&&typeof info.id==='string'&&/^sha256:[a-f0-9]{64}$/.test(info.id)&&
    (image===info.id||Array.isArray(info.digests)&&info.digests.includes(image))&&
    info.os==='linux'&&info.arch==='amd64'&&info.user==='65534:65534'&&
    (!info.volumes||!Object.keys(info.volumes).length)&&
    info.hash===hash&&JSON.stringify(info.entrypoint)===JSON.stringify(expected));
  return {image,manifest:hash,stack:spec.stack,mode:spec.mode,workflow:spec.workflow};
}
async function verify(spec,image){
  check(require('../containers.cjs').localImage(image));
  const format=Object.entries({id:'Id',digests:'RepoDigests',os:'Os',arch:'Architecture',
    user:'Config.User',entrypoint:'Config.Entrypoint'})
    .map(([k,v])=>'"'+k+'":{{json .'+v+'}}').join(',');
  const value='{ '+format+',"volumes":{{json (index .Config "Volumes")}},"hash":{{json (index .Config.Labels "studio.runtime.sha256")}} }';
  const {stdout}=await require('node:util').promisify(require('node:child_process').execFile)(
    'docker',['image','inspect','--format',value,image],{env:{PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'},
      maxBuffer:65536,timeout:10000});
  return imageEvidence(spec,image,JSON.parse(stdout));
}

async function read(file){
  check(file&&(await fs.lstat(file)).isFile()&&(await fs.stat(file)).size<=128*1024);
  return JSON.parse(await fs.readFile(file,'utf8'));
}
async function main([mode,source,target,descriptors,...extra]) {
  check(!extra.length&&target&&['prepare','link','verify'].includes(mode));
  const spec=await read(source),files=descriptors?await read(descriptors):undefined;
  if(mode==='verify'){
    check(!files);
    return verify(spec,target);
  }
  if(mode==='link')return link(spec,await read(target),files);
  const {gateway,manifest,set,cache}=prepare(spec,files);
  await fs.mkdir(target,{mode:0o700});
  const write=(name,data)=>fs.writeFile(path.join(target,name),data,{mode:0o600,flag:'wx'});
  await write('gateway.json',JSON.stringify(gateway,null,2)+'\n');
  if(set){
    await write('cache.json',JSON.stringify(cache,null,2)+'\n');
    await write('version.json',recordBytes(set));
  }
  return {manifest,mode:gateway.mode,stack:gateway.stack,workflow:gateway.workflow,...(set?{set:set.id,bytes:set.bytes}:{})};
}
if(require.main===module)main(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch(()=>{
  console.error('Review gateway, license, model and policy files. Use prepare SPEC NEW_DIRECTORY [FILES], link SPEC POLICY [FILES] or verify GATEWAY_SPEC IMAGE_DIGEST.');
  process.exitCode=1;
});
module.exports={prepare,link,main,verify,imageEvidence};
