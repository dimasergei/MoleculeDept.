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
  const archive=path.join(f.model_directory,'.studio-package-'+v.digest);
  const original=await fs.readFile(archive);
  const changed=Buffer.from(original);
  changed[changed.length-1]^=1;
  await fs.writeFile(archive,changed);
  await f.worker.poll({claim:false});
  const damaged=(await overview(f)).capabilities.versions[0];
  assert.equal(damaged.installed,false);
  assert.equal(damaged.operational,false);
  await assert.rejects(require('../lib/studio-compute/work').plan('compute_run',{
    task:'custom',profile:'apply',capability_id:id,text:'example'
  },{...f,run:{mode:'work',routing:{model_id:'studio-compute/profile/apply/'+id}}}),{code:'INVALID_CAPABILITY'});
  await fs.writeFile(archive,original);
  await f.worker.poll({claim:false});
  const {readiness}=require('../lib/studio-compute/work');
  assert.deepEqual((await readiness(f)).tasks,['custom']);
  const use=await f.start('Use adapter '+v.plan.key+': another example',{auto:'local'});
  assert.equal(use.pending.route.profile,'apply');
  assert.equal(use.pending.route.extension.id,id);
  assert.equal(use.pending.route.extension.version,approved.version);
  assert.equal(use.pending.route.extension.digest,v.digest);
  assert.equal(use.pending.args.text,'another example');
  assert.equal(await f.worker.poll(),null);
  const result=await use.execute();
  assert.equal(result.job.state,'completed');
  assert.equal(result.output,'ANOTHER EXAMPLE');
  assert.equal(result.run.model_calls,0);
  if(!live){
    const explicit=await f.start('plain text',{id:'apply/'+id});
    assert.equal((await explicit.execute()).output,'PLAIN TEXT');
  }
  const ready=await f.start('Use adapter '+v.plan.key+': do not run',{auto:'auto'});
  assert.equal((await ready.confirm()).code,200);
  await ready.slice();
  await change(approved.version,false);
  await f.worker.poll();
  const current=await overview(f);
  assert.equal(current.jobs.find(j=>j.run_id===ready.run.id).state,'cancelled');
  assert.equal(current.capabilities.versions[0].operational,false);
  assert.equal((await readiness(f)).state,'needs_connection');
  assert.deepEqual(current.capabilities.events.map(e=>e.state),['disabled','enabled','verified','testing','candidate']);
  if(!live)assert.equal(f.calls(),3);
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

test('Work can discover, inspect and draft without any worker, file, account, or write permission',async()=>{
  const tools=require('../lib/studio-tools');
  const actor={method:'session',owner_hash:'a'.repeat(64),role:'ADMIN',actor_role:'ADMIN'};
  const run={mode:'work',routing:{model_id:'authorized'}};
  const ctx={actor,run,env:{},approved:true};
  const get=async run=>(await tools.list({...ctx,run})).filter(x=>x.name.startsWith('capability_'));
  const definitions=await get(run);
  assert.deepEqual(definitions.map(x=>x.name),['capability_search','capability_inspect','capability_draft']);
  assert(definitions.every(x=>x.requires_approval&&x.read_only&&x.cost_kind==='free'));
  assert(!(await tools.list(ctx)).some(x=>x.name.startsWith('compute_')));
  for(const selected of [{mode:'chat'},{...run,routing:{model_id:'free/a'}},{...run,routing:{model_id:'studio-compute/local'}}])
    assert.deepEqual(await get(selected),[]);
  const requests=[];
  const fake=registry(await wheel());
  const fetchImpl=async(url,init)=>{
    requests.push([url,init.body||'']);
    assert.equal(init.credentials,'omit');
    assert(!new Headers(init.headers).has('cookie'));
    if(url==='https://pypi.org/pypi/formatter/json')return Response.json({info:{version:sample.version}});
    return fake(url,init);
  };
  const {source,id,version}=sample;
  const execute=(tool_id,args,extra)=>tools.execute({...ctx,tool_id,args,fetchImpl,...extra});
  const query={query:id,source},ref={source,id,version};
  for(const [name,args] of [['capability_search',query],['capability_inspect',ref],['capability_draft',sample]]){
    await assert.rejects(execute(name,args,{approved:false}),{code:'APPROVAL_REQUIRED'});
    await assert.rejects(execute(name,{...args,url:'https://other.test/'}),{code:'APPROVAL_REQUIRED'});
    await assert.rejects(execute(name,args,{run:{mode:'work',routing:{model_id:'free/a'}}}),{code:'APPROVAL_REQUIRED'});
    await assert.rejects(execute(name,args,{actor:{method:'anonymous'}}));
  }
  for(const q of ['sk-proj-'+('a'.repeat(17)),'AKIA'+'Z'.repeat(16),'password abcdefghij','joe@example.test'])
    await assert.rejects(execute('capability_search',{...query,query:q}));
  await assert.rejects(execute('capability_inspect',{...ref,revision:'f'.repeat(40)}));
  await assert.rejects(execute('capability_draft',{...sample,expected:'do not store this'}));
  assert.deepEqual(requests,[]);
  const found=await execute('capability_search',query);
  assert.equal(found.content.results[0].items[0].id,id);
  const checked=await execute('capability_inspect',ref);
  assert.equal(checked.content.proposal.configured_workers,0);
  assert.equal(checked.content.proposal.download_max_bytes,(await wheel()).length);
  assert.equal(checked.content.state,'candidate');
  const draft=await execute('capability_draft',sample);
  assert.equal(draft.content.state,'draft');
  assert.equal(draft.content.configured_workers,0);
  assert.equal(draft.content.digest,(await generate(sample,{fetchImpl:fake})).digest);
  assert.equal(draft.content.plan.example.expected,sample.expected);
  for(const result of [found,checked,draft]){
    assert.equal(result.side_effect,false);
    assert.equal(result.content.untrusted,true);
    assert.equal(result.cost_usd,0);
  }
  assert.equal(requests.length,5);
  assert(!requests.some(([url,body])=>url===archiveUrl||body.includes('TEST')||url.includes('upper')));
});

