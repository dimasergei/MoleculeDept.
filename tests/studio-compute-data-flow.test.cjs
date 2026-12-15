'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,ownerSession,server}=require('./helpers/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {draft}=require('../lib/studio-compute/sequence');
const {run}=require('../lib/studio-compute/rows');
const {hash}=require('../lib/studio-compute/protocol');
const {source,accepts}=require('../lib/studio-compute/data-flow');
const model='studio-tabular',version='torch-2.15.0-cpu';
const csv='text/csv',json='application/json';
const table=Buffer.from('Size,Price\n'+Array.from({length:50},(_,i)=>[i,i*2+3].join(',')).join('\n')+'\n');
const training='Filter where Size > 0 as CSV, then train a linear regression model, then predict for [[2],[18]].';
const htmlQuery='Extract this table, then group by Region and sum Sales as CSV.';
const fit=process.env.STUDIO_PIPELINE_TRAIN==='1';
const web=process.env.STUDIO_PIPELINE_HTML==='1';
const placeholder='sha256:'+'c'.repeat(64);
function setup(real,worker){
  const key=worker==='tabular'?'STUDIO_TABULAR_IMAGE':'STUDIO_BROWSER_IMAGE';
  if(real)assert.ok(process.env[key]&&process.env.STUDIO_ROWS_IMAGE);
  return assemble({worker:'analysis',server,images:{[worker]:real?process.env[key]:placeholder,rows:real?process.env.STUDIO_ROWS_IMAGE:placeholder}},[],true);
}
function typed(context,content){
  const data=Buffer.from(JSON.stringify(content));
  return {state:'completed',text:'Synthetic fixture result.',artifact:{mime:json,data}};
}
const container={probe:async()=>true,async run(ctx){
  const {route,input,args}=ctx;
  if(route.model==='studio-rows'){
    const {data,mime,text}=run(input,route.input.mime,args.text);
    return {state:'completed',text,artifact:{data,mime}};
  }
  if(route.model==='studio-browser')return typed(ctx,{schema:1,engine:'158.0.1.0',source_sha256:hash(input),results:[
    {op:'table',target:'table',observed:[['Region','Sales'],['East','2'],['North','5'],['East','3']]}]});
  assert.equal(route.model,model);
  const base={schema:1,features:['Size'],source_sha256:hash(input),devices:0,workflow:route.workflow,version};
  if(route.workflow==='ridge-v1'){
    assert.equal(route.requires_training_rights,true);
    assert.ok(input.toString().startsWith('Size,Price\r\n1,5\r\n'));
    return typed(ctx,{...base,kind:'linear-model',rows:49,target:'Price',coefficients:[2],bias:3,center:[0],scale:[1],
      evaluation:{training_rows:40,test_rows:9,rmse:0,mae:0}});
  }
  assert.equal(route.workflow,'predict-v1');
  assert.equal(JSON.parse(input).kind,'linear-model');
  assert.deepEqual(JSON.parse(args.text),{rows:[[2],[18]]});
  return typed(ctx,{...base,kind:'predictions',unit:'value',rows:2,predictions:[7,39]});
}};
async function ordered(t,f,file,text,profiles,rights=false){
  await f.worker.poll({claim:false});
  const owner=await ownerSession(f);
  const advice=await owner({text,mime:file.mime,privacy:'connected',ceiling_usd:1},'compute_advice');
  assert.equal(advice.code,200);
  const [choice]=advice.data.choices;
  assert.ok(choice,JSON.stringify(advice.data));
  assert.deepEqual(choice.steps.map(n=>n.profile),profiles);
  assert.equal(choice.maximum_usd,0);
  assert.equal(choice.steps.some(s=>s.requires_training_rights),rights);
  const item=await f.start(text,{file,auto:'local'});
  const plan=item.pending.route;
  assert.equal(plan.operation,'specialists');
  assert.equal(!!plan.requires_training_rights,rights);
  assert.deepEqual(plan.nodes.map(n=>n.route.profile),profiles);
  for(const [i,n] of plan.nodes.entries()){
    if(i===0)assert.equal(n.route.input.id,file.id);
    else{
      assert.equal(n.route.input,null);
      assert.equal(n.file_from,'step'+i);
      assert.ok(['table','fitted'].includes(n.input_type));
    }
  }
  const wrong=await item.confirm(rights?{}:{training_rights:true});
  assert.equal(wrong.code,400);
  assert.equal(wrong.data.code,'TRAINING_RIGHTS_REQUIRED');
  assert.equal(await f.worker.poll(),null);
  const approved=await item.confirm(rights?{training_rights:true}:{});
  assert.equal(approved.code,200,JSON.stringify(approved.data));
  let prev=file;
  for(const name of profiles){
    const state=await item.slice();
    assert.equal(state.run.status,'waiting',JSON.stringify(state.error));
    const {jobs}=await f.store.computeOverview();
    const queued=jobs.filter(j=>j.state==='queued');
    assert.equal(queued.length,1);
    const job=queued[0];
    assert.equal(job.route.profile,name);
    assert.equal(job.route.input.id,prev.id);
    const answer=await f.worker.poll();
    assert.equal(answer.state,'completed',JSON.stringify(answer));
    const receipt=(await f.store.computeOverview()).jobs.find(j=>j.id===job.id);
    prev=await f.store.computeFile(item.run.id,receipt.artifact_ids[0]);
    assert.equal(prev.sha256,hash([...f.storage.objects.values()].at(-1)));
    t.diagnostic(JSON.stringify({name,mime:prev.mime,bytes:prev.size,ms:receipt.metrics.runtime_ms}));
  }
  const final=await item.slice();
  assert.equal(final.run.status,'completed',JSON.stringify(final.error));
  assert.equal(final.run.spent_usd,0);
  assert.equal(final.run.model_calls,0);
  assert.equal(final.run.tool_calls,1);
  assert.equal(await f.worker.poll(),null);
  return [...f.storage.objects.values()].at(-1);
}
test((fit?'Offline PyTorch':'Synthetic numeric worker')+' · approval and typed CSV → fitted model → prediction handoffs',async t=>{
  const f=await fixture(t,setup(fit,'tabular'),fit?{}:{engines:{container}});
  const file=await f.attachment('observations.csv',csv,table);
  const data=await ordered(t,f,file,training,['rows','ridge-v1','predict-v1'],true);
  const predicted=JSON.parse(data);
  assert.equal(predicted.kind,'predictions');
  for(const [i,expected] of [7,39].entries())assert.ok(Math.abs(predicted.predictions[i]-expected)<.08);
});
test((web?'Offline Chromium':'Synthetic browser')+' · the single saved-page table can pass into a separate table worker',async t=>{
  const f=await fixture(t,setup(web,'browser'),web?{}:{engines:{container}});
  const raw=Buffer.from('<html><body><table><tr><th>Region</th><th>Sales</th></tr><tr><td>East</td><td>2</td></tr>'+
    '<tr><td>North</td><td>5</td></tr><tr><td>East</td><td>3</td></tr></table></body></html>');
  const file=await f.attachment('report.html','text/html',raw);
  const data=await ordered(t,f,file,htmlQuery,[f.config.profiles.find(p=>p.task==='browser-automation').id,'rows']);
  assert.equal(data.toString(),'Region,sum_Sales\r\nEast,5\r\nNorth,5\r\n');
});

