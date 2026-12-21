'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {read}=require('../lib/studio-search-performance');
const GA='https://analyticsdata.googleapis.com/mcp/v1', SC='https://searchconsole.googleapis.com/mcp';
const SITE='https://getpurelabs.com/', DOMAIN='sc-domain:getpurelabs.com';
const NOW={now:Date.parse('2026-12-21T07:00:00Z')}; // previous day in California
const saved=(key,endpoint,extra={})=>({key,value:{state:'connected',cost_kind:'free',auth_type:'oauth',
  endpoint,secret:'never-expose',...extra}});
const rows=[saved('search',SC),saved('analytics',GA)];
const payload=data=>({content:{structuredContent:data,isError:false},side_effect:false});
const result=(keys=[],clicks=0)=>({keys,clicks,impressions:100,ctr:clicks/100,position:3});
const sites=[{site_url:DOMAIN,permission:'siteOwner'},{site_url:SITE,permission:'siteRestrictedUser'}];
function mock(calls=[], override=()=>null) {
  return async (id,tool,args,deps)=>{
    calls.push({id,tool,args,guard:deps.reportingOnly});
    const answer=override(tool,args,id);
    if(answer) return answer;
    if(tool==='list_pure_sites')return payload({sites});
    const current=args.end_date==='2026-12-16';
    const key=args.dimensions[0];
    if(tool==='query_search_analytics') {
      if(!key)return payload({rows:[result([],current?0:12)]});
      const items=key==='page'?[
        SITE+'research-tools',SITE+'research-tools',SITE+'admin',SITE+'admin-studio.html',
        SITE+'account/user',SITE+'research-tools/secret-key',SITE+'research-tools?token=never-expose',
        'https://other.org/',SITE+'research-tools/%2fprivate',
        SITE+(current?'research-glossary':'research-documentation')
      ]:['pure labs', 'how to read a certificate of analysis','someone@example.test','Jane Doe',
        '555 555 5555', 'password never-expose', '<iframe>', 'private', 'getpurelabs.com/?token=never-expose'];
      return payload({rows:items.map(item=>result([item],2))});
    }
    const dimensions=key?['Organic Search']:[];
    const metrics=['0.5','45','80','100'];
    return payload({metric_headers:['keyEvents','engagedSessions','activeUsers','sessions'].map(name=>({name})),
      dimension_headers:args.dimensions,rows:[{dimensions,metrics},...(key?[{dimensions:['never-expose'],metrics}]:[])]});
  };
}

test('fixed adjacent complete Pacific windows, official tools and property, no external settings',async()=>{
  const calls=[];
  const data=await read({...NOW,site:'ignore',property:'ignore'},mock(calls),rows);
  assert.deepEqual(data.current,{start:'2026-11-19',end:'2026-12-16'});
  assert.deepEqual(data.previous,{start:'2026-10-22',end:'2026-11-18'});
  assert.equal(data.gsc.status,'ok');
  assert.equal(data.ga4.status,'ok');
  assert.equal(data.ga4.property,'properties/567971585');
  assert.equal(data.gsc.site,SITE);
  assert.equal(calls.length,11);
  for(const {guard,id,tool,args} of calls) {
    assert.deepEqual(guard,{id,endpoint:id==='search'?SC:GA,tool});
    if(tool==='list_pure_sites'){assert.deepEqual(args,{});continue;}
    const period=[data.current,data.previous].find(p=>p.start===args.start_date);
    assert.equal(args.end_date,period.end);
    assert.equal(args.limit,args.dimensions.length?100:1);
    if(id==='search'){
      assert.equal(tool,'query_search_analytics');
      assert.equal(args.search_type,'web');
      assert.equal(args.site_url,SITE);
    } else {
      assert.equal(tool,'run_report');
      assert.deepEqual(args.metrics,['sessions','activeUsers','engagedSessions','keyEvents']);
      assert.equal('property' in args,false);
    }
  }
  for(const {end} of [data.current,data.previous]){
    assert.deepEqual(calls.filter(c=>c.args.end_date===end).map(c=>c.args.dimensions.join()).sort(),
      ['','','page','query','sessionDefaultChannelGroup']);
  }
  assert.equal(data.gsc.current.clicks,0);
  assert.equal(data.gsc.previous.ctr,0.12);
  assert.equal(data.gsc.pages.length,3);
  assert.equal(data.gsc.pages.find(p=>p.page.endsWith('glossary')).previous,null);
  assert.equal(data.gsc.pages.find(p=>p.page.endsWith('documentation')).current,null);
  assert.deepEqual(data.gsc.queries.map(r=>r.query),['how to read a certificate of analysis','pure labs']);
  assert.deepEqual(data.ga4.current,{sessions:100,activeUsers:80,engagedSessions:45,keyEvents:0.5});
  assert.deepEqual(data.ga4.channels,[{channel:'Organic Search',current:data.ga4.current,previous:data.ga4.previous}]);
  assert.doesNotMatch(JSON.stringify(data),/never-expose|private|token|iframe|other\.org|Jane Doe|555|admin|@/);
});

