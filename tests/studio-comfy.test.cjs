'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {run} = require('../scripts/studio-comfy.cjs');

test('ComfyUI preflight, one approved submission and verified artifact against a fixture',async()=>{
  const id = require('node:crypto').randomUUID();
  const checkpoint = 'approved.safetensors';
  let submissions = 0;
  let image = await require('sharp')({create:{width:1024,height:1024,channels:3,background:'blue'}}).png().toBuffer();
  const mock = async (url,init)=>{
    assert.equal(new URL(url).origin,'http://127.0.0.1:8188');
    assert.equal(init.redirect,'error');
    if (url.includes('/object_info/')) return Response.json({[url.split('/').pop()]:{input:{required:{ckpt_name:[[checkpoint,'unsafe.pkl']]}}}});
    if (url.endsWith('/prompt')) {
      submissions++;
      assert.equal(JSON.parse(init.body).prompt['1'].inputs.ckpt_name,checkpoint);
      return Response.json({prompt_id:id});
    }
    if (url.endsWith('/history/'+id)) return Response.json({[id]:{status:{completed:true,status_str:'success'},
      outputs:{7:{images:[{filename:'Studio_001_.png',type:'output',subfolder:''}]}}}});
    return new Response(image);
  };
  assert.deepEqual((await run({},mock)).installed,[checkpoint]);
  await assert.rejects(run({approved:true,checkpoint:'unsafe.pkl',prompt:'blue'},mock));
  assert.equal(submissions,0);
  const args={approved:true,checkpoint,prompt:'blue'};
  assert.deepEqual((await run(args,mock)).data,image);
  assert.equal(submissions,1);
  image=Buffer.from('bad image');
  await assert.rejects(run(args,mock),/Check local/);
  assert.equal(submissions,2);
});
