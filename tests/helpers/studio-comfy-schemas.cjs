'use strict';
// Run as stdin to node in the offline creative image. The only inputs are
// built-in class names from Studio's recipes. No mounts, prompts or weights.
const {spawn}=require('node:child_process');
const {mkdir}=require('node:fs/promises');
const {setTimeout:delay}=require('node:timers/promises');
const origin='http://127.0.0.1:8189';
async function get(path){
  const response=await fetch(origin+path,{signal:AbortSignal.timeout(6000),redirect:'error',credentials:'omit'});
  if(!response.ok)throw Error('Comfy returned HTTP '+response.status);
  return response.json();
}
async function inspect(){
  const names=JSON.parse(process.argv[2]);
  if(!Array.isArray(names)||!names.length||names.some(key=>!/^[A-Za-z0-9_]{1,128}$/.test(key)))throw Error('Invalid class.');
  await mkdir('/tmp/studio/models',{recursive:true});
  const child=spawn('python',['-Bs','/opt/comfy/main.py','--listen','127.0.0.1','--port','8189',
    '--base-directory','/tmp/studio','--models-directory','/tmp/studio/models','--database-url','sqlite:///:memory:',
    '--disable-assets','--disable-metadata','--disable-auto-launch','--disable-all-custom-nodes','--offline','--cache-none','--cpu'],
    {stdio:'ignore',env:{PATH:'/usr/local/bin:/opt/conda/bin:/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',TMPDIR:'/tmp',
      HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_DATASETS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',DO_NOT_TRACK:'1',
      OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'2',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'}});
  try{
    const deadline=Date.now()+145000;
    let stats;
    while(Date.now()<deadline&&child.exitCode===null&&!child.signalCode){
      try{stats=await get('/system_stats');break;}catch{await delay(400);}
    }
    if(!stats?.system?.comfyui_version)throw Error('Comfy did not start.');
    const schemas=Object.create(null);
    for(const name of names){
      const reply=await get('/object_info/'+name);
      if(!Object.hasOwn(reply,name))throw Error('Missing built-in '+name);
      schemas[name]=reply[name];
    }
    process.stdout.write(JSON.stringify({version:stats.system.comfyui_version,schemas}));
  }finally{child.kill('SIGKILL');}
}
inspect().catch(error=>{console.error(error.message);process.exitCode=1;});
