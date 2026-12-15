'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {queue}=require('./helpers/studio-runpod-queue.cjs');
const {prepare}=require('../scripts/studio-worker/runpod-config.cjs');
const {main}=require('../scripts/studio-worker/runpod-queue.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const {profile}=require('../lib/studio-compute/profiles');
const {runpod}=require('../scripts/studio-worker/runpod.cjs');
const {queueDigest}=require('../scripts/studio-worker/runpod-plan.cjs');
const writes=q=>q.s.calls.filter(c=>c.method!=='GET');
const log=async q=>fs.readFile(q.loc('queues/'+(await fs.readdir(q.loc('queues')))[0]),'utf8');

test('operator can prepare a zero-minimum queue, bind its settings and recheck the complete policy without running a job',async t=>{
  const opt={},q=await queue(t,opt);
  const summary=await q.run('review-create');
  assert.equal(summary.choice.hourlyMicros,1000000);
  const request=summary.request;
  assert.deepEqual(request.workers,{min:0,max:1,idleTimeout:10,initTimeout:90});
  assert.deepEqual(request.mounts,{network:[{volumeId:'my-volume'}]});
  assert.deepEqual(request.gpu,{pools:['AMPERE48'],count:1,excludedTypes:['NVIDIA A6000'],minCudaVersion:'12.8'});
  assert.equal(request.flashboot,'OFF');
  assert.equal(request.timeout,255000);
  assert.deepEqual(request.env,{});
  assert.deepEqual(request.ports,[]);
  assert.equal(request.image,q.policy.image);
  assert.deepEqual(writes(q),[]);
  const ack=await q.run('create-approved',summary.approval);
  const [post]=writes(q);
  assert.equal(post.method,'POST');
  assert.equal(post.path,'serverless');
  assert.deepEqual(post.body,request);
  assert.deepEqual(ack.policy_fields,{endpoint:'myendpoint',endpoint_version:2,queue_sha256:queueDigest(request)});
  assert.equal(ack.state,'verified');
  assert.equal(ack.workers,0);
  const output=JSON.stringify([summary,ack,await log(q)]);
  for(const hidden of [q.s.key,q.s.secret,q.policy.key_sha256,q.loc('queues')])assert.ok(!output.includes(hidden));
  assert.ok(!(await log(q)).includes(summary.approval));
  assert.ok(!JSON.stringify(post).includes(summary.approval));
  assert.deepEqual(await q.run('recover'),ack);
  await assert.rejects(q.run('create-approved',summary.approval),{workerCode:'QUEUE_ALREADY_ATTEMPTED'});
  await q.save('linked.json',{...q.policy,...ack.policy_fields});
  await q.save('worker.json',{worker:q.review.worker,server:q.review.server,journal_directory:q.loc('jobs'),
    deployments:[{...q.review.deployment,policy:'linked.json'}]});
  const plan=await prepare(q.loc('worker.json'),{inspect:q.inspect});
  const worker=configure(plan.config),p=profile(worker.profiles[0]);
  const engine=runpod(worker,q.deps);
  const probe=()=>engine.probe(p,worker.bindings.myqueue);
  assert.equal((await probe()).endpoint,'myendpoint');
  for(const change of [{timeout:300000},{workers:{...request.workers,idleTimeout:5}},
    {gpu:{...q.current.gpu,excludedTypes:['NVIDIA A6000','Other']}},{scaling:{type:'QUEUE_DELAY',queueDelay:5}},
    {registry:'different'},{name:'another'}]){
    opt.live=change;
    await assert.rejects(probe,{workerCode:'ENDPOINT_CHANGED'});
  }
  assert.equal(writes(q).length,1);
  assert.ok(!q.s.calls.some(c=>c.host!=='api.runpod.io'));
});
test('a lost acknowledgement leaves a signed intent, recovers when capacity is gone and never submits twice',async t=>{
  const opt={lost:true},q=await queue(t,opt),{approval}=await q.run('review-create');
  await assert.rejects(q.run('create-approved',approval),{workerCode:'QUEUE_UNCONFIRMED',uncertain:true});
  assert.ok(!JSON.parse(await log(q)).record.endpoint);
  await assert.rejects(q.run('review-create'),{workerCode:'QUEUE_ALREADY_ATTEMPTED'});
  await assert.rejects(q.run('create-approved',approval));
  q.deps.inspect=()=>assert.fail('Recovery must not require a working image host');
  q.card.cudaVersions=[];
  opt.busy=true;
  await assert.rejects(q.run('recover'),{workerCode:'QUEUE_UNCONFIRMED'});
  opt.busy=false;
  const linked=await q.run('recover');
  assert.equal(linked.policy_fields.endpoint,'myendpoint');
  assert.ok(JSON.parse(await log(q)).record.closed);
  assert.equal(writes(q).length,1);
});
test('the exclusive intent fences simultaneous operators and rejects a corrupt or reused journal',async t=>{
  const q=await queue(t),{approval}=await q.run('review-create');
  const results=await Promise.allSettled([q.run('create-approved',approval),q.run('create-approved',approval)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(writes(q).length,1);
  const {record}=JSON.parse(await log(q));
  await q.save('queues/'+record.id+'.json',{record,mac:'0'.repeat(64)});
  await assert.rejects(q.run('recover'),/Untrusted/);
  await assert.rejects(q.run('review-create'),/Untrusted/);
  assert.equal(writes(q).length,1);
  await assert.rejects(require('../scripts/studio-worker/runpod-config.cjs').verifyJournal(q.loc('queues'),[],q.s.secret));
});
test('review binds the offer, policy, operator identity, image, private path, time, placement and exact account',async t=>{
  const q=await queue(t),review=await q.run('review-create');
  const {approval}=review;
  for(const patch of [{startup_seconds:120},{idle_seconds:11},{max_usd:0.26},{id:'second'},
    {account:'other'},{key_sha256:'0'.repeat(64)},{endpoint:'existing'},{queue_sha256:'d'.repeat(64)},
    {startup_seconds:59},{manifest:'0'.repeat(64)},{unknown:'private'}]){
    await q.save('policy.json',{...q.policy,...patch});
    await assert.rejects(q.run('create-approved',approval));
  }
  await q.save('policy.json',q.policy);
  q.card.price={serverless:1.01};
  await assert.rejects(q.run('create-approved',approval),{workerCode:'QUEUE_APPROVAL_CHANGED'});
  delete q.card.price;
  q.deps.inspect=()=>({image:'changed'});
  await assert.rejects(q.run('create-approved',approval));
  q.deps.inspect=q.inspect;
  await q.save('review.json',{...q.review,server:'https://other.example'});
  await assert.rejects(q.run('create-approved',approval),{workerCode:'QUEUE_APPROVAL_CHANGED'});
  await q.save('review.json',q.review);
  q.s.clock.advance(600000);
  await assert.rejects(q.run('create-approved',approval),{workerCode:'QUEUE_APPROVAL_CHANGED'});
  await assert.rejects(q.run('recover'),{workerCode:'QUEUE_LOG_MISMATCH'});
  for(const invalid of [JSON.stringify(review),'bad',approval+'\n'])await assert.rejects(q.run('create-approved',invalid));
  await assert.rejects(main(['create-approved',q.loc('review.json'),approval]));
  await assert.rejects(main(['create-approved',q.loc('review.json')]));
  assert.deepEqual(writes(q),[]);
  assert.deepEqual(await fs.readdir(q.loc('queues')),[]);
});

test('incomplete inventory, recycled cursors and a matching name on another page prevent any submission',async t=>{
  for(const type of ['missing','malformed','duplicate','cycle','conflict','contradictory']){
    const opt={},q=await queue(t,opt),{approval,request}=await q.run('review-create');
    opt.handle=({path,method,url})=>{
      if(path!=='serverless'||method!=='GET')return;
      const cursor=new URL(url).searchParams.get('cursor');
      if(!cursor)return Response.json({endpoints:[],pagination:{hasNextPage:true,nextCursor:'page + 1'}});
      const row={name:request.name,id:'other'};
      if(type==='contradictory')return Response.json({endpoints:[],pagination:{hasNextPage:false,nextCursor:'more'}});
      if(type==='missing')return Response.json({endpoints:[]});
      if(type==='malformed')return Response.json({endpoints:[{id:'opaque'}],pagination:{hasNextPage:false,nextCursor:null}});
      if(type==='cycle')return Response.json({endpoints:[],pagination:{hasNextPage:true,nextCursor:cursor}});
      return Response.json({endpoints:type==='duplicate'?[row,row]:[row],pagination:{hasNextPage:false,nextCursor:null}});
    };
    await assert.rejects(q.run('create-approved',approval));
    assert.ok(q.s.calls.some(c=>new URL(c.url).searchParams.get('cursor')==='page + 1'));
    assert.deepEqual(writes(q),[]);
  }
});
test('a post-creation mismatch remains unresolved and never issues a replacement, update or delete',async t=>{
  for(const change of [{version:3},{id:'other'},{userId:'other'},{createdAt:'2000-01-01T00:00:00Z'},
    {createdAt:null},{workers:{min:1,max:1,initTimeout:90,idleTimeout:10}}]){
    const opt={live:change},q=await queue(t,opt);
    const review=await q.run('review-create');
    await assert.rejects(q.run('create-approved',review.approval),{workerCode:'QUEUE_UNCONFIRMED'});
    await assert.rejects(q.run('recover'));
    assert.ok(!JSON.parse(await log(q)).record.closed);
    assert.equal(writes(q).length,1);
    opt.live={};
    assert.equal((await q.run('recover')).state,'verified');
    assert.equal(writes(q).length,1);
  }
});
test('unknown pool, duplicate cards and unapproved GPU offers fail before queue creation',async t=>{
  for(const card of [{pool:null},{pool:' invalid'},{id:'NVIDIA A6000'},{price:{serverless:2}},
    {manufacturer:'AMD'},{dataCenters:[]}]){
    const q=await queue(t,{card});
    await assert.rejects(q.run('review-create'));
    assert.deepEqual(writes(q),[]);
  }
});
