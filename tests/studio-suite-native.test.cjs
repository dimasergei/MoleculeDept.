'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const suite=require('../companion/suite-tools.cjs');
function fixture(){const calls=[];const fetchImpl=async(url,opts)=>{
calls.push([url,opts]);
const history=[{id:7,url:'https://getpurelabs.com/',state:'Running'},{id:2,url:'https://other.example/'}];
const data=url.endsWith('/openapi.json')?{}:url.endsWith('/api/audit')?(opts.method==='POST'?{id:7}:history):url.includes('/stop')?{state:'Stopped'}:{message:'report',token:'secret'};
return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
};return {calls,fetchImpl};}
test('catalog and report are native fixed-route calls',async()=>{const ctx=fixture();const cat=await suite.execute('suite_catalog',{},ctx);assert.equal(cat.report_keys.length,57);assert.ok(cat.report_keys.includes('quality'));const report=await suite.execute('suite_read',{name:'report',report:'quality'},ctx);assert.equal(report.data.message,'report');assert.equal(report.data.token,undefined);assert.equal(ctx.calls[1][0],'http://127.0.0.1:8000/api/intelligence/command');});
test('reject arbitrary URL, unapproved operation, other project, excessive crawl',async()=>{const ctx=fixture();assert.throws(()=>suite.validate('suite_catalog',{url:'http://localhost:5000'}));assert.throws(()=>suite.validate('suite_read',{name:'report',report:'grow'}));assert.throws(()=>suite.validate('suite_read',{name:'audit_page',id:1,url:'https://other.example/'}));assert.throws(()=>suite.validate('suite_audit_start',{max_urls:501}));const rows=await suite.execute('suite_read',{name:'audit_history'},ctx);assert.equal(rows.data.length,1);await assert.rejects(()=>suite.execute('suite_read',{name:'audit_report',id:2},ctx));});
test('VPN approval is local, audit start returns ID and only owned running audit cancels',async()=>{const ctx=fixture();await assert.rejects(()=>suite.execute('suite_audit_start',{}, {...ctx,networkConsent:async()=>false}));assert.equal(ctx.calls.length,0);let tracked;const started=await suite.execute('suite_audit_start',{max_urls:5},{...ctx,networkConsent:async()=>true,trackAudit:async id=>tracked=id});assert.equal(started.id,7);assert.equal(tracked,7);assert.equal(JSON.parse(ctx.calls[0][1].body).max_urls,5);await assert.rejects(()=>suite.execute('suite_audit_cancel',{id:7},{...ctx,ownsAudit:async()=>false}));const cancelled=await suite.execute('suite_audit_cancel',{id:7},{...ctx,ownsAudit:async()=>true});assert.equal(cancelled.data.state,'Stopped');assert.ok(ctx.calls.every(([url])=>url.startsWith('http://127.0.0.1:8000/')));});
test('due link discovery requires local consent and uses existing command',async()=>{const ctx=fixture();await assert.rejects(()=>suite.execute('suite_discover',{}, {...ctx,networkConsent:async()=>false}));assert.equal(ctx.calls.length,0);await suite.execute('suite_discover',{}, {...ctx,networkConsent:async()=>true});assert.deepEqual(JSON.parse(ctx.calls[0][1].body),{action:'discover',vpn:true});});
test('workspace status uses named routes and projects sensitive records',async()=>{
const routes={
 '/api/settings':{fields:{TEST_KEY:{configured:true,value:'private-api-key'}}},
 '/api/outreach':{prospects:[{email:'private@example.com'}],sequences:[{subject:'secret'}],citations:[{}]},
 '/api/antidetect/profiles':[{proxy:'secret',name:'private'}]
};
const fetchImpl=async url=>new Response(JSON.stringify(routes[new URL(url).pathname]),{headers:{'content-type':'application/json'}});
const settings=await suite.execute('suite_read',{name:'settings_status'},{fetchImpl});assert.deepEqual(settings.data,{fields:[{name:'TEST_KEY',configured:true}]});
const crm=await suite.execute('suite_read',{name:'crm_summary'},{fetchImpl});assert.deepEqual(crm.data,{prospects:1,sequences:1,citations:1});
const browsers=await suite.execute('suite_read',{name:'browser_summary'},{fetchImpl});assert.deepEqual(browsers.data,{profiles:1});
});
test('Companion entrypoint executes Suite evidence only for explicitly paired capability',async()=>{
const companion=require('../companion/companion.cjs');
const original=global.fetch;
try{
const ctx=fixture();global.fetch=ctx.fetchImpl;
await assert.rejects(()=>companion.execute({capabilities:['files','browser']},'suite_read',{name:'report',report:'quality'}));
assert.equal(ctx.calls.length,0);
const out=await companion.execute({capabilities:['files','suite']},'suite_read',{name:'report',report:'quality'});
assert.equal(out.result.data.message,'report');assert.equal(ctx.calls.length,1);
}finally{global.fetch=original;}
});
test('all model routing uses a single owner-scoped computer action',()=>{
const fs=require('node:fs');const read=p=>fs.readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
assert.match(read('lib/studio-devices.js'),/suite\.OPERATIONS/);
assert.match(read('lib/studio-tools.js'),/suite_catalog/);
assert.match(read('lib/studio-agent.js'),/CONNECTED_TOOLS = new Set\([^\n]+computer_action/);
assert.match(read('lib/studio-local-work.js'),/computer_action/);
assert.match(read('admin-studio-local-work.js'),/suite_catalog/);
assert.match(read('admin-studio-workspace.js'),/allow_suite/);
assert.match(read('studio-build.cjs'),/suite-tools\.cjs/);
});
