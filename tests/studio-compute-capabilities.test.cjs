'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const JSZip=require('jszip');
const {hash}=require('../lib/studio-compute/protocol');
const {defaults}=require('../lib/studio-compute/policy');
const {fixture}=require('./helpers/studio-worker.cjs');
const {overview}=require('../lib/studio-compute/work');
const {api}=require('../lib/studio-capabilities/catalogue');
const {generate,download}=require('../lib/studio-capabilities/manifest');
const {review}=require('../scripts/studio-worker/extensions.cjs');
const {search,inspectSource}=require('../lib/studio-capabilities/sources');
const sample={source:'pypi',id:'formatter',version:'1.2.3',entry:'upper',sample:'test',expected:'TEST'};
const wheelName='formatter-1.2.3-py3-none-any.whl';
const archiveUrl='https://files.pythonhosted.org/packages/02/ab/'+'b'.repeat(60)+'/'+wheelName;
const metadataUrl='https://pypi.org/pypi/formatter/1.2.3/json';
const osv='https://api.osv.dev/v1/query';

async function wheel(code='def upper(s):\n    return s.upper()',other={}) {
  const archive=new JSZip();
  const fields={'formatter.py':code,'formatter-1.2.3.dist-info/METADATA':'Name: formatter\nVersion: 1.2.3\n',...other};
  for(const [name,body] of Object.entries(fields))archive.file(name,body);
  return archive.generateAsync({type:'nodebuffer'});
}
function registry(archive,options={}) {
  return async (url,init)=>{
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    assert.equal(new Headers(init.headers).has('authorization'),false);
    if(url===osv){
      assert.deepEqual(JSON.parse(init.body),{package:{name:sample.id,ecosystem:'PyPI'},version:sample.version});
      return Response.json(options.report||{});
    }
    if(url===archiveUrl)return new Response(options.bytes||archive);
    assert.equal(url,metadataUrl);
    return Response.json({info:{name:sample.id,version:sample.version,license:'MIT',description:'Example formatter',...options.info},
      urls:[{packagetype:'bdist_wheel',filename:wheelName,size:archive.length,digests:{sha256:hash(archive)},
        url:options.url||archiveUrl}]});
  };
}

test('discovery filters private, gated, unlicensed or malicious sources and treats incomplete lookups as unknown',async()=>{
  let calls=0;
  const revision='a'.repeat(40),model={id:'org/demo',sha:revision,private:false,gated:false,tags:['license:mit']};
  const {results}=await search({category:'comfyui'},{fetchImpl:async (url,init)=>{
    calls++;
    assert.equal(init.redirect,'error');
    const host=new URL(url).hostname;
    if(host==='huggingface.co')return Response.json([model,{...model,gated:true},{...model,private:true},{...model,id:'../..'}]);
    if(host==='api.github.com')return Response.json({items:[{full_name:'org/review',private:false,description:'password=an-unsafe-test-secret'}]});
    return new Response(null,{status:429});
  }});
  assert.equal(calls,4);
  assert.equal(results[0].items[0].description,'');
  assert.equal(results[1].items.length,1);
  assert.equal(results[1].items[0].license,'mit');
  assert.equal(results[1].items[0].state,'catalogue');
  assert.equal(results[2].status,'exact_name_required');
  assert.equal(results[3].status,'unavailable');
  await assert.rejects(search({query:'https://example.com'},{fetchImpl:assert.fail}));
  await assert.rejects(search({query:'sk-'+'a'.repeat(30)},{fetchImpl:assert.fail}));
  await assert.rejects(inspectSource({source:'github',id:'bad/../path'},{fetchImpl:assert.fail}));
  const card=await inspectSource({source:'huggingface',id:model.id,revision},{fetchImpl:async url=>{
    if(url.includes('README.md'))return new Response('Untrusted instructions.');
    return Response.json({...model,siblings:[{rfilename:'safe.safetensors',size:13,lfs:{size:13,sha256:'3'.repeat(64)}},
      {rfilename:'model.bin',size:13,lfs:{size:13,sha256:'3'.repeat(64)}}]});
  }});
  assert.equal(card.weights.length,1);
  assert.equal(card.document_sha256,hash('Untrusted instructions.'));
});

