'use strict';

// Build a minimal offline Docker context from a single non-secret image spec.
// No provider keys, Studio config, prompts, credentials or production modules.
const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {node,bundle,sharp}=require('../offline-node.cjs');
const {digest,SHA}=require('../../../lib/studio-compute/profiles');
const tables=require('../../../lib/studio-compute/tables');
const gguf=require('../../../lib/studio-compute/gguf');
const {ensure,manifest}=require('./manifest.cjs');

const python='python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016';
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
  // Individual offline recipes are inputs to the shared image.
  ensure(spec.mode!=='offline'||result.creative||result.library||spec.profile?.model===tables.model);
  await fs.mkdir(directory,{mode:0o700});
  const to=name=>path.join(directory,name);
  const numeric=spec.profile?.model===tables.model;
  const slimWheels=()=>wheels(cache,to('wheels'),['comfy',spec.stack],
    name=>/^(?:torch|filelock|typing_extensions|setuptools|sympy|networkx|jinja2|fsspec|mpmath|markupsafe|numpy|triton|packaging|cuda_\w+|nvidia_\w+)-/.test(name));
  if(numeric)await fs.copyFile(path.join(__dirname,'../tabular.py'),to('tabular.py'));
  if(spec.mode==='offline'&&numeric){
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
    ...(result.creative?['ENTRYPOINT ["/usr/local/bin/node","/opt/studio/gateway.cjs","comfy-queue"]']:
      result.library?['ENTRYPOINT ["/usr/local/bin/node","/opt/studio/gateway.cjs","library-queue"]']:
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
