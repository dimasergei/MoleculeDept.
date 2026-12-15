'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {run}=require('../scripts/studio-comfy.cjs');

test('operator discovery is read-only and never authorizes a checkpoint by name',async()=>{
  let requests=0;
  const checkpoint='approved.safetensors';
  const mock=async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:8188/object_info/CheckpointLoaderSimple');
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(init.cache,'no-store');
    requests++;
    const names=[checkpoint,'unsafe.pkl','../outside.safetensors',null];
    return Response.json({CheckpointLoaderSimple:{input:{required:{ckpt_name:[names]}}}});
  };
  for(const approved of [undefined,false,1,'yes']){
    assert.deepEqual(await run({approved},mock),{installed:[checkpoint],template:'sdxl-v1',verified:false});
  }
  for(const name of [checkpoint,'unsafe.pkl','../outside.safetensors']){
    await assert.rejects(run({approved:true,checkpoint:name,prompt:'blue'},mock));
  }
  assert.equal(requests,4);
});
