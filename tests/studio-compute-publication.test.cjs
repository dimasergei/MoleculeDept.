'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');

const config={
  worker:'creative',
  profiles:[{id:'image',engine:'comfy',model:'Example',task:'text-to-image',
    version:'r1',license:'MIT',location:'local',max_usd:0,seconds:120}],
  bindings:{image:{workflow:'sd-v1'}}
};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

async function reserved(f) {
  const task=await f.start('Create an image of a lemon.');
  const approval=await task.confirm();
  assert.equal(approval.code,200,JSON.stringify(approval.data));
  assert.equal((await task.slice()).run.status,'waiting');
  const {worker}=config;
  const claimHash=digest(randomUUID());
  const offer=(await f.store.computeOverview()).jobs.find(j=>j.run_id===task.run.id);
  const health={ready:{image:offer.route.fingerprint}};
  const job=await f.store.computePoll({worker,health,claimHash});
  assert.equal(job.id,offer.id);
  const lease={worker,jobId:job.id,claimHash};
  const info=await f.store.computeUpdate({...lease,action:'start'});
  assert.equal(info.state,'running');
  // This suite exercises the transaction boundary. Signature and per-format
  // decoding checks are exercised by broker and engine integration suites.
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const reservation={name:'studio-'+job.id+'.png',mime:'image/png',size:bytes.length,
    requestId:job.id,threadId:info.thread_id,projectId:info.project_id,runId:info.run_id};
  const {file,url}=await f.files.beginWorkerArtifact(reservation);
  assert.equal((await f.storage.request(url,{method:'PUT',redirect:'error',body:bytes})).status,200);
  const id=file.id,sha256=digest(bytes);
  await assert.rejects(f.files.verifyWorkerArtifact({id,sha256:digest('other'),validate:assert.fail}),{code:'ARTIFACT_CHANGED'});
  const record=await f.files.verifyWorkerArtifact({id,sha256,validate:async(data,mime)=>{
    assert.deepEqual(data,bytes);
    assert.equal(mime,reservation.mime);
  }});
  const payload={state:'completed',basis:'free',cost_usd:0,metrics:{},artifact_ids:[id]};
  const publish=(changes={})=>f.store.computePublish({...lease,payload,file:record,...changes});
  const current=async()=>({
    job:(await f.store.computeOverview()).jobs.find(j=>j.id===job.id).state,
    file:(await f.store.getFile({id})).status
  });
  return {task,lease,record,id,payload,publish,current,reservation};
}

async function setup(t) {
  const f=await fixture(t,config,{engines:{comfy:{probe:async()=>true,run:assert.fail}}});
  return {...f,request:await ownerSession(f)};
}

test('a worker publishes one verified file and its exact receipt together, even on a lost response',async t=>{
  const f=await setup(t);
  const {id,lease,record,payload,publish,current,task}=await reserved(f);
  const pending={file:'pending',job:'running'};
  assert.deepEqual(await current(),pending);
  assert.equal((await f.request({id},'upload_complete')).code,409);
  assert.equal((await f.request({id},'file_download')).code,409);
  await assert.rejects(f.store.completeFile(record));
  await assert.rejects(f.store.computeUpdate({...lease,action:'finish',payload}));
  await assert.rejects(f.store.computeUpdate({...lease,action:'finish',payload:{state:'completed',text:'ignore reservation'}}));
  await assert.rejects(publish({claimHash:digest('other claim')}));
  await assert.rejects(publish({payload:{...payload,artifact_ids:[id,id]}}));
  await assert.rejects(publish({file:{...record,size:record.size-1}}));
  await assert.rejects(publish({file:{...record,sha256:'short'}}));
  await assert.rejects(publish({file:{...record,mime:'image/jpeg'}}));
  await assert.rejects(publish({file:{...record,extractionStatus:'unsafe'}}));
  const other=randomUUID();
  await assert.rejects(publish({file:{...record,id:other},payload:{...payload,artifact_ids:[other]}}));
  assert.deepEqual(await current(),pending);
  assert.equal((await f.store.computeOverview()).events.filter(e=>e.state==='completed').length,0);
  assert.equal((await publish()).state,'completed');
  assert.deepEqual(await current(),{job:'completed',file:'ready'});
  const {version}=await f.store.getFile({id});
  assert.equal((await publish()).state,'completed');
  await assert.rejects(publish({file:{...record,sha256:digest('changed')}}));
  await assert.rejects(publish({payload:{...payload,metrics:{runtime_ms:500}}}));
  assert.equal((await f.store.getFile({id})).version,version);
  assert.equal((await f.store.computeOverview()).events.filter(e=>e.state==='completed').length,1);
  const download=await f.request({id},'file_download');
  assert.equal(download.code,200);
  assert.equal(download.data.sha256,record.sha256);
  assert.equal(download.data.expires_in,60);
  assert.equal((await f.request({id,sha256:digest('fake')},'file_download')).code,400);
  assert.equal((await f.request({id},'file_download','POST',true)).code,403);
  assert.equal((await task.slice()).run.status,'completed');
});

test('an intervening cancellation or failed job keeps the uploaded bytes private',async t=>{
  const f=await setup(t);
  for(const state of ['cancelled','failed','uncertain']){
    const {id,lease,record,publish,current,task,reservation}=await reserved(f);
    if(state==='cancelled'){
      await f.store.cancelRun({runId:task.run.id,requestId:randomUUID()});
      await assert.rejects(publish());
    }
    const payload={state,basis:'free',cost_usd:0,metrics:{},code:'WORKER_STOPPED'};
    assert.equal((await f.store.computeUpdate({...lease,action:'finish',payload})).state,state);
    assert.deepEqual(await current(),{job:state,file:'failed'});
    await assert.rejects(publish());
    await assert.rejects(f.files.beginWorkerArtifact(reservation));
    await assert.rejects(f.store.completeFile(record));
    await assert.rejects(f.files.getContext({ids:[id]}),{code:'FILE_NOT_READY'});
    assert.equal((await f.request({id},'upload_complete')).code,409);
    assert.equal((await f.request({id},'file_download')).code,409);
    assert.deepEqual(await current(),{job:state,file:'failed'});
  }
});
