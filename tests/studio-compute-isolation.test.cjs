'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {guard,inspect,evaluate,evidence,exercise,required}=require('../scripts/studio-worker/isolation.cjs');
const {build,configure}=require('../scripts/studio-worker.cjs');
const {server,fixture}=require('./helpers/studio-worker.cjs');
const spec={server,worker:'code',profiles:[{engine:'sandbox',location:'local',version:'v1',max_usd:0,task:'node',id:'node',seconds:30}]};
const supported={OSType:'linux',CgroupDriver:'systemd',CgroupVersion:'2',MemoryLimit:true,SwapLimit:true,
  CPUCfsPeriod:true,CPUCfsQuota:true,PidsLimit:true,SecurityOptions:['name=seccomp,profile=builtin']};

test('worker readiness requires real kernel controls even when a daemon accepts limit flags',async()=>{
  assert.ok(evaluate(supported).ready);
  for(const k of Object.keys(supported))assert.equal(evaluate({...supported,[k]:undefined}).ready,false);
  for(const patch of [{CgroupDriver:'none'},{PidsLimit:'true'},{CgroupVersion:2},
    {SecurityOptions:['name=seccomp,profile=unconfined']},{OSType:'darwin'},{MemoryLimit:false}]){
    const result=evaluate({...supported,...patch,private:'do not expose'});
    assert.equal(result.ready,false);
    assert.ok(!JSON.stringify(result).includes('expose'));
    const worker=build(configure(spec),{secret:randomBytes(32).toString('base64url'),inspectHost:async()=>result,
      engines:{sandbox:{probe:assert.fail,run:assert.fail}},fetchImpl:assert.fail});
    await assert.rejects(worker.poll(),{workerCode:'ISOLATION_UNAVAILABLE'});
    await assert.rejects(worker.probe(true),{workerCode:'ISOLATION_UNAVAILABLE'});
  }
  await assert.rejects(guard(spec,async()=>{throw Error('private proxy detail');})(),{workerCode:'ISOLATION_UNAVAILABLE'});
  assert.equal(required({profiles:[{engine:'ollama'}]}),false);
  assert.equal(required({profiles:[{engine:'runpod'}]}),false);
  assert.equal(required({profiles:[],model_library:{}}),true);
  for(const engine of ['extension','container','audio','voice','sandbox'])assert.equal(required({profiles:[{engine}]}),true);
  for(const [engine,b] of [['runpod',{media_image:'test'}],['comfy',{isolated:true}],['compatible',{workflow:'gguf-chat-v1'}]])
    assert.ok(required({profiles:[{id:'a',engine}],bindings:{a:b}}));
});
test('the guest exercise rejects absent and changed memory, swap, process and CPU quotas',()=>{
  const example='134217728\n0\n48\n50000 100000\n';
  const read=stdout=>evidence({exitCode:0,stdout:Buffer.from(stdout)});
  assert.equal(read(example).cpu,0.5);
  for(const value of [example.replace('134217728','max'),example.replace('0\n48','1\n48'),example.replace('48','4096'),
    example.replace('50000','25000'),example.replace('100000','max'),example+'1\n',''])
    assert.throws(()=>read(value),{workerCode:'ISOLATION_UNAVAILABLE'});
  assert.throws(()=>evidence({exitCode:1,stdout:Buffer.from(example)}));
});
test('a lost isolation guarantee between approval and execution cannot reach the engine',async t=>{
  let live=true,ran=false;
  const f=await fixture(t,spec,{inspectHost:async()=>({ready:live}),
    engines:{sandbox:{probe:async()=>true,run:async()=>{ran=true;return {state:'completed',text:'1'};}}}});
  const task=await f.start('console.log(1)');
  live=false;
  const {job}=await task.execute();
  assert.equal(job.state,'failed');
  assert.equal(ran,false);
});
if(process.env.STUDIO_DOCKER_TEST==='1')test('host inspection either proves limits inside the guest or explicitly rejects the daemon',async t=>{
  const report=await inspect();
  t.diagnostic(JSON.stringify(report));
  if(!report.ready)return assert.rejects(guard(spec)(),{workerCode:'ISOLATION_UNAVAILABLE'});
  assert.equal((await exercise()).network,'loopback');
  // Reach the same in-guest limits through Work approval, the signed broker
  // and the production host checker. No feature overrides on this path.
  const config=require('../scripts/studio-worker/cpu.cjs').assemble({
    worker:'sandbox',server,sandbox:['python']
  },[],true);
  const f=await fixture(t,config,{inspectHost:inspect});
  const request=await f.start([
    'import os',
    'assert os.getuid() == 65534',
    'assert os.listdir("/sys/class/net") == ["lo"]',
    'assert os.statvfs("/").f_flag & os.ST_RDONLY',
    'assert not os.path.exists("/var/run/docker.sock")',
    'assert "STUDIO_COMPUTE_SECRET" not in os.environ',
    'assert open("/sys/fs/cgroup/memory.max").read().strip() == "268435456"',
    'assert open("/sys/fs/cgroup/memory.swap.max").read().strip() == "0"',
    'assert open("/sys/fs/cgroup/pids.max").read().strip() == "48"',
    'quota, period = map(int, open("/sys/fs/cgroup/cpu.max").read().split())',
    'assert 2 * quota == period',
    'print(6 * 7)'
  ].join('\n'),{id:'python'});
  const {job,run,output}=await request.execute();
  assert.equal(job.state,'completed');
  assert.equal(run.status,'completed');
  assert.equal(run.spent_usd,0);
  assert.equal(run.model_calls,0);
  assert.equal(output.trim(),'42');
  t.diagnostic(JSON.stringify({status:job.state,answer:output.trim(),metrics:job.metrics}));
});

test('large model slots require verified daemon capacity with room for simultaneous snapshots',async()=>{
  const run=(config,memory)=>guard(config,async()=>evaluate({...supported,MemTotal:memory*1024**2}))();
  for(const engine of ['compatible','comfy']){
    const config={profiles:[{id:'big',engine}],bindings:{big:{isolated:true,workflow:'gguf-chat-v1',memory_mb:16384}},parallel:2};
    for(const memory of [undefined,8192,32768,33791])await assert.rejects(run(config,memory),{workerCode:'HOST_CAPACITY'});
    await run(config,33792);
  }
  const shared={profiles:[],model_library:{memory_mb:49152}};
  await assert.rejects(run(shared,49152),{workerCode:'HOST_CAPACITY'});
  await run(shared,50176);
  await assert.rejects(require('../scripts/studio-worker/containers.cjs').execute({
    image:'sha256:'+'0'.repeat(64),input:'test',memory:16384,lockedModel:true}),/Invalid worker limits/);
});
