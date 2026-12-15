'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {Readable}=require('node:stream');
const path=require('node:path');
const {recordKey,recordBytes}=require('../scripts/studio-worker/storage/volume.cjs');
const {signed,listing,transfer,chunk}=require('../scripts/studio-worker/storage/s3.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {bundle}=require('../lib/studio-compute/weights');
const {first,second,main,common,fixture,guarded}=require('./helpers/studio-volume.cjs');
const empty=()=>({KeyCount:0,IsTruncated:false});

test('publish only after exact review, re-read stored bytes, reuse versions and preserve shared objects',async t=>{
  const f=await fixture(t);
  const plan=await f.doIt('review-publish');
  assert.deepEqual(plan.publish,[main,common]);
  assert.equal(f.data.size,0);
  const result=await f.doIt('publish-approved',plan.approval);
  assert.equal(result.stored,true);
  assert.equal(result.uploaded_bytes,plan.upload_bytes);
  assert.equal(result.downloaded_bytes,plan.download_bytes);
  assert.equal(plan.projected_bytes,result.storage_bytes);
  assert.equal(f.events.filter(x=>x[0]==='PutObject').at(-1)[1],recordKey(first.id));
  assert.deepEqual(f.data.get(recordKey(first.id)),recordBytes(first));
  assert.equal((await f.approve('publish')).uploaded_bytes,0);
  assert.equal((await f.doIt('check')).stored,true);
  f.config.set=second.id;
  assert.equal((await f.approve('publish')).uploaded_bytes,second.files[0].size+recordBytes(second).length);
  assert.equal(f.data.size,5);
  f.config.set=first.id;
  await assert.rejects(f.doIt('review-retire'),{workerCode:'RETIREMENT_UNAPPROVED'});
  f.config.detached_for_retirement=true;
  const remove=await f.doIt('review-retire');
  assert.deepEqual(remove.remove,[main]);assert.deepEqual(remove.preserved,[common]);
  const retired=await f.doIt('retire-approved',remove.approval);
  assert.equal(retired.stored,false);assert.equal(retired.storage_bytes,remove.projected_bytes);
  assert.ok(!f.data.has(main)&&f.data.has(common));
  f.config.set=second.id;assert.equal((await f.doIt('check')).stored,true);
  for(const item of [plan,retired,remove,result])for(const value of Object.values(f.env))
    assert.ok(!JSON.stringify(item).includes(value));
});

test('reject changed scope, mixed libraries, stale credentials, tampering, budget overflow and expired consent',async t=>{
  const f=await fixture(t);
  const plan=await f.doIt('review-publish');
  const apply=()=>f.doIt('publish-approved',plan.approval);
  await assert.rejects(f.doIt('publish-approved'),{workerCode:'APPROVAL_CHANGED'});
  for(const [name,value,workerCode] of [
    ['set',second.id,'APPROVAL_CHANGED'],['storage_limit',3,'VOLUME_LIMIT'],['transfer_limit',8,'TRANSFER_LIMIT'],
    ['license_reviewed_for_cloud',false,'INVALID_VOLUME_CONFIG'],['dedicated_single_writer',false,'INVALID_VOLUME_CONFIG'],
    ['region','unlisted','INVALID_VOLUME_CONFIG'],['account','other','ACCOUNT_CHANGED'],['volume_gb',11,'VOLUME_CHANGED'],
    ['key_sha256','a'.repeat(64),'INVALID_VOLUME_CONFIG']]){
    const prior=f.config[name];f.config[name]=value;
    await assert.rejects(apply(),{workerCode});f.config[name]=prior;
  }
  f.data.set('elsewhere.txt',Buffer.from('private'));
  await assert.rejects(apply(),{workerCode:'VOLUME_CONFLICT'});
  f.data.clear();f.data.set(common,Buffer.from('changed'));
  await assert.rejects(apply(),{workerCode:'APPROVAL_CHANGED'});
  await assert.rejects(f.approve('publish'),{workerCode:'VOLUME_CHANGED'});
  f.data.clear();
  f.advance(600001);
  await assert.rejects(apply(),{workerCode:'APPROVAL_CHANGED'});
  assert.ok(!f.events.find(([op])=>op==='PutObject'||op==='DeleteObject'));
  f.options.corrupt=true;
  await assert.rejects(f.approve('publish'),{workerCode:'VOLUME_CHANGED'});
  assert.ok(!f.data.has(recordKey(first.id)));
  assert.throws(()=>signed(f.config,{...f.env,STUDIO_RUNPOD_S3_SECRET:'rps_wrongcredential'}),{workerCode:'VOLUME_CREDENTIALS'});
});

test('interrupted version writes retain verified blobs and interrupted removal must be reviewed again',async t=>{
  const f=await fixture(t);
  f.options.break=(name,key)=>name==='PutObject'&&key===common;
  await assert.rejects(f.approve('publish'),/Interrupted/);
  assert.deepEqual([...f.data.keys()],[main]);
  f.options.break=null;
  assert.deepEqual((await f.doIt('review-publish')).publish,[common]);
  await f.approve('publish');
  f.config.detached_for_retirement=true;
  const plan=await f.doIt('review-retire');
  f.options.break=(name,key)=>name==='DeleteObject'&&key===common;
  await assert.rejects(f.doIt('retire-approved',plan.approval),/Interrupted/);
  assert.ok(f.data.has(common)&&!f.data.has(main)&&f.data.has(recordKey(first.id,true)));
  f.options.break=null;
  await assert.rejects(f.doIt('check'),{workerCode:'INVALID_MANIFEST'});
  await assert.rejects(f.doIt('retire-approved',plan.approval),{workerCode:'APPROVAL_CHANGED'});
  assert.deepEqual((await f.doIt('review-retire')).remove,[common]);
  assert.equal((await f.approve('retire')).stored,false);
  assert.equal(f.data.size,0);
});

test('S3 pagination never accepts repeated tokens, unfinished uploads, omitted pages or altered manifests',async t=>{
  const signal=AbortSignal.timeout(10000);
  await assert.rejects(listing(async()=>({IsTruncated:true}),signal),{workerCode:'VOLUME_PENDING_UPLOAD'});
  await assert.rejects(listing(async op=>op==='ListMultipartUploads'?empty():
    {KeyCount:0,IsTruncated:true,NextContinuationToken:'again'},signal),{workerCode:'VOLUME_INCOMPLETE'});
  await assert.rejects(listing(async op=>op==='ListMultipartUploads'?empty():
    {KeyCount:1,IsTruncated:false},signal),{workerCode:'VOLUME_INCOMPLETE'});
  const rows=await listing(async(op,args)=>op==='ListMultipartUploads'?empty():args.ContinuationToken?
    {...empty(),KeyCount:1,Contents:[{Key:main,Size:1,ETag:'data'}]}:
    {KeyCount:0,IsTruncated:true,NextContinuationToken:'next'},signal);
  assert.equal(rows.size,1);
  const f=await fixture(t);
  await f.approve('publish');
  f.data.set(recordKey(first.id),Buffer.from(JSON.stringify({...first,schema:1,version:'v999'})));
  await assert.rejects(f.doIt('check'),{workerCode:'INVALID_MANIFEST'});
});

test('multipart transfer enforces chunk bounds and aborts the exact upload on timeout or failure',async()=>{
  for(const shouldAbort of [false,true]){
    const controller=new AbortController();
    const trace=[];
    const call=async(op,args,signal)=>{
      trace.push(op);
      if(op==='HeadObject')return null;
      if(op==='CreateMultipartUpload')return {UploadId:'upload1'};
      assert.equal(args.UploadId,'upload1');
      if(op==='UploadPart'){
        if(shouldAbort)controller.abort();
        assert.equal(args.Body.length,args.PartNumber===1?chunk:12);
        return {ETag:'etag'+args.PartNumber};
      }
      assert.equal(signal.aborted,false);
      if(op==='CompleteMultipartUpload')assert.deepEqual(args.MultipartUpload.Parts.map(p=>p.PartNumber),[1,2]);
      return {};
    };
    const io=transfer(call,2*chunk,controller.signal);
    const operation=io.put(main,chunk+12,async(offset,len)=>Buffer.alloc(len));
    if(shouldAbort)await assert.rejects(operation);else await operation;
    assert.equal(trace.at(-1),shouldAbort?'AbortMultipartUpload':'CompleteMultipartUpload');
  }
});

test('persistent storage billing is account and volume bound and distinguishes missing data from zero spend',async t=>{
  const f=await fixture(t);
  const report=await f.doIt('billing');
  assert.equal(report.reported_storage_usd,0.01);assert.equal(report.complete,false);
  assert.equal(report.hourly_records,1);
  f.options.bill=false;
  assert.equal((await f.doIt('billing')).reported_storage_usd,null);
  f.options.bill=true;f.options.billId='elsewhere';
  await assert.rejects(f.doIt('billing'),{workerCode:'INVALID_BILL'});
  assert.equal(f.events.length,0);
});

if(process.env.STUDIO_S3_TEST==='1')test('pinned SDK signs path-style RunPod requests without ambient credentials, redirects or automatic writes',async t=>{
  const f=await fixture(t);
  const calls=[],received=new Map();
  const reply=(body='',headers={},statusCode=200)=>({response:{statusCode,headers,body:Readable.from([Buffer.from(body)])}});
  const etag=buf=>'"'+hash(buf)+'"';
  const handler={async handle(request){
    const {method,path,headers,protocol,hostname,body,query}=request;
    calls.push({method,path,headers,hostname,protocol});
    const name=path.slice('/store1234/'.length);
    if('uploads' in query)return reply('<ListMultipartUploadsResult><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>');
    if(query['list-type']==='2')return reply('<ListBucketResult><KeyCount>'+received.size+'</KeyCount><IsTruncated>false</IsTruncated>'+
      [...received].map(([key,b])=>'<Contents><Key>'+key+'</Key><Size>'+b.length+'</Size><ETag>'+etag(b)+'</ETag></Contents>').join('')+
      '</ListBucketResult>');
    if(method==='PUT'){
      if(f.options.redirect)return reply('',{location:'https://example.org/redirect'},307);
      const data=Buffer.from(body);
      received.set(name,data);return reply('',{etag:etag(data)});
    }
    if(method==='DELETE'){received.delete(name);return reply('',{},204);}
    const data=received.get(name);
    if(!data)return reply('',{},404);
    return reply(method==='HEAD'?'':data,{'content-length':String(data.length),etag:etag(data)});
  }};
  const session=signed(f.config,f.env,handler);
  t.after(session.close);
  const {call}=session;
  const signal=AbortSignal.timeout(12000);
  const io=transfer(call,512,signal);
  assert.equal((await listing(call,signal)).size,0);
  await io.put(main,4,async()=>Buffer.from('test'));
  await io.verify(main,4,hash('test'));
  assert.equal((await listing(call,signal)).get(main).size,4);
  await call('DeleteObject',{Key:main},signal);
  await assert.rejects(call('PutObject',{Key:'other/../object',Body:'data'},signal),{workerCode:'INVALID_VOLUME_KEY'});
  assert.equal(received.size,0);
  const key=recordKey(first.id);
  const inspector=signed({...f.config,inspection_key:key},f.env,handler);
  t.after(inspector.close);
  const before=calls.length;
  for(const operation of ['CreateBucket','PutObject','UploadPart','DeleteObject','ListObjectsV2','GetObject'])
    await assert.rejects(inspector.call(operation,{Key:main},signal),{workerCode:'INVALID_VOLUME_OPERATION'});
  await assert.rejects(inspector.call('GetObject',{Key:recordKey(second.id)},signal),{workerCode:'INVALID_VOLUME_OPERATION'});
  assert.throws(()=>signed({...f.config,inspection_key:main},f.env,handler),{workerCode:'INVALID_VOLUME_KEY'});
  assert.equal(calls.length,before);
  received.set(key,recordBytes(first));
  assert.equal((await inspector.call('ListMultipartUploads',{MaxUploads:1},signal)).IsTruncated,false);
  assert.equal((await inspector.call('HeadObject',{Key:key},signal)).ContentLength,recordBytes(first).length);
  await transfer(inspector.call,65536,signal).verify(key,recordBytes(first).length,hash(recordBytes(first)));
  assert.deepEqual(calls.slice(before).map(x=>x.method),['GET','HEAD','GET']);
  f.options.redirect=true;
  const count=calls.length;
  await assert.rejects(call('PutObject',{Key:main,Body:Buffer.from('1')},signal),{workerCode:'VOLUME_UNCERTAIN'});
  assert.equal(calls.length,count+1);
  assert.ok(calls.some(r=>r.method==='PUT'&&r.path==='/store1234/'+main));
  for(const r of calls){
    assert.equal(r.hostname,'s3api-us-ca-2.runpod.io');assert.equal(r.protocol,'https:');
    assert.ok(r.headers.authorization.startsWith('AWS4-HMAC-SHA256 Credential='+f.env.STUDIO_RUNPOD_S3_ACCESS_ID+'/'));
    assert.ok(r.headers.authorization.includes('/US-CA-2/s3/aws4_request'));
    assert.ok(!r.headers['x-amz-sdk-checksum-algorithm']);
    assert.ok(!JSON.stringify(r).includes(f.env.STUDIO_RUNPOD_S3_SECRET));
  }
});

test('gateway accepts the full exact reviewed set and blocks a detached, retiring or changed version',async t=>{
  const {mounted}=require('../scripts/studio-worker/gateway/volume.cjs');
  const {packet,unpack}=require('../scripts/studio-worker/job-format.cjs');
  const {context}=require('../scripts/studio-worker/gateway/server.cjs');
  const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
  const f=await fixture(t);
  const root=f.config.model_directory;
  const set=bundle('Example','v1',[first.files[0]]);
  const file=set.files[0];
  const spec={stack:'cpu',mode:'pod',workflow:'sd-v1',license_reviewed:true,
    profile:{model:'Example',version:'v1',license:'MIT',task:'text-to-image',engine:'comfy',seconds:60},
    recipe:{storage:'volume',assets:{checkpoint:{sha256:file.sha256,size:file.size,source:file.repository+'@'+file.revision,
      license:'MIT',license_reviewed:true}},volume_set:set.id}};
  const {binding}=manifest(spec);
  const p={engine:'comfy',task:spec.profile.task,model:{id:set.model},version:set.version};
  const contract={id:require('node:crypto').randomUUID(),profile:p,binding,args:{task:p.task,text:'cat'},
    route:{operation:p.task,model:p.model.id}};
  const job=packet(contract);
  assert.equal(job.volume_set,set.id);
  assert.equal(context(p,binding,job).id,contract.id);
  assert.throws(()=>context(p,binding,{...job,volume_set:first.id}));
  await assert.rejects(unpack(contract,{...job,volume_set:first.id,state:'completed'}),/Unexpected/);
  await assert.rejects(mounted(p,binding,root));
  for(const retiring of [false,true])await fs.mkdir(path.dirname(path.join(root,recordKey(set.id,retiring))),{recursive:true});
  const name=path.join(root,recordKey(set.id));
  await fs.writeFile(name,recordBytes(set));
  await mounted(p,binding,root);
  await assert.rejects(mounted({...p,version:'v2'},binding,root));
  await assert.rejects(mounted(p,{...binding,assets:{checkpoint:{...binding.assets.checkpoint,source:'wrong/repo@'+file.revision}}},root));
  await fs.writeFile(name,recordBytes(first));
  await assert.rejects(mounted(p,binding,root));
  await fs.writeFile(name,recordBytes(set));
  await fs.writeFile(path.join(root,recordKey(set.id,true)),recordBytes(set));
  await assert.rejects(mounted(p,binding,root));
});

test('a paid Pod or endpoint rechecks every verified model object before spending with only one small manifest read per check',async t=>{
  for(const mode of ['pod','serverless']){
    const f=await guarded(t,mode);
    const s=await f.create(),ctx=await s.context();
    assert.equal(ctx.route.quote.inventory_verified_at,f.volume_guard.verified_at);
    assert.equal(s.p.model_set,first.id);
    assert.equal(f.life.sessions,1);
    assert.equal(s.calls.filter(c=>c.method!=='GET').length,0);
    const result=await s.engine.run(ctx);
    assert.equal(result.state,'completed',JSON.stringify(result));
    assert.deepEqual(f.life,{sessions:2,closed:2});
    assert.deepEqual(f.events.filter(([name])=>name==='GetObject').map(([,key])=>key),[recordKey(first.id),recordKey(first.id)]);
    for(const key of [main,common])assert.equal(f.events.filter(([op,k])=>op==='HeadObject'&&k===key).length,2);
    assert.ok(f.events.every(([name])=>['HeadObject','GetObject','ListMultipartUploads'].includes(name)));
    const publicData=JSON.stringify([s.calls,s.telemetry,ctx.route,s.config.profiles]);
    for(const value of [f.volume_guard.signature,f.volume_guard.inventory,...Object.values(f.env)])assert.ok(!publicData.includes(value));
    const validate=require('../lib/studio-compute/quote').validated;
    assert.equal(validate(s.p,{...ctx.route.quote,inventory_verified_at:null}),null);
    assert.equal(validate(s.p,{...ctx.route.quote,volume_set:second.id}),null);
  }
});
test('volume changes after approval stop both billing modes before any provider mutation and release the reservation',async t=>{
  for(const mode of ['pod','serverless']){
    const f=await guarded(t,mode),s=await f.create();
    const originals=new Map(f.data);
    for(const corrupt of [
      ()=>f.data.delete(main),()=>f.data.delete(common),()=>f.data.delete(recordKey(first.id)),
      ()=>f.data.set(main,Buffer.alloc(f.data.get(main).length)),
      ()=>f.data.set(common,Buffer.from('longer decoder')),
      ()=>f.data.set(recordKey(first.id),recordBytes(second)),
      ()=>f.data.set(recordKey(first.id,true),recordBytes(first)),
      ()=>{f.options.break=op=>op==='ListMultipartUploads';},
      ()=>{f.options.break=(op,key)=>op==='HeadObject'&&key===common;}
    ]){
      const ctx=await s.context();
      corrupt();
      const denied=await s.engine.run(ctx);
      assert.deepEqual(denied,{state:'failed',code:'VOLUME_UNVERIFIED',cost_usd:0,basis:'not_started'});
      assert.equal(s.calls.filter(r=>r.method!=='GET').length,0);
      assert.equal(f.life.sessions,f.life.closed);
      assert.deepEqual(await fs.readdir(s.directory),[]);
      f.data.clear();for(const [k,v] of originals)f.data.set(k,v);
      delete f.options.break;
    }
  }
});
test('storage receipts bind account, tier, version, signing identities and exact inventory without disclosing keys',async t=>{
  const f=await guarded(t);
  for(const patch of [{set:second.id},{volume:'other'},{account:'other'},{region:'EU-CZ-1'},
    {volume_gb:20},{version:2},{extra:true},{tier:'HIGH_PERFORMANCE'}]){
    await assert.rejects(f.create({...f.volume_guard,...patch}));
  }
  for(const patch of [{signature:'a'.repeat(64)},{inventory:'0'.repeat(64)},{verified_at:'2099-01-01T00:00:00.000Z'}]){
    const s=await f.create({...f.volume_guard,...patch});
    await assert.rejects(s.ready);
  }
  for(const key of Object.keys(f.env)){
    const s=await f.create(f.volume_guard,{...f.env,[key]:f.env[key]+'x'});
    await assert.rejects(s.ready);
  }
  assert.equal(f.life.sessions,0);
  assert.deepEqual(f.events,[]);
  f.config.detached_for_retirement=true;
  assert.equal((await f.approve('retire')).volume_guard,undefined);
});

test('a valid inventory before submission cannot excuse missing mount evidence in the gateway result',async t=>{
  const f=await guarded(t);
  const s=await f.create(f.volume_guard,f.env,false);
  const result=await s.engine.run(await s.context());
  assert.equal(result.state,'failed');
  assert.equal(result.code,'EXECUTION_FAILED');
  assert.equal(s.calls.filter(c=>c.method==='POST'&&c.path==='pods').length,1);
  assert.equal(s.pod,null);
});

test('signed Work binds the volume receipt, then releases the SQL hold when a decoder changes after the quote',async t=>{
  const remote=await guarded(t),s=await remote.create();
  const {defaults}=require('../lib/studio-compute/policy');
  const f=await require('./helpers/studio-worker.cjs').fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,
    runpodOptions:{volumeSession:remote.open,pause:async()=>{},now:Date.now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const {pending,execute}=await f.start('Review the protected volume.',{spend:0.25});
  assert.equal(pending.route.quote.volume_set,first.id);
  assert.equal(pending.route.quote.inventory_verified_at,remote.volume_guard.verified_at);
  for(const value of [remote.volume_guard.signature,remote.volume_guard.inventory,...Object.values(remote.env)])
    assert.ok(!JSON.stringify(pending).includes(value));
  remote.data.set(common,Buffer.alloc(remote.data.get(common).length));
  const result=await execute();
  assert.equal(result.job.state,'failed');
  assert.equal(result.job.basis,'not_started');
  assert.equal(result.job.cost_usd,0);
  assert.equal(result.run.spent_usd,0);
  assert.equal((await f.store.resourceSettings()).totals.reserved_usd,0);
  assert.equal(s.calls.filter(c=>c.method!=='GET').length,0);
});

test('a zero-start explanation requires the approved inventory and matching worker evidence',()=>{
  const {receipt}=require('../lib/studio-compute/broker');
  const {answer}=require('../lib/studio-compute/direct');
  const failure={state:'failed',code:'VOLUME_UNVERIFIED',basis:'not_started',cost_usd:0};
  const quote={inventory_verified_at:new Date().toISOString(),volume_set:first.id};
  for(const input of [null,{}, {...quote,inventory_verified_at:null},{...quote,volume_set:null},quote]){
    const value=receipt(failure,{max_usd:0.25,quote:input});
    assert.equal(value.cost_usd,input===quote?0:0.25);
    assert.equal(value.basis,input===quote?'not_started':'estimate');
  }
  const proof={job_id:'test',state:'failed',code:failure.code,billing_source:'not_started',cost_usd:0};
  const answerFor=(review,job_id='test')=>answer({content:JSON.stringify({job_id}),receipt:review});
  assert.match(answerFor(proof).text,/No GPU job started/);
  for(const result of [answerFor(proof,'different'),answerFor({...proof,cost_usd:0.01}),
    answerFor({...proof,billing_source:'estimate'}),answerFor({...proof,code:'PRIVATE_ERROR'})]){
    assert.equal(result.ok,false);
    assert.doesNotMatch(result.text,/No GPU job started|PRIVATE_ERROR/);
  }
});

test('the private CLI accepts one exact approval over a pipe and rejects a review, interactive paste or mixed tickets',async t=>{
  const {approvalTicket,main}=require('../scripts/studio-worker/storage/cli.cjs');
  const f=await fixture(t);
  const review=await f.doIt('review-publish');
  const {approval}=review;
  const read=(...chunks)=>approvalTicket(Readable.from(chunks));
  assert.equal(await read(approval),approval);
  assert.equal(await read(approval.slice(0,20),approval.slice(20),'\r\n'),approval);
  for(const value of ['',JSON.stringify(review),' '+approval,approval+'\n\n',approval+' '+approval,approval+'\nuser',approval.toUpperCase(),Buffer.alloc(128,255)])
    await assert.rejects(read(value));
  await assert.rejects(approvalTicket({isTTY:true}));
  for(const args of [['publish-approved','not-read',approval],['retire-approved','not-read',approval],
    ['publish-approved','not-read'],['review-publish','not-read','--approval-stdin']])
    await assert.rejects(main(args),/Invalid arguments/);
  const verified=await f.doIt('publish-approved',await read(approval+'\n'));
  assert.equal(verified.stored,true);
});
