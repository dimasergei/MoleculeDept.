'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {inventory,scan}=require('../scripts/studio-worker/audit.cjs');

test('the dependency inventory includes model runtimes, queue SDK, Python wheels and scoped package locks',()=>{
  const list=inventory();
  assert.deepEqual(list,inventory());
  assert.match(list.lock_sha256,/^[a-f0-9]{64}$/);
  assert.ok(list.pins.length>200&&list.entries.length>100);
  assert.equal(list.entries.filter(r=>r.query.commit).length,2);
  const fs=require('node:fs'),path=require('node:path');
  const dir=path.resolve(__dirname,'../scripts/studio-worker');
  for(const folder of fs.readdirSync(dir,{withFileTypes:true})){
    if(!folder.isDirectory())continue;
    const source=path.join(dir,folder.name,'pins.json');
    if(!fs.existsSync(source))continue;
    const expected=JSON.parse(fs.readFileSync(source,'utf8')).map(([name,,sha256])=>({component:folder.name,name,sha256}));
    assert.deepEqual(list.pins.filter(row=>row.component===folder.name),expected);
  }
  for(const [name,group,version] of [['sharp','raster','0.35.6'],['torch','cu129','2.13.0'],
    ['torch','cpu','2.15.0'],['@aws-sdk/client-s3','storage'],['runpod','queue'],['playwright-core','browser'],
    ['pillow','vision'],['av','media'],['onnxruntime','voice'],['av','sound'],['ai-edge-litert','sound','2.4.1']]){
    assert.ok(list.entries.some(r=>r.components.includes(group)&&r.query.package?.name===name&&
      (!version||r.query.version===version)),name);
  }
});
test('batch advisory queries send only source identities and fail closed for unknown or incomplete data',async()=>{
  const list=inventory();
  let count=0;
  const report=await scan(list,async (url,{body,redirect,headers})=>{
    assert.equal(url,'https://api.osv.dev/v1/querybatch');assert.equal(redirect,'error');
    assert.deepEqual(Object.keys(headers),['Content-Type','Accept']);
    const {queries}=JSON.parse(body);
    assert.ok(queries.length&&queries.length<=50);
    for(const row of queries){
      assert.deepEqual(Object.keys(row),row.commit?['commit']:['package','version']);
      if(row.package)assert.deepEqual(Object.keys(row.package),['name','ecosystem']);
    }
    return Response.json({results:queries.map(()=>++count===3?{vulns:[{id:'GHSA-1234-abcd-1234'}]}:{})});
  });
  assert.equal(report.checked,count);assert.equal(count,list.entries.length);
  assert.deepEqual(report.alerts,[{...list.entries[2],ids:['GHSA-1234-abcd-1234']}]);
  const small={...list,entries:[list.entries[0]]};
  for(const data of [{},{results:[]},{results:[null]},{results:[{next_page_token:'more'}]},
    {results:[{vulns:'none'}]},{results:[{vulns:[{id:'<script>'}]}]}])
    await assert.rejects(scan(small,async()=>Response.json(data)));
  await assert.rejects(scan(small,async()=>Response.json({results:[{}]},{status:502})));
});
