'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {mint,verify}=require('../lib/product-review-link');
const {read}=require('../lib/product-review-link-page.cjs');
const {handle}=require('../lib/guest-product-reviews');
const env={SITE_URL:'https://www.moleculedept.com',REVIEW_LINK_SIGNING_SECRET:'synthetic fixture secret long enough to test',CHECKOUT_RATE_LIMIT_SECRET:'synthetic'};
const now=Date.UTC(2026,11,18,17,0),code='1'.repeat(32),product='bpc-157',second='tb-500';
const fixtures=(items=[product,second])=>{
  let submitted=new Set(),calls=[];
  return {calls,db:{async rpc(name,a){
    assert.equal(name,'commerce_guest_product_review');
    assert.equal(a.p_code,code);
    calls.push(a.p_action);
    if(a.p_action==='items') return {data:{ids:items.filter(id=>!submitted.has(id))}};
    if(a.p_action!=='submit'||submitted.has(a.p_review.product_id)) return {error:{code:'22023'}};
    submitted.add(a.p_review.product_id);return {data:{status:'pending'}};
  }}};
};
const response=()=>({headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(n){this.code=n;return this;},json(v){this.data=v;return this;},end(v){this.body=v;return this;}});
test('issues only for an eligible item, signs and encrypts order-wide credentials, and expires',async()=>{
  const {db}=fixtures();const url=await mint({db,env,now,code,product});
  const u=new URL(url),token=u.hash.slice('#review='.length);
  assert.equal(u.origin,env.SITE_URL);assert.equal(u.pathname,'/api/customer-config');
  assert.equal(u.search,'?reviews=link');
  assert.doesNotMatch(url,new RegExp(code));
  assert.doesNotMatch(Buffer.from(token.split('.')[0],'base64url').toString('utf8'),new RegExp(code));
  assert.deepEqual(verify(token,{env,now}),{code,product});
  const altered=(token[0]==='A'?'B':'A')+token.slice(1);
  assert.equal(verify(altered,{env,now}),null);
  assert.equal(verify(token,{env:{REVIEW_LINK_SIGNING_SECRET:'a different signing secret of validity length'},now}),null);
  assert.equal(verify(token,{env,now:now+7*86400000}),null);
  await assert.rejects(mint({db,env,now,code,product:'not-in-order'}),/not eligible/);
  await assert.rejects(mint({db,env:{},now,code,product}),/not configured/);
});
test('private landing page receives no fragment, is not indexable and has no analytics',()=>{
  const res=read({method:'GET'},response());
  assert.equal(res.code,200);
  assert.equal(res.headers['cache-control'],'private, no-store');
  assert.equal(res.headers['referrer-policy'],'no-referrer');
  assert.match(res.headers['content-security-policy'],/default-src 'none'/);
  assert.match(res.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(res.headers['x-robots-tag'],/noindex/);
  assert.doesNotMatch(res.body,/<script[^>]+src\s*=|googletagmanager|gtag\(/i);
  assert.match(res.body,/history\.replaceState/);
  assert.equal(read({method:'HEAD'},response()).body,undefined);
});
test('same-origin signed handler scopes the item and refuses replays without changing legacy codes',async()=>{
  const {db,calls}=fixtures();const url=await mint({db,env,now,code,product});
  const token=new URL(url).hash.slice('#review='.length);
  const post=async(body,origin=env.SITE_URL)=>handle({method:'POST',body,
    headers:{origin,'content-type':'application/json'}},response(),{db,env,now:()=>now,limit:async()=>{}});
  assert.equal((await post({review_link:token,action:'items'},'https://unrelated.example')).code,403);
  assert.equal((await post({review_link:token,code,action:'items'})).code,400);
  const items=await post({review_link:token,action:'items'});
  assert.deepEqual(items.data.items.map(x=>x.id),[product]);
  assert.equal((await post({review_link:token,action:'stop'})).code,400);
  const payload={review_link:token,action:'submit',rating:3,nickname:'Research lab',headline:'Packaging',feedback:'Consider a printed lot label.',consent:true};
  assert.equal((await post({...payload,product_id:second})).code,400);
  assert.equal((await post({...payload,product_id:product})).data.status,'pending');
  assert.equal((await post({...payload,product_id:product})).code,409);
  assert.deepEqual((await post({code,action:'items'})).data.items.map(x=>x.id),[second]);
  assert.equal(calls.includes('stop'),false);
});
