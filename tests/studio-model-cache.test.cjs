'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {install} = require('../scripts/studio-model-cache.cjs');

test('model storage checks pinned origin, byte ceiling, digest, atomic publication and cache integrity',async t=>{
  const directory = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(),'studio-test-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const spec={directory,repository:'org/model',revision:'a'.repeat(40),file:'test.gguf',size:4,
    sha256:require('node:crypto').createHash('sha256').update('test').digest('hex')};
  await assert.rejects(install(spec,async()=>Response.redirect('https://example.org')),/origin/);
  await assert.rejects(install(spec,async()=>new Response('testing')),/size/);
  await assert.rejects(install(spec,async()=>new Response('fail')),/checksum/);
  assert.deepEqual(await fs.readdir(directory),[]);
  const result = await install(spec,async()=>new Response('test'));
  assert.equal(result.cached,false);
  assert.equal((await install(spec,assert.fail)).cached,true);
  await fs.writeFile(directory+'/'+result.filename,'fail');
  await assert.rejects(install(spec,assert.fail),/checksum/);
});
