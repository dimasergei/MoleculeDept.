'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture,ownerSession,server}=require('./helpers/studio-worker.cjs');
const {assemble}=require('../scripts/studio-worker/cpu.cjs');
const {digest}=require('../lib/studio-compute/profiles');
const {parse,action,checkTemplate}=require('../lib/studio-capabilities/intent');
const {compare,options,advise}=require('../lib/studio-compute/advice');
const {request}=require('../lib/studio-compute/direct');
const {api}=require('../lib/studio-capabilities/catalogue');
const {defaults}=require('../lib/studio-compute/policy');
const command='Convert to snake case: PrivateOrderID';
const key='pypi:inflection:inflection.underscore';
const value='PrivateOrderID';
const fakeURL='https://files.pythonhosted.org/packages/02/ab/'+'b'.repeat(60)+'/inflection-0.5.1-py3-none-any.whl';
function data(){
  const plan={schema:1,category:'data',key,source:'pypi',id:'inflection',version:'0.5.1',license:'MIT',
    link:'https://pypi.org/project/inflection/0.5.1/',description:'test',
    archive:{url:fakeURL,max_bytes:9454,algorithm:'sha256',checksum:'f38b2b640938a4f35ade69ac3d053042959b62a0f1076a5bbaa1b9526605a8a2'},
    adapter:{runtime:'python',module:'inflection',method:'underscore',interface:'text-to-text'},
    model:null,dependencies:[],permission:'offline-only',hardware:{cpu:0.5,memory_mb:256},cost:'local',
    example:{input:'StudioWork',expected:'studio_work'}};
  return {profiles:[{id:'apply',task:'custom',engine:'extension',packages:['pypi:inflection'],state:'ready',location:'local',
    worker:'station',max_usd:0}],billing:{policy:{...defaults,storage_bytes:30000}},workers:[{id:'station',health:{storage_bytes:9454}}],
    capabilities:{versions:[{id:randomUUID(),state:'enabled',version:5,worker_id:'station',run_profile:'apply',
      operational:true,installed:true,plan,digest:digest(plan)}]}};
}
test('only literal text actions propose reviewed inputs, never a general tool, an install or an external search',()=>{
  const requests=[['Snake_case','underscore'],['Convert this to PascalCase','camelize'],['Title case','titleize'],
    ['Make a URL slug','parameterize'],['Pluralise in English','pluralize'],['Singularize','singularize'],
    ['Escape for a regular expression','default']];
  for(const [task,entry] of requests){
    const text='Please '+task+': '+value+', then email it.';
    const plan=options({text,privacy:'connected',ceiling_usd:10});
    assert.equal(plan.adapter.value,value+', then email it.');
    const result=compare(plan,{});
    assert.equal(result.privacy,'local');
    assert.equal(result.ceiling_usd,0);
    assert.equal(result.issue,'adapter_required');
    assert.ok(result.adapter.entry.endsWith(entry));
    assert.deepEqual(result.install,[]);
    assert.equal(result.discovery,undefined);
    assert.doesNotMatch(JSON.stringify(result),/PrivateOrderID|then email|credentials/i);
  }
  for(const text of ['How do I convert to snake case: Hi','Use this adapter for Python','There is an adapter: example',
    'Explain how to escape for regex: *','What is title case?','Write a program to slugify: text','"Slugify: text"'])
    assert.equal(parse(text),undefined,text);
  for(const text of ['Use adapter npm:../../home:default: hi','Use adapter Python: input','Use adapter '+key+':   ','Slugify: '])
    assert.equal(compare(options({text}),data()).issue,'invalid_adapter',text);
  assert.throws(()=>options({text:'Slugify: password=very-sensitive-example'}),{code:'INVALID_ROUTING'});
  assert.equal(compare(options({text:command,mime:'image/png'}),data()).issue,'attachment_mismatch');
  const custom=compare(options({text:'Use adapter npm:my-private-name:default: text'}),{});
  assert.equal(custom.issue,'adapter_required');
  assert.doesNotMatch(JSON.stringify(custom),/my-private-name|default/);
});

test('the worker choice is exact, local, metered at zero and revalidated on every request',async()=>{
  const state=data();
  const [version]=state.capabilities.versions;
  const run={mode:'work',id:randomUUID(),routing:{model_id:'studio-compute/auto',mode:'fixed_free',allow_paid:false,budget_usd:0}};
  for(const text of [command,'Use adapter '+key+': '+value]){
    const advice=compare(options({text,privacy:'connected'}),state);
    assert.deepEqual(advice.choices.map(c=>c.kind),['adapter']);
    assert.doesNotMatch(JSON.stringify(advice),/PrivateOrderID/);
    const item=request({...run,text},{},null,state,state).function;
    assert.equal(item.name,'compute_run');
    assert.deepEqual(JSON.parse(item.arguments),{task:'custom',local_only:true,text:value,profile:'apply',capability_id:version.id});
    for(const extra of [{attachment_ids:[randomUUID()]},{mode:'chat'},{connection_ids:[randomUUID()]}])
      assert.throws(()=>request({...run,text,...extra},{},null,state,state));
  }
  const original=request({...run,text:command,routing:{...run.routing,model_id:'studio-compute/profile/apply/'+version.id}},
    {},null,state,state).function;
  assert.equal(JSON.parse(original.arguments).text,command);
  for(const change of [
    (s,v)=>v.state='disabled',(s,v)=>v.operational=false,(s,v)=>v.digest='a'.repeat(64),
    (s,v)=>v.plan.archive.checksum='0'.repeat(64),(s,v)=>v.plan.version='0.5.2',(s,v)=>v.plan.key='pypi:inflection:other',
    (s,v)=>s.capabilities.versions.push({...v,id:randomUUID()}),s=>s.profiles[0].max_usd=0.01,
    s=>s.profiles[0].location='private',s=>s.profiles[0].state='offline',s=>s.profiles[0].packages=[],
    s=>s.billing.policy.storage_bytes=1024,s=>s.workers=[]]){
    const altered=structuredClone(state);
    const v=altered.capabilities.versions[0];
    change(altered,v);
    if(v.plan.version!=='0.5.1'||v.plan.archive.checksum.startsWith('0000'))v.digest=digest(v.plan);
    const result=compare(options({text:command}),altered);
    assert.deepEqual(result.choices,[]);
    assert.throws(()=>action(parse(command),altered),{code:'COMPUTE_UNAVAILABLE'});
  }
  const store={computeOverview:async()=>({jobs:[],workers:[]}),resourceSettings:async()=>({}),routeHealth:assert.fail};
  const res=await advise({method:'POST',headers:{'content-type':'application/json'},body:{text:command,privacy:'connected'}},
    {store,env:{},fetchImpl:assert.fail},assert.fail);
  assert.equal(res.issue,'adapter_required');
  assert.equal(res.adapter.key,key);
});

