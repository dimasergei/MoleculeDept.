'use strict';

// Exercise the real request encoders against the in-process provider fixture.
// No provider setting, application key or outbound connection is needed.
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {spawnSync}=require('node:child_process');
const {simulation,billReply}=require('../tests/helpers/studio-runpod.cjs');
const {provider}=require('../lib/studio-compute/runpod-api');

async function samples(){
  const cleanup=[],t={after:fn=>cleanup.push(fn)};
  try {
    const pod=await simulation(t,'pod',{deployment:{binding:{min_cuda:'12.9'}},handle(call){
      if(call.path.startsWith('billing/')&&call.path!=='billing/balance')return Response.json(billReply(call.url,[]));
    }});
    const queue=await simulation(t,'serverless',{deployment:{binding:{min_cuda:'12.8'}}});
    for(const s of [pod,queue])assert.equal((await s.engine.run(await s.context())).state,'completed');
    const client=provider({key:pod.key,fetchImpl:pod.fetchImpl});
    await client.find('studio-test');
    for(const [resource,resourceId] of [['pods','pod123'],['serverless','myendpoint'],['network-volumes','my-volume']]){
      await client.billing(resource,undefined,{resourceId,from:0,to:3600000});
    }
    await provider({key:queue.key,fetchImpl:queue.fetchImpl}).cancel('myendpoint','myjob');
    const setup=await require('../tests/helpers/studio-runpod-queue.cjs').queue(t);
    const review=await setup.run('review-create');
    const receipt=await setup.run('create-approved',review.approval);
    assert.equal(receipt.workers,0);
    assert.deepEqual(await setup.run('recover'),receipt);
    const records=[...pod.calls,...queue.calls,...setup.s.calls];
    const control=records.filter(r=>r.host==='api.runpod.io').map(({method,url,body})=>{
      // Do not export even a mock one-job token.
      if(body?.env?.STUDIO_EPHEMERAL_TOKEN)body.env.STUDIO_EPHEMERAL_TOKEN='test-only';
      return {method,url,body};
    });
    const jobs=records.filter(r=>r.host==='api.runpod.ai');
    assert.deepEqual(jobs.map(r=>r.method+' '+r.path),
      ['POST myendpoint/run','GET myendpoint/status/myjob','POST myendpoint/cancel/myjob']);
    const {input,policy}=jobs[0].body;
    assert.ok(input.id&&policy.lowPriority===false&&Number.isInteger(policy.ttl)&&Number.isInteger(policy.executionTimeout));
    assert.ok(policy.ttl>=10000&&policy.ttl<=7*86400000&&policy.executionTimeout>=5000&&policy.executionTimeout<policy.ttl);
    return control;
  } finally {
    for(const close of cleanup)await close();
  }
}

function validate(spec,requests){
  const result=spawnSync('python3',['-IB',join(__dirname,'studio-runpod-contract.py'),spec],
    {input:JSON.stringify(requests),encoding:'utf8',timeout:30000,maxBuffer:8192,env:{PATH:process.env.PATH}});
  if(result.status!==0)throw Error(result.stderr?.trim()||'Use Python 3 with jsonschema 4 and the reviewed OpenAPI file.');
  return JSON.parse(result.stdout);
}
if(require.main===module)(async()=>{
  if(process.argv.length!==3)throw Error('Expected a local copy of the reviewed Runpod v2 OpenAPI specification.');
  // Fail closed if a future fixture loses the injected HTTP transport.
  globalThis.fetch=async()=>{throw Error('Network disabled.');};
  const report=validate(process.argv[2],await samples());
  console.log(JSON.stringify({...report,queue_request_checks:3,provider_calls:0}));
})().catch(e=>{
  // No raw provider fixtures, URLs or request bodies in logs.
  console.error('RunPod request contract check failed. Check the pinned OpenAPI file, Python jsonschema version and simulated requests.');
  process.exitCode=1;
});
module.exports={samples,validate};
