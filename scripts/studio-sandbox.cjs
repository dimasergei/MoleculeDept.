'use strict';
// Operator-only worker. No Docker socket, mounts, application secrets or
// caller-controlled Docker options are made available to the guest.
const {spawnSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const python = 'python@sha256:b47659d21a60135f52f162f9a9234784dcef99bdbaf6cd57c8486bfd0eddb29d';
const node = 'node@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498';
const runtimes = new Map([
  ['python',[python,'python','-I','-B','-']],
  ['node',[node,'node','--disable-proto=throw','-']],
  ['shell',[python,'/bin/sh','-s']]
]);

function execute(runtime, source) {
  const target = runtimes.get(runtime);
  if (!target || typeof source !== 'string' || !source.trim() || Buffer.byteLength(source)>65536)
    throw Error('Expected python, node or shell and up to 64 KiB of source');
  const name = 'studio-' + randomUUID();
  const [image,...command] = target;
  const args = ['create','--rm','--pull=never','--name',name,'--network=none','--cgroupns=private','--read-only',
    '--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--pids-limit=32','--memory=256m','--memory-swap=256m','--cpus=0.5',
    '--ulimit=nofile=128:128','--log-driver=none','--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777',
    '--workdir=/tmp','-i','--entrypoint=/bin/busybox',image,'timeout','-s','KILL','10',...command];
  const env={PATH:process.env.PATH,LANG:'C',HOME:'/nonexistent'};
  const created=spawnSync('docker',args,{env,timeout:120000,killSignal:'SIGKILL',encoding:'utf8',maxBuffer:65536});
  const id=created.stdout?.trim();
  if(created.status!==0||!/^[a-f0-9]{64}$/.test(id||'')){
    if(created.error||created.status===null||created.status===0)throw Error('Check sandbox cleanup for '+name);
    throw Error('Docker could not create the pinned sandbox');
  }
  const result = spawnSync('docker',['start','--attach','--interactive',id],{env,input:source,encoding:'utf8',timeout:15000,
    killSignal:'SIGKILL',maxBuffer:65536});
  if (result.error || result.status !== 0) {
    const cleanup = spawnSync('docker',['rm','-f',name],{env,timeout:15000,encoding:'utf8'});
    if (cleanup.status !== 0) {
      // --rm can race the forced removal. Verify the named container is gone.
      for (let attempt = 0; attempt < 10; attempt++) {
        const check = spawnSync('docker',['ps','-aq','--filter','name=^/' + name + '$'],{env,timeout:2000,encoding:'utf8'});
        if (check.status === 0 && !check.stdout.trim()) break;
        if (check.status !== 0 || attempt === 9) throw Error('Check sandbox cleanup for ' + name);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
      }
    }
    if(result.error||result.status===null)throw Error('Sandbox failed or exceeded its limits');
  }
  if (result.status === 125) throw Error('Docker could not start the pinned sandbox');
  return {runtime,image,exitCode:result.status,stdout:result.stdout,stderr:result.stderr};
}

async function main() {
  await require('./studio-worker/isolation.cjs').guard({profiles:[{engine:'sandbox'}]})();
  const chunks = [];
  let bytes = 0;
  process.stdin.on('data',chunk => {
    bytes += chunk.length;
    if (bytes > 65536) { process.exitCode = 1; process.stdin.destroy(); return; }
    chunks.push(chunk);
  });
  process.stdin.on('end',() => {
    if (bytes > 65536) return;
    const receipt = execute(process.argv[2],Buffer.concat(chunks).toString());
    console.log(JSON.stringify(receipt));
    process.exitCode = receipt.exitCode;
  });
}
if(require.main===module)main().catch(()=>{
  console.error('Sandbox unavailable. Run node scripts/studio-worker/isolation.cjs to check Docker limits.');
  process.exitCode=1;
});
module.exports = {execute,runtimes};
