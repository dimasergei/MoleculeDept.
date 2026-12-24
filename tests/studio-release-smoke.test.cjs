'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {buildStudioAssets}=require('../scripts/build-studio-assets.cjs');
const {local,verify,checkOrigin}=require('../scripts/studio-release-smoke.cjs');
const origin='https://www.moleculedept.com';

test('release smoke exercises compiled Studio assets and the anonymous gates on the actual server route',async t=>{
  const out=await fs.mkdtemp(path.join(os.tmpdir(),'studio-release-'));
  t.after(()=>fs.rm(out,{recursive:true,force:true}));
  const manifest=await buildStudioAssets({root:path.resolve(__dirname,'..'),out});
  const result=await local(out,manifest);
  assert.equal(result.check,'release');
  for(const [ext,item] of Object.entries(result.assets))assert.equal(item.sha256,manifest.assets[ext].sha256);
  for(const action of ['status','compute_overview','compute_models','compute_usage','model_discovery','gpu_quote','hosted_quote',
    'workflow_catalog','knowledge_library','research_list','compute_worker'])
    assert.equal(result.signed_out[action].status,401);
  assert.equal(result.signed_out.compute_worker.code,'WORKER_AUTH_REQUIRED');
  const stale=structuredClone(manifest);stale.assets.js.sha256='0'.repeat(64);
  await assert.rejects(local(out,stale),{smoke:'WRONG_RELEASE'});
  await fs.appendFile(path.join(out,manifest.assets.css.file),'unexpected');
  await assert.rejects(local(out,manifest),{smoke:'BAD_ASSET_HASH'});
});
test('baseline uses fixed anonymous requests, rejects redirects and never echoes a response or token',async()=>{
  for(const value of ['http://getpurelabs.com','https://www.moleculedept.com/other','https://www.moleculedept.com@invalid.test',
    'https://user:password@getpurelabs.com','https://pure-example.vercel.app?key=hidden','file:///tmp','http://127.0.0.1:99999'])
    assert.throws(()=>checkOrigin(value),{smoke:'INVALID_SMOKE_ORIGIN'});
  assert.equal(checkOrigin('https://pure-preview-id.vercel.app'),'https://pure-preview-id.vercel.app');
  const fetchImpl=async(url,init)=>{
    assert.equal(url,origin+'/admin-studio.html');
    assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.method,'GET');
    assert.deepEqual(Object.keys(init.headers),['cache-control']);
    return new Response('Do not repeat me',{status:302,headers:{location:'https://example.org/foo'}});
  };
  await assert.rejects(verify({origin,baseline:true,fetchImpl}),{smoke:'STUDIO_HTML_UNAVAILABLE'});
  await assert.rejects(verify({origin,baseline:true,fetchImpl:async()=>{throw Error('Sensitive response');}}),{message:'REQUEST_FAILED'});
  await assert.rejects(verify({origin,fetchImpl:assert.fail}),{smoke:'MANIFEST_REQUIRED'});
  await assert.rejects(verify({origin,baseline:true,expected:{},fetchImpl:assert.fail}),{smoke:'MANIFEST_REQUIRED'});
});
