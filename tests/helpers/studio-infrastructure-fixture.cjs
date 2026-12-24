'use strict';
const assert=require('node:assert/strict');
const {defaults}=require('../../lib/studio-compute/policy');
function infrastructureFixture(api) {
  const original=api.fetch;
  const config={configured:true,workers:[{id:'studio',online:true,health:{storage_bytes:12345678,available_bytes:20480000},seen_at:'2026-12-14T00:00:00Z'}],
    profiles:[{id:'python',worker:'studio',task:'python',engine:'sandbox',location:'local',max_usd:0,version:'v1',seconds:30,state:'ready',
      model:{name:'Python',id:'python',benchmark:{successes:2,mean_ms:800}}},{id:'video',worker:'video',task:'text-to-video',engine:'runpod',
      location:'cloud',account:'team',max_usd:0.25,estimate_usd:0.13,version:'v2',seconds:300,state:'policy_blocked',
      model:{name:'Video generation',id:'video',hardware:{required_vram_mb:24400}}}],
    jobs:[{state:'uncertain',route:{operation:'text-to-video',profile:'video',version:'v2',max_usd:0.25},id:'example-reconciliation-id',
      worker_id:'video',updated_at:'2026-12-15T00:00:00Z',code:'PROVIDER_TIMEOUT'}],events:[],
    billing:{policy:{version:4,...defaults},totals:{booked_usd:0.1,reserved_usd:0.25,estimated_usd:0.1,provider_usd:0,historical_usd:0,day_committed_usd:0.35,month_committed_usd:0.35},last_30_days:[]}};
  config.capabilities={versions:[],events:[]};
  const pkg={id:'example-package',source:'pypi',version:'1.0.0',description:'<img onerror=alert(1)>',
    link:'https://pypi.org/project/example-package/',license:'MIT'};
  const plan={...pkg,key:'pypi:example-package:example_package.upper',permission:'offline-only',
    archive:{algorithm:'sha256',checksum:'9'.repeat(64),max_bytes:1234}};
  api.fetch=async(input,options={})=>{
    const action=new URL(input,'https://www.moleculedept.com').searchParams.get('studio');
    if(action==='compute_usage'){
      const params=new URL(input,'https://www.moleculedept.com').searchParams;
      const scope=params.get('scope'),before=params.get('before');
      api.calls.push({action,scope,before});
      const first={id:'e23562ab-14de-481a-9268-6f4dab771dd6',category:'model',label:'voice/gpt-realtime-2.1-mini',
        started_at:'2026-12-15T00:00:00Z',finished_at:'2026-12-15T00:00:04Z',service:'voice',basis:'estimate',
        booked_usd:0.01,reserved_usd:0.16,counters:{input_tokens:103,output_tokens:350,audio_tokens:320}};
      const second={...first,id:'b51fb535-83bb-4f3d-b3cb-f7bd4cf7a41e',label:'compute_run_paid',service:null,
        category:'compute',operation:'text-to-video',profile:'video',booked_usd:null,reserved_usd:0.25,review:true,basis:'unresolved',counters:null};
      if(scope==='all'&&!before)return Response.json({rows:[first],next:first.id});
      return Response.json({rows:scope==='held'||before===first.id?[second]:[],next:null});
    }
    if(!['compute_overview','resource_limits','capability_search','capability_inspect','capability_plan','capability_stage'].includes(action))return original(input,options);
    api.calls.push({action,body:options.body?JSON.parse(options.body):null});
    if(action==='compute_overview')return Response.json(config);
    const {confirm,limits,version}=JSON.parse(options.body);
    assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'),'fixture');
    assert.equal(options.method,'POST');
    const body=JSON.parse(options.body);
    if(action==='capability_search') {
      assert.deepEqual(body,{query:pkg.id,source:'pypi'});
      return Response.json({results:[{source:'pypi',items:[pkg],status:'checked'}]});
    }
    if(action==='capability_inspect')return Response.json({...pkg,state:'candidate'});
    if(action==='capability_plan')return Response.json({plan,digest:'4'.repeat(64),workers:['studio'],steps:['Inspect the pinned archive','Run two isolated tests']});
    assert.equal(confirm,true);
    if(action==='capability_stage'){
      assert.equal(body.license_reviewed,true);
      assert.equal(body.digest,'4'.repeat(64));
      assert.equal(body.worker,'studio');
      assert.equal(body.entry,'example_package:upper');
      assert.equal(body.expected,'PURE');
      config.capabilities.versions.push({id:'31f651ee-ff7e-4f01-b816-37293a48f277',version:1,worker_id:'studio',
        plan,digest:body.digest,can_test:true,test_profile:'inspect',state:'candidate'});
      return Response.json(config.capabilities.versions[0]);
    }
    if (version!==config.billing.policy.version) return Response.json({error:'Conflict'},{status:409});
    config.billing.policy={...limits,version:version+1};
    return Response.json(config.billing);
  };
  return config;
}
module.exports={infrastructureFixture};
