'use strict';

// Run only the reviewed CPU smoke image. No GPU, outside network, provider
// credentials, Docker socket inside the guest, or write access to the model.
const {randomBytes,randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {digest}=require('../../../lib/studio-compute/profiles');
const {inspect}=require('../containers.cjs');
const {verifyPath}=require('../library.cjs');
const {unpack}=require('../job-format.cjs');
const {manifest}=require('./pack.cjs');
const run=promisify(execFile);

async function open(image,model,spec,receipt,env) {
  assert.match(image,/^sha256:[a-f0-9]{64}$/);
  assert.equal(spec.stack,'cpu');
  assert.equal(spec.mode,'pod');
  const gguf=spec.workflow==='gguf-chat-v1';
  if(!gguf)assert.equal(spec.workflow,'sd-v1');
  assert.equal(spec.profile.task,gguf?'text-generation':'text-to-image');
  const {binding}=manifest(spec);
  const checkpoint=gguf?spec.recipe.files[0]:binding.assets.checkpoint;
  assert.ok(!gguf||checkpoint.size<=1024**3);
  const source=await fs.realpath(model);
  assert.ok(!source.includes(',')&&!source.includes('"'));
  await verifyPath(source,checkpoint,AbortSignal.timeout(120000));
  await inspect(image);
  const mounts=[];
  if(binding.volume_set){
    const file=await fs.realpath(receipt);
    assert.ok(!file.includes(',')&&!file.includes('"')&&(await fs.stat(file)).size<=65536);
    const key=require('../../../lib/studio-compute/weights').recordKey(binding.volume_set);
    mounts.push('--mount=type=bind,source='+file+',target=/runpod-volume/'+key+',readonly');
  }
  const keys=['STUDIO_JOB_ID','STUDIO_JOB_EXPIRES','STUDIO_JOB_WORKFLOW','STUDIO_STARTUP_SECONDS','STUDIO_IDLE_SECONDS',
    'STUDIO_EPHEMERAL_TOKEN','STUDIO_INPUT_SHA256','STUDIO_MANIFEST_SHA256'];
  assert.deepEqual(Object.keys(env).sort(),keys.sort());
  assert.equal(env.STUDIO_MANIFEST_SHA256,digest(manifest(spec)));
  require('./server.cjs').settings(env);
  const name='studio-smoke-'+randomUUID();
  async function docker(...args) {
    const {stdout}=await run('docker',args,{timeout:120000,maxBuffer:30*1024*1024,env:{PATH:process.env.PATH,HOME:'/nonexistent',...env}});
    return stdout.trim();
  }
  async function probe(route,body,authorized=true) {
    const client='(async()=>{const res=await fetch("http://127.0.0.1:8188/studio/v1/"+process.argv[1],'+
      '{method:process.argv[2]?"POST":"GET",headers:{"Content-Type":"application/json","Authorization":"Bearer "+'+
      (authorized?'process.env.STUDIO_EPHEMERAL_TOKEN':'"other"')+'},body:process.argv[2]||undefined});'+
      ' console.log(JSON.stringify({status:res.status,value:await res.json()}))})().catch(()=>console.log(JSON.stringify({status:503})))';
    return JSON.parse(await docker('exec',name,'node','-e',client,route,body?JSON.stringify(body):''));
  }
  const target=gguf?'/runpod-volume/models/gguf/'+checkpoint.sha256+'.gguf':'/runpod-volume/models/checkpoints/'+ (checkpoint.filename||checkpoint.sha256+'.safetensors');
  try {
    const uid=process.getuid()||65534;
    await docker('run','--pull=never','-d','--name',name,'--network=none','--read-only','--user='+uid+':65534',
      '--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs=/tmp:rw,nosuid,nodev,size='+(gguf?1100:2800)+'m,mode=1777',
      '--memory=9g','--memory-swap=9g','--cpus=2','--pids-limit=128','--mount=type=bind,source='+source+',target='+target+',readonly',
      ...mounts,...Object.keys(env).map(key=>'--env='+key),image);
    return {probe,close,state:()=>docker('inspect','--format={{.State.Status}}',name),wait:()=>docker('wait',name)};
  } catch(err){await close();throw err;}
  async function close(){
    await docker('rm','-f',name).catch(()=>{});
    assert.equal(await docker('ps','-aq','--filter','name=^/'+name+'$'),'');
  }
}

async function smoke(image,model,spec,receipt) {
  const description=manifest(spec);
  const {profile,binding}=description;
  const gguf=spec.workflow==='gguf-chat-v1';
  const manifest_sha256=digest(description);
  binding.manifest_sha256=manifest_sha256;
  const packet={schema:1,manifest_sha256,...(binding.volume_set?{volume_set:binding.volume_set}:{}),id:randomUUID(),workflow:spec.workflow,task:profile.task,model:profile.model,
    version:profile.version,text:gguf?'What is six multiplied by seven? Respond with only the number.':
      'A blue porcelain tea cup in a clean modern kitchen, product photograph.',...(gguf?{}:{seed:57})};
  const env={STUDIO_MANIFEST_SHA256:manifest_sha256,STUDIO_JOB_ID:packet.id,STUDIO_EPHEMERAL_TOKEN:randomBytes(32).toString('base64url'),
    STUDIO_JOB_EXPIRES:new Date(Date.now()+420000).toISOString(),STUDIO_IDLE_SECONDS:'15',STUDIO_STARTUP_SECONDS:'180',
    STUDIO_JOB_WORKFLOW:packet.workflow,STUDIO_INPUT_SHA256:digest(packet)};
  const start=Date.now();
  const host=await open(image,model,spec,receipt,env);
  const {probe}=host;
  try {
    let submitted=false;
    while(Date.now()-start<390000) {
      assert.equal(await host.state(),'running');
      const {value,status}=await probe(submitted?'result':'ready');
      if(status===200&&value?.state==='ready'&&!submitted){
        assert.equal(value.manifest_sha256,manifest_sha256);
        assert.equal((await probe('ready',null,false)).status,403);
        assert.equal((await probe('run',{...packet,seed:56})).status,400);
        assert.equal((await probe('run',packet)).status,202);
        assert.equal((await probe('run',packet)).status,409);
        submitted=true;
      } else if(submitted&&value?.state==='completed') {
        const {artifact,text}=await unpack({id:packet.id,profile:{task:packet.task,model:{id:packet.model},version:packet.version},binding},value);
        const received=Date.now();
        assert.equal(await host.wait(),'0');
        const idle=Date.now()-received;
        assert.ok(idle>=12000&&idle<=25000);
        if(gguf){
          assert.match(text.trim(),/^42[.!]?$/);
          return {image,mode:'cpu',model:profile.model,answer:text.trim(),elapsed_ms:received-start,idle_ms:idle,volume:binding.volume_set};
        }
        return {image,mode:'cpu',elapsed_ms:received-start,idle_ms:idle,
          bytes:artifact.data.length,sha256:value.artifact.sha256,mime:artifact.mime};
      } else assert.notEqual(value?.state,'failed');
      await delay(1500);
    }
    throw Error('Timed out.');
  } finally {await host.close();}
}
if(require.main===module) {
  const [image,model,file,receipt]=process.argv.slice(2);
  fs.readFile(file,'utf8').then(json=>smoke(image,model,JSON.parse(json),receipt)).then(console.log).catch(()=>{
    console.error('CPU smoke failed. Verify image, license, model file and Docker resource limits.');
    process.exitCode=1;
  });
}
module.exports={smoke,open};
