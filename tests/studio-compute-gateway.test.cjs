'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {once}=require('node:events');
const {profile,digest}=require('../lib/studio-compute/profiles');
const {gateway,context,settings}=require('../scripts/studio-worker/gateway/server.cjs');
const {environment}=require('../scripts/studio-worker/gateway/runtime.cjs');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');

function inputs() {
  const spec={license_reviewed:true,profile:{engine:'container',task:'text-generation',model:'local-llm',version:'r2',seconds:120,license:'MIT'},
    base:'studio/example@sha256:'+'3'.repeat(64),stack:'custom',mode:'pod',workflow:'text'};
  const approved=manifest(spec);
  const binding=approved.binding;
  const p=profile({...approved.profile,binding_hash:digest(binding)});
  const job={schema:1,id:randomUUID(),workflow:spec.workflow,task:p.task,model:p.model.id,version:p.version,text:'Approved text.'};
  const env={STUDIO_JOB_ID:job.id,STUDIO_JOB_EXPIRES:new Date(Date.now()+120000).toISOString(),
    STUDIO_JOB_WORKFLOW:job.workflow,STUDIO_EPHEMERAL_TOKEN:randomBytes(32).toString('base64url'),
    STUDIO_IDLE_SECONDS:'10',STUDIO_STARTUP_SECONDS:'30',STUDIO_INPUT_SHA256:digest(job)};
  return {job,env,profile:p,binding,spec};
}

test('job binding rejects changed workflow, credentials, extra fields and unpinned runtimes before execution',()=>{
  const {profile:p,binding:b,job,env,spec}=inputs();
  const ctx=context(p,b,job);
  assert.equal(ctx.args.text,job.text);
  assert.equal(ctx.input,null);
  for(const fields of [{schema:2},{model:'other'},{workflow:'other'},{text:'api_key='+'a'.repeat(24)},
    {account:'other'},{seed:1.1},{task:'python'},{attachment:{mime:'image/png',base64:'eA==',sha256:'0'.repeat(64)}}])
    assert.throws(()=>context(p,b,{...job,...fields}));
  for(const patch of [{STUDIO_JOB_ID:''},{STUDIO_EPHEMERAL_TOKEN:''},{STUDIO_IDLE_SECONDS:'600'},
    {STUDIO_JOB_EXPIRES:new Date(Date.now()-5000).toISOString()}])
    assert.throws(()=>settings({...env,...patch}));
  for(const patch of [{license_reviewed:false},{base:'image:latest'},{stack:'cpu'},{stack:'custom',token:'abc'},{recipe:{env:'unsafe'}}])
    assert.throws(()=>manifest({...spec,...patch}));
  const image=manifest({stack:'cu129',license_reviewed:true,mode:'pod',workflow:'pan-v1',recipe:{assets:{},storage:'image',frames:24},
    profile:{...spec.profile,engine:'comfy',task:'image-to-video',required_vram_mb:1024}});
  assert.equal(image.binding.origin,'http://127.0.0.1:8189');
  assert.equal(image.binding.retention,'ephemeral');
  assert.ok(!Object.keys(environment()).some(key=>/STUDIO|SECRET|API_KEY|PROXY|RUNPOD/.test(key)));
});

async function connect(t,opts) {
  const source=inputs();
  const api=gateway({...source,...opts});
  t.after(api.stop);
  api.server.listen(0,'127.0.0.1');
  await once(api.server,'listening');
  const request=(path,data,headers={})=>fetch('http://127.0.0.1:'+api.server.address().port+'/studio/v1/'+path,
    {method:data?'POST':'GET',headers:{authorization:'Bearer '+source.env.STUDIO_EPHEMERAL_TOKEN,
      'content-type':'application/json',...headers},...(data?{body:JSON.stringify(data)}:{})});
  return {api,request,...source};
}

test('one approved job per pod, atomic duplicate rejection and repeatable result reads over real HTTP',async t=>{
  let count=0,release;
  const hold=new Promise(resolve=>{release=resolve;});
  const {api,request,job}=await connect(t,{engine:{probe:async()=>true,async run({args,report}){
    assert.equal(args.text,'Approved text.');
    count++;
    await report({stage:'rendering',percent:45});
    await hold;
    return {state:'completed',text:'Done'};
  }}});
  assert.equal((await request('ready')).status,503);
  await api.prepare();
  for(const headers of [{authorization:'Bearer dummy'},{origin:'https://example.com'},{cookie:'session=123'}])
    assert.equal((await request('ready',null,headers)).status,403);
  assert.equal((await request('../prompt',job)).status,404);
  assert.equal((await request('run',{...job,text:'Changed input'})).status,400);
  assert.equal((await request('run',{...job,id:randomUUID()})).status,400);
  assert.equal(count,0);
  const acks=await Promise.all([request('run',job),request('run',job)]);
  assert.deepEqual(acks.map(r=>r.status).sort(),[202,409]);
  const stage=await (await request('result')).json();
  assert.equal(stage.percent,45);
  assert.equal(stage.state,'running');
  release();
  await api.settled();
  for(let n=0;n<2;n++) {
    const response=await request('result');
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual(await response.json(),{id:job.id,workflow:job.workflow,model:job.model,task:job.task,
      version:job.version,schema:1,state:'completed',text:'Done'});
  }
  assert.equal((await request('run',job)).status,409);
  assert.equal(count,1);
});

test('idle and absolute deadlines stop abandoned jobs, errors never include model responses or tokens',async t=>{
  let now=Date.now(),closed=0;
  const {api,request,job,env}=await connect(t,{now:()=>now,onClose:()=>{closed++;},engine:{
    probe:async()=>true,async run(){throw Error(env.STUDIO_EPHEMERAL_TOKEN);}
  }});
  await api.prepare();
  assert.equal((await request('run',job)).status,202);
  await api.settled();
  assert.deepEqual(await (await request('result')).json(),{id:job.id,workflow:job.workflow,state:'failed'});
  now+=9999;
  assert.equal(api.expired(),false);
  await request('ready',null,{authorization:'bad'});
  now++;
  assert.equal(api.expired(),true);
  api.stop();api.stop();
  assert.equal(closed,1);
  now=Date.now();
  const live=await connect(t,{now:()=>now,engine:{probe:async()=>true}});
  await live.api.prepare();
  for(let i=0;i<19;i++) {
    now+=6000;
    assert.equal((await live.request('ready')).status,200);
  }
  now+=6600;
  assert.equal(live.api.expired(),true);
});
