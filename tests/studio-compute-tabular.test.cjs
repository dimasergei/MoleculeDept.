'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {hash}=require('../lib/studio-compute/protocol');
const tables=require('../lib/studio-compute/tables');
const {classify}=require('../lib/studio-compute/registry');
const {manifest}=require('../scripts/studio-worker/gateway/pack.cjs');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {configure}=require('../scripts/studio-worker.cjs');
const image=process.env.STUDIO_TABULAR_IMAGE;
const config={server,worker:'numbers',profiles:[],bindings:{}};
for(const [workflow,task] of Object.entries(tables.workflows)){
  const id=workflow.split('-')[0];
  config.profiles.push({id,task,version:tables.cpu,model:tables.model,engine:'container',location:'local',license:'Tested CPU stack',seconds:240,max_usd:0});
  config.bindings[id]={workflow,license_reviewed:true,image:image||'sha256:'+'d'.repeat(64),memory_mb:1800,cpus:2};
}
const source=hash('test');
function record(value) {
  return Buffer.from(JSON.stringify({schema:1,features:['x'],workflow:'ridge-v1',kind:'linear-model',version:tables.cpu,
    target:'y',rows:50,source_sha256:source,devices:0,coefficients:[2],bias:1,center:[0],scale:[1],
    evaluation:{test_rows:10,training_rows:40,rmse:0,mae:0},...value}));
}
test('typed table contracts enforce backend, model identity, numeric dimensions and measured evaluation',()=>{
  const projection=configure(config);
  assert.equal(projection.profiles.length,4);
  assert.equal(classify('Train a binary classifier',{mime:'text/csv'}),'training');
  assert.equal(classify('{"rows":[[5],[7]]}',{mime:'application/json'}),'batch-inference');
  assert.equal(tables.fits({workflow:'logistic-v1',model:{id:tables.model},task:'training'},'Train a ridge model.'),false);
  const route={input:{sha256:source},model:tables.model,workflow:'ridge-v1',operation:'training',version:tables.cpu};
  tables.result(route,record({}),'application/json');
  for(const patch of [{devices:2},{version:tables.version(4)},{source_sha256:hash('other')},{scale:[0]},{scale:[1e-12]},{extra:'ignored text'},{rows:8},
    {coefficients:[1,2]},{features:['not a numeric field']},{evaluation:{test_rows:10,training_rows:50,mae:1,rmse:1}}])
    assert.throws(()=>tables.result(route,record(patch),'application/json'),{workerCode:'INVALID_TABLE'});
  assert.throws(()=>tables.profile({...projection.profiles[0],version:tables.version(2)}));
  for(const text of ['{}','{"rows":[[0]],"rows":[[1]]}','{"rows":[["x"]]}','{"rows":[[9000000001]]}','{"rows":[[5]],"exec":"x"}'])
    assert.equal(tables.input({workflow:'predict-v1'},{bytes:100,mime:'application/json'},text),false);
});
test('only a reviewed CUDA training image accepts explicit data parallelism and CPU never acquires a GPU',()=>{
  const base={stack:'cu129',mode:'pod',license_reviewed:true,workflow:'ridge-v1',
    profile:{engine:'container',task:'training',version:tables.version(2),model:tables.model,seconds:300,license:'Reviewed stack'}};
  assert.equal(manifest(base).binding.devices,2);
  const cpu={...base,mode:'offline',stack:'cpu',profile:{...base.profile,version:tables.cpu}};
  assert.equal(manifest(cpu).binding.devices,0);
  for(const patch of [{stack:'cpu'},{mode:'offline'},{profile:{...base.profile,version:tables.version(3)}},
    {workflow:'predict-v1',profile:{...base.profile,task:'batch-inference'}},{recipe:{exec:'command'}}])
    assert.throws(()=>manifest({...base,...patch}));
});
const series=Array.from({length:50},(_,i)=>[i,2*i+3]);
const csv=Buffer.from('x,y\n'+series.map(row=>row.join(',')).join('\n'));
const binary=Buffer.from(JSON.stringify({columns:['distance','eligible'],rows:series.map(([x])=>[x,x>=25?1:0])}));

