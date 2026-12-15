'use strict';
// Licensed, already-present CPU files only. RunPod control, account, stock,
// prices, network storage and usage are simulated. The signed Work path,
// gateway process, receipt, mounted model and inference are real.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const {prepare}=require('../scripts/studio-worker/gateway/deployment.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {open}=require('../scripts/studio-worker/gateway/smoke.cjs');
const {recordBytes}=require('../lib/studio-compute/weights');
const {defaults}=require('../lib/studio-compute/policy');
const {fixture}=require('./helpers/studio-worker.cjs');
const {simulation}=require('./helpers/studio-runpod.cjs');

async function throughWork(t,{image,source,spec,files}) {
  const {gateway,manifest:pin,set}=prepare(spec,files);
  const {profile:base,binding}=manifest(gateway);
  const llm=!!binding.gguf;
  const deployment={profile:{...base,id:'podtext',worker:'studio',location:'cloud',engine:'runpod',max_usd:0.25},
    binding:{workflow:gateway.workflow,manifest_sha256:pin,volume_set:set.id,...(llm?{files:gateway.recipe.files}:{}),
      workload:{architectures:['Ampere'],minimumMiB:8192,weightBytes:set.bytes,context:base.metadata.context_length}}};
  const queue=spec.mode==='serverless';
  let host,ready,submitted=0,stopped=false;
  const handle=(call,{pod,packet})=>{
    if(queue&&call.path==='myendpoint/status/myjob'){
      assert.equal(++submitted,1);
      return require('./helpers/studio-queue.cjs').queue(image,source,receipt,set,packet).then(output=>{
        stopped=true;
        return Response.json({id:'myjob',status:'COMPLETED',output});
      });
    }
    if(call.host!=='pod123-8188.proxy.runpod.net')return;
    return (async()=>{
      const operation=new URL(call.url).pathname.split('/').pop();
      assert.ok(['ready','run','result'].includes(operation));
      if(!host){
        assert.equal(operation,'ready');
        assert.equal(pod.env.STUDIO_MANIFEST_SHA256,pin);
        assert.deepEqual(pod.mounts.network,[{volumeId:s.binding.volume,path:'/runpod-volume'}]);
        ready??=open(image,source,gateway,receipt,pod.env);
        host=await ready;
      }
      if(operation==='run'){
        assert.equal(call.body.manifest_sha256,pin);
        assert.equal(call.body.volume_set,set.id);
        assert.equal(++submitted,1);
      }
      const reply=await host.probe(operation,call.body);
      return Response.json(reply.value||{},{status:reply.status});
    })();
  };
  const s=await simulation(t,spec.mode,{deployment,handle});
  const receipt=path.join(s.directory,'volume-version');
  await fs.writeFile(receipt,recordBytes(set));
  t.after(async()=>{if(host)await host.close();});
  const fetchImpl=async(url,init)=>{
    const result=await s.fetchImpl(url,init);
    if(url.endsWith('/pods/pod123/action')){
      if(host)await host.close();
      host=null;stopped=true;
    }
    return result;
  };
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:fetchImpl,
    runpodOptions:{now:Date.now,pause:(ms,v,options)=>pause(Math.min(800,ms),v,options)}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const prompt=llm?'What is six multiplied by seven? Respond with only the number.':'A blue porcelain tea cup in a white kitchen.';
  const review=await f.start(prompt,{spend:0.25});
  const submissions=()=>s.calls.filter(c=>c.path===(queue?'myendpoint/run':'pods')&&c.method==='POST');
  assert.equal(submissions().length,0);
  assert.equal(review.pending.route.quote.volume_set,set.id);
  assert.equal(review.pending.route.sha256,set.files[0].sha256);
  const start=Date.now();
  const {run,job,output}=await review.execute();
  assert.equal(job.state,'completed',JSON.stringify(job));
  assert.equal(run.status,'completed');
  assert.equal(submissions().length,1);
  assert.equal(submitted,1);
  assert.ok(stopped);
  assert.ok(!s.pod);
  assert.equal(job.basis,'estimate');
  assert.equal((await f.store.resourceSettings()).totals.provider_usd,0);
  if(llm)assert.match(output.trim(),/^42[.!]?$/);
  else{
    const files=[...f.storage.objects.values()];
    assert.equal(files.length,1);
    assert.equal(files[0].toString('hex',0,8),'89504e470d0a1a0a');
    assert.equal(files[0].readUInt32BE(16),384);
    assert.equal(files[0].readUInt32BE(20),256);
  }
  t.diagnostic(JSON.stringify({provider:'simulation',mode:spec.mode,device:'cpu',workflow:gateway.workflow,runtime_ms:Date.now()-start,
    ...(llm?{answer:output.trim()}:{bytes:[...f.storage.objects.values()][0].length})}));
}
test('mock RunPod control with a real mounted CPU GGUF gateway completes a signed Studio Work request',
  {skip:!process.env.STUDIO_GGUF_IMAGE},async t=>{
    const spec=structuredClone(require('../scripts/studio-worker/gateway/example.gguf.json'));
    spec.license_reviewed=spec.recipe.files[0].license_reviewed=true;
    await throughWork(t,{image:process.env.STUDIO_GGUF_IMAGE,source:process.env.STUDIO_GGUF_SAMPLE,spec});
  });
if(process.env.STUDIO_QUEUE_GATEWAY_IMAGE)
  test('mock Serverless with the real CPU SDK handler rejects drift, clears scratch and returns a signed Work answer',async t=>{
    const spec=structuredClone(require('../scripts/studio-worker/gateway/example.gguf.json'));
    spec.license_reviewed=spec.recipe.files[0].license_reviewed=true;
    spec.mode='serverless';
    await throughWork(t,{image:process.env.STUDIO_QUEUE_GATEWAY_IMAGE,source:process.env.STUDIO_GGUF_SAMPLE,spec});
  });
if(process.env.STUDIO_COMFY_GATEWAY_IMAGE)
  test('mock RunPod control with a real CPU ComfyUI gateway verifies and uploads a private PNG',async t=>{
    const spec=structuredClone(require('../scripts/studio-worker/gateway/example.cpu.json'));
    const files=structuredClone(require('../scripts/studio-worker/gateway/example.sd-files.json'));
    spec.license_reviewed=spec.recipe.assets.checkpoint.license_reviewed=files[0].license_reviewed=true;
    await throughWork(t,{image:process.env.STUDIO_COMFY_GATEWAY_IMAGE,source:process.env.STUDIO_COMFY_SAMPLE,spec,files});
  });
