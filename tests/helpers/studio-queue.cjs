'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {inspect}=require('../../scripts/studio-worker/containers.cjs');
const {verifyPath}=require('../../scripts/studio-worker/library.cjs');
const {recordKey,publishedFile}=require('../../lib/studio-compute/weights');
const run=promisify(execFile);
const env={PATH:process.env.PATH,HOME:'/nonexistent',LANG:'C'};
// Exercise the packaged SDK import + handler without starting a queue, SDK
// network listener or provider process. Never print the raw child response.
async function queue(image,source,receipt,set,input){
  await inspect(image);
  const name='studio-test-queue-'+randomUUID();
  assert.equal(set.files.length,1);
  const file=set.files[0];
  const base=await fs.realpath(source);
  await verifyPath(base,file,AbortSignal.timeout(60000));
  const mount=(src,dest)=>{
    assert.ok(!/[,"\n]/.test(src));
    return '--mount=type=bind,source='+src+',target=/runpod-volume/'+dest+',readonly';
  };
  const script=[
    'import contextlib, io, json, os, runpy, sys',
    'job=json.load(sys.stdin)',
    'with contextlib.redirect_stdout(io.StringIO()):',
    '    handler=runpy.run_path("/opt/studio/runpod_handler.py")["handler"]',
    '    first=handler({"input":{**job,"manifest_sha256":"1"*64}})',
    '    assert set(first)=={"error"} and job["text"] not in first["error"]',
    '    assert not any(n.startswith("studio-") for n in os.listdir("/tmp"))',
    '    value=handler({"input":job})',
    '    assert not any(n.startswith("studio-") for n in os.listdir("/tmp"))',
    'print(json.dumps(value))'
  ].join('\n');
  const args=['run','--rm','-i','--pull=never','--name',name,'--network=none','--read-only',
    '--user='+(process.getuid()||65534)+':65534','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=1100m,mode=1777','--log-driver=none',
    '--memory=5g','--memory-swap=5g','--cpus=2','--pids-limit=128',
    mount(base,publishedFile(file).key),mount(await fs.realpath(receipt),recordKey(set.id)),
    '--entrypoint=python',image,'-Bs','-c',script];
  try{
    const output=await new Promise((resolve,reject)=>{
      const child=execFile('docker',args,{env,timeout:100000,killSignal:'SIGKILL',maxBuffer:1048576},
        (err,stdout,stderr)=>{
          if(err)reject(Error('CPU queue handler failed. '+(stderr.match(/(?:ImportError|ModuleNotFoundError|PermissionError|OSError|AssertionError).{0,128}/)?.[0]||'Check SDK.')));
          else resolve(stdout);
        });
      child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(input));
    });
    const response=JSON.parse(output);
    assert.equal(response.id,input.id);
    assert.equal(response.manifest_sha256,input.manifest_sha256);
    return response;
  }finally{
    await run('docker',['rm','-f',name],{env,timeout:6000}).catch(()=>{});
    assert.equal((await run('docker',['ps','-aq','--filter','name=^/'+name+'$'],{env})).stdout.trim(),'');
  }
}
module.exports={queue};