if(image)test('offline CPU Work trains, evaluates and loads a numeric model, scores new rows and measures the input table',async t=>{
  const f=await fixture(t,config,{telemetry:o=>t.diagnostic(JSON.stringify(o))});
  const file=await f.attachment('training.csv','text/csv',csv);
  const saved=async(action,fields={})=>{
    const {job,run}=await action.execute(fields);
    assert.equal(run.status,'completed',JSON.stringify(job));
    assert.equal(run.spent_usd,0);
    const bytes=[...f.storage.objects.values()].at(-1);
    const data=JSON.parse(bytes);
    t.diagnostic(JSON.stringify({kind:data.kind,evaluation:data.evaluation,predictions:data.predictions,ms:job.metrics.runtime_ms}));
    return {data,id:job.artifact_ids[0]};
  };
  const train=await f.start('Train a linear regression model.',{auto:'local',file});
  assert.equal(train.pending.route.profile,'ridge');
  assert.equal((await train.confirm()).code,400);
  const ridge=await saved(train,{training_rights:true});
  assert.equal(ridge.data.source_sha256,hash(csv));
  assert.equal(ridge.data.evaluation.test_rows,10);
  assert.ok(ridge.data.evaluation.rmse<0.05);
  const pred=await saved(await f.start('{"rows":[[0],[6],[18]]}',{auto:'local',file:{id:ridge.id}}));
  for(const [i,expected] of [3,15,39].entries())assert.ok(Math.abs(pred.data.predictions[i]-expected)<0.07);
  const labels=await f.attachment('binary.json','application/json',binary);
  const classification=await f.start('Train a binary classifier',{auto:'local',file:labels});
  assert.equal(classification.pending.route.profile,'logistic');
  const trained=await saved(classification,{training_rights:true});
  assert.ok(trained.data.evaluation.accuracy>=0.8&&trained.data.evaluation.log_loss<0.5);
  const scored=await saved(await f.start('{"rows":[[1],[49]]}',{id:'predict',file:{id:trained.id}}));
  assert.ok(scored.data.predictions[0]<0.05&&scored.data.predictions[1]>0.95);
  const summary=await saved(await f.start('Summarize this numeric CSV',{auto:'local',file}));
  assert.deepEqual(summary.data.mean,[24.5,52]);
  const malformed=await f.attachment('invalid.csv','text/csv',Buffer.from('A,B\n0,1\n1,=2+4'));
  const error=await (await f.start('Summarize the CSV',{id:'numeric',file:malformed})).execute();
  assert.equal(error.job.state,'failed');
  assert.ok(!error.job.artifact_ids);
});

test('mocked two-GPU training requires measured per-device placement, rejects undersized data before provisioning and returns a verified model',async t=>{
  const {simulation}=require('./helpers/studio-runpod.cjs');
  const profile={model:tables.model,version:tables.version(2),task:'training',max_usd:0.35,estimate_usd:0.1};
  const binding={workflow:'ridge-v1',authorized:[{id:'NVIDIA A40',count:2,seconds:100,architecture:'Ampere',maxHourly:1.2}],
    workload:{architectures:['Ampere'],minimumMiB:4200,weightBytes:16384,parallel:{2:{mode:'data',peakMiB:[6100,7000]}}}};
  const costly=await simulation(t,'pod',{gpu_count:2,deployment:{profile,binding},rate:0.80});
  await assert.rejects(costly.ready,{workerCode:'NO_CAPACITY'});
  const s=await simulation(t,'pod',{gpu_count:2,deployment:{profile,binding},rate:0.55,cost:1.1,payload:packet=>{
    const data=record({features:['a','b','c','d','e','f','g'],rows:8192,scale:Array(7).fill(1),
      center:Array(7).fill(0),coefficients:Array(7).fill(1),evaluation:{training_rows:6554,test_rows:1638,rmse:0,mae:0},
      source_sha256:packet.attachment.sha256,devices:2,version:profile.version});
    return {artifact:{mime:'application/json',base64:data.toString('base64'),sha256:hash(data)}};
  }});
  const ctx=await s.context();
  assert.equal(ctx.route.quote.count,2);
  assert.equal(ctx.route.quote.hourly_micros,1100000);
  assert.equal(ctx.route.quote.minimum_mib,8050);
  const dataset=data=>{
    ctx.input=data;
    ctx.route.input={id:ctx.id,sha256:hash(data),mime:'text/csv',bytes:data.length};
    ctx.args={task:'training',text:'Train a ridge model.',file_id:ctx.id};
  };
  for(const invalid of [csv,Buffer.from('x,y\n0,=FORMULA'),Buffer.from('x,x\n0,1'),Buffer.from('x,y\n0,NaN')]){
    dataset(invalid);
    const response=await s.engine.run(ctx);
    assert.equal(response.basis,'not_started');
    assert.equal(response.code,'INVALID_DATASET');
  }
  assert.equal(s.calls.filter(c=>c.method!=='GET').length,0);
  dataset(Buffer.from('a,b,c,d,e,f,g,y\n'+'1,2,3,4,5,6,7,28\n'.repeat(8192)));
  const result=await s.engine.run(ctx);
  assert.equal(result.state,'completed',JSON.stringify(result).slice(0,180));
  assert.equal(result.metrics.gpu_count,2);
  assert.equal(JSON.parse(result.artifact.data).rows,8192);
  assert.equal(s.calls.filter(c=>c.path==='pods'&&c.method==='POST'&&c.body.gpu.count===2).length,1);
  assert.equal(s.calls.filter(c=>c.method==='DELETE').length,1);
  const mismatch=await simulation(t,'pod',{gpu_count:2,deployment:{profile:{...profile,version:tables.version(1)},binding}});
  await assert.rejects(mismatch.ready);
});

