'use strict';

// Build a minimal offline Docker context from a single non-secret image spec.
// No provider keys, Studio config, prompts, credentials or production modules.
const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {node,bundle,sharp}=require('../offline-node.cjs');
const {profile,digest,ID,SHA}=require('../../../lib/studio-compute/profiles');
const {SECRET}=require('../../../lib/studio-compute/payload');
const {recipe}=require('../creative.cjs');
const {pinned}=require('../containers.cjs');
const tables=require('../../../lib/studio-compute/tables');
const gguf=require('../../../lib/studio-compute/gguf');

const python='python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016';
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
  const {stack,mode,base,profile:row,workflow,recipe:options={}}=select(spec,
    ['stack','mode','base','profile','workflow','recipe','license_reviewed']);
  const numeric=row?.model===tables.model;
  ensure(spec.license_reviewed===true&&(['pod','serverless'].includes(mode)||numeric&&mode==='offline'&&stack==='cpu')&&ID.test(workflow||'')&&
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
    // Large adapters can exceed a Serverless queue response. Keep training
    // on a single-use Pod with an independently bounded response body.
    if(row.task==='lora-training')ensure(mode==='pod'&&workflow==='train-sd-v1');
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

async function stage(cache,directory,name,checksum) {
  ensure(/^[\w.+-]+$/.test(name)&&SHA.test(checksum));
  const file=path.join(cache,name);
  ensure((await fs.lstat(file)).isFile());
  const target=path.join(directory,name);
  await fs.copyFile(file,target,fs.constants.COPYFILE_EXCL);
  const hash=createHash('SHA256');
  for await(const part of createReadStream(target))hash.update(part);
  ensure(hash.digest('hex')===checksum);
}
async function wheels(cache,out,stacks,filter=()=>true) {
  await fs.mkdir(out);
  for(const key of stacks) {
    const lines=(await fs.readFile(path.join(__dirname,key+'.lock'),'utf8')).trim().split('\n');
    for(const line of lines){
      const [digest,url]=line.split(' ');
      const name=decodeURIComponent(new URL(url).pathname.split('/').pop());
      ensure(name.endsWith('.whl'));
      if(filter(name))await stage(cache,out,name,digest);
    }
  }
}

async function pack(spec,cache,directory) {
  const result=manifest(spec);
  await fs.mkdir(directory,{mode:0o700});
  const to=name=>path.join(directory,name);
  const numeric=spec.profile?.model===tables.model;
  const slimWheels=()=>wheels(cache,to('wheels'),['comfy',spec.stack],
    name=>/^(?:torch|filelock|typing_extensions|setuptools|sympy|networkx|jinja2|fsspec|mpmath|markupsafe|numpy|triton|packaging|cuda_\w+|nvidia_\w+)-/.test(name));
  if(numeric)await fs.copyFile(path.join(__dirname,'../tabular.py'),to('tabular.py'));
  if(spec.mode==='offline'&&!result.library){
    await slimWheels();
    const docker=['FROM '+python,'WORKDIR /tmp',
      'COPY --chmod=0444 tabular.py /opt/tabular.py',
      'RUN --mount=type=bind,source=wheels,target=/wheels python -m pip --isolated install --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check /wheels/*.whl && python -IB -c \'import torch; assert torch.__version__=="2.15.0+cpu"\'',
      'ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 HOME=/tmp','USER 65534:65534','ENTRYPOINT ["python","-IB","/opt/tabular.py","0"]'];
    await fs.writeFile(to('Dockerfile'),docker.join('\n')+'\n');
    return {stack:spec.stack,mode:spec.mode,manifest:digest(result)};
  }
  await bundle(path.join(__dirname,'runtime.cjs'),to('gateway.cjs'));
  await sharp(directory);
  await fs.copyFile(path.join(__dirname,'../media/worker.py'),to('audio.py'));
  await fs.writeFile(to('manifest.json'),JSON.stringify(result));
  // Keep large framework installs in the final filesystem layer. This also
  // bounds disk use on workers using Docker's copy-based vfs driver.
  // The linked model manifest is tiny. Reuse one native inference layer
  // across GGUF model versions without reinstalling or republishing CUDA.
  const separate=result.library||gguf.known(spec.workflow);
  const lines=['FROM '+node+' AS nodebin','FROM '+(spec.base||python),'USER 0:0','WORKDIR /tmp',
    'COPY --from=nodebin /usr/local/bin/node /usr/local/bin/node',
    'COPY --chmod=0555 node_modules /opt/studio/node_modules',
    'COPY --chmod=0444 gateway.cjs '+(separate?'':'manifest.json ')+'audio.py /opt/studio/'];
  const mounts=[],install=['node -e "require(\\"/opt/studio/node_modules/studio-sharp\\")"'];
  if(numeric){
    lines.push('COPY --chmod=0444 tabular.py /opt/studio/tabular.py');
    await slimWheels();
    mounts.push('--mount=type=bind,source=wheels,target=/wheels');
    install.push('python -m pip --isolated install --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check /wheels/*.whl');
  }else if(result.library||gguf.known(spec.workflow)){
    const lock=await fs.readFile(path.join(__dirname,'gguf-'+spec.stack+'.lock'),'utf8');
    await fs.mkdir(to('llama'));
    for(const line of lock.trim().split('\n')){
      const [sha,url]=line.split(' ');
      await stage(cache,to('llama'),path.basename(url),sha);
    }
    await fs.copyFile(path.join(__dirname,'extract-llama.py'),to('llama/extract.py'));
    mounts.push('--mount=type=bind,source=llama,target=/llama');
    install.push('python -IB /llama/extract.py');
    if(spec.stack==='cpu')install.push('LD_LIBRARY_PATH=/opt/llama /opt/llama/llama-server --version');
  }else if(spec.stack!=='custom'){
    await stage(cache,directory,'comfy.tar.gz','0ac4575f58f26ae2243329e38cc03bb96fbbbe27e3ad7c8e51a5ba2ead459aba');
    await wheels(cache,to('wheels'),['comfy',spec.stack]);
    mounts.push('--mount=type=bind,source=wheels,target=/wheels','--mount=type=bind,source=comfy.tar.gz,target=/comfy.tar.gz');
    install.push('mkdir -p /opt/comfy /opt/models','tar -xzf /comfy.tar.gz -C /opt/comfy --strip-components=1 --no-same-owner',
      'python -m pip --isolated install --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check /wheels/*.whl');
  }
  if(spec.mode==='serverless') {
    await wheels(cache,to('sdk'),['queue']);
    await fs.copyFile(path.join(__dirname,'runpod_handler.py'),to('runpod_handler.py'));
    lines.push('COPY --chmod=0444 runpod_handler.py /opt/studio/runpod_handler.py','ENV PYTHONPATH=/opt/sdk');
    mounts.push('--mount=type=bind,source=sdk,target=/sdk');
    install.push('python -m pip --isolated install --target=/opt/sdk --no-index --no-deps --no-compile --no-cache-dir --disable-pip-version-check /sdk/*.whl');
  }
  lines.push(['RUN',...mounts,install.join(' && ')].join(' '));
  if(separate)lines.push('COPY --link --chmod=0444 manifest.json /opt/studio/manifest.json');
  lines.push('LABEL studio.runtime.sha256="'+digest(result)+'"','USER 65534:65534',
    ...(result.library?['ENTRYPOINT ["/usr/local/bin/node","/opt/studio/gateway.cjs","library-queue"]']:
      spec.mode==='serverless'?['ENTRYPOINT ["python","-Bs","/opt/studio/runpod_handler.py"]']:
      ['EXPOSE 8188','ENTRYPOINT ["/usr/local/bin/node","/opt/studio/gateway.cjs"]']));
  await fs.writeFile(to('Dockerfile'),lines.join('\n')+'\n');
  return {stack:spec.stack,mode:spec.mode,workflow:spec.workflow,manifest:digest(result)};
}
if(require.main===module) {
  const [spec,cache,dir]=process.argv.slice(2);
  fs.readFile(spec,'utf8').then(raw=>pack(JSON.parse(raw),cache,dir)).then(console.log).catch(error=>{
    console.error('Could not prepare the pinned gateway build.',error.code||'Check image spec and verified inputs.');
    process.exitCode=1;
  });
}
module.exports={manifest,pack};