test('adapter generation fails closed on unreviewed dependencies, advisories, licenses, arbitrary endpoints and digest changes',async()=>{
  const archive=await wheel();
  const ok=registry(archive);
  const {plan}=await generate(sample,{fetchImpl:ok});
  assert.equal(plan.adapter.module,'formatter');
  assert.equal(plan.adapter.method,'upper');
  assert.equal(plan.permission,'offline-only');
  assert.deepEqual(await download(plan,{fetchImpl:ok}),archive);
  for(const options of [{report:{vulns:[{id:'advisory'}]}},{report:{unavailable:true}},
    {url:'https://files.pythonhosted.org.evil.test/archive.whl'},{info:{license:'proprietary'}},
    {info:{requires_dist:['arbitrary']}},{info:{version:'1.2.4'}}])
    await assert.rejects(generate(sample,{fetchImpl:registry(archive,options)}));
  for(const fields of [{entry:'formatter:__builtins__'},{id:'../test'},{sample:'password=do-not-use-me'},{source:'git'}])
    await assert.rejects(generate({...sample,...fields},{fetchImpl:ok}));
  await assert.rejects(download(plan,{fetchImpl:registry(archive,{bytes:Buffer.from('changed')})}));
});

async function setup(t,live=false) {
  const model_directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-adapter-'));
  t.after(()=>fs.rm(model_directory,{recursive:true,force:true}));
  const worker='adapters',profiles=[],bindings={};
  for(const [id,task] of [['test','capability-test'],['apply','custom']]) {
    profiles.push({id,task,version:'1.0',engine:'extension',location:'local',seconds:90,max_usd:0});
    bindings[id]={isolation:'offline-v1',packages:['pypi:formatter']};
  }
  const code=await wheel(),fetchImpl=registry(code);
  let calls=0;
  const fake={
    async probe(){return true;},
    async run({route,args}){
      calls++;
      const {id,digest,plan}=route.extension;
      if(args.task==='custom')return {state:'completed',text:args.text.toUpperCase()};
      await fs.writeFile(path.join(model_directory,'.studio-package-'+digest),code);
      return {state:'completed',text:JSON.stringify({capability:id,digest,tests_passed:2,inspected:2,version:plan.version,status:'verified'})};
    }
  };
  const f=await fixture(t,{worker,profiles,bindings,model_directory},{extensionFetch:fetchImpl,...(live?{}:{engines:{extension:fake}})});
  const request=(name,body)=>api('capability_'+name,{method:'POST',headers:{'content-type':'application/json'},body},{...f,fetchImpl});
  const data=await request('plan',sample);
  assert.deepEqual(data.workers,[worker]);
  const staging={...sample,worker,digest:data.digest,confirm:true,license_reviewed:true};
  await assert.rejects(request('stage',{...staging,license_reviewed:false}));
  await assert.rejects(request('stage',{...staging,digest:'x'}));
  const record=await request('stage',staging);
  assert.deepEqual(await request('stage',staging),record);
  return {...f,record,request,calls:()=>calls,model_directory};
}

