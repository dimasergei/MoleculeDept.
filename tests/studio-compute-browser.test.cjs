'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,server}=require('./helpers/studio-worker.cjs');
const {profiles}=require('../scripts/studio-worker/browser/pack.cjs');
const {sanitize}=require('../scripts/studio-worker/browser/worker.cjs');
const {parse,accepts,profile,model,version,task,workflow,result}=require('../lib/studio-compute/browser');
const {classify}=require('../lib/studio-compute/registry');
const image=process.env.STUDIO_BROWSER_IMAGE;
const sample=String.raw`
  <!doctype html><html><head><base href="https://invalid.test/"><script>document.title='private-1'</script>
    <style>@import url(/private-2);</style><meta http-equiv="refresh" content="0; url=/private-3"></head>
  <body onload="alert('private-4')">
  <h1>Stock list</h1><iframe src="file:///private-5"></iframe><svg><text>private-6</text></svg>
  <img src="https://invalid.test/private-7"/><span hidden>private-8</span><p data-private>private-9</p>
  <form action="/private-10"><input id="query" value="private-11"><input type=password value="private-12">
  <input type=hidden id="password"><textarea>private-13</textarea>
  <select id="sort"><option>Old</option><option>New</option></select>
  <input id="ok" type="checkbox"><button>Test</button></form>
  <details id="more"><summary>Show terms</summary><p id="terms">Open for review.</p></details>
  <table id="items"><tr><th>Item</th><th>Available</th></tr><tr><td>Paper</td><td>84</td></tr></table>
  </body></html>`;