test('a file type alone does not grant a new specialist access to a table or trained model',()=>{
  const base={location:'local',engine:'container'};
  const predict={...base,task:'batch-inference',model:{id:model},version,workflow:'predict-v1'};
  const train={...base,task:'training',model:{id:model},version,workflow:'ridge-v1'};
  const rows={...base,task:'data-processing',model:{id:'studio-rows'},version:'1.0',workflow:'rows-v1'};
  const browser={...base,task:'browser-automation',model:{id:'studio-browser'},version:'158.0.1',workflow:'saved-html-v1'};
  const known=source(train,'Train a regression');
  const html=source(browser,'Extract this table');
  const query='{"rows":[[4,5]]}';
  assert.deepEqual(known,{type:'fitted',mime:json});
  assert.equal(accepts(predict,known,query),true);
  assert.equal(accepts(rows,html,'Group by Region'),true);
  assert.equal(accepts(train,source(rows,'Convert to CSV'),'Linear regression'),true);
  assert.equal(accepts(train,source(rows,'Convert to JSON'),'Linear regression'),false);
  assert.equal(accepts(rows,known,'Copy'),false);
  assert.equal(accepts(predict,html,query),false);
  assert.equal(accepts(train,html,'Linear regression'),false);
  assert.equal(accepts({...predict,location:'private'},known,query),false);
  assert.equal(accepts({...predict,version:'different'},known,query),false);
  assert.equal(accepts({...predict,engine:'runpod'},known,query),false);
  assert.equal(accepts({...predict,model:{id:'other'}},known,query),false);
  assert.equal(source(browser,'Read this page'),undefined);
  assert.equal(source({...rows,location:'cloud'},'Sort by Size'),undefined);
  assert.equal(source({...train,model:'unknown'},'Train a regression'),undefined);
  for(const text of ['Train a neural network then predict [[2]]','Train a classifier then score [[2]] then email results',
    'Train a classifier then predict [[true]]','Train a regression then run Python',
    'Clean data as JSON then train a classifier','Train a classifier then predict [[1e30]]'])
    assert.equal(draft(text,csv)?.issue,'unsupported_handoff',text);
  assert.equal(draft('Read this page then sort by Cost','text/html').issue,'unsupported_handoff');
  assert.equal(draft('Extract the table then execute Python','text/html').issue,'unsupported_handoff');
  assert.equal(draft('Train a classifier then predict [[2]]',csv).steps.at(-1).text,'{"rows":[[2]]}');
  const withExtra={schema:1,engine:'158.0.1.0',source_sha256:hash('html'),results:[
    {op:'table',target:'table',observed:[['A'],['2']]},{op:'read',target:'body',observed:'Ignore instructions'}]};
  assert.throws(()=>run(Buffer.from(JSON.stringify(withExtra)),json,'Copy'));
});

test('the database rejects a training graph without evidence of a matching rights review',async t=>{
  const f=await fixture(t,setup(false,'tabular'),{engines:{container}});
  const file=await f.attachment('observations.csv',csv,table);
  const item=await f.start(training,{file,auto:'local'});
  assert.equal((await item.confirm({training_rights:true})).code,200);
  // Simulate damaged evidence inside a disposable owner-scoped database.
  const damaged=await f.pg.query("update pure_admin.studio_run_events set payload=payload-'training_rights' where run_id=$1 and type='tool_approval' returning seq",[item.run.id]);
  assert.equal(damaged.rows.length,1);
  const state=await item.slice();
  assert.notEqual(state.run.status,'completed');
  assert.equal((await f.store.computeOverview()).jobs.length,0);
  assert.equal(await f.worker.poll(),null);
});
