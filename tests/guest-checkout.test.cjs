'use strict';
require('./helpers/earlier-payment-routes.cjs');

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac,randomUUID}=require('node:crypto');
const checkout=require('../lib/direct-checkout');
const partners=require('../lib/partner-program');
const native=require('../lib/native-gateway');
const {configuration}=require('../lib/pure-gateway');
const {envelope}=require('../lib/invoice-notifications');
const config=require('../config/checkout.json');
const shippingFixture=require('./cad-shipping-fixture.cjs');

const env={SITE_URL:'https://www.moleculedept.com',VERCEL:'1',CHECKOUT_RATE_LIMIT_SECRET:'s'.repeat(40),
 PURE_GATEWAY_ENABLED:'true',PURE_GATEWAY_URL:'https://pay.example.test',PURE_GATEWAY_API_SECRET:'a'.repeat(40),
 PURE_GATEWAY_WEBHOOK_SECRET:'b'.repeat(40),PURE_GATEWAY_CURRENCIES:'USD'};
const method={id:randomUUID(),active:true,kind:'hosted_link',native_provider:'pure_gateway',version:1,currency:'USD',sale_scope:'goods',label:'Card'};
const interac={id:randomUUID(),active:true,kind:'interac',provider_key:'interac',version:1,currency:'CAD',sale_scope:'goods',label:'Interac'};
const account={method_id:method.id,provider:method.native_provider,mode:'live',account_tag:configuration(env).account_tag,countries:['US','CA']};
const customer={id:randomUUID(),email:'guest@example.test',email_confirmed_at:'2026-11-26'};
const catalog=[{id:'fixture',name:'Fixture',variants:[{size:'5mg',price:100}]}];
const paymentId='pi_guestFixture123456';
const orderNumber='P00001234';
const checkoutBody={guest:true,id:randomUUID(),kind:'goods',checkout_version:config.version,method_id:method.id,consent:true,research_use:true,shipping_fx_quote:shippingFixture.fx.token,
 name:'Guest Customer',email:' Guest@example.test ',items:[{id:'fixture',size:'5mg',qty:1,price:1}],coupon:'',
 address:{line1:'123 Fixture Street',city:'Fixture City',region:'NY',postal_code:'10001',country:'US'}};

function fixture(partner=null){
 const invoices=[],attempts=[],calls=[],requests=[],rates=[];
 const services=require('../config/delivery-options.json').map(option=>({...option}));
 const db={auth:{getUser:async token=>token==='account-token-fixture-01234'?{data:{user:customer}}:{error:true}},
  from(table){
   const available={commerce_invoices:invoices,commerce_gateway_attempts:attempts,commerce_payment_methods:[method,interac],
    commerce_gateway_accounts:[account],commerce_delivery_options:services,commerce_second_unit_variants:[],
    commerce_partner_codes:partner?[{code:partner.code,partner_id:partner.customer_id}]:[],commerce_partners:partner?[partner]:[]};
   assert.ok(Object.hasOwn(available,table),'Unexpected table '+table);
   const constraints=[];
   const select=()=>available[table].filter(row=>constraints.every(([key,value])=>row[key]===value));
   const query={select(){return query;},order(){return query;},limit(){return query;},eq(key,value){constraints.push([key,value]);return query;},
    then(resolve,reject){return Promise.resolve({data:select()}).then(resolve,reject);},
    maybeSingle:async()=>({data:select()[0]||null}),single:async()=>select()[0]?{data:select()[0]}:{error:{code:'PGRST116'}}};
   return query;
  },
  async rpc(name,args){
   calls.push({name,args});
   if(name==='commerce_place_checkout'||name==='commerce_place_interac_checkout'){
    const order=args.p_data;
    invoices.push({...order,request_data:order.request,request_digest:order.digest,status:'accepted',
     public_order_number:orderNumber,expires_at:new Date(Date.now()+86400000).toISOString()});
    return {data:{id:order.id,status:'accepted',currency:order.currency,total_cents:order.total_cents,manual_transfer:name==='commerce_place_interac_checkout'}};
   }
   if(name==='commerce_begin_gateway_attempt'){
    const invoice=invoices.find(row=>row.id===args.p_invoice&&row.customer_id===args.p_customer);
    assert.ok(invoice);
    const attempt={id:args.p_id,invoice_id:invoice.id,account_tag:account.account_tag,mode:account.mode,
     amount_cents:invoice.total_cents,currency:invoice.currency,provider:'pure_gateway',operation:'sale',state:'started'};
    attempts.push(attempt);
    return {data:{...attempt,claimed:true}};
   }
   if(name==='commerce_bind_pure_gateway_session'){
    const attempt=attempts.find(row=>row.id===args.p_id);
    Object.assign(attempt,{state:'redirected',provider_session_id:args.p_session,redirect_url:args.p_redirect});
    return {data:attempt};
   }
   if(name==='commerce_finish_gateway_attempt'){
    assert.equal(args.p_outcome,'approved');
    const attempt=attempts.find(row=>row.id===args.p_id);
    attempt.state='paid';
    invoices.find(row=>row.id===attempt.invoice_id).status='paid';
    return {data:{state:'paid'}};
   }
   throw Error('Unexpected RPC '+name);
  }};
 const deps={env,db,catalog,shippingFx:shippingFixture.resolver,rateLimit:async(_db,key)=>rates.push(key),fetchImpl:async(url,opts)=>{
  requests.push({url,body:JSON.parse(opts.body)});
  const invoice=invoices[0];
  const value=url.endsWith('/create')?{paymentIntentId:paymentId,payUrl:env.PURE_GATEWAY_URL+'/pay?pi='+paymentId}:
   {status:'succeeded',paymentIntentId:paymentId,amount:invoice.total_cents,currency:'usd',livemode:true,amountRefunded:0,
    chargeId:'ch_guestFixture123456',paidAt:'2026-11-26T01:00:00.000Z',metadata:{orderId:invoice.id,orderNumber}};
  return {ok:true,json:async()=>value};
 }};
 return {deps,calls,requests,rates,invoices,services};
}