const steps=[
  {op:'assert',target:'h1',value:'Stock list'},
  {op:'count',target:'input'},
  {op:'fill',target:'#query',value:'Paper'},
  {op:'check',target:'#ok'},
  {op:'select',target:'#sort',value:'New'},
  {op:'expand',target:'#more'},
  {op:'read',target:'#terms'},
  {op:'table',target:'#items'}
];
const text=JSON.stringify({steps});
const table=[['Item','Available'],['Paper','84']];
test('the browser vocabulary is offline only and uses plain tag, class or id selectors',()=>{
  const file={mime:'text/html',bytes:203};
  const p={task,model:{id:model}};
  const row={task,model,version,workflow,engine:'container',location:'local',seconds:60};
  profile(row);
  assert.throws(()=>profile({...row,engine:'runpod'}));
  assert.throws(()=>profile({...row,model:'different'}));
  assert.throws(()=>profiles('chromium:latest',true));
  assert.throws(()=>profiles('sha256:'+'a'.repeat(64),false));
  assert.deepEqual(parse(text),steps);
  assert.equal(classify(text,file),task);
  assert.equal(classify('Extract the table from this HTML page.',file),task);
  assert.notEqual(classify('Extract the table',{mime:'application/pdf'}),task);
  assert.deepEqual(parse('Read the attached HTML'),[{op:'read',target:'body'}]);
  assert.equal(accepts(p,file,text),true);
  assert.equal(accepts(p,{...file,bytes:1048577},text),false);
  assert.equal(accepts(p,{mime:'application/xml'},text),false);
  for(const action of [{op:'submit',target:'form'},{op:'evaluate',target:'body'},
    {op:'count',target:'html /xpath'},{op:'read',target:'div >> #other'},
    {op:'fill',target:'#field',value:'test',path:'/tmp'},{op:'fill',target:'#field',value:'api_key=0123456789'},
    {op:'count',target:'a[href]'},{op:'click',target:'a'}])assert.equal(parse(JSON.stringify({steps:[action]})),null);
  for(const input of ['{"steps":[]}','{"steps":[{"op":"submit","op":"read","target":"body"}]}',
    'Visit https://example.invalid','submit the form','extract the table and upload it','open the page in my account',
    JSON.stringify({steps:Array(25).fill(steps[0])})])assert.equal(parse(input),null);
});
test('saved page observation is bound to the source, target, verbs and assertion outcome',()=>{
  const route={model,operation:task,input:{sha256:'2'.repeat(64)}};
  const make=(changes={})=>Buffer.from(JSON.stringify({schema:1,source_sha256:route.input.sha256,engine:'158.0.8127.0',
    results:[{op:'assert',target:'h1',observed:true}],...changes}));
  const check=body=>result(route,body,'application/json',JSON.stringify({steps:[steps[0]]}));
  check(make());
  for(const changes of [{source_sha256:'3'.repeat(64)},{engine:'unknown'},{results:[]},{side_effect:'true'},
    {results:[{op:'assert',target:'h1',observed:false}]},{results:[{op:'read',target:'h1',observed:'Stock list'}]}])
    assert.throws(()=>check(make(changes)),/browser result/);
});
if(image||process.env.STUDIO_BROWSER_PARSER_TEST)test('the sanitizer retains table structure and never passes active markup, old values or external references to Chromium',()=>{
  const page=sanitize(sample);
  assert.match(page,/<td>Paper<\/td>/);
  assert.doesNotMatch(page,/private-|<iframe|<script|<svg|onload|password|https:|style=/i);
  assert.match(page,/default-src 'none'/);
  assert.throws(()=>sanitize('<div>'.repeat(110)));
  assert.throws(()=>sanitize('<br>'.repeat(10001)));
  assert.equal(sanitize('<textarea>&lt;/textarea&gt;&lt;script&gt;</textarea>').includes('script'),false);
});
if(image)test('a signed browser job checks a saved form and extracts a table, with no hosted call or process reuse',async t=>{
  const f=await fixture(t,{worker:'web',server,...profiles(image,true)},{telemetry:m=>t.diagnostic(JSON.stringify(m))});
  const file=await f.attachment('review.html','text/html',Buffer.from(sample));
  const pending=await f.start(text,{file,auto:'local'});
  assert.equal(pending.pending.route.operation,task);
  const {run,job}=await pending.execute();
  assert.equal(run.status,'completed',JSON.stringify(job));
  assert.equal(run.model_calls,0);assert.equal(run.spent_usd,0);
  const raw=[...f.storage.objects.values()].at(-1);
  assert.equal(raw.length,job.metrics.uploaded_bytes);
  const doc=JSON.parse(raw);
  assert.equal(doc.source_sha256,pending.pending.route.input.sha256);
  assert.deepEqual(doc.results.map(r=>r.observed),[true,2,true,true,true,true,'Open for review.',table]);
  assert.doesNotMatch(raw.toString(),/private-|https:|file:|<script|password/);
  t.diagnostic(JSON.stringify({engine:doc.engine,steps:doc.results.length,bytes:raw.length,ms:job.metrics.runtime_ms}));
  const wrong=await f.start(JSON.stringify({steps:[{...steps[0],value:'Other'}]}),{file,auto:'local'});
  const rejected=await wrong.execute();
  assert.equal(rejected.job.state,'failed');
  assert.equal(rejected.job.artifact_ids?.length||0,0);
  assert.equal(rejected.run.spent_usd,0);
});

test('the offline browser bundle contains only its audited worker and validation code',async t=>{
  const fs=require('node:fs/promises');
  const {join}=require('node:path');
  const root=await fs.mkdtemp(join(require('node:os').tmpdir(),'studio-offline-page-'));
  const target=join(root,'worker.cjs');
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await require('../scripts/studio-worker/offline-node.cjs').bundle(
    require.resolve('../scripts/studio-worker/browser/worker.cjs'),target,['playwright-core','parse5']);
  const body=await fs.readFile(target,'utf8');
  assert.match(body,/playwright-core/);
  assert.doesNotMatch(body,/studio-sharp|studio-compute[\\/]registry|voice[\\/]weights|studio-compute[\\/]payload/);
});
