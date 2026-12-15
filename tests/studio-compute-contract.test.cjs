'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {samples,validate}=require('../scripts/studio-runpod-contract.cjs');

test('RunPod contract review exercises all request encoders offline and keeps credentials out of test evidence',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('Unexpected network request'));
  const rows=await samples();
  assert.ok(rows.every(row=>Object.keys(row).sort().join(',')==='body,method,url'&&
    new URL(row.url).origin==='https://api.runpod.io'));
  const pod=rows.find(r=>r.method==='POST'&&r.url.endsWith('/pods')).body;
  assert.equal(pod.env.STUDIO_EPHEMERAL_TOKEN,'test-only');
  assert.equal(pod.queue,undefined);
  const queue=rows.find(r=>r.method==='POST'&&r.url.endsWith('/serverless')).body;
  assert.deepEqual(queue.env,{});
  assert.equal(queue.workers.min,0);
  assert.equal(queue.gpu.minCudaVersion,'12.8');
  assert.ok(rows.some(r=>r.url.endsWith('/workers')));
  const spec=process.env.STUDIO_RUNPOD_OPENAPI;
  if(!spec)return;
  const result=validate(spec,rows);
  assert.equal(result.control_operations,16);
  assert.equal(result.request_samples,rows.length);
  assert.throws(()=>validate(__filename,rows));
  for(const mutate of [
    list=>{list[0].url='https://other.invalid/v2/account';},
    list=>{list[0].url+='?unknown=true';},
    list=>{list.find(r=>r.body?.gpu).body.gpu.count=0;},
    list=>{list.find(r=>r.body?.action).body.action='invalid';},
    list=>{list.find(r=>r.body?.workers).body.workers.initTimeout=1;},
    list=>{list.splice(0);}
  ]){
    const next=structuredClone(rows);
    mutate(next);
    assert.throws(()=>validate(spec,next));
  }
});
