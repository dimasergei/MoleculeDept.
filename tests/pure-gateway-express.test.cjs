'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const gw=require('../lib/pure-gateway'),native=require('../lib/native-gateway'),guest=require('../lib/guest-checkout');
const {stripeEnv,payUrl:pageFor,fakeStripe}=require('./helpers/fake-stripe.cjs');
const env={...stripeEnv,STRIPE_CURRENCIES:'CAD,USD',CHECKOUT_RATE_LIMIT_SECRET:'c'.repeat(40)};
const publishableKey=env.STRIPE_PUBLISHABLE_KEY,paymentIntentId='pi_fixture123456',clientSecret=paymentIntentId+'_secret_fixturesecret';
const payUrl=pageFor(paymentIntentId);

test('wallet setup returns only the publishable key of a ready route',()=>{
 assert.equal(gw.walletKey(env),publishableKey);
 for(const value of [publishableKey.replace('live','test'),publishableKey.replace('pk_','sk_'),'',undefined])
  assert.throws(()=>gw.walletKey({...env,STRIPE_PUBLISHABLE_KEY:value}),e=>e.status===503);
});

async function checkout({wallet='apple_pay',currency='CAD',replay=false,rebind=false,auth=true,change={},patch={},fail=false}={}){
 const id=randomUUID(),customer=randomUUID(),attemptId=randomUUID(),method=randomUUID(),amount=5888;
 const account={provider:'pure_gateway',method_id:method,mode:'live',account_tag:gw.configuration(env).account_tag};
 const tables={commerce_invoices:{id,customer_id:customer,method_id:method,kind:'goods',status:'accepted',total_cents:amount,currency,
   expires_at:new Date(Date.now()+60000).toISOString(),request_data:{checkout:{guest:true}}},
  commerce_gateway_accounts:account,commerce_payment_methods:{id:method,native_provider:'pure_gateway',sale_scope:'goods',currency,active:true}};
 const events=[],writes=[];
 const db={from:name=>({eq(){return this;},select(){return this;},single:async()=>({data:tables[name]}),maybeSingle:async()=>({data:tables[name]})}),
  async rpc(name,args){
   events.push(name);writes.push(args);
   if(name==='commerce_begin_gateway_attempt')return {data:{...account,id:attemptId,invoice_id:id,amount_cents:amount,currency,
    operation:'sale',state:replay?'redirected':'started',redirect_url:replay?payUrl:null,claimed:!replay}};
   if(name==='commerce_bind_pure_gateway_session')return {data:{id:attemptId,invoice_id:id,state:'redirected',replayed:rebind}};
   throw Error('Unexpected write');
  }};
 const stripe=fakeStripe({fail:op=>{events.push(op);if(op==='status'&&fail)throw Error('offline');if(op==='status')stripe.state.payment={...stripe.state.payment,...change};}});
 const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.code=s;return this;},json(data){this.data=data;}};
 guest.credentialFor(id,res,env,customer).issue();
 const headers={origin:env.SITE_URL,'content-type':'application/json',cookie:auth?res.headers['Set-Cookie'].split(';')[0]:''};
 const body={invoice_id:id,attempt_id:attemptId,action:'pay',confirm_amount_cents:amount,confirm_currency:currency,consent:true,express_wallet:wallet,...patch};
 await native.handle({method:'POST',headers,body:JSON.stringify(body)},res,new URLSearchParams({native:'customer',invoice:id}),
  {db,env,fetchImpl:stripe,rateLimit:async()=>{}});
 assert.equal(res.headers['Cache-Control'],'no-store');
 assert.ok(!JSON.stringify(writes).includes(clientSecret));
 return {res,events,calls:stripe.requests,id};
}

test('authenticated Apple Pay and Google Pay receive only the new bound intent after the existing amount and consent checks',async()=>{
 for(const [wallet,currency] of [['apple_pay','CAD'],['google_pay','USD']]){
  const {res,events,calls,id}=await checkout({wallet,currency});
  assert.equal(res.code,200);
  assert.deepEqual(events,['commerce_begin_gateway_attempt','create','commerce_bind_pure_gateway_session','status']);
  assert.equal(calls[0].params['metadata[orderId]'],id);assert.equal(calls[0].params.amount,'5888');assert.equal(calls[0].params.currency,currency.toLowerCase());
  assert.equal(res.data.redirect_url,payUrl);
  assert.deepEqual(res.data.wallet,{paymentIntentId,clientSecret,publishableKey});
 }
 for(const opts of [{auth:false},{wallet:'paypal'},{patch:{consent:false}},{patch:{confirm_amount_cents:1}}]){
  const {res,events}=await checkout(opts);
  assert.ok(res.code>=400);assert.deepEqual(events,[]);assert.equal(res.data.wallet,undefined);
 }
});

test('ordinary cards and replays never request wallet credentials; failed or mismatched responses retain only the original redirect',async()=>{
 for(const opts of [{patch:{express_wallet:undefined}},{replay:true},{rebind:true},{fail:true},{change:{amount:1}},
  {change:{currency:'usd'}},{change:{livemode:false}},{change:{clientSecret:'pi_otherintent123_secret_invalid'}},
  {change:{status:'succeeded'}}]){
  const {res,events}=await checkout(opts);
  assert.equal(res.code,200);assert.equal(res.data.wallet,undefined);assert.equal(res.data.redirect_url,payUrl);
  assert.equal(events.includes('status'),Boolean(opts.fail||opts.change));
  assert.equal(events.filter(e=>e==='create').length,opts.replay?0:1);
 }
});