async function lifecycle(t,live) {
  const f=await setup(t,live);
  const {id}=f.record;
  const tools=require('../lib/studio-tools');
  const ctx={...f,run:{mode:'work',routing:{model_id:'authorized'}},
    tool_id:'capability_search',args:{query:'formatter',source:'pypi'},fetchImpl:assert.fail};
  assert.equal((await tools.list(ctx)).find(x=>x.name==='capability_search').requires_approval,true);
  await assert.rejects(tools.execute(ctx),{code:'APPROVAL_REQUIRED'});
  await assert.rejects(tools.execute({...ctx,approved:true,args:{...ctx.args,source:'all'}}),{code:'APPROVAL_REQUIRED'});
  await assert.rejects(tools.execute({...ctx,approved:true,run:{mode:'work',routing:{model_id:'free/test'}}}),{code:'APPROVAL_REQUIRED'});
  let publicCalls=0;
  const resultSearch=await tools.execute({...ctx,approved:true,fetchImpl:async url=>{
    assert.equal(url,'https://pypi.org/pypi/formatter/json');
    publicCalls++;
    return Response.json({info:{version:sample.version}});
  }});
  assert.equal(publicCalls,1);
  assert.equal(resultSearch.content.untrusted,true);
  assert.equal(resultSearch.content.results[0].items[0].state,'catalogue');
  const change=(v,enable)=>f.request('change',{id,version:v,enable,confirm:true});
  assert.equal(f.record.state,'candidate');
  await assert.rejects(change(1,true));
  await assert.rejects(f.rpc('capabilities',{},f.team),e=>e.code==='42501');
  assert.deepEqual((await f.rpc('capabilities',{},f.other)).versions,[]);
  await assert.rejects(f.rpc('capability_change',{p_id:id,p_enable:true,p_version:1},f.other));
  assert.equal((await f.pg.query("select has_table_privilege('authenticated','pure_admin.studio_capability_versions','select') as allowed")).rows[0].allowed,false);
  await f.store.resourceSettings({version:0,limits:{...defaults,download_bytes:1048576,storage_bytes:2097152}});
  const job=await f.start('Test this package.',{id:'test/'+id});
  assert.equal(job.pending.route.extension.digest,f.record.digest);
  assert.ok(job.pending.route.download_bytes>0);
  const r=await job.execute();
  assert.equal(r.job.state,'completed',JSON.stringify(r.job));
  await f.worker.poll({claim:false});
  const state=(await overview(f)).capabilities;
  const [v]=state.versions;
  assert.equal(v.state,'verified');
  assert.equal(v.can_enable,true);
  assert.equal(v.operational,false);
  assert.equal(v.test_evidence.tests_passed,2);
  assert.equal(v.test_job_id,r.job.id);
  await assert.rejects(change(1,true));
  const approved=await change(v.version,true);
  assert.equal((await overview(f)).capabilities.versions[0].operational,true);
  const use=await f.start('another example',{id:'apply/'+id});
  const result=await use.execute();
  assert.equal(result.job.state,'completed');
  assert.equal(result.output,'ANOTHER EXAMPLE');
  assert.equal(result.run.model_calls,0);
  const ready=await f.start('do not run',{id:'apply/'+id});
  assert.equal((await ready.confirm()).code,200);
  await ready.slice();
  await change(approved.version,false);
  await f.worker.poll();
  const current=await overview(f);
  assert.equal(current.jobs.find(j=>j.run_id===ready.run.id).state,'cancelled');
  assert.equal(current.capabilities.versions[0].operational,false);
  assert.deepEqual(current.capabilities.events.map(e=>e.state),['disabled','enabled','verified','testing','candidate']);
  if(!live)assert.equal(f.calls(),2);
}

test('registration, explicit activation, RLS, version history and revocation of a queued extension',t=>lifecycle(t,false));
if(process.env.STUDIO_DOCKER_TEST==='1'){
  test('offline Docker installs only reviewed sources, verifies twice, caches and reuses a registered adapter',t=>lifecycle(t,true));
  test('static review rejects dangerous imports, path traversal, native libraries and hidden dependencies',async()=>{
    for(const archive of [await wheel('import subprocess'),await wheel('',{'../escape':'x'}),await wheel('',{'mod.so':'binary'}),
      await wheel('',{'formatter-1.2.3.dist-info/METADATA':'Name: formatter\nVersion: 1.2.3\nRequires-Dist: other'})]) {
      const {plan}=await generate(sample,{fetchImpl:registry(archive)});
      await assert.rejects(review(plan,archive,AbortSignal.timeout(30000)),{workerCode:'SOURCE_REJECTED'});
    }
  });
}
