'use strict';

// Exercise the shipped command in another process. The only test credentials
// available to it are a random worker secret and a private loopback CA.
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {once,EventEmitter}=require('node:events');
const {execFile}=require('node:child_process');
const exec=require('node:util').promisify(execFile);
const {database}=require('./helpers/studio-compute-db.cjs');
const {ownerSession}=require('./helpers/studio-worker.cjs');
const endpoint=require('../api/customer-config.js');
const studio=require('../lib/admin-studio.js');
const cli=path.resolve(__dirname,'../scripts/studio-worker.cjs');
const question='What is six multiplied by seven? Respond with only the number.';
const actual=process.env.STUDIO_TEST_OLLAMA_DIGEST;

async function listen(t,server,scheme){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return scheme+'://127.0.0.1:'+server.address().port;
}
async function body(req){
  const data=[];
  for await(const chunk of req)data.push(chunk);
  return JSON.parse(Buffer.concat(data).toString('utf8'));
}

test('independent worker CLI verifies TLS, joins Work, retries a lost acknowledgement and executes once', {timeout:200000},async t=>{
  const f=await database(t);
  const owner=await ownerSession(f);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-worker-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const key=path.join(dir,'server.key'),cert=path.join(dir,'localhost.crt'),file=path.join(dir,'config.json');
  await exec('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','1','-subj','/CN=127.0.0.1',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert]);
  const secret=randomBytes(32).toString('base64url');
  const model=actual?'studio-qwen-smoke:latest':'local-fixture:latest',sha256=actual||'a'.repeat(64);
  const ops=[],issues=[],observed=new EventEmitter();
  let completions=0;
  const origin=actual?'http://127.0.0.1:11458':await listen(t,require('node:http').createServer(async(req,res)=>{
    try{
      assert.equal(req.headers.authorization,undefined);
      const send=value=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value));
      if(req.url==='/api/status')return send({cloud:{disabled:true}});
      if(req.url==='/api/tags')return send({models:[{name:model,size:1024,digest:sha256}]});
      const data=await body(req);
      assert.equal(data.model,model);
      if(req.url==='/api/show')return send({capabilities:['completion'],model_info:{'general.architecture':'qwen2','qwen2.context_length':2048}});
      assert.equal(req.url,'/api/chat');
      assert.deepEqual(data.messages,[{role:'user',content:question}]);
      completions++;
      return send({model,message:{role:'assistant',content:'42'},done:true,eval_count:1,prompt_eval_count:15});
    }catch(error){issues.push(error);res.writeHead(400).end();}
  }),'http');
  // Preserve the production API dispatch, envelope verifier, SQL grants and
  // receipts. Inject only the synthetic admin environment and database.
  const original=studio.handle;
  t.mock.method(studio,'handle',(req,res,params)=>original(req,res,params,{env:f.env,db:f.db}));
  const server=await listen(t,require('node:https').createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},async(req,res)=>{
    try{
      assert.equal(req.url,'/api/customer-config?studio=compute_worker');
      assert.equal(req.method,'POST');
      for(const name of ['cookie','authorization','origin'])assert.equal(req.headers[name],undefined);
      req.body=await body(req);
      const {body:{op},nonce}=JSON.parse(req.body.message);
      assert.equal(JSON.stringify(req.body).includes(secret),false);
      res.status=n=>{res.statusCode=n;return res;};
      res.json=value=>{
        assert.match(res.getHeader('Cache-Control'),/no-store/);
        ops.push({op,nonce,status:res.statusCode});
        if(op==='finish'&&ops.filter(row=>row.op==='finish').length===1){
          // Drop the first response after the SQL settlement has committed.
          assert.equal(value.state,'completed');
          return res.destroy();
        }
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify(value),()=>observed.emit(op,res.statusCode));
      };
      await endpoint(req,res);
    }catch(error){issues.push(error);res.destroy();}
  }),'https');
  const enrollment=path.resolve(__dirname,'../scripts/studio-worker/ollama.cjs');
  const installed=JSON.parse((await exec(process.execPath,[enrollment,'discover',origin],{env:{},timeout:20000})).stdout);
  assert.ok(installed.some(entry=>entry.model===model&&entry.sha256===sha256&&entry.status==='installed'));
  const review=path.join(dir,'review.json');
  await fs.writeFile(review,JSON.stringify({worker:'independent',server,origin,profiles:[
    {id:'reader',task:'text-generation',model,sha256,license:'Apache-2.0',license_reviewed:true,
      context_length:2048,max_output:64,seconds:60}]}),{mode:0o600});
  const generated=await exec(process.execPath,[enrollment,'prepare',review],{env:{},timeout:70000});
  const config=JSON.parse(generated.stdout);
  assert.match(config.bindings.reader.compatibility.sha256,/^[a-f0-9]{64}$/);
  if(!actual){assert.equal(completions,1);completions=0;}
  await fs.writeFile(file,generated.stdout,{mode:0o600});
  const env={NODE_EXTRA_CA_CERTS:cert,STUDIO_COMPUTE_SECRET:secret};
  async function call(mode,override={}){
    const result=await exec(process.execPath,[cli,mode,file],{env:{...env,...override},timeout:80000});
    assert.equal((result.stdout+result.stderr).includes(secret),false);
    assert.doesNotMatch(result.stdout+result.stderr,/127\.0\.0\.1|multiplied|BEGIN PRIVATE/);
    return JSON.parse(result.stdout);
  }
  const profiles=await call('profiles');
  assert.equal(profiles[0].worker,'independent');
  assert.equal(profiles[0].binding_hash.length,64);
  assert.equal(profiles[0].origin,undefined);
  f.env.STUDIO_COMPUTE_PROFILES=JSON.stringify(profiles);
  f.env.STUDIO_COMPUTE_WORKERS=JSON.stringify({independent:secret});
  assert.deepEqual(await call('check'),{ready:['reader'],configured:1});
  await assert.rejects(call('once',{NODE_EXTRA_CA_CERTS:''}),{code:1});
  assert.equal(ops.length,0);
  await assert.rejects(call('once',{STUDIO_COMPUTE_SECRET:randomBytes(32).toString('base64url')}),{code:1});
  assert.deepEqual(ops.map(row=>row.status),[401]);
  assert.deepEqual(await call('once'),{state:'idle'});
  const thread=await f.rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'Worker',p_focus:'general',p_model:'fixture',p_context:''});
  const perform=async(action,args)=>{
    const res=await owner({request_id:randomUUID(),...args},action,'POST',false,{provider:{catalog:assert.fail}});
    assert.equal(res.code,200,res.data?.code);
    return res;
  };
  const start=await perform('run_start',{mode:'work',thread_id:thread.id,thread_version:thread.version,
    message:{text:question,attachment_ids:[]},enabled_connection_ids:[],
    routing:{mode:'fixed_free',model_id:'studio-compute/local',allow_paid:false,budget_usd:0}});
  const event=start.frames.find(frame=>frame.includes('event: run_started\n'));
  assert.ok(event);
  const {run_id}=JSON.parse(event.split('data: ')[1]).payload;
  const read=()=>f.store.getRun({runId:run_id});
  const pending=(await read()).checkpoint.pending_approval;
  assert.equal(pending.route.profile,'reader');
  assert.deepEqual(await call('once'),{state:'idle'});
  assert.equal((await f.store.computeOverview()).jobs.length,0);
  await perform('run_approve',{run_id,step_key:pending.review_key,decision:'approve'});
  await perform('run_continue',{run_id});
  assert.deepEqual(await call('once'),{state:'completed'});
  assert.deepEqual(await call('once'),{state:'idle'});
  await perform('run_continue',{run_id});
  const result=await read();
  assert.equal(result.run.status,'completed');
  assert.match(result.checkpoint.output_text.trim(),/^42[.!]?$/);
  assert.equal(result.run.model_calls,0);
  const {jobs}=await f.store.computeOverview();
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].state,'completed');
  assert.equal(jobs[0].cost_usd,0);
  assert.equal(ops.filter(row=>row.op==='start').length,1);
  assert.deepEqual(ops.filter(row=>row.op==='finish').map(row=>row.status),[200,200]);
  assert.equal(new Set(ops.map(row=>row.nonce)).size,ops.length);
  if(!actual)assert.equal(completions,1);
  // A supervising service must be able to terminate a long-running poller
  // without a new claim, an unhandled rejection or a forced kill.
  const idle=once(observed,'poll',{signal:AbortSignal.timeout(20000)});
  const daemon=require('node:child_process').spawn(process.execPath,[cli,'serve',file],{env,stdio:'ignore'});
  const ended=once(daemon,'close',{signal:AbortSignal.timeout(25000)});
  t.after(()=>{if(daemon.exitCode===null&&daemon.signalCode===null)daemon.kill('SIGKILL');});
  assert.deepEqual(await Promise.race([idle,ended]),[200]);
  daemon.kill('SIGTERM');
  assert.deepEqual(await ended,[0,null]);
  assert.equal(ops.filter(row=>row.op==='start').length,1);
  assert.deepEqual(issues,[]);
  t.diagnostic(JSON.stringify({transport:'https',engine:actual?'ollama':'fixture',mode:'once',
    input_tokens:jobs[0].metrics.input_tokens,output_tokens:jobs[0].metrics.output_tokens,answer:'42',cost_usd:0}));
});
