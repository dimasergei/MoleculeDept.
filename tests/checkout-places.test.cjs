'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {PGlite} = require('@electric-sql/pglite');
const {handle} = require('../lib/checkout-places');
const origin = 'https://www.moleculedept.com';
const sessionToken = '431bc3ad-4a83-4ad3-9f1a-568247c29ff1';
const body = {sessionToken,input:'145 Columbia',country:'CA'};
const env = {SITE_URL:origin, GOOGLE_PLACES_API_KEY:'fixturekey', CHECKOUT_RATE_LIMIT_SECRET:'a'.repeat(32)};
async function call(operation, overrides = {}) {
  const reservations = [], outbound = [];
  const req = {method:'POST',body:{...body},headers:{origin,'content-type':'application/json'},socket:{remoteAddress:'192.0.2.5'},...overrides.req};
  const res = {code:0, headers:{}, setHeader(k,v){this.headers[k]=v;}, status(n){this.code=n;return this;}, end(){},json(d){this.data=d;}};
  await handle(req,res,operation,{
    env:{...env,...overrides.env},
    db:{async rpc(fn,params){reservations.push({fn,params}); return overrides.ledger || {data:true};}},
    fetch:async (url,init) => {outbound.push({url,init}); return overrides.response || {ok:true,json:async()=>({suggestions:[]})};}
  });
  return {res,reservations,outbound};
}

test('suggestions reserve by operation, send only whitelisted fields off-site, avoid logging addresses in URLs',async()=>{
  const {res,reservations,outbound} = await call('autocomplete',{req:{body:{...body,email:'unused',line2:'unused',coupon:'unused'}},
    response:{ok:true,json:async()=>({suggestions:[{placePrediction:{placeId:'ABC',text:{text:'145 Columbia St'}}},{queryPrediction:{}}]})}});
  assert.equal(res.code,200);
  assert.deepEqual(res.data,{suggestions:[{placeId:'ABC',text:'145 Columbia St'}]});
  assert.equal(reservations[0].fn,'pure_reserve_places_request');
  assert.match(reservations[0].params.p_peer_hash,/^[0-9a-f]{64}$/);
  assert.equal(reservations[0].params.p_month_limit,10000);
  assert.equal(reservations[0].params.p_operation,'autocomplete');
  assert.equal(outbound[0].url,'https://places.googleapis.com/v1/places:autocomplete');
  assert.deepEqual(JSON.parse(outbound[0].init.body),{input:body.input,includedRegionCodes:['ca'],languageCode:'en',sessionToken});
  assert.equal(outbound[0].init.headers['X-Goog-Api-Key'],'fixturekey');
  assert.equal(res.headers['Cache-Control'],'no-store');
});

test('lookup requests Essentials fields only and maps street, unit, city, province, country and postal code',async()=>{
  const component=(type,longText,shortText=longText)=>({longText,shortText,types:[type]});
  const addressComponents=[
    component('route','Columbia Street West'),component('street_number','145'),component('subpremise','210'),
    component('locality','Waterloo'),component('administrative_area_level_1','Ontario','ON'),component('country','Canada','CA'),component('postal_code','N2L 0K7')
  ];
  const request = {req:{body:{sessionToken,placeId:'place_123',country:'CA'}},response:{ok:true,json:async()=>({addressComponents})}};
  const {res,outbound,reservations} = await call('details',request);
  assert.equal(res.code,200);
  assert.deepEqual(res.data.address,{line1:'145 Columbia Street West',line2:'210',city:'Waterloo',region:'ON',postalCode:'N2L 0K7',country:'CA'});
  assert.equal(outbound[0].init.headers['X-Goog-FieldMask'],'addressComponents');
  assert.equal(new URL(outbound[0].url).searchParams.get('sessionToken'),sessionToken);
  assert.equal(reservations[0].params.p_operation,'details');
  request.req.body.country='US';
  assert.equal((await call('details',request)).res.code,422);
});

test('budget, invalid config, unauthorized callers, invalid input, and unavailable quota all prevent outbound calls',async()=>{
  for(const [expected,overrides] of [
    [429,{ledger:{data:false}}], [503,{ledger:{error:{}}}], [503,{env:{GOOGLE_PLACES_API_KEY:''}}],
    [503,{env:{GOOGLE_PLACES_MONTHLY_LIMIT:'10001'}}],[400,{req:{body:{...body,country:'FR'}}}],
    [400,{req:{body:{...body,sessionToken:'bad'}}}],[403,{req:{headers:{origin:'https://example.org'}}}],
    [415,{req:{headers:{origin,'content-type':'text/plain'}}}]
  ]) {
    const {res,outbound}=await call('autocomplete',overrides);
    assert.equal(res.code,expected);
    assert.equal(outbound.length,0);
  }
});

test('only service_role can reserve: bounded per-peer usage and independent monthly SKU budgets', {timeout:60000},async()=>{
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema commerce_internal;');
    await db.exec(readFileSync('supabase/migrations/20261207223913_pure_checkout_places_quota.sql','utf8'));
    for (const role of ['anon','authenticated','service_role']) {
      const row=(await db.query("select has_function_privilege($1,'public.pure_reserve_places_request(text,text,integer)','EXECUTE') ok",[role])).rows[0];
      assert.equal(row.ok,role==='service_role');
    }
    const reserve=async(op,peer,limit)=>(await db.query('select public.pure_reserve_places_request($1,$2,$3) ok',[op,peer.repeat(64),limit])).rows[0].ok;
    assert.equal(await reserve('invalid','a',10000),false);
    assert.equal(await reserve('autocomplete','a',10001),false);
    assert.equal(await reserve('autocomplete','a',2),true);
    assert.equal(await reserve('autocomplete','b',2),true);
    assert.equal(await reserve('autocomplete','c',2),false);
    assert.equal(await reserve('details','c',2),true);
    for (let i=0;i<30;i++) assert.equal(await reserve('details','d',10000),true);
    assert.equal(await reserve('details','d',10000),false);
  } finally {await db.close();}
});
