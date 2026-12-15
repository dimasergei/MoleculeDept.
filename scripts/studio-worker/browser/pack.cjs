'use strict';

const {createHash}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs/promises');
const {localImage}=require('../containers.cjs');
const {node,bundle}=require('../offline-node.cjs');
const {model,workflow,version,task}=require('../../../lib/studio-compute/browser');
const blobs={
  'al2023.tar.br':'e0eedb1b7327d0120ebaf05d1ce8a4670afb29af873da68263b9f6471c38804b',
  'chromium.br':'64a15a53ae7d64f6f55ac556325d14f46eca29da82756eaec13d20f2f2b6fae7',
  'fonts.tar.br':'1110dd17583608e95d7d735712bfdeebf63dcc77b683a0288e84efaa932cf0a8'
};

function check(ok){if(!ok)throw Error('Verify the reviewed offline browser dependencies.');}

async function pack(directory,deps=__dirname) {
  const lock=require('./package-lock.json').packages;
  await fs.mkdir(directory,{mode:0o700});
  await fs.mkdir(path.join(directory,'assets'));
  for(const name of ['playwright-core','parse5','entities']){
    const key='node_modules/'+name,source=path.resolve(deps,key);
    const info=JSON.parse(await fs.readFile(path.join(source,'package.json'),'utf8'));
    check(info.name===name&&info.version===lock[key].version&&lock[key].integrity.startsWith('sha512-'));
    await fs.cp(source,path.join(directory,key),{recursive:true,filter:async file=>{
      const item=await fs.lstat(file);
      check(item.isFile()||item.isDirectory());
      return true;
    }});
  }
  for(const [name,sha] of Object.entries(blobs)){
    const bytes=await fs.readFile(path.resolve(deps,'node_modules/@sparticuz/chromium/bin',name));
    check(createHash('sha256').update(bytes).digest('hex')===sha);
    await fs.writeFile(path.join(directory,'assets',name),bytes);
  }
  await fs.copyFile(path.join(__dirname,'extract.cjs'),path.join(directory,'assets/extract.cjs'));
  await bundle(path.join(__dirname,'worker.cjs'),path.join(directory,'worker.cjs'),['playwright-core','parse5']);
  await fs.writeFile(path.join(directory,'Dockerfile'),[
    'FROM '+node,'WORKDIR /opt',
    'RUN --mount=type=bind,source=assets,target=/assets,ro node /assets/extract.cjs',
    'ENV LD_LIBRARY_PATH=/opt/lib FONTCONFIG_FILE=/opt/fonts.conf HOME=/tmp',
    'COPY --chmod=0555 node_modules ./node_modules',
    'COPY --chmod=0444 worker.cjs ./worker.cjs',
    'USER 65534:65534',
    'RUN /opt/chromium --version && node -e "require(\\"playwright-core\\");require(\\"parse5\\")"',
    'ENTRYPOINT ["node","--max-old-space-size=256","/opt/worker.cjs"]'
  ].join('\n')+'\n');
}

function profiles(image,approved){
  if(!approved||!localImage(image))throw Error('Review licenses and pin the offline browser image.');
  return {profiles:[{id:'browser',task,version,engine:'container',model,license:'Chromium and Playwright',max_usd:0,
    title:'Saved HTML browser',location:'local',seconds:60}],
    bindings:{browser:{workflow,license_reviewed:true,image,cpus:1,memory_mb:1024}}};
}
if(require.main===module){
  const [mode,value,review]=process.argv.slice(2);
  if(mode==='profiles')console.log(JSON.stringify(profiles(value,review==='--licenses-reviewed'),null,2));
  else if(mode==='pack'&&value)pack(value,review).catch(e=>{console.error(e.message);process.exitCode=1;});
  else throw Error('Choose pack <new directory> [dependency directory] or profiles <digest> --licenses-reviewed.');
}
module.exports={profiles,pack};