test('Work inspects an immutable public model card and never marks a matching install or runtime ready',async()=>{
  const tools=require('../lib/studio-tools');
  const args={source:'huggingface',id:'org/demo',revision:'f'.repeat(40)};
  const requests=[];
  const data={id:args.id,sha:args.revision,private:false,gated:false,tags:['license:mit'],
    siblings:[{rfilename:'model.gguf',size:1024,lfs:{size:1024,sha256:'3'.repeat(64)}}]};
  const fetchImpl=async(url,init)=>{
    requests.push(url);
    assert.equal(init.credentials,'omit');
    return url.endsWith('/README.md')?new Response('Unverified model information'):Response.json(data);
  };
  const ctx={actor:{method:'session',owner_hash:'a'.repeat(64),role:'ADMIN',actor_role:'ADMIN'},run:{mode:'work',routing:{}},
    env:{},tool_id:'capability_inspect',args,approved:true,fetchImpl};
  for(const bad of [{revision:'latest'},{revision:['a'.repeat(40)]},{id:'evil/../other'},{version:'1.0'}])
    await assert.rejects(tools.execute({...ctx,args:{...args,...bad}}));
  assert.equal(requests.length,0);
  const {content}=await tools.execute(ctx);
  assert.equal(content.state,'review_required');
  assert.equal(content.untrusted,true);
  assert.equal(content.proposal.provider_cost_usd,null);
  assert.equal(content.proposal.hardware_verified,false);
  assert.deepEqual(content.proposal.configured_install_profiles,[]);
  const {recommend}=require('../lib/studio-capabilities/planner');
  const matches=[{id:'verify',task:'model-install',weights:{files:content.weights}},
    {id:'changed',task:'model-install',weights:{files:[{...content.weights[0],size:5}]}},
    {id:'remove',task:'model-remove',weights:{files:content.weights}}];
  assert.deepEqual(recommend(content,matches).configured_install_profiles,['verify']);
  assert.deepEqual(requests,[
    'https://huggingface.co/api/models/org/demo/revision/'+args.revision+'?blobs=true',
    'https://huggingface.co/org/demo/raw/'+args.revision+'/README.md'
  ]);
});

test('an adapter inventory is bound to exact wheel or npm bytes, never a filename, oversized entry or link',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'studio-proof-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const {proof}=require('../lib/studio-capabilities/cache');
  const {inspect,read}=require('../scripts/studio-worker/package-cache.cjs');
  const {createHash}=require('node:crypto');
  for(const [algorithm,bytes] of [['sha256',await wheel()],['sha512',require('node:zlib').gzipSync('sample')]]){
    const digest=hash('approved-'+algorithm),file=path.join(directory,'.studio-package-'+digest);
    const checksum=createHash(algorithm).update(bytes).digest('hex');
    await fs.writeFile(file,bytes);
    const token=await inspect(file,digest);
    assert.equal(token,proof(digest,algorithm,checksum));
    assert.notEqual(token,digest);
    assert.notEqual(token,await inspect(file,hash('replacement')));
    assert.equal(proof(digest,'unknown',checksum),null);
    await assert.rejects(read(file,1),{workerCode:'PACKAGE_CHANGED'});
    await fs.symlink(file,file+'.sym');
    assert.equal(await inspect(file+'.sym',digest),null);
    await fs.link(file,file+'.hard');
    assert.equal(await inspect(file,digest),null);
  }
  const file=path.join(directory,'.studio-package-'+hash('oversize'));
  await fs.writeFile(file,Buffer.alloc(1048577));
  assert.equal(await inspect(file,hash('oversize')),null);
});
