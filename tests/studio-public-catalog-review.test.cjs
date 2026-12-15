'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {review}=require('../scripts/studio-public-catalog-review.cjs');
const {kilo}=require('../lib/studio-standard-public');
const id=kilo.models[0][0];
const row={id,isFree:true,pricing:{prompt:'0',completion:0}};
test('a public review makes one anonymous GET per provider and checks the snapshots through actual price and route selection',async()=>{
  let calls=0;
  const send=async(url,options)=>{
    calls++;
    assert.equal(url,kilo.origin+kilo.discovery);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.deepEqual(options.headers,{Accept:'application/json'});
    assert.equal(options.body,undefined);
    return Response.json({data:[row,{...row,id:'should-not-leak:free',error:'secret-error'}]});
  };
  const check=await review('kilo',send);
  assert.equal(check.state,'routable');
  assert.equal(check.rows,2);
  assert.equal(calls,1);
  assert.equal(check.inference_sent,false);
  assert.deepEqual(check.routes.map(r=>r.id),['free/kilo/'+id]);
  assert.equal(check.routes[0].tools,false);
  assert.doesNotMatch(JSON.stringify(check),/leak|secret/);
});
test('a catalogue outage, paid or duplicate route, unaudited source or excessive response cannot pass a public review',async()=>{
  for(const data of [[{...row,pricing:{...row.pricing,image:1}}],[row,row],[{...row,isFree:false}],[]]){
    const check=await review('kilo',async()=>Response.json({data}));
    assert.equal(check.state,'no_eligible_routes');
    assert.deepEqual(check.routes,[]);
  }
  for(const send of [async()=>new Response('oops',{status:503}),async()=>Response.json({data:'not a list'}),
    async()=>Response.json({data:[row],message:'a'.repeat(2097152)}),async()=>{throw Error('private provider error');}]){
    const check=await review('kilo',send);
    assert.equal(check.state,'unavailable');
    assert.doesNotMatch(JSON.stringify(check),/private provider|oops/);
  }
  let sent=false;
  await assert.rejects(review('https://example.org',async()=>{sent=true;}));
  assert.equal(sent,false);
});