test('signed paid Work releases the entire hold for a rejected numeric input without provider writes',async t=>{
  const {simulation}=require('./helpers/studio-runpod.cjs');
  const {defaults}=require('../lib/studio-compute/policy');
  const s=await simulation(t,'pod',{deployment:{profile:{model:tables.model,task:'training',version:tables.version(1)},
    binding:{workflow:'ridge-v1'}}});
  const f=await fixture(t,s.config,{env:s.deps.env,runpodFetch:s.fetchImpl,runpodOptions:{pause:async()=>{},now:Date.now}});
  await f.store.resourceSettings({version:0,limits:{...defaults,lifetime_usd:5,daily_usd:2,monthly_usd:3,job_usd:0.25,gpu_enabled:true}});
  const file=await f.attachment('bad.csv','text/csv',Buffer.from('price,qty\n0,=FORMULA'));
  const job=await f.start('Train regression',{file,spend:0.25});
  const failed=await job.execute({training_rights:true});
  assert.equal(failed.job.code,'INVALID_DATASET');
  assert.equal(failed.job.state,'failed');
  assert.equal(s.calls.filter(c=>c.method!=='GET').length,0);
  assert.equal(failed.job.basis,'not_started');
  assert.equal(failed.run.spent_usd,0);
  const valid=await f.attachment('changed.csv','text/csv',csv);
  const changed=await f.start('Train regression',{file:valid,spend:0.25});
  const key=[...f.storage.objects.keys()].at(-1);
  f.storage.objects.set(key,Buffer.alloc(csv.length));
  const blocked=await changed.execute({training_rights:true});
  assert.equal(blocked.job.code,'INPUT_PREFLIGHT');
  assert.equal(blocked.job.basis,'not_started');
  assert.equal(blocked.run.spent_usd,0);
  assert.equal(s.calls.filter(c=>c.method!=='GET').length,0);
  const {totals}=await f.store.resourceSettings();
  for(const key of ['booked_usd','estimated_usd','provider_usd','reserved_usd'])assert.equal(totals[key],0,key);
});

test('one numeric CPU proof must demonstrate all four exact tasks on the reviewed image and limits',()=>{
  const {key,verify}=require('../scripts/studio-worker/numeric-proof.cjs');
  const binding={workflow:'ridge-v1',image:'sha256:'+'2'.repeat(64),memory_mb:1800,cpus:2};
  const p={workflow:binding.workflow,task:'training',version:tables.cpu,model:{id:tables.model},location:'local',engine:'container'};
  const k=key(p,binding);
  assert.ok(k);
  for(const [workflow,task] of Object.entries(tables.workflows))
    assert.equal(key({...p,workflow,task},{...binding,workflow}),k);
  for(const more of [{task:'data-processing'},{location:'private'},{workflow:'logistic-v1'},
    {version:tables.version(1)},{engine:'runpod'},{model:{id:'other'}}])assert.equal(key({...p,...more},binding),undefined);
  for(const change of [{cpus:1},{memory_mb:2048},{image:'sha256:'+'1'.repeat(64)}])
    assert.notEqual(key(p,{...binding,...change}),k);
  const input=binary=>hash('x,y\n'+Array.from({length:20},(_,i)=>[i,binary?Number(i>=10):i*2+3].join(',')).join('\n')+'\n');
  const model={schema:1,version:tables.cpu,devices:0,kind:'linear-model',rows:20,features:['x'],target:'y',
    coefficients:[1],bias:3,center:[2],scale:[1]};
  const pack=body=>{
    const bytes=Buffer.from(JSON.stringify(body));
    return {mime:'application/json',base64:bytes.toString('base64'),sha256:hash(bytes)};
  };
  const a=pack({...model,workflow:'ridge-v1',source_sha256:input(false),evaluation:{training_rows:16,test_rows:4,rmse:.01,mae:.01}});
  const b=pack({...model,workflow:'logistic-v1',source_sha256:input(true),evaluation:{training_rows:16,test_rows:4,accuracy:1,log_loss:.04}});
  const c={schema:1,version:tables.cpu,devices:0,kind:'predictions',rows:2,features:['x'],workflow:'predict-v1',
    unit:'value',source_sha256:a.sha256,predictions:[7,39]};
  const d=pack({schema:1,version:tables.cpu,devices:0,kind:'numeric-summary',rows:20,features:['x','y'],
    workflow:'numeric-summary-v1',source_sha256:input(false),minimum:[0,3],maximum:[19,41],mean:[9.5,22],stddev:[Math.sqrt(33.25),Math.sqrt(133)]});
  const checks={'ridge-v1':a,'logistic-v1':b,'predict-v1':pack(c),'numeric-summary-v1':d};
  assert.equal(verify(checks),true);
  for(const item of [null,{}, {...checks,foo:d},{...checks,'logistic-v1':a},{...checks,'ridge-v1':{...a,sha256:d.sha256}},
    {...checks,'predict-v1':pack({...c,predictions:[7,7]})},{...checks,'predict-v1':pack({...c,source_sha256:b.sha256})}])
    assert.throws(()=>verify(item));
});
