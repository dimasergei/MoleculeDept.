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
  api.fetch=async(input,options={})=>{
    const action=new URL(input,'https://getpurelabs.com').searchParams.get('studio');
    if(!['compute_overview','resource_limits'].includes(action))return original(input,options);
    api.calls.push({action,body:options.body?JSON.parse(options.body):null});
    if(action==='compute_overview')return Response.json(config);
    const {confirm,limits,version}=JSON.parse(options.body);
    assert.equal(new Headers(options.headers).get('x-pure-admin-csrf'),'fixture');
    assert.equal(options.method,'POST');assert.equal(confirm,true);
    if (version!==config.billing.policy.version) return Response.json({error:'Conflict'},{status:409});
    config.billing.policy={...limits,version:version+1};
    return Response.json(config.billing);
  };
  return config;
}
module.exports={infrastructureFixture};
