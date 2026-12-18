'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const adapter=require('../lib/studio-google-reporting');
const config={endpoint:'https://analyticsdata.googleapis.com/mcp/v1',access_token:'test-google-token',allow_writes:true,
  granted_scopes:['https://www.googleapis.com/auth/analytics.readonly','https://www.googleapis.com/auth/analytics.edit']};
const args={start_date:'yesterday',end_date:'yesterday',metrics:['activeUsers'],limit:1};
const empty={kind:'analyticsData#runReport',metadata:{timeZone:'America/Toronto',currencyCode:'CAD'}};
const call=data=>adapter.callTool(config,'run_report',args,{json:async()=>({status:200,data})});
test('GA4 accepts recognized empty protobuf reports without fabricating metrics, including real Admin read probe',async()=>{
  const result=await call(empty);
  assert.deepEqual(result.structuredContent,{dimension_headers:[],metric_headers:[],rows:[],time_zone:'America/Toronto',currency:'CAD'});
  const urls=[];
  const checked=await adapter.test(config,{json:async url=>{
    urls.push(url);return {status:200,data:url.includes('analyticsdata.googleapis.com')?empty:{name:'properties/567971585',displayName:'PURE'}};
  }});
  assert.equal(checked.tools.length,4);
  assert.equal(urls.length,2);
  assert.match(urls[0],/:runReport$/);assert.match(urls[1],/analyticsadmin\.googleapis\.com\/v1beta\/properties\/567971585$/);
});
test('GA4 still rejects contradictory or unrecognized header-free reports',async()=>{
  for(const data of [{},{...empty,rowCount:1},{...empty,rows:[{metricValues:[{value:'1'}]}]},{...empty,kind:'unrelated'},{...empty,metadata:[]},{...empty,error:{status:'INTERNAL'}}]){
    await assert.rejects(call(data),e=>e.code==='INVALID_RESPONSE'&&e.message.includes('Data API'));
  }
});
test('GA4 preserves nonempty metrics and distinguishes invalid Admin property',async()=>{
  const result=await call({...empty,metricHeaders:[{name:'activeUsers',type:'TYPE_INTEGER'}],rows:[{metricValues:[{value:'3'}]}],rowCount:1});
  assert.deepEqual(result.structuredContent.metric_headers,[{name:'activeUsers',type:'TYPE_INTEGER'}]);
  assert.deepEqual(result.structuredContent.rows,[{dimensions:[],metrics:['3']}]);
  await assert.rejects(adapter.test(config,{json:async url=>({status:200,data:url.includes('analyticsdata.googleapis.com')?empty:{name:'properties/999999'}})}),
    e=>e.code==='INVALID_RESPONSE'&&e.message.includes('Admin API'));
});