test('missing data remains null and a domain grant can be used alone',async()=>{
  const data=await read(NOW,mock([],tool=>payload(tool==='list_pure_sites'?{sites:sites.slice(0,1)}:{rows:[]})),rows);
  assert.equal(data.gsc.site,DOMAIN);
  assert.equal(data.gsc.current,null);
  assert.equal(data.ga4.previous,null);
  assert.deepEqual(data.ga4.channels,[]);
  assert.deepEqual(data.gsc.pages,[]);
});

test('unbound, duplicate, restricted or unverified grants never invoke a tool',async()=>{
  for(const extra of [{state:'error'},{cost_kind:'paid'},{auth_type:'bearer'},{openapi:{}},
    {allowed_tools:[]},{pending_endpoint:'x'},{pending_allow_writes:false}]){
    const calls=[];
    const report=await read(NOW,mock(calls),[saved('s',SC,extra),saved('a',GA,extra)]);
    assert.equal(report.gsc.status,'disconnected');
    assert.equal(report.ga4.status,'disconnected');
    assert.equal(calls.length,0);
  }
  const calls=[];
  await read(NOW,mock(calls),[...rows,...rows]);
  await read(NOW,mock(calls),[saved('fake',SC+'?bad'),saved('other',GA+'/')]);
  assert.equal(calls.length,0);
});

test('Google errors and invalid query metrics fail closed without discarding valid GA data',async()=>{
  for(const bad of [
    ()=>{throw Error('never-expose')},
    ()=>({side_effect:true,content:{structuredContent:{sites}}}),
    ()=>({content:{isError:true,structuredContent:{sites}}}),
    ()=>payload({sites:[{site_url:SITE,permission:'siteUnverifiedUser'}]}),
    tool=>tool==='query_search_analytics'?payload({rows:[{...result(),ctr:15}]}):null
  ]){
    const report=await read(NOW,mock([], (tool,args,id)=>id==='search'?bad(tool):null),rows);
    assert.equal(report.gsc.status,'unavailable');
    assert.equal(report.ga4.status,'ok');
    assert.doesNotMatch(JSON.stringify(report),/never-expose/);
  }
});

test('malformed GA headers are withheld and conflicting page labels are omitted',async()=>{
  const report=await read(NOW,mock([], (tool,args)=>{
    if(tool==='run_report')return payload({rows:[{dimensions:[],metrics:['100']}]});
    if(args.dimensions?.[0]==='page')return payload({rows:[result([SITE],4),result([SITE],1)]});
  }),rows);
  assert.equal(report.ga4.status,'unavailable');
  assert.deepEqual(report.gsc.pages,[]);
  assert.equal(report.gsc.status,'ok');
});