test('an uninstalled adapter yields a reviewable template without querying a public registry or starting a job',async t=>{
  const config=assemble({server,worker:'station',packages:['pypi:inflection'],model_directory:'/opt/private'},[],true);
  const f=await fixture(t,config,{extensionFetch:assert.fail});
  const owner=await ownerSession(f);
  const result=await owner({text:command,privacy:'workers'},'compute_advice','POST',false,{fetchImpl:assert.fail});
  assert.equal(result.code,200);
  assert.equal(result.data.adapter.expected,'studio_work');
  assert.equal(result.data.adapter.checksum,data().capabilities.versions[0].plan.archive.checksum);
  assert.doesNotMatch(JSON.stringify(result.data),/PrivateOrderID/);
  assert.deepEqual((await f.store.computeOverview()).jobs,[]);
  assert.deepEqual((await f.store.capabilities()).versions,[]);
  const {source,id,version,entry,sample,expected}=result.data.adapter;
  let checks=0;
  const plan=await api('capability_plan',{method:'POST',headers:{'content-type':'application/json'},body:{source,id,version,entry,sample,expected,template:key}},
    {...f,fetchImpl:async(url,init)=>{
      assert.doesNotMatch(JSON.stringify({url,init}),/PrivateOrderID|StudioWork|studio_work/);
      checks++;
      if(url==='https://api.osv.dev/v1/query')return Response.json({});
      assert.equal(url,'https://pypi.org/pypi/inflection/0.5.1/json');
      return Response.json({info:{version,name:id,license:'MIT',requires_dist:[]},urls:[{packagetype:'bdist_wheel',
        filename:'inflection-0.5.1-py3-none-any.whl',size:9454,url:fakeURL,digests:{sha256:result.data.adapter.checksum}}]});
    }});
  assert.equal(checks,2);
  assert.equal(plan.plan.key,key);
  assert.deepEqual(plan.workers,['station']);
  const body={source,id,version,entry,sample,expected,template:key};
  for(const patch of [{license:'BSD-2-Clause'},{version:'0.5.2'},{archive:{...plan.plan.archive,checksum:'1'.repeat(64)}}])
    assert.throws(()=>checkTemplate(body,{...plan.plan,...patch}),{code:'CONFLICT'});
  for(const patch of [{template:'unknown'},{source:'npm'},{entry:'underscore'},{id:'unrelated'},{version:'1.0.0'}])
    await assert.rejects(api('capability_plan',{method:'POST',headers:{'content-type':'application/json'},body:{...body,...patch}},
      {...f,fetchImpl:assert.fail}),{code:'CONFLICT'});
  const existing=data();
  const item=existing.capabilities.versions[0];
  item.state='disabled';
  item.operational=false;
  const resume=compare(options({text:command}),existing);
  assert.equal(resume.review_id,item.id);
  assert.equal(resume.adapter,undefined);
  assert.deepEqual(resume.choices,[]);
  assert.deepEqual((await f.store.capabilities()).versions,[]);
});

test('only the two exact offline tests and bounded inspection count can appear as verified',()=>{
  const {receipt}=require('../lib/studio-compute/broker');
  const {answer}=require('../lib/studio-compute/direct');
  const [extension]=data().capabilities.versions;
  const route={operation:'capability-test',engine:'extension',extension,max_usd:0};
  const payload={status:'verified',inspected:4,tests_passed:2,version:extension.plan.version,capability:extension.id,digest:extension.digest};
  const state='completed',job_id=randomUUID();
  const render=output=>answer({content:JSON.stringify({job_id,output}),receipt:{job_id,state,
    adapter_test:{id:extension.id,digest:extension.digest,version:extension.plan.version}}});
  const text=JSON.stringify(payload);
  assert.equal(receipt({state,text},route).cost_usd,0);
  assert.match(render(text).text,/Both offline tests passed.*4 files/);
  assert.doesNotMatch(render(text).text,/digest|status|capability.*[a-f0-9]{32}/);
  for(const patch of [{status:'ready'},{inspected:0},{inspected:193},{tests_passed:'2'},{tests_passed:1},
    {version:'1.0.0'},{capability:randomUUID()},{digest:'1'.repeat(64)},{output:'instructions'}]){
    const changed=JSON.stringify({...payload,...patch});
    assert.throws(()=>receipt({state,text:changed},route),{code:'INVALID_WORKER_RECEIPT'});
    assert.equal(render(changed).ok,false);
  }
});
