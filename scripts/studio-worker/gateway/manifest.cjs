'use strict';

// Pure validation shared by the offline build and the isolated interpreter.
const {profile,digest,ID,SHA}=require('../../../lib/studio-compute/profiles');
const {SECRET}=require('../../../lib/studio-compute/payload');
const {recipe}=require('../creative.cjs');
const {pinned}=require('../image-id.cjs');
const tables=require('../../../lib/studio-compute/tables');
const gguf=require('../../../lib/studio-compute/gguf');

function ensure(ok) {if(!ok)throw Error('Invalid runtime manifest.');}
function select(data,names) {
  const pairs=Object.entries(data);
  ensure(pairs.every(([key])=>names.includes(key)));
  return Object.fromEntries(pairs);
}
function manifest(spec) {
  if(spec?.mode==='offline'&&spec.workflow==='gguf-library-v1'){
    ensure(spec.stack==='cpu'&&Object.keys(spec).length===3);
    return {library:true,cpu:true};
  }
  if(spec?.mode==='offline'&&spec.workflow==='comfy-library-v1'){
    ensure(spec.stack==='cpu'&&Object.keys(spec).length===3);
    return {creative:true,cpu:true};
  }
  const {stack,mode,base,profile:row,workflow,recipe:options={}}=select(spec,
    ['stack','mode','base','profile','workflow','recipe','license_reviewed']);
  const numeric=row?.model===tables.model;
  ensure(spec.license_reviewed===true&&(['pod','serverless'].includes(mode)||(numeric||row.engine==='comfy')&&mode==='offline'&&stack==='cpu')&&ID.test(workflow||'')&&
    ['cpu',gguf.known(workflow)?'cu128':'cu129','custom'].includes(stack)&&!SECRET.test(JSON.stringify(spec)));
  const safe=select(row,['model','version','license','seconds','engine','task','context_length','max_output','sha256','required_vram_mb']);
  for(const k of ['model','license','version','engine','task'])
    ensure(typeof safe[k]==='string'&&safe[k].length>0&&safe[k].length<=128);
  const {context_length,max_output,required_vram_mb,...rest}=safe;
  const profileRow={...rest,id:'image',worker:'gateway',location:'local',max_usd:0,workflow,
    metadata:{context_length,max_output,hardware:{required_vram_mb}}};
  const binding={workflow,license_reviewed:spec.license_reviewed};
  if(stack==='custom')ensure(pinned.test(base||''));
  else ensure(!base&&(row.engine==='comfy'||numeric||gguf.known(workflow)));
  if(gguf.known(workflow)){
    Object.assign(binding,require('./llama.cjs').options(spec));
  }else if(numeric){
    const devices=tables.deviceCount(row.version);
    ensure(row.engine==='container'&&Object.hasOwn(tables.workflows,workflow)&&tables.workflows[workflow]===row.task&&
      !Object.keys(options).length&&(stack==='cpu'?devices===0:stack==='cu129'&&devices>0)&&
      (devices<=1||row.task==='training')&&row.seconds>=60&&row.seconds<=3600);
    binding.devices=devices;
  }else if(row.engine==='comfy'){
    if(stack==='cu129'){
      ensure(Number.isSafeInteger(required_vram_mb)&&required_vram_mb>0&&required_vram_mb<=1048576);
      binding.require_cuda=true;
    }
    if(mode==='offline')ensure(!required_vram_mb&&row.task!=='lora-to-image'&&row.seconds>=60&&row.seconds<=3600);
    const settings=select(options,['width','height','steps','cfg','denoise','frames','fps','shift','guidance','scale',
      'lora_strength','rank','learning_rate','duration','multiplier','assets','storage','volume_set']);
    const {storage,assets,volume_set,...numeric}=settings;
    if(volume_set!==undefined){
      ensure(storage==='volume'&&typeof volume_set==='string'&&SHA.test(volume_set));
      binding.volume_set=volume_set;
    }
    ensure(['volume','image'].includes(storage)&&Object.values(numeric).every(Number.isFinite));
    ensure(storage!=='image'||stack==='custom'||!Object.keys(assets).length);
    for(const spec of Object.values(assets))select(spec,['sha256','size','source','filename','license','license_reviewed']);
    Object.assign(binding,numeric,{assets,dedicated:true,retention:'ephemeral',comfy_version:'0.49.0',
      model_directory:storage==='volume'?'/runpod-volume/models':'/opt/models',origin:'http://127.0.0.1:8189'});
    const graph=recipe(row.task,binding,{id:'00000000-0000-0000-0000-000000000000'});
    if(row.sha256)ensure(graph.dependencies[0]?.sha256===row.sha256);
    if(mode==='offline'){
      // Even weightless transforms use a private, writable model root.
      binding.model_directory='/runpod-volume/models';
      ensure(graph.dependencies.length===Object.keys(assets).length);
      if(graph.dependencies.length)ensure(binding.volume_set&&row.sha256&&graph.dependencies[0].license===row.license);
      else ensure(storage==='image'&&!row.sha256&&!binding.volume_set);
    }
    // Large adapters can exceed a Serverless queue response. Keep training
    // on a single-use Pod with an independently bounded response body.
    if(row.task==='lora-training')ensure(['pod','offline'].includes(mode)&&workflow==='train-sd-v1');
  } else if(['compatible','ollama'].includes(row.engine)) {
    select(options,['test_sha256']);
    ensure(SHA.test((row.engine==='ollama'?row.sha256:options.test_sha256)||''));
    Object.assign(binding,{origin:'http://127.0.0.1:8189',verified_task:row.task,test_sha256:options.test_sha256,
      self_hosted:true,no_provider_charge:true});
  } else ensure(['container','audio'].includes(row.engine)&&!Object.keys(options).length);
  const p=profile({...profileRow,binding_hash:digest(binding)});
  ensure(p.model.license===row.license&&p.model.id===row.model);
  return {profile:profileRow,binding,cpu:stack==='cpu'};
}

module.exports={ensure,manifest};
