'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const cp=require('node:child_process');
const {promisify}=require('node:util');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {runtimes}=require('../scripts/studio-sandbox.cjs');

const image=runtimes.get('python')[0];
const source='print(6 * 7)';
const id='b'.repeat(64);
// A Docker daemon can continue creating its writable layer long after the CLI
// is interrupted. Exercise this race deterministically without a GPU or Docker.
function fake(t,command){
  const name=require.resolve('../scripts/studio-worker/containers.cjs');
  const system=cp.execFile;
  const original=require.cache[name];
  delete require.cache[name];
  const start=()=>assert.fail('cancelled job reached the guest');
  start[promisify.custom]=command;
  cp.execFile=start;
  try{return require(name).execute;}
  finally{
    cp.execFile=system;
    delete require.cache[name];
    if(original)require.cache[name]=original;
  }
}
test('abort during a slow Docker create waits for its ID, removes only that job and verifies removal before returning',async t=>{
  const controller=new AbortController();
  let name,created=false,removed=false;
  const calls=[];
  const run=fake(t,async(bin,args,opt)=>{
    calls.push(args[0]);
    assert.equal(bin,'docker');
    if(args[0]==='create'){
      assert.equal(opt.signal,undefined);
      assert.ok(!args.join(' ').includes(source));
      name=args[args.indexOf('--name')+1];
      assert.match(name,/^studio-[\da-f-]{36}$/);
      controller.abort();
      await delay(15);
      created=true;
      return {stdout:id+'\n'};
    }
    assert.ok(created);
    if(args[0]==='rm'){
      assert.deepEqual(args,['rm','-f',name]);
      removed=true;
      return {stdout:name+'\n'};
    }
    assert.ok(removed);
    assert.deepEqual(args,['ps','-aq','--filter','name=^/'+name+'$']);
    return {stdout:''};
  });
  await assert.rejects(run({image,input:source,signal:controller.signal}),{workerCode:'CONTAINER_STOPPED'});
  assert.deepEqual(calls,['create','rm','ps']);
});
test('a lost create acknowledgement and an empty early list cannot certify cancellation',async t=>{
  const calls=[];
  const run=fake(t,async(bin,args)=>{
    calls.push(args[0]);
    if(args[0]==='create')throw Object.assign(Error('Timed out'),{killed:true});
    if(args[0]==='rm')throw Error('No such container yet.');
    return {stdout:''};
  });
  await assert.rejects(run({image,input:source}),{uncertain:true,workerCode:'CLEANUP_UNCONFIRMED'});
  assert.equal(calls.filter(c=>c==='create').length,1);
  assert.ok(calls.filter(c=>c==='ps').length>1);
});

if(process.env.STUDIO_DOCKER_TEST==='1')test('stopping an active real process removes its named container',async()=>{
  const {execute}=require('../scripts/studio-worker/containers.cjs');
  const marker=randomUUID();
  const find=async()=>{
    const {stdout}=await promisify(cp.execFile)('docker',['ps','-a','--no-trunc','--format','{{.Command}} {{.State}}',
      '--filter','ancestor='+image,'--filter','name=^/studio-'],{timeout:5000});
    return stdout.split('\n').find(row=>row.includes(marker));
  };
  const controller=new AbortController();
  const job=execute({image,input:'',command:['python','-IB','-c','import time; time.sleep(45)',marker],
    signal:controller.signal,seconds:40});
  job.catch(()=>{});
  try{
    const until=Date.now()+25000;
    let row;
    while(Date.now()<until&&!(row=await find())?.endsWith(' running'))await delay(150);
    assert.ok(row?.endsWith(' running'));
  }finally{
    controller.abort();
    await assert.rejects(job,{workerCode:'CONTAINER_STOPPED'});
  }
  assert.equal(await find(),undefined);
});
