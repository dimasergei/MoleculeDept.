'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {randomBytes}=require('node:crypto');
const {Readable}=require('node:stream');
const path=require('node:path');
const os=require('node:os');
const {operate,recordKey,recordBytes}=require('../scripts/studio-worker/storage/volume.cjs');
const {signed,listing,transfer,chunk}=require('../scripts/studio-worker/storage/s3.cjs');
const {hash}=require('../lib/studio-compute/protocol');
const {bundle,publishedFile}=require('../lib/studio-compute/weights');
const {identity}=require('../scripts/studio-worker/weights-file.cjs');

function makeSet(v) {
  return bundle('Example','v'+v,['weights-'+v,'decoder'].map((data,i)=>({slot:i?'vae':'checkpoint',
    repository:'example/test',revision:'1'.repeat(40),file:data+'.safetensors',license:'MIT',
    sha256:hash(data),size:data.length})));
}
const first=makeSet(1),second=makeSet(2);
const [main,common]=first.files.map(f=>publishedFile(f).key);
const empty=()=>({KeyCount:0,IsTruncated:false});
async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-volume-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const set of [first,second]) {
    const stamps=[];
    for(const item of set.files){
      const {filename,key,folder}=publishedFile(item);
      const source=path.join(root,filename);
      await fs.mkdir(path.join(root,'models',folder),{recursive:true});
      try{
        await fs.writeFile(source,item.file.split('.')[0],{flag:'wx'});
        await fs.link(source,path.join(root,key));
      }catch(e){if(e.code!=='EEXIST')throw e;}
      stamps.push(identity(await fs.stat(source,{bigint:true})));
    }
    await fs.writeFile(path.join(root,'.studio-set-'+set.id+'.json'),
      JSON.stringify({...set,verified_at:new Date().toISOString(),stamps}));
  }
  const data=new Map(),events=[],options={};
  const env={RUNPOD_API_KEY:randomBytes(24).toString('base64url'),STUDIO_RUNPOD_S3_ACCESS_ID:'user_example123',
    STUDIO_RUNPOD_S3_SECRET:'rps_'+randomBytes(24).toString('base64url')};
  const config={account:'account-1',volume:'store1234',region:'US-CA-2',tier:'STANDARD',volume_gb:10,
    seconds:30,model_directory:root,set:first.id,key_sha256:hash(env.RUNPOD_API_KEY),transfer_limit:1000000,storage_limit:5000000,
    access_sha256:hash(env.STUDIO_RUNPOD_S3_ACCESS_ID),secret_sha256:hash(env.STUDIO_RUNPOD_S3_SECRET),
    dedicated_single_writer:true,license_reviewed_for_cloud:true};
  async function call(name,args,signal){
    const {Key}=args;
    signal.throwIfAborted();
    events.push([name,Key]);
    if(options.break?.(name,Key))throw Error('Interrupted');
    const buf=data.get(Key);
    switch(name){
    case 'ListMultipartUploads':return {IsTruncated:false};
    case 'ListObjectsV2':{
      const Contents=[...data].map(([Key,b])=>({Key,Size:b.length,ETag:hash(b)}));
      return {Contents,KeyCount:Contents.length,IsTruncated:false};
    }
    case 'HeadObject':return buf?{ContentLength:buf.length,ETag:hash(buf)}:null;
    case 'GetObject':return {ContentLength:buf.length,Body:Readable.from([buf])};
    case 'PutObject':
      assert.ok(!buf);data.set(Key,options.corrupt?Buffer.alloc(args.Body.length):Buffer.from(args.Body));return {};
    case 'DeleteObject':data.delete(Key);return {};
    default:assert.fail(name);
    }
  }
  async function fetchImpl(url,opts){
    assert.equal(opts.headers.Authorization,'Bearer '+env.RUNPOD_API_KEY);
    assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
    const uri=new URL(url);
    assert.equal(uri.origin,'https://api.runpod.io');
    if(uri.pathname==='/v2/account')return Response.json({id:options.account||'account-1'});
    if(uri.pathname==='/v2/billing/network-volumes'){
      assert.equal(uri.searchParams.get('networkVolumeId'),config.volume);
      const start=Date.parse(uri.searchParams.get('startTime'));
      return Response.json(require('./helpers/studio-runpod.cjs').billReply(url,options.bill===false?[]:[{totalAmount:0.01,standardAmount:0.01,
        highPerformanceAmount:0,networkVolumeId:options.billId||config.volume,startTime:new Date(start),
        endTime:new Date(start+3600000),diskSpaceBilledGb:10,timeBilledMs:3600000}]));
    }
    assert.equal(uri.pathname,'/v2/network-volumes/store1234');
    return Response.json({id:'store1234',size:10,dataCenter:'US-CA-2',type:options.tier||'STANDARD'});
  }
  let clock=Date.now();
  const doIt=(name,ticket)=>operate(config,name,ticket,{env,fetchImpl,open:()=>({call,close(){}}),now:()=>clock});
  const approve=async action=>doIt(action+'-approved',(await doIt('review-'+action)).approval);
  return {env,options,data,events,config,doIt,approve,advance:ms=>{clock+=ms;}};
}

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