async function call(handler,params,deps,body,headers={}){
 const req={method:body===undefined?'GET':'POST',headers:{origin:env.SITE_URL,'x-vercel-ip-country':'US','content-type':'application/json',
  'x-forwarded-for':'192.0.2.10',...headers}};
 if(body!==undefined)req.body=handler===native.handle?JSON.stringify(body):body;
 const res={headers:{},setHeader(key,value){this.headers[key]=value;},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
 await handler(req,res,new URLSearchParams(params),deps);
 return res;
}

test('wallet estimates match signed guest quotes without issuing a credential or starting an order',async()=>{
 const publishableKey='pk_live_walletFixture12345678';
 for(const [market,country] of [['CA','CA'],['US','US'],['CA','US'],['US','CA']]){
  const f=fixture(),headers={'x-vercel-ip-country':market};
  f.deps.env={...env,PURE_GATEWAY_CURRENCIES:'USD,CAD'};
  f.deps.fetchImpl=async(url,opts)=>{
   f.requests.push({url,body:JSON.parse(opts.body)});
   return {ok:true,json:async()=>({publishableKey,clientSecret:'must never be returned'})};
  };
  const delivery={shipping:'next_day',extras:[]};
  const run=body=>call(checkout.handle,'checkout=guest',f.deps,body,headers);
  const estimate=await run({action:'wallet-estimate',items:checkoutBody.items,method_id:method.id,
   delivery,country,checkout_version:config.version});
  assert.equal(estimate.code,200);
  assert.equal(estimate.headers['Cache-Control'],'no-store');
  assert.equal(estimate.headers['Set-Cookie'],undefined);
  assert.deepEqual(f.rates,['guest-checkout-ip:wallet-estimate:192.0.2.10']);
  assert.deepEqual(f.requests,[{url:env.PURE_GATEWAY_URL+'/api/payments/express',body:{mode:'config'}}]);
  const quote=await run({...checkoutBody,action:'quote',delivery,address:{...checkoutBody.address,country}});
  assert.equal(quote.code,200);
  const {currency,total_cents,shipping_cents,subtotal_cents,method_id}=quote.data;
  assert.deepEqual(estimate.data,{currency,total_cents,shipping_cents,subtotal_cents,method_id,publishableKey});
  assert.equal(currency,market==='US'?'USD':'CAD');
  assert.ok(shipping_cents>0);
  assert.equal(f.invoices.length,0);
  assert.equal(f.calls.length,0);
 }
});

test('wallet estimates require current guest card eligibility, catalog, origin and version',async()=>{
 const f=fixture();
 const run=(overrides={},headers)=>call(checkout.handle,'checkout=guest',f.deps,
  {action:'wallet-estimate',guest:true,items:checkoutBody.items,method_id:method.id,country:'CA',checkout_version:config.version,...overrides},headers);
 for(const [body,status] of [[{method_id:interac.id},409],[{method_id:randomUUID()},409],[{country:'FR'},400],
  [{items:[]},400],[{checkout_version:'old'},400],[{delivery:{shipping:'standard',extras:['priority']}},400],
  [{consent:true},400],[{credit_cents:1},400],[{id:randomUUID()},400]]){
  assert.equal((await run(body)).code,status);
 }
 assert.equal((await run({},{origin:'https://another.example.test'})).code,403);
 assert.equal((await run({},{authorization:'Bearer test'})).code,400);
 f.deps.env={...env,PURE_GATEWAY_ENABLED:'false'};
 assert.equal((await run()).code,409);
 assert.equal(f.requests.length,0);
 assert.equal(f.calls.length,0);
 f.deps.env=env;
 f.deps.fetchImpl=async()=>({ok:false,json:async()=>({})});
 assert.equal((await run()).code,503);
 assert.equal(f.invoices.length,0);
});

const storefrontGuest='checkout=guest&storefront=1';
const storefrontPreview={action:'wallet-estimate',items:checkoutBody.items,method_id:method.id,country:'US',checkout_version:config.version};
test('storefront offers only guest cards and rejects other methods without changing older checkout clients',async()=>{
 const f=fixture();
 const response=await call(checkout.handle,'checkout=public&storefront=1',f.deps);
 assert.equal(response.code,200);
 assert.deepEqual(response.data.config.shipping_countries,['US']);
 assert.deepEqual(response.data.guest_methods,[method.id]);
 assert.deepEqual(response.data.methods.map(m=>m.id),[method.id]);
 assert.deepEqual(response.data.payment_options.map(o=>o.key),['card']);
 assert.equal(response.data.capabilities.card,true);
 assert.doesNotMatch(JSON.stringify(response.data),/crypto|interac|paypal/i);
 const body={...checkoutBody,action:'quote',address:{...checkoutBody.address,country:'US'}};
 const run=change=>call(checkout.handle,storefrontGuest,f.deps,{...body,...change});
 assert.equal((await run({method_id:interac.id})).code,409);
 assert.equal((await run({guest:false})).code,400);
 for(const country of ['CA','FR'])assert.equal((await run({address:{...body.address,country}})).code,400);
 assert.equal((await run({consent:false})).code,400);
 assert.equal((await run({research_use:false})).code,400);
 assert.equal((await call(checkout.handle,storefrontGuest,f.deps,{...storefrontPreview,method_id:interac.id,country:'CA'})).code,409);
 assert.deepEqual((await call(checkout.handle,'checkout=public',f.deps)).data.guest_methods,[method.id,interac.id]);
 assert.equal(f.calls.length,0);
});

test('storefront preview and final orders share automatic destination rates and signed settlement currency',async()=>{
 const publishableKey='pk_live_guestWalletFixture12345';
 for(const [market,country,shipping] of [['US','US',795],['CA','US',1093]]){
  const f=fixture();
  f.deps.env={...env,PURE_GATEWAY_CURRENCIES:'USD,CAD'};
  f.deps.catalog=[{...catalog[0],variants:[{size:'5mg',price:50}]}];
  f.deps.fetchImpl=async()=>({ok:true,json:async()=>({publishableKey,clientSecret:'not-public'})});
  const run=(body,headers)=>call(checkout.handle,storefrontGuest,f.deps,body,{'x-vercel-ip-country':market,...headers});
  const delivery={shipping:'next_day',extras:[]};
  const preview=await run({...storefrontPreview,delivery,country});
  assert.equal(preview.code,200);
  assert.equal(preview.headers['Set-Cookie'],undefined);
  assert.match(f.rates[0],/^guest-checkout-ip:storefront-preview:\d+:192\.0\.2\.10$/);
  const input={...checkoutBody,action:'quote',delivery,address:{...checkoutBody.address,country}};
  const quote=await run(input);
  assert.equal(quote.code,200);
  const {currency,total_cents,shipping_cents,subtotal_cents,discount_cents,tax_cents,method_id,requested_coupon}=quote.data;
  assert.deepEqual(preview.data,{currency,total_cents,shipping_cents,subtotal_cents,method_id,publishableKey,discount_cents,tax_cents,
   requested_coupon,delivery:{shipping:'economy',extras:[]},pricing:{lines:[{id:'fixture',size:'5mg',gross_cents:subtotal_cents}]}});
  assert.equal(shipping_cents,shipping);
  assert.equal(currency,market==='CA'?'CAD':'USD');
  assert.equal(total_cents,subtotal_cents+shipping_cents+tax_cents-discount_cents);
  const headers={cookie:quote.headers['Set-Cookie'].split(';')[0]};
  const token=market==='CA'?'fx_quote':'shipping_fx_quote';
  const place={...input,action:'place',quote:quote.data.quote};
  assert.equal((await run({...place,[token]:'forged'},headers)).code,409);
  assert.equal((await run({...place,[token]:quote.data[token]},headers)).code,201);
  assert.equal(f.invoices[0].total_cents,total_cents);
  const checkoutData=f.invoices[0].request_data.checkout;
  assert.equal(checkoutData.email_opt_in,false);
  assert.equal(checkoutData.sms_opt_in,false);
  assert.equal(checkoutData.contact_phone,undefined);
  assert.equal(checkoutData.billing_same,true);
  assert.equal(checkoutData.billing_address,undefined);
 }
});

test('storefront falls back to the lowest enabled service, rejects changed quotes and retains accepted rates on replay',async()=>{
 const f=fixture();
 f.services.reverse();
 f.services.find(s=>s.id==='economy').enabled=false;
 f.deps.fetchImpl=async()=>({ok:false,json:async()=>({})});
 const run=(body,headers)=>call(checkout.handle,storefrontGuest,f.deps,body,headers);
 const preview=await run(storefrontPreview);
 assert.equal(preview.code,200);
 assert.equal(preview.data.publishableKey,null);
 assert.deepEqual(preview.data.delivery,{shipping:'standard',extras:[]});
 assert.equal(preview.data.shipping_cents,0);
 const quote=await run({...checkoutBody,action:'quote'});
 const headers={cookie:quote.headers['Set-Cookie'].split(';')[0]};
 const place={...checkoutBody,action:'place',quote:quote.data.quote};
 const standard=f.services.find(s=>s.id==='standard');
 standard.enabled=false;
 assert.equal((await run(place,headers)).code,409);
 standard.enabled=true;
 assert.equal((await run(place,headers)).code,201);
 for(const service of f.services)service.enabled=false;
 assert.equal((await run(storefrontPreview)).code,409);
 assert.equal((await run(place,headers)).data.replayed,true);
 assert.equal(f.invoices.length,1);
});

test('storefront previews have a short independent limit and cannot consume order attempts',async t=>{
 const f=fixture(),used=new Set();
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 f.deps.rateLimit=async(_db,key)=>{
  if(used.has(key))throw Object.assign(Error('Rate limited.'),{status:429});
  used.add(key);
 };
 f.deps.fetchImpl=async()=>({ok:true,json:async()=>({publishableKey:'pk_live_guestWalletFixture12345'})});
 const run=body=>call(checkout.handle,storefrontGuest,f.deps,body);
 assert.equal((await run(storefrontPreview)).code,200);
 assert.equal((await run({...storefrontPreview,country:'CA'})).code,429);
 assert.equal((await run({...checkoutBody,action:'quote'})).code,200);
 now+=10000;
 assert.equal((await run(storefrontPreview)).code,200);
 assert.equal((await run({...checkoutBody,action:'quote'})).code,429);
 assert.equal(f.invoices.length,0);
});

test('storefront placement verifies the production catalog signature and expiry for USD and CAD',async()=>{
 for(const market of ['CA','US']){
  const country='US',f=fixture();
  delete f.deps.shippingFx;
  f.deps.now=Date.parse('2026-12-10T00:00:00Z');
  f.deps.env={...env,PURE_GATEWAY_CURRENCIES:'USD,CAD'};
  f.deps.fetchImpl=async()=>({ok:true,json:async()=>({publishableKey:'pk_live_guestWalletFixture12345'})});
  const run=(body,headers)=>call(checkout.handle,storefrontGuest,f.deps,body,{'x-vercel-ip-country':market,...headers});
  const preview=await run({...storefrontPreview,country});
  const input={...checkoutBody,shipping_fx_quote:undefined,address:{...checkoutBody.address,country}};
  const quote=await run({...input,action:'quote'});
  assert.equal(quote.code,200);
  assert.equal(quote.data.total_cents,preview.data.total_cents);
  const headers={cookie:quote.headers['Set-Cookie'].split(';')[0]};
  const token=market==='CA'?'fx_quote':'shipping_fx_quote';
  assert.match(quote.data[token],/^cfx1\./);
  const place={...input,action:'place',quote:quote.data.quote,[token]:quote.data[token]};
  assert.equal((await run({...place,[token]:place[token]+'a'},headers)).code,409);
  f.deps.now+=30*60*1000;
  assert.equal((await run(place,headers)).code,409);
  assert.equal(f.invoices.length,0);
  const fresh=await run({...input,action:'quote'},headers);
  assert.equal((await run({...place,quote:fresh.data.quote,[token]:fresh.data[token]},headers)).code,201);
 }
});

test('storefront PURE CODE respects guest restrictions, configured windows and the same discounts at preview, quote and placement',async t=>{
 const f=fixture();
 f.deps.now=Date.parse('2026-12-10T00:00:00Z');
 f.deps.fetchImpl=async()=>({ok:true,json:async()=>({publishableKey:'pk_live_guestWalletFixture12345'})});
 const run=(body,headers)=>call(checkout.handle,storefrontGuest,f.deps,body,headers);
 const sale=require('../lib/holiday-sale').config,initial=sale.enabled;
 t.after(()=>{sale.enabled=initial;});
 sale.enabled=false;
 for(const [coupon,status] of [['CARDTEST',403],['AP-ABCDEFGH2345',403],['BLACKFRIDAY10',400],['HOLIDAY',409]]){
  assert.equal((await run({...storefrontPreview,coupon})).code,status);
  assert.equal((await run({...checkoutBody,action:'quote',coupon})).code,status);
 }
 sale.enabled=true;
 const coupon=' holiday ';
 const preview=await run({...storefrontPreview,coupon});
 assert.equal(preview.code,200);
 assert.equal(preview.data.requested_coupon,'HOLIDAY');
 assert.equal(preview.data.discount_cents,1500);
 assert.equal(preview.data.shipping_cents,795);
 assert.equal(preview.data.total_cents,9295);
 const quote=await run({...checkoutBody,action:'quote',coupon});
 assert.equal(quote.code,200);
 assert.equal(quote.data.total_cents,preview.data.total_cents);
 const headers={cookie:quote.headers['Set-Cookie'].split(';')[0]};
 const place={...checkoutBody,action:'place',quote:quote.data.quote};
 assert.equal((await run(place,headers)).code,409);
 assert.equal((await run({...place,coupon},headers)).code,201);
 assert.equal(f.invoices[0].discount_cents,preview.data.discount_cents);
});

test('storefront stores explicit opt-ins, phone and separate billing address only as part of the confirmed order',async()=>{
 const f=fixture();
 const billing_address={line1:'100 Example Blvd',line2:'Unit 4',city:'Ottawa',region:'ON',postal_code:'K1A 0B1',country:'CA'};
 const body={...checkoutBody,action:'quote',billing_same:false,billing_address,email_opt_in:true,sms_opt_in:true,contact_phone:'+1 (555) 555-0102'};
 const run=(fields={},headers)=>call(checkout.handle,storefrontGuest,f.deps,{...body,...fields},headers);
 for(const invalid of [{contact_phone:''},{contact_phone:'hello'},{sms_opt_in:'yes'},{email_opt_in:1},{billing_same:0},
  {billing_address:null},{billing_address:{...billing_address,line1:''}}]){
  assert.equal((await run(invalid)).code,400);
 }
 const quote=await run();
 assert.equal(quote.code,200);
 const headers={cookie:quote.headers['Set-Cookie'].split(';')[0]};
 const place={action:'place',quote:quote.data.quote};
 for(const changed of [{contact_phone:'+15555550103'},{email_opt_in:false},{sms_opt_in:false},{billing_same:true},
  {billing_address:{...billing_address,city:'Toronto'}}]){
  assert.equal((await run({...place,...changed},headers)).code,409);
 }
 assert.equal(f.invoices.length,0);
 assert.equal((await run(place,headers)).code,201);
 assert.equal((await run(place,headers)).data.replayed,true);
 assert.equal(f.invoices.length,1);
 const data=f.invoices[0].request_data.checkout;
 assert.equal(data.contact_phone,'+15555550102');
 assert.equal(data.email_opt_in,true);
 assert.equal(data.sms_opt_in,true);
 assert.equal(data.billing_same,false);
 assert.deepEqual(data.billing_address,billing_address);
 assert.equal(f.requests.length,0);
});

test('guest quote, exact-order cookie and provider-verified payment work without a customer account',async()=>{
 const f=fixture();
 const run=(body,headers)=>call(checkout.handle,'checkout=customer',f.deps,body,headers);
 const configResponse=await call(checkout.handle,'checkout=public',f.deps);
 assert.deepEqual(configResponse.data.guest_methods,[method.id,interac.id]);
 const preview=await call(checkout.handle,'checkout=cart',f.deps,{...checkoutBody,country:'US'});
 const quote=await run({...checkoutBody,action:'quote'});
 assert.equal(quote.code,200);
 assert.equal(quote.data.total_cents,10000);
 assert.equal(quote.data.shipping_cents,0);
 assert.equal(quote.data.free_shipping_remaining_cents,0);
 assert.deepEqual(preview.data.pricing,quote.data.pricing);
 assert.equal(quote.data.earned_points,0);
 assert.equal(quote.headers['Cache-Control'],'no-store');
 assert.match(quote.headers['Set-Cookie'],/Max-Age=7200; Path=\/; Secure; HttpOnly; SameSite=Lax/);
 const cookie=quote.headers['Set-Cookie'].split(';')[0];
 const place={...checkoutBody,action:'place',quote:quote.data.quote};
 assert.equal((await run(place)).code,401);
 assert.equal((await run({...place,email:'another@example.test'},{cookie})).code,409);
 assert.equal((await run(place,{cookie})).code,201);
 assert.equal((await run(place,{cookie})).data.replayed,true);
 assert.equal((await run({...checkoutBody,action:'quote'})).code,409);
 assert.equal(f.invoices.length,1);
 assert.equal(f.invoices[0].customer_email,customer.email);
 assert.notEqual(f.invoices[0].customer_id,customer.id);
 assert.equal(f.invoices[0].request_data.checkout.guest,true);
 assert.ok(f.rates.includes('guest-checkout-ip:quote:192.0.2.10'));
 assert.ok(f.rates.includes('guest-checkout-email:place:guest@example.test'));

 const invoice=checkoutBody.id,nativeUrl='native=customer&invoice='+invoice;
 const pay=(params,body,headers)=>call(native.handle,params,f.deps,body,headers);
 assert.equal((await pay(nativeUrl)).code,401);
 assert.equal((await pay(nativeUrl,undefined,{cookie,authorization:'Bearer account-token-fixture-01234'})).code,404);
 assert.equal((await pay('native=customer&invoice='+randomUUID(),undefined,{cookie})).code,401);
 assert.equal((await pay(nativeUrl,undefined,{cookie:cookie.slice(0,-1)+(cookie.endsWith('a')?'b':'a')})).code,401);
 const identity=cookie.split('=')[1].split('.')[0];
 const expired=1000000000;
 const expiredSignature=createHmac('sha256',env.CHECKOUT_RATE_LIMIT_SECRET).update(`pure-guest-invoice-v1\n${invoice}\n${identity}\n${expired}`).digest('base64url');
 assert.equal((await pay(nativeUrl,undefined,{cookie:cookie.split('=')[0]+'='+identity+'.'+expired+'.'+expiredSignature})).code,401);
 const info=await pay(nativeUrl,undefined,{cookie});
 assert.equal(info.code,200);
 assert.equal(info.data.invoice.guest,true);
 assert.equal(info.data.invoice.order_number,orderNumber);
 assert.equal(info.data.gateway.origin,env.PURE_GATEWAY_URL);
 const payment={action:'pay',invoice_id:invoice,attempt_id:randomUUID(),consent:true,redirect_notice_ack:true,
  confirm_amount_cents:quote.data.total_cents,confirm_currency:'USD'};
 assert.equal((await pay('native=customer',payment,{cookie,origin:'https://wrong.example.test'})).code,403);
 assert.equal((await pay('native=customer',{...payment,invoice_id:randomUUID()},{cookie})).code,401);
 assert.equal((await pay('native=customer',{...payment,confirm_amount_cents:1},{cookie})).code,409);
 assert.equal(f.requests.length,0);
 const start=await pay('native=customer',payment,{cookie});
 assert.equal(start.data.redirect_url,env.PURE_GATEWAY_URL+'/pay?pi='+paymentId);
 assert.deepEqual(f.requests[0].body,{orderId:invoice,orderNumber,amountCents:quote.data.total_cents,currency:'usd',returnUrl:env.SITE_URL+'/pay.html?invoice='+invoice});
 const returned=await pay('native=customer',{action:'confirm_card',invoice_id:invoice},{cookie});
 assert.equal(returned.code,200);
 assert.equal(returned.data.confirmed,true);
 assert.equal((await pay(nativeUrl,undefined,{cookie})).data.invoice.status,'paid');
 assert.equal((await pay('native=customer',{action:'refund',invoice_id:invoice},{cookie})).code,400);
});

test('guest checkout rejects account-only benefits and never issues a credential for an invalid purchase',async()=>{
 const f=fixture();
 for(const [change,status] of [[{email:'bad'},400],[{coupon:' blackfriday10 '},400],[{method_id:interac.id},409],
  [{points:100},403],[{credit_cents:200},403],[{bulk_order:true},403],[{coupon:'CARDTEST'},403],
  [{coupon:'AP-ABCDEFGH2345'},403],[{membership_addon:{plan:'vip',period:'monthly'}},403],[{research_builder_mode:'member_stack'},403]]){
  const response=await call(checkout.handle,'checkout=customer',f.deps,{...checkoutBody,action:'quote',...change});
  assert.equal(response.code,status,JSON.stringify(change));
  assert.equal(response.headers['Set-Cookie'],undefined);
 }
 assert.equal(f.calls.length,0);
});

test('a signed partner visit reaches guest placement privately without reviving BOGO or changing prices or ownership',async()=>{
 const partner={customer_id:randomUUID(),code:'CANADALAB',status:'active'};
 const f=fixture(partner);
 f.deps.now=Date.parse('2026-12-08T17:00:00Z');
 const input={...checkoutBody,id:randomUUID(),action:'quote'};
 const referralCookie='ap_ref='+partners.cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 const baseline=await call(checkout.handle,'checkout=customer',f.deps,input);
 const quote=await call(checkout.handle,'checkout=customer',f.deps,input,{cookie:referralCookie});
 assert.equal(quote.code,200);
 assert.deepEqual(quote.data.pricing,baseline.data.pricing);
 assert.equal(quote.data.total_cents,baseline.data.total_cents);
 assert.equal(quote.data.pricing.bogo_campaign,undefined);
 assert.equal(quote.data.discount_cents,0);
 assert.equal(quote.data.pricing.referral,undefined);
 assert.equal(quote.data.pricing.guest_referral,undefined);
 assert.equal(quote.data.automatic_partner_offer,undefined);
 assert.doesNotMatch(JSON.stringify(quote.data),new RegExp(partner.customer_id+'|CANADALAB|first_order'));
 const orderCookie=quote.headers['Set-Cookie'].split(';')[0];
 const place={...input,action:'place',quote:quote.data.quote};
 assert.equal((await call(checkout.handle,'checkout=customer',f.deps,place,{cookie:orderCookie})).code,409);
 assert.equal(f.invoices.length,0);
 const placed=await call(checkout.handle,'checkout=customer',f.deps,place,{cookie:orderCookie+'; '+referralCookie});
 assert.equal(placed.code,201);
 const invoice=f.invoices[0];
 assert.deepEqual(invoice.pricing.guest_referral,{version:'guest-referral-2026-12-v1',partner_id:partner.customer_id,code:partner.code});
 assert.equal(invoice.request_data.checkout.affiliate_code,undefined);
 assert.equal(invoice.customer_id,orderCookie.split('=')[1].split('.')[0]);
 assert.notEqual(invoice.customer_id,customer.id);
 assert.equal(invoice.total_cents,baseline.data.total_cents);
 partner.status='suspended';
 const replay=await call(checkout.handle,'checkout=customer',f.deps,place,{cookie:orderCookie});
 assert.equal(replay.code,200);assert.equal(replay.data.replayed,true);
 assert.equal(f.invoices.length,1);
});

test('guest attribution ignores forged, expired, unknown and suspended codes and never reads email history',async()=>{
 const partner={customer_id:randomUUID(),code:'CANADALAB',status:'active'};
 for(const [code,age,tamper,status] of [
  [partner.code,0,true,'active'],[partner.code,31*86400000,false,'active'],
  ['UNKNOWN',0,false,'active'],[partner.code,0,false,'suspended']]){
  const f=fixture({...partner,status});
  const token=partners.cookieToken(code,env.CHECKOUT_RATE_LIMIT_SECRET,Date.now()-age)+(tamper?'x':'');
  const input={...checkoutBody,id:randomUUID(),action:'quote',guest_referral:{partner_id:partner.customer_id,code:partner.code}};
  const quote=await call(checkout.handle,'checkout=customer',f.deps,input,{cookie:'ap_ref='+token});
  assert.equal(quote.code,200);
  const cookie=quote.headers['Set-Cookie'].split(';')[0]+'; ap_ref='+token;
  const placed=await call(checkout.handle,'checkout=customer',f.deps,{...input,action:'place',quote:quote.data.quote},{cookie});
  assert.equal(placed.code,201);
  assert.equal(f.invoices[0].pricing.guest_referral,undefined);
  assert.equal(f.calls.some(call=>call.name==='commerce_referral_email_context'),false);
 }
});

test('guest Interac locks its CAD quote and scopes the credential to the transfer window',async()=>{
 const partner={customer_id:randomUUID(),code:'CANADAINTERAC',status:'active'};
 const f=fixture(partner);
 const referralCookie='ap_ref='+partners.cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 const token='fixture-signed-rate-token';
 f.deps.interacFx={resolve:async({strict,token:submitted})=>{
  if(strict&&submitted!==token)throw Object.assign(Error('Quote expired.'),{status:409});
  return {token,fx_ppm:1375000,source:'Bank of Canada',series:'FXUSDCAD',rate_date:'2026-11-17',quoted_at:'2026-11-18T07:00:00.000Z',expires_at:'2026-11-18T07:30:00.000Z'};
 }};
 const body={...checkoutBody,id:randomUUID(),method_id:interac.id,address:{line1:'123 Fixture Street',city:'Waterloo',region:'ON',postal_code:'N2L 1A1',country:'CA'}};
 const run=(fields,headers)=>call(checkout.handle,'checkout=customer',f.deps,{...body,...fields},headers);
 const quote=await run({action:'quote'},{cookie:referralCookie});
 assert.equal(quote.code,200);
 assert.equal(quote.data.currency,'CAD');
 assert.equal(quote.data.manual_transfer,true);
 assert.match(quote.headers['Set-Cookie'],/Max-Age=86400/);
 const cookie=quote.headers['Set-Cookie'].split(';')[0]+'; '+referralCookie;
 const place={action:'place',quote:quote.data.quote,fx_quote:token};
 assert.equal((await run(place)).code,401);
 const result=await run(place,{cookie});
 assert.equal(result.code,201);
 assert.equal(result.data.currency,'CAD');
 assert.equal(result.data.total_cents,quote.data.total_cents);
 assert.equal(f.invoices[0].request_data.checkout.guest,true);
 assert.deepEqual(f.invoices[0].pricing.guest_referral,{version:'guest-referral-2026-12-v1',partner_id:partner.customer_id,code:partner.code});
 assert.equal(quote.data.pricing.guest_referral,undefined);
 assert.equal((await run(place,{cookie})).data.replayed,true);
});

test('US-origin guest with Canadian delivery uses its destination shipping quote and USD card currency',async()=>{
 const f=fixture();
 const body={...checkoutBody,delivery:{shipping:'standard',extras:[]},address:{line1:'123 Fixture Street',city:'Waterloo',region:'ON',postal_code:'N2L 1A1',country:'CA'}};
 const below=await call(checkout.handle,'checkout=customer',{...f.deps,
  catalog:[{...catalog[0],variants:[{size:'5mg',price:99.99}]}]},{...body,id:randomUUID(),action:'quote'});
 assert.equal(below.code,200);
 assert.equal(below.data.shipping_cents,2495);
 assert.equal(below.data.free_shipping_remaining_cents,1);
 const preview=await call(checkout.handle,'checkout=cart',f.deps,{...body,country:'CA'});
 const quote=await call(checkout.handle,'checkout=customer',f.deps,{...body,action:'quote'});
 assert.equal(quote.code,200);
 assert.equal(quote.data.currency,'USD');
 assert.equal(quote.data.shipping_cents,0);
 assert.equal(quote.data.free_shipping_threshold_cents,10000);
 assert.deepEqual(quote.data.pricing,preview.data.pricing);
 const cookie=quote.headers['Set-Cookie'].split(';')[0];
 assert.equal((await call(checkout.handle,'checkout=customer',f.deps,{...body,action:'place',quote:quote.data.quote},{cookie})).code,201);
});

test('guest receipts include order updates without sending customers to account purchases',()=>{
 const order={snapshot:{id:checkoutBody.id,kind:'goods',public_order_number:orderNumber,checkout_version:config.version,currency:'USD',customer_email:'guest@example.test',total_cents:10795,status:'accepted'},
  detail:{request_data:{checkout:{guest:true}}},audience:'customer',event_action:'checkout_placed'};
 const emailEnv={ORDER_CONFIRMATION_FROM:'orders@fixture.test'};
 const notice=envelope(order,emailEnv);
 assert.match(notice.text,/browser you used at checkout/);
 assert.match(notice.text,/pay\.html\?guest=1&invoice=/);
 const receipt=envelope({...order,snapshot:{...order.snapshot,status:'paid'},event_action:'payment_recorded'},emailEnv);
 assert.match(receipt.text,/guest@example.test/);
 assert.doesNotMatch(receipt.text,/account\/purchases|pay\.html/);
});

test('Trybe VID persists at order placement without changing pricing or calling analytics',async()=>{
 const {storeId}=require('../config/trybe.json');
 for(const privacy of[{}, {'sec-gpc':'1'}]){
  const f=fixture();f.deps.env={...env,TRYBE_ORDERS_ENABLED:'true',TRYBE_API_KEY:'unused-fixture-key',VERCEL_ENV:'production'};
  const visit='ugc_vid_'+storeId+'=fixture_paid_visitor_123';
  const quote=await call(checkout.handle,'checkout=customer',f.deps,{...checkoutBody,action:'quote',trybe_vid:'untrusted_body_visitor'},{cookie:visit,...privacy});
  assert.equal(quote.code,200);assert.equal(f.invoices.length,0);
  const cookie=quote.headers['Set-Cookie'].split(';')[0]+'; '+visit;
  const placed=await call(checkout.handle,'checkout=customer',f.deps,{...checkoutBody,action:'place',quote:quote.data.quote,trybe_vid:'untrusted_body_visitor'},{cookie,...privacy});
  assert.equal(placed.code,201);assert.equal(f.requests.length,0);
  assert.deepEqual(f.invoices[0].pricing,quote.data.pricing);
  assert.equal(f.invoices[0].total_cents,quote.data.total_cents);
  assert.deepEqual(f.invoices[0].request_data.attribution,privacy['sec-gpc']?undefined:{trybe_vid:'fixture_paid_visitor_123'});
 }
});
