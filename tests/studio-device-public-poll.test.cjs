'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createHash}=require('node:crypto');
const ids=['aaaaaaaa','bbbbbbbb','cccccccc'].map(x=>x+'-1111-4111-8111-111111111111');
const [device,thread,task]=ids, token='a'.repeat(43), owner='c'.repeat(64), sessionHash='b'.repeat(64);
const digest=value=>createHash('sha256').update(value).digest('hex');
const jobKey=device+':fixture';
const url='https://example.org/';
const env={syntheticOwner:owner};

function fixture({active=true}={}){
  const records=new Map(), checks=[];
  const future=new Date(Date.now()+3600000).toISOString(), now=new Date().toISOString();
  const set=(key,value)=>records.set(key,{key,version:1,value});
  set(device,{platform:'Chrome MV3',capabilities:['browser'],expires_at:future,token_hash:digest(token)});
  set('local-task:'+task,{kind:'local_work',thread_id:thread,status:'active',session_hash:sessionHash,steps:{1:{job:jobKey}}});
  set(jobKey,{device_id:device,run_id:null,local_task_id:task,thread_id:thread,operation:'browser_open',
    status:'queued',args:{visible:true,url},created_at:now});
  const store={
    recordGet:async ({key})=>records.get(key)||null,
    recordPut:async ({key,value,version})=>{
      assert.equal(records.get(key)?.version,version);
      const row={key,version:version+1,value};records.set(key,row);return row;
    },
    pendingDeviceJobs:async id=>id===device&&records.get(jobKey).value.status==='queued'?[records.get(jobKey)]:[]
  };
  const db={async rpc(name,args){
    checks.push(name);
    if(name==='pure_admin_resolve_workspace_session'){
      assert.equal(args.p_session_hash,sessionHash);
      return {data:active?[{owner_hash:owner,role:'ADMIN',expires_at:future}]:[]};
    }
    if(name==='pure_admin_studio_get_thread'){
      assert.equal(args.p_actor_owner_hash,owner);assert.equal(args.p_thread_id,thread);
      return {data:{id:thread,model:'local/test:1b',history_version:1}};
    }
    throw Error('Unexpected RPC');
  }};
  const load=name=>{
    const module={exports:{}};
    const requireLocal=id=>{
      if(id==='node:crypto'||id==='node:path')return require(id);
      if(id==='../companion/suite-tools.cjs')return {OPERATIONS:[]};
      if(id==='./admin-auth')return {ownerHash:argument=>argument.syntheticOwner};
      if(id==='./studio-network')return {problem:(code,message,status)=>Object.assign(Error(message),{code,status,studioSafe:true})};
      if(id==='./studio-store')return {storeError:Error,createStudioStore:()=>store};
      if(id==='./studio-crypto')return {digest,sameDigest:(a,b)=>a===b};
      if(id==='./studio-background-commands')return {OPERATIONS:{}};
      if(id==='./studio-cloud-browser')return {};
      if(id==='./studio-local-effects')return effects;
      if(id==='./studio-local-session')return session;
      if(id==='./studio-devices')return devices;
      if(id==='../config/brand.json')return require(id);
      if(id==='./checkout-security')return require('../lib/checkout-security');
      throw Error('Unexpected module '+id);
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../lib/'+name+'.js'),'utf8'),
      {module,require:requireLocal,process:{env},URL,Buffer,console});
    return module.exports;
  };
  const effects=load('studio-local-effects'),devices=load('studio-devices'),session=load('studio-local-session');
  async function call(type,body){
    const res={setHeader(){},status(code){this.code=code;return this;},json(value){this.body=value;return this;}};
    // Production public handler passes neither env nor an owner's actor.
    return devices.handle({method:'POST',headers:{authorization:'Bearer '+device+'.'+token,'content-type':'application/json'},body},
      res,new URLSearchParams({studio:type}),{db});
  }
  return {call,records,checks};
}

test('public device poll claims a local visible tab with process environment and preserves receipt',async()=>{
  const f=fixture();
  const response=await f.call('device_poll',{chrome_protocol:1,extension_version:'0.3.7'});
  assert.equal(response.code,200);
  assert.equal(response.body.poll_interval_ms,4000);
  const job=response.body.job;assert.equal(job.id,jobKey);assert.equal(job.args.url,url);
  assert.equal(job.args.visible,true);assert.equal(f.records.get(jobKey).value.status,'running');
  assert.equal(f.checks.filter(name=>name==='pure_admin_resolve_workspace_session').length,2);
  const second=await f.call('device_poll',{chrome_protocol:1,extension_version:'0.3.7'});
  assert.equal(second.body.job,null);assert.equal(second.body.poll_interval_ms,12000);
  const result=await f.call('device_result',{job_id:job.id,claim_token:job.claim_token,status:'completed',
    result:{url,opened:true,visible:true,active:true,focused:true,verified:true,heading:'Example',extension_version:'0.3.7',transport:'chrome_extension'}});
  assert.equal(result.code,200);assert.equal(result.body.accepted,true);
  assert.equal(f.records.get(jobKey).value.status,'completed');
});

test('public device poll still rejects navigation after the owner logs out',async()=>{
  const f=fixture({active:false});
  const response=await f.call('device_poll',{chrome_protocol:1,extension_version:'0.3.7'});
  assert.equal(response.code,200);assert.equal(response.body.job,null);
  assert.equal(f.records.get(jobKey).value.status,'cancelled');
});
