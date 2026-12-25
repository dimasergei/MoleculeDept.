'use strict';
require('./helpers/earlier-payment-routes.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const checkout=require('../lib/direct-checkout'),config=require('../config/checkout.json');
const shippingFixture=require('./cad-shipping-fixture.cjs');
const {enableHistoricalSale}=require('./holiday-sale-fixture.cjs');
const holidayConfig=require('../config/holiday-sale.json');
const id='c0000000-0000-4000-8000-000000000001',uid='c0000000-0000-4000-8000-000000000002',mid='c0000000-0000-4000-8000-000000000003';
const user={id:uid,email:'customer@example.test',email_confirmed_at:'2026-01-01'};
const method={id:mid,active:true,kind:'hosted_link',native_provider:'rampex',rampex_provider:'hosted',countries:['US','CA','GB'],version:1,currency:'USD',sale_scope:'goods',label:'Card'};
const catalog=[{id:'fixture-product',name:'Fixture product',variants:[{size:'5mg',price:100}]}];
const body={id,shipping_fx_quote:shippingFixture.fx.token,kind:'goods',method_id:mid,consent:true,checkout_version:config.version,items:[{id:'fixture-product',size:'5mg',qty:1,price:0.01}],name:'Customer',organization:'Lab',address:{line1:'123 Fixture Street',city:'Fixture City',region:'FL',postal_code:'34287',country:'US'},research_use:true};
const env={POLYGON_USDC_ENABLED:'true',POLYGON_USDC_RECIPIENT:'0x1111111111111111111111111111111111111111',POLYGON_USDC_RPC_URL:'https://primary.fixture.test',POLYGON_USDC_SECONDARY_RPC_URL:'https://secondary.fixture.test',RAMPEX_API_KEY:'isolated-rampex-fixture',RAMPEX_WEBHOOK_SECRET:'isolated-rampex-webhook-secret',RAMPEX_ENABLED:'true',RAMPEX_MODE:'live',SITE_URL:'https://www.moleculedept.com',ADMIN_ORDERS_PASSWORD:'x'.repeat(40),CHECKOUT_RATE_LIMIT_SECRET:'fixture-secret-with-at-least-32-characters'};
function response(){return{code:200,setHeader(){},status(n){this.code=n;return this;},json(b){this.body=b;return this;}};}
function dbMock({balance={points:1000,credit_cents:5000},membership=null,existing=null,partner=null,existingReferral=null,emailContext={has_paid_history:false,partner:null},paymentMethods=[method],environment=env,cardTestGrant=null}={}){
 const calls=[];return{calls,auth:{getUser:async()=>({data:{user}})},from(table){const value=table==='commerce_gateway_accounts'?paymentMethods.filter(m=>m.native_provider).map(m=>({method_id:m.id,provider:m.native_provider,rampex_provider:m.rampex_provider,mode:'live',account_tag:require('../lib/gateway-config').configuration(m.native_provider,environment).account_tag,countries:m.countries})):table==='commerce_delivery_options'?require('../config/delivery-options.json'):table==='commerce_partner_codes'?(partner?{partner_id:partner.customer_id}:null):table==='commerce_partners'?partner:table==='commerce_referrals'?existingReferral:table==='commerce_payment_methods'?paymentMethods:table==='commerce_memberships'?(membership?[membership]:[]):table==='commerce_balance_accounts'?balance:table==='commerce_invoices'?existing:table==='commerce_card_test_entitlements'?cardTestGrant:[];
  const q={select(){return q;},eq(){return q;},in(){return q;},ilike(){return q;},is(){return q;},lte(){return q;},gt(){return q;},order(){return q;},limit(){return q;},maybeSingle(){return q;},then(resolve,reject){return Promise.resolve({data:value}).then(resolve,reject);}};return q;},rpc:async(name,args)=>{if(name==='commerce_referral_email_context')return {data:emailContext};calls.push({name,args});return{data:{id,status:'accepted'}};}};
}
const request=(b,headers={})=>({method:'POST',headers:{origin:env.SITE_URL,'x-vercel-ip-country':'US','content-type':'application/json',authorization:'Bearer fixture-auth-token-long-enough',...headers},body:b});
async function call(b,{db=dbMock(),cat=catalog,params='',headers={},deps={}}={}){const res=response();await checkout.handle(request(b,headers),res,new URLSearchParams(params),{env,db,catalog:cat,rateLimit:async()=>{},shippingFx:shippingFixture.resolver,now:Date.parse('2026-11-26T23:59:59.999Z'),...deps});return{res,db};}

test('USD cart, quote and place reuse a signed CAD shipping rate without changing payment currency',async()=>{
 const now=Date.parse('2026-11-26T20:00:00.000Z');
 let fetched=0;
 const fetchImpl=async()=>{
  fetched++;
  return new Response(JSON.stringify({seriesDetail:{FXUSDCAD:{label:'USD/CAD'}},observations:[{d:'2026-11-26',FXUSDCAD:{v:'1.490000'}}]}));
 };
 const deps={shippingFx:require('../lib/interac-fx'),fetchImpl,now};
 const input={...body,shipping_fx_quote:undefined,address:{...body.address,country:'CA'},delivery:{shipping:'standard',extras:[]}};
 const db=dbMock(),{res:cart}=await call({...input,country:'CA'},{db,params:'checkout=cart',deps});
 assert.equal(cart.code,200);assert.equal(cart.body.currency,'USD');
 assert.equal(cart.body.shipping_cents,0);assert.equal(cart.body.free_shipping_remaining_cents,0);
 assert.equal(cart.body.pricing.shipping_policy.merchandise_cents,10000);
 assert.match(cart.body.shipping_fx_quote,/^ifx1\./);assert.equal(fetched,1);
 const locked={...input,shipping_fx_quote:cart.body.shipping_fx_quote};
 const {res:quote}=await call({...locked,action:'quote'},{db,deps});
 assert.equal(quote.code,200);assert.deepEqual(quote.body.pricing,cart.body.pricing);
 assert.equal(quote.body.total_cents,10000);assert.equal(quote.body.total_cad_cents,14900);
 for(const token of [undefined,'forged-rate-token']){
  const {res}=await call({...locked,action:'place',quote:quote.body.quote,shipping_fx_quote:token},{db,deps});
  assert.equal(res.code,409);assert.equal(db.calls.length,0);
 }
 const {res:expired}=await call({...locked,action:'place',quote:quote.body.quote},{db,deps:{...deps,now:now+1800000}});
 assert.equal(expired.code,409);assert.equal(db.calls.length,0);
 const {res:placed}=await call({...locked,action:'place',quote:quote.body.quote},{db,deps});
 assert.equal(placed.code,201);assert.equal(db.calls.length,1);
 assert.equal(db.calls[0].args.p_data.currency,'USD');
 assert.equal(db.calls[0].args.p_data.total_cents,10000);
 assert.deepEqual(db.calls[0].args.p_data.pricing.shipping_policy,quote.body.pricing.shipping_policy);
 assert.equal(fetched,1,'signed quote and place do not contact the rate provider');
});

test('deterministic checkout conflicts return one actionable response without retrying the order RPC',async()=>{
 for(const code of ['40001','PT409']){
  const db=dbMock();let writes=0;
  const {res:quoted}=await call({...body,action:'quote'},{db});assert.equal(quoted.code,200);
  db.rpc=async()=>{writes++;return{error:{code,message:'Private PostgreSQL details'}};};
  const {res}=await call({...body,action:'place',quote:quoted.body.quote},{db});
  assert.equal(res.code,409);assert.equal(writes,1);assert.match(res.body.error,/changed.*Refresh/);assert.doesNotMatch(JSON.stringify(res.body),/Private PostgreSQL/);
 }
});

test('checkout quotes require the canonical production origin and never place orders',async()=>{
 for(const configured of ['https://www.moleculedept.com','https://altapurelabs.com'])for(const origin of ['https://www.moleculedept.com','https://altapurelabs.com']){
  const db=dbMock(),res=response();await checkout.handle(request({...body,action:'quote'},{origin}),res,new URLSearchParams(),{env:{...env,SITE_URL:configured},db,catalog,rateLimit:async()=>{},shippingFx:shippingFixture.resolver});
  assert.equal(res.code,origin==='https://www.moleculedept.com'?200:403);assert.equal(db.calls.length,0);
 }
});
test('authoritative catalog ignores client prices and retired volume/referral discounts while applying verified BLACK benefits',async()=>{
 for(const qty of [1,2,10,25,50]){
  const record=await checkout.normalize({},user,{...body,items:[{...body.items[0],qty}]},catalog);
  const q=checkout.price(record,method,{plan:'elite',invoice_id:id},{points:0,credit_cents:0},{customer_id:uid,code:'PARTNER',first_order:true});
  const rate=.10;assert.equal(q.subtotal_cents,qty*10000);assert.equal(q.discount_cents,qty*10000*rate);assert.equal(q.earned_points,qty*10000*(1-rate)/10);
  assert.equal(q.total_cents,qty*10000*(1-rate));assert.equal(q.membership_invoice_id,id);
  assert.equal(q.pricing.lines[0].qty,qty);assert.equal(q.pricing.lines[0].unit_price_cents,10000);
  assert.equal(q.pricing.lines[0].bogo_free_units,0);assert.deepEqual(q.pricing.referral,{partner_id:uid,code:'PARTNER',first_order:true});assert.equal(q.pricing.payment_discount,undefined);
 }
});
test('existing points and store credit remain payment value without changing regular source prices',async()=>{
 const record=await checkout.normalize({},user,{...body,points:500,credit_cents:1000},catalog);
 const q=checkout.price(record,method,null,{points:600,credit_cents:1200});
 assert.equal(q.total_cents,9295);assert.equal(q.discount_cents,0);assert.equal(q.earned_points,0);
 assert.equal(q.points_redeemed,500);assert.equal(q.credit_redeemed_cents,1000);
 assert.throws(()=>checkout.price(record,method,null,{points:499,credit_cents:1200}),/available/);
 assert.throws(()=>checkout.price(record,method,null,{points:600,credit_cents:999}),/credit/);
 for(const points of [1,99]){
  const r=await checkout.normalize({},user,{...body,points},catalog);assert.throws(()=>checkout.price(r,method,null,{points:1000,credit_cents:0}),/at least 100/);
 }
 const over=await checkout.normalize({},user,{...body,points:10001},catalog);
 assert.throws(()=>checkout.price(over,method,null,{points:20000,credit_cents:0}),/merchandise only/);
});
test('cart, quote and persisted order have identical canonical prices',async()=>{
 const cat=[{id:'a',name:'A',variants:[{size:'5mg',price:19.99}]},{id:'b',name:'B',variants:[{size:'10mg',price:30.01}]}];
 const b={...body,items:[{id:'a',size:'5mg',qty:2,price:0},{id:'b',size:'10mg',qty:1,price:0}],total_cents:1,pricing:{discount_cents:999999}};
 const {res:quoted,db}=await call({...b,action:'quote'},{cat});assert.equal(quoted.code,200);
 assert.equal(quoted.body.subtotal_cents,6999);assert.equal(quoted.body.discount_cents,0);assert.equal(quoted.body.total_cents,7794);
 assert.deepEqual(quoted.body.pricing.lines.map(x=>x.coupon_discount_cents),[0,0]);
 const {res:cart}=await call({...b,country:'US'},{db,cat,params:'checkout=cart',headers:{authorization:''}});
 assert.equal(cart.code,200);assert.deepEqual(cart.body.pricing,quoted.body.pricing);assert.equal(db.calls.length,0);
 const {res:placed}=await call({...b,action:'place',quote:quoted.body.quote},{db,cat});assert.equal(placed.code,201);assert.equal(db.calls.length,1);
 const saved=db.calls[0].args.p_data;assert.equal(db.calls[0].name,'commerce_place_checkout');
 assert.deepEqual(saved.pricing,quoted.body.pricing);assert.equal(saved.total_cents,quoted.body.total_cents);
 assert.equal(saved.request.checkout.coupon,'');assert.deepEqual(saved.request.items.map(x=>x.qty),[2,1]);
 assert.equal(saved.checkout_version,config.version);assert.equal(saved.earned_points,0);
});
test('the retired coupon is rejected by cart, quote and place before any writes',async()=>{
 const db=dbMock(),{res:quoted}=await call({...body,action:'quote'},{db});
 for(const coupon of ['BLACKFRIDAY10',' blackFriday10 ']){
  for(const action of ['cart','quote','place']){
   const options={db,params:action==='cart'?'checkout=cart':''};
   const {res}=await call({...body,coupon,country:'US',action,quote:quoted.body.quote},options);
   assert.equal(res.code,400);
   assert.match(res.body.error,/coupon.*not available/i);
  }
 }
 assert.equal(db.calls.length,0);
});
test('retired Christmas BOGO gives no free units across cart, quote and placement',async()=>{
 const clock={now:Date.parse('2026-12-18T20:00:00.000Z')};
 const purchase={...body,items:[{...body.items[0],qty:2}],
  pricing:{bogo_campaign:{ends_at:'2099-01-01T00:00:00.000Z',free_units:[{id:'fixture-product',size:'5mg',qty:100}]}}};
 const {res:cart,db}=await call({...purchase,country:'US'},{params:'checkout=cart',headers:{authorization:''},deps:clock});
 const {res:quote}=await call({...purchase,action:'quote'},{db,deps:clock});
 assert.equal(cart.code,200);assert.equal(quote.code,200);
 for(const result of [cart.body,quote.body]){
  assert.equal(result.subtotal_cents,20000);
  assert.equal(result.pricing.coupon_discount_cents,0);
  assert.equal(result.pricing.bogo_campaign,undefined);
  assert.equal(result.pricing.holiday_sale,undefined);
  assert.deepEqual(result.pricing.lines.map(line=>line.qty),[2]);
 }
 const {res:placed}=await call({...purchase,action:'place',quote:quote.body.quote},{db,deps:clock});
 assert.equal(placed.code,201);
 assert.deepEqual(db.calls[0].args.p_data.pricing.bogo_campaign,quote.body.pricing.bogo_campaign);
 assert.equal(db.calls[0].args.p_data.total_cents,quote.body.total_cents);
});
test('retired HOLIDAY is rejected in cart, quote and placement without writes',async()=>{
 assert.equal(holidayConfig.enabled,false);
 const db=dbMock(),deps={now:Date.parse('2026-12-10T17:00:00.000Z')};
 for(const action of ['cart','quote','place']){
  const {res}=await call({...body,country:'CA',coupon:'HOLIDAY',action},{db,deps,params:action==='cart'?'checkout=cart':''});
  assert.equal(res.code,409);assert.match(res.body.error,/Holiday Sale is not active/);
 }
 assert.equal(db.calls.length,0);
});
test('historical HOLIDAY quotes remain consistent, and accepted retries retain prices after the offer is disabled',async t=>{
 enableHistoricalSale(t);
 const clock=Date.parse('2026-12-10T17:00:00.000Z');
 const holidayFx={...shippingFixture.fx,quoted_at:new Date(clock).toISOString(),expires_at:new Date(clock+1800000).toISOString(),rate_date:'2026-12-10'};
 const resolver={async resolve({strict,token}){if(strict&&token!==holidayFx.token)throw Object.assign(Error('Refresh the CAD shipping quote.'),{status:409});return{...holidayFx};}};
 const interac={...method,kind:'interac',provider_key:'interac',native_provider:null,currency:'CAD',countries:['CA']};
 for(const payment of [method,interac]){
  holidayConfig.enabled=true;
  const db=dbMock({paymentMethods:[payment]});
  const input={...body,coupon:'HOLIDAY',items:[{...body.items[0],qty:2}],country:'CA',address:{...body.address,country:'CA'},fx_quote:holidayFx.token};
  const deps={now:clock,shippingFx:resolver,interacFx:resolver};
  const {res:cart}=await call(input,{db,params:'checkout=cart',deps});
  const {res:quote}=await call({...input,action:'quote'},{db,deps});
  assert.equal(cart.code,200);assert.equal(quote.code,200);
  assert.deepEqual(cart.body.pricing,quote.body.pricing);
  assert.equal(quote.body.pricing.holiday_sale.discount_bps,3000);
  assert.equal(quote.body.pricing.holiday_sale.subtotal_cents,27500);
  const {res:placed}=await call({...input,action:'place',quote:quote.body.quote},{db,deps});
  assert.equal(placed.code,201);assert.equal(db.calls.length,1);
  const saved=db.calls[0].args.p_data;
  assert.equal(saved.currency,payment.currency);assert.deepEqual(saved.pricing,quote.body.pricing);
  const existing={...saved,request_data:saved.request,request_digest:saved.digest,status:'accepted'};
  const renamed=[{...catalog[0],name:'New catalog name',variants:[{size:'5mg',price:25,bulk_price:100}]}];
  const replayDb=dbMock({paymentMethods:[payment],existing});
  holidayConfig.enabled=false;
  const {res:replay}=await call({...input,action:'place',quote:quote.body.quote},{db:replayDb,cat:renamed,deps:{...deps,now:Date.parse('2026-12-21T17:00:00.000Z')}});
  assert.equal(replay.code,200);assert.equal(replay.body.replayed,true);assert.equal(replayDb.calls.length,0);
  for(const change of [{items:[{...input.items[0],qty:3}]},{address:{...input.address,line1:'999 Changed Street'}}]){
   const {res:changed}=await call({...input,...change,action:'place',quote:quote.body.quote},{db:replayDb,cat:renamed,deps});
   assert.equal(changed.code,409);assert.equal(replayDb.calls.length,0);
  }
 }
});
test('historical holiday alias activation preserves the commission partner',async t=>{
 enableHistoricalSale(t);
 const original={customer_id:'c0000000-0000-4000-8000-000000000009',code:'ORIGINAL',status:'active'};
 const db=dbMock({partner:original,existingReferral:{partner_id:original.customer_id}});
 const deps={now:Date.parse('2026-12-10T17:00:00.000Z')};
 const input={...body,coupon:'ACTIVEALIAS',items:[{...body.items[0],qty:3}]};
 const {res:quote}=await call({...input,action:'quote'},{db,deps});
 assert.equal(quote.code,200);
 assert.equal(quote.body.pricing.holiday_sale.discount_bps,4000);
 assert.deepEqual(quote.body.pricing.holiday_sale.activation,{type:'partner',code:'ACTIVEALIAS',partner_id:original.customer_id});
 assert.deepEqual(quote.body.pricing.referral,{partner_id:original.customer_id,code:'ORIGINAL',first_order:false});
 assert.equal(quote.body.pricing.affiliate_code,undefined);
 const {res:placed}=await call({...input,action:'place',quote:quote.body.quote},{db,deps});
 assert.equal(placed.code,201);
 assert.equal(db.calls[0].args.p_data.request.checkout.coupon,'HOLIDAY');
 assert.equal(db.calls[0].args.p_data.request.checkout.holiday_activation.code,'ACTIVEALIAS');
 const {res:unknown,db:unknownDb}=await call({...input,coupon:'UNKNOWNPARTNER',action:'quote'},{deps});
 assert.equal(unknown.code,400);assert.equal(unknownDb.calls.length,0);
});
test('CARDTEST gives the approved account a one-item live Card quote with a US$1 merchandise floor',async()=>{
 const environment={...env,VERCEL_ENV:'production',...require('./helpers/fake-stripe.cjs').stripeEnv};
 const card={...method,native_provider:'pure_gateway'};
 const grant={expires_at:new Date(Date.now()+60000).toISOString(),redeemed_invoice_id:null};
 const cat=[{...catalog[0],variants:[{size:'5mg',price:30}]}];
 const b={...body,coupon:' cardtest ',action:'quote'};
 const paymentMethods=[card,{...method,id:'c0000000-0000-4000-8000-000000000004',native_provider:'polygon_usdc'}];
 const opts={cat,db:dbMock({paymentMethods,environment,cardTestGrant:grant}),deps:{env:environment}};
 const {res:cart}=await call({...b,method_id:null,country:'US'},{...opts,params:'checkout=cart'});
 const {res:q}=await call(b,opts);
 assert.equal(cart.code,200);
 assert.equal(q.code,200);
 assert.equal(q.body.pricing.coupon_code,'CARDTEST');
 assert.equal(q.body.pricing.lines[0].discount_reason,'coupon_cardtest');
 assert.equal(q.body.discount_cents,2900);
 assert.equal(q.body.total_cents,100+q.body.shipping_cents);
 assert.equal(q.body.earned_points,0);
 assert.deepEqual(cart.body.pricing,q.body.pricing);
 const {res:placed}=await call({...b,action:'place',quote:q.body.quote},opts);
 assert.equal(placed.code,201);
 assert.equal(opts.db.calls[0].args.p_data.total_cents,q.body.total_cents);
 const denied=[
  {...opts,params:'checkout=cart',headers:{authorization:''}},
  {...opts,db:dbMock({paymentMethods,environment})},
  {...opts,db:dbMock({paymentMethods,environment,cardTestGrant:{...grant,redeemed_invoice_id:id}})},
  {...opts,db:dbMock({paymentMethods,environment,cardTestGrant:{...grant,expires_at:'2000-01-01T00:00:00Z'}})},
 ];
 for(const opt of denied)assert.equal((await call(b,opt)).res.code,400);
 for(const change of [{credit_cents:100},{items:[{...body.items[0],qty:2}]},{bulk_order:true}])
  assert.equal((await call({...b,...change},opts)).res.code,400);
 const {res:alternative}=await call({...b,method_id:paymentMethods[1].id},opts);
 assert.equal(alternative.code,400);
 assert.equal(opts.db.calls.length,1);
});
test('Historical unsigned US standard shipping threshold uses discounted merchandise before account balances',async()=>{
 const referral={customer_id:uid,code:'LAB20',first_order:true};
 for(const [cents,coupon,shipping] of [[24999,'',795],[25000,'',0],[31249,'LAB20',795],[31250,'LAB20',0]]){
  const cat=[{...catalog[0],variants:[{size:'5mg',price:cents/100}]}];
  const r=await checkout.normalize({},user,{...body,coupon,points:500,credit_cents:1000},cat);
  const q=checkout.price(r,method,null,{points:1000,credit_cents:2000},coupon?referral:null);
  assert.equal(q.shipping_cents,shipping,'subtotal '+cents+' '+coupon);assert.equal(q.total_cents,cents-Math.round(cents*(coupon?0.20:0))+shipping-1500);
 }
});
test('partner discount does not make express, international shipping, priority or protection free',async()=>{
 for(const [country,shipping,extras,expected] of [['US','standard',['protection'],1695],['US','express',['protection'],3495],['US','next_day',['priority','protection'],7494],['CA','standard',[],2495],['CA','next_day',[],6495],['CA','next_day',['protection'],6995],['GB','express',[],7995]]){
  const r=await checkout.normalize({},user,{...body,coupon:'LAB20',items:[{...body.items[0],qty:2}],address:{...body.address,country},delivery:{shipping,extras}},catalog);
  assert.equal(checkout.price(r,method,null,{points:0,credit_cents:0},{customer_id:uid,code:'LAB20',first_order:true}).shipping_cents,expected);
 }
 for(const country of ['ZZ','RU','GB']){
  const r=await checkout.normalize({},user,{...body,address:{...body.address,country},delivery:{shipping:'next_day',extras:[]}},catalog);
  assert.throws(()=>checkout.price(r,method,null,{points:0,credit_cents:0}),/unavailable|not available/);
 }
});
test('removed coupons, unsupported membership routes and forged program flags are blocked before any writes',async()=>{
 for(const params of ['','checkout=cart'])for(const action of ['quote','place'])for(const extra of [{kind:'membership',plan:'vip'},{plan:'elite'},{billing_period:'annual'},{research_builder:true},{subscription:true}]){
  const {res,db}=await call({...body,action,...extra},{params});assert.ok([400,409].includes(res.code));assert.equal(db.calls.length,0);
 }
 for(const coupon of ['BOGO','AP-ABCDEFGH2345','WELCOME10'])for(const params of ['','checkout=cart']){
  const {res,db}=await call({...body,action:'quote',coupon},{params});assert.equal(res.code,400);assert.equal(db.calls.length,0);
 }
});
test('Bulk checkout groups strengths by compound and includes US express',async()=>{
 const cat=[{...catalog[0],variants:[...catalog[0].variants,{size:'20mg',price:80}]},
  {id:'fixture-two',name:'Second compound',variants:[{size:'10mg',price:80}]}];
 const lines=(a,b,id=cat[0].id)=>[{id:cat[0].id,size:'5mg',qty:a},{id,size:id===cat[0].id?'20mg':'10mg',qty:b}];
 for(const [a,b,rate] of [[6,4,5000],[35,15,6000]]){
  const rec=await checkout.normalize({},user,{...body,bulk_order:true,items:lines(a,b)},cat);
  const q=checkout.price(rec,method,null,{points:0,credit_cents:0});
  assert.equal(q.shipping_cents,0);
  assert.equal(q.pricing.delivery.selection.shipping,'express');
  assert.deepEqual(q.pricing.lines.map(line=>line.discount_bps),[rate,rate]);
  assert.equal(q.pricing.bulk_unit_count,a+b);
 }
 const rec=await checkout.normalize({},user,{...body,bulk_order:true,items:lines(6,4,cat[1].id)},cat);
 assert.throws(()=>checkout.price(rec,method,null,{points:0,credit_cents:0}),/10 units of each compound/);
});

test('bulk preview, checkout quote and saved invoice use only the volume price despite old campaign settings',async()=>{
 const partner={customer_id:'c0000000-0000-4000-8000-000000000008',code:'BULKLAB',status:'active'};
 const db=dbMock({partner});
 const headers={cookie:'ap_ref='+require('../lib/partner-program').cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET)};
 const deps={env:{...env,BOGO_ENABLED:'true',BOGO_VARIANTS:'catalog',
  BOGO_STARTS_AT:new Date(Date.now()-86400000).toISOString(),BOGO_ENDS_AT:new Date(Date.now()+86400000).toISOString()}};
 const cat=[{...catalog[0],variants:[{size:'5mg',price:40},{size:'10mg',price:80}]}];
 const options={db,cat,headers,deps};
 const basket={...body,bulk_order:true,items:[{id:cat[0].id,size:'5mg',qty:4,price:.01},{id:cat[0].id,size:'10mg',qty:6,price:.01}]};
 for(const coupon of ['BLACKFRIDAY10',partner.code,'WHEEL10','REVIEW50']){
  for(const action of ['cart','quote','place']){
   const result=await call({...basket,coupon,...(action==='cart'?{country:'US'}:{action})},{...options,params:action==='cart'?'checkout=cart':''});
   assert.equal(result.res.code,400,action+' '+coupon);
  }
 }
 assert.equal(db.calls.length,0);
 const {res:preview}=await call({...basket,country:'US'},{...options,params:'checkout=cart'});
 const {res:quoted}=await call({...basket,action:'quote'},options);
 assert.equal(preview.code,200);assert.equal(quoted.code,200);
 for(const priced of [preview.body,quoted.body]){
  assert.equal(priced.subtotal_cents,64000);assert.equal(priced.discount_cents,32000);
  assert.equal(priced.total_cents,32000);assert.equal(priced.shipping_cents,0);
  assert.deepEqual(priced.pricing.lines.map(line=>line.qty),[4,6]);
  assert.equal(priced.pricing.bogo_campaign,undefined);
  assert.equal(priced.pricing.affiliate_code,undefined);assert.equal(priced.pricing.coupon_discount_cents,0);
  assert.equal(priced.automatic_partner_offer,undefined);
  assert.deepEqual(priced.pricing.referral,{partner_id:partner.customer_id,code:partner.code,first_order:true});
  assert.equal(priced.pricing.bundled_items,undefined);
 }
 assert.equal(preview.body.membership_offer,null);
 const {res:placed}=await call({...basket,action:'place',quote:quoted.body.quote},options);
 assert.equal(placed.code,201);assert.equal(db.calls.length,1);
 const stored=db.calls[0].args.p_data;
 assert.deepEqual(stored.pricing,quoted.body.pricing);assert.equal(stored.total_cents,32000);
 const {res:regular}=await call({...basket,bulk_order:false,country:'US'},{...options,params:'checkout=cart'});
 assert.equal(regular.code,200);
 assert.equal(regular.body.pricing.quantity_discount_cents,undefined);
 assert.equal(regular.body.pricing.bogo_campaign,undefined);
 assert.equal(regular.body.pricing.coupon_discount_cents,12800);
});

test('guest bulk preview enforces per-compound thresholds, quantity limits and Canadian delivery',async()=>{
 const cat=[{...catalog[0],variants:[{size:'5mg',price:10},{size:'10mg',price:20}]}];
 const get=items=>call({bulk_order:true,items,country:'CA',delivery:{shipping:'express',extras:['protection']}},
  {cat,params:'checkout=cart',headers:{authorization:''}});
 for(const [small,large,rate] of [[4,5,0],[4,6,5000],[40,9,5000],[40,10,6000],[100,100,6000],[101,1,0]]){
  const items=[{id:cat[0].id,size:'5mg',qty:small},{id:cat[0].id,size:'10mg',qty:large}];
  const {res}=await get(items);
  if(!rate){assert.equal(res.code,400);continue;}
  assert.equal(res.code,200);assert.equal(res.body.pricing.bulk_unit_count,small+large);
  assert.deepEqual(res.body.pricing.lines.map(line=>line.discount_bps),[rate,rate]);
  const gross=small*1000+large*2000;
  assert.equal(res.body.discount_cents,gross*rate/10000);assert.equal(res.body.shipping_cents,5495);
  assert.equal(res.body.total_cents,gross-res.body.discount_cents+5495);
 }
});

test('bulk member earns the promised non-price benefits without a complimentary solution',async()=>{
 const cat=[{...catalog[0],variants:[{size:'5mg',price:20}]}];
 const black={plan:'elite',invoice_id:id};
 for(const qty of [10,50]){
  const record=await checkout.normalize({},user,{...body,bulk_order:true,items:[{id:cat[0].id,size:'5mg',qty}],
   delivery:{shipping:'standard',extras:['priority','protection']}},cat);
  const q=checkout.price(record,method,black,{points:0,credit_cents:0});
  assert.equal(q.pricing.quantity_discount_cents,qty===10?10000:60000);
  assert.equal(q.pricing.membership_discount_cents,0);assert.equal(q.pricing.coupon_discount_cents,0);
  assert.equal(q.pricing.bundled_items,undefined);assert.equal(q.pricing.campaign_bac,undefined);
  assert.equal(q.pricing.delivery.extras.find(extra=>extra.id==='priority').amount_cents,0);
  assert.equal(q.shipping_cents,500);assert.equal(q.membership_invoice_id,black.invoice_id);
  assert.equal(q.earned_points,(q.subtotal_cents-q.discount_cents)/10);
 }
});

test('modified totals, quantities, delivery, prices and old version quotes fail before placement',async()=>{
 const {res:q,db}=await call({...body,action:'quote'});
 const changes=[{body:{items:[{...body.items[0],qty:2}]}},{body:{points:100}},{body:{delivery:{shipping:'express',extras:[]}}},{body:{quote:'0'.repeat(64)}},{cat:[{...catalog[0],variants:[{size:'5mg',price:101}]}]}];
 for(const change of changes){const {res}=await call({...body,action:'place',quote:q.body.quote,...change.body},{db,cat:change.cat||catalog});assert.equal(res.code,409);}
 for(const version of ['checkout-2026-11-v1','checkout-2026-11-v2','checkout-2026-11-v3','checkout-2026-11-v4','checkout-2026-11-v5','checkout-2026-11-v6']){
  const {res}=await call({...body,action:'place',quote:q.body.quote,checkout_version:version},{db});assert.equal(res.code,400);
 }
 assert.equal(db.calls.length,0);
});
test('completed request replay returns its existing order without a second debit',async()=>{
 const normalized=await checkout.normalize({},user,body,catalog);
 const db=dbMock({existing:{id,status:'accepted',request_digest:normalized.digest,checkout_version:config.version}});
 const {res}=await call({...body,action:'place',quote:'old'},{db});assert.equal(res.code,200);assert.equal(res.body.replayed,true);assert.equal(db.calls.length,0);
 const {res:conflict}=await call({...body,action:'place',points:100},{db});assert.equal(conflict.code,409);
});
test('an exact retry of a legacy bulk coupon invoice returns the original order once',async()=>{
 const basket={...body,bulk_order:true,coupon:'BLACKFRIDAY10',items:[{...body.items[0],qty:10}]};
 // Saved by the previous production normalizer for this fixture, before new bulk codes were rejected.
 const priorDigest='d82abc044f159eff0a918b6b6081ac4945a15e3dd1aced4903d484b615d245fa';
 const existing={id,status:'accepted',checkout_version:config.version,request_digest:priorDigest};
 const db=dbMock({existing}),place={...basket,action:'place',quote:'prior-confirmed-quote'};
 const {res:replay}=await call(place,{db});
 assert.equal(replay.code,200);assert.deepEqual(replay.body,{id,status:'accepted',replayed:true});
 const {res:changed}=await call({...place,items:[{...body.items[0],qty:11}]},{db});
 assert.equal(changed.code,409);assert.equal(db.calls.length,0);
 const fresh=await call(place);
 assert.equal(fresh.res.code,400);assert.match(fresh.res.body.error,/bulk|coupon.*not available/i);assert.equal(fresh.db.calls.length,0);
});

test('authentication, origin, malformed cart and credit issuance fail closed',async()=>{
 for(const headers of [{authorization:''},{origin:'https://untrusted.example'}]){const {res,db}=await call({...body,action:'quote'},{headers});assert.ok([401,403].includes(res.code));assert.equal(db.calls.length,0);}
 for(const items of [[{...body.items[0],qty:0}],[{...body.items[0],qty:101}],[{...body.items[0],qty:1.5}],[body.items[0],body.items[0]],[{...body.items[0],size:'unknown'}]]){
  const {res,db}=await call({...body,items,action:'quote'});assert.equal(res.code,400);assert.equal(db.calls.length,0);
 }
 const {res,db}=await call({action:'issue_credit',id,customer_id:uid,amount_cents:100},{params:'checkout=admin'});assert.equal(res.code,401);assert.equal(db.calls.length,0);
});
test('public preview needs no card processor and public/account terms expose current PURE plans',async()=>{
 const db=dbMock({paymentMethods:[]});const {res}=await call({...body,country:'CA',delivery:{shipping:'standard',extras:['protection']}},{db,params:'checkout=cart',headers:{authorization:''}});
 assert.equal(res.code,200);assert.equal(res.body.total_cents,10500);assert.equal(db.calls.length,0);
 for(const params of ['checkout=public','']){const r=response();await checkout.handle({method:'GET',headers:{authorization:'Bearer fixture-auth-token-long-enough'}},r,new URLSearchParams(params),{env,db,catalog});
  assert.equal(r.code,200);assert.equal(r.body.terms.memberships,undefined);assert.equal(r.body.terms.membership_days,undefined);assert.equal(r.body.terms.renewal,undefined);
  assert.equal(r.body.terms.conversion.plans.vip.name,'PURE WHITE');assert.equal(r.body.terms.conversion.plans.elite.name,'PURE BLACK');assert.equal(r.body.terms.conversion.automatic_renewal,false);assert.equal(r.body.config.points_per_dollar,0);
 }
});

test('partner links below the net minimum retain attribution and reject an explicit retired coupon',async()=>{
 const partners=require('../lib/partner-program');
 const partner={customer_id:'c0000000-0000-4000-8000-000000000004',code:'AP-ABCDEFGH2345',status:'active'};
 const cookie='ap_ref='+partners.cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 // One $45 vial: after the partner's 20% it is under the $40 minimum, so the
 // discount is refused while the link still gets the credit for the visit.
 const small={cat:[{...catalog[0],variants:[{size:'5mg',price:45}]}]};
 const db=dbMock({partner}),attributed=await call({...body,action:'quote'},{db,headers:{cookie},...small});
 assert.equal(attributed.res.code,200);
 assert.deepEqual(attributed.res.body.pricing.referral,{partner_id:partner.customer_id,code:partner.code,first_order:true});
 assert.equal(attributed.res.body.discount_cents,0);assert.equal(attributed.res.body.total_cents,5295);
 const retired=await call({...body,action:'quote',coupon:'BLACKFRIDAY10'},{db,headers:{cookie},...small});
 assert.equal(retired.res.code,400);assert.equal(db.calls.length,0);
 const {res}=await call({...body,action:'quote'},{db:dbMock({partner}),headers:{cookie:cookie+'forged'},...small});
 assert.equal(res.code,200);assert.equal(res.body.pricing.referral,undefined);assert.equal(res.body.discount_cents,0);
 assert.equal(require('../config/conversion.json').partner.first_order_bps,4000);assert.equal(require('../config/conversion.json').partner.repeat_order_bps,1000);
 assert.equal(require('../config/conversion.json').partner.customer_discount_bps,2000);
});

test('signed first touch qualifies only a verified new buyer and reaches the stored invoice',async()=>{
 const partner={customer_id:'c0000000-0000-4000-8000-000000000004',code:'LAB20',status:'active'};
 const cookie='ap_ref='+require('../lib/partner-program').cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 const cat=[{...catalog[0],variants:[{size:'5mg',price:125}]}];
 const db=dbMock({partner}), data={...body,country:'US'};
 const {res:guest}=await call(data,{cat,db,params:'checkout=cart',headers:{authorization:'',cookie}});
 assert.equal(guest.body.partner_offer_pending,true);assert.equal(guest.body.discount_cents,0);assert.equal(guest.body.pricing.referral,undefined);
 const {res:cart}=await call(data,{cat,db,params:'checkout=cart',headers:{cookie}});
 const {res:q}=await call({...data,action:'quote'},{cat,db,headers:{cookie}});
 assert.equal(cart.body.discount_cents,2500);assert.equal(q.body.automatic_partner_offer,true);
 assert.equal(q.body.pricing.affiliate_code,partner.code);assert.deepEqual(cart.body.pricing,q.body.pricing);
 const {res:placed}=await call({...data,action:'place',quote:q.body.quote},{cat,db,headers:{cookie}});
 assert.equal(placed.code,201);assert.equal(db.calls[0].args.p_data.request.checkout.affiliate_code,partner.code);
 assert.equal(db.calls[0].args.p_data.total_cents,q.body.total_cents);
 const explicit=await call({...data,coupon:'BLACKFRIDAY10',action:'quote'},{cat,db,headers:{cookie}});
 assert.equal(explicit.res.code,400);assert.match(explicit.res.body.error,/coupon.*not available/i);
 const otherPartner={...partner,customer_id:'c0000000-0000-4000-8000-000000000005',code:'OTHER20'};
 const conflictDb=dbMock({partner});
 const table=conflictDb.from.bind(conflictDb);
 conflictDb.from=name=>{
  const query=table(name);const filter=query.eq.bind(query);
  query.eq=(column,value)=>{
   if(name==='commerce_partner_codes'&&value===otherPartner.code)query.then=resolve=>resolve({data:{partner_id:otherPartner.customer_id}});
   if(name==='commerce_partners'&&value===otherPartner.customer_id)query.then=resolve=>resolve({data:otherPartner});
   return filter(column,value);
  };
  return query;
 };
 const conflict=await call({...data,coupon:otherPartner.code,action:'quote'},{cat,db:conflictDb,headers:{cookie}});
 assert.equal(conflict.res.code,400);
 const repeat=await call({...data,action:'quote'},{cat,db:dbMock({partner,existingReferral:{partner_id:partner.customer_id}}),headers:{cookie}});
 assert.equal(repeat.res.body.discount_cents,0);assert.equal(repeat.res.body.pricing.referral.first_order,false);
 const self=await call({...data,action:'quote'},{cat,db:dbMock({partner:{...partner,customer_id:uid}}),headers:{cookie}});
 assert.equal(self.res.body.discount_cents,0);assert.equal(self.res.body.pricing.referral,undefined);
});

test('automatic partner discounts keep the USD affiliate minimum and the separate CAD shipping threshold',async()=>{
 const partner={customer_id:'c0000000-0000-4000-8000-000000000004',code:'LAB20',status:'active'};
 const cookie='ap_ref='+require('../lib/partner-program').cookieToken(partner.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 const crypto={...method,native_provider:'polygon_usdc',rampex_provider:undefined};
 const db=dbMock({partner,paymentMethods:[crypto]});
 // The offer is judged on what is left after it: a $50 vial lands under the $40
 // minimum and keeps only the volume price, a $125 one clears it comfortably.
 for(const [price,discount] of [[50,250],[125,3000]]){
  const cat=[{...catalog[0],variants:[{size:'5mg',price}]}];
  const q=await call({...body,action:'quote'},{cat,db,headers:{cookie}});
  assert.equal(q.res.code,200);assert.equal(q.res.body.discount_cents,discount);
  assert.equal(Boolean(q.res.body.automatic_partner_offer),price===125);
 }
 const interac={...method,kind:'interac',currency:'CAD',provider_key:'interac',native_provider:null,label:'Business e-Transfer'};
 const transferDb=dbMock({partner,paymentMethods:[interac]});
 const cat=[{...catalog[0],variants:[{size:'5mg',price:125}]}];
 const fx={...shippingFixture.fx,fx_ppm:1400000,token:'fixture-fx'};
 const deps={interacFx:{resolve:async()=>fx}};
 const input={...body,address:{...body.address,country:'CA'}};
 const {res:q}=await call({...input,action:'quote'},{cat,db:transferDb,headers:{cookie},deps});
 assert.equal(q.code,200);assert.equal(q.body.discount_cents,3500);assert.equal(q.body.pricing.usd_basis.merchandise_cents,10000);
 const {res:place}=await call({...input,action:'place',quote:q.body.quote},{cat,db:transferDb,headers:{cookie},deps});
 assert.equal(place.code,201);const stored=transferDb.calls[0].args.p_data;
 const existing={id:stored.id,status:'accepted',checkout_version:stored.checkout_version,request_data:stored.request,request_digest:stored.digest,total_cents:stored.total_cents,currency:'CAD'};
 const replayDb=dbMock({existing,paymentMethods:[interac]});
 const {res:replay}=await call({...input,action:'place',quote:q.body.quote},{cat,db:replayDb,deps});
 assert.equal(replay.body.replayed,true);assert.equal(replay.body.total_cents,stored.total_cents);assert.equal(replayDb.calls.length,0);
});

test('verified signup after guest purchase retains the original partner and cannot reset the first-order offer',async()=>{
 const original={customer_id:'c0000000-0000-4000-8000-000000000004',code:'ORIGINAL',status:'active'};
 const newer={customer_id:'c0000000-0000-4000-8000-000000000005',code:'NEWCODE',status:'active'};
 const cookie='ap_ref='+require('../lib/partner-program').cookieToken(newer.code,env.CHECKOUT_RATE_LIMIT_SECRET);
 const db=dbMock({partner:newer,emailContext:{has_paid_history:true,partner:original}});
 const {res}=await call({...body,action:'quote'},{db,headers:{cookie}});
 assert.equal(res.code,200);
 assert.deepEqual(res.body.pricing.referral,{partner_id:original.customer_id,code:original.code,first_order:false});
 assert.equal(res.body.discount_cents,0);assert.equal(res.body.automatic_partner_offer,undefined);
 const explicit=await call({...body,action:'quote',coupon:newer.code},{db,headers:{cookie}});
 assert.equal(explicit.res.code,400);
 for(const context of [{has_paid_history:true,partner:null},null]){
  const history=await call({...body,action:'quote'},{db:dbMock({partner:newer,emailContext:context}),headers:{cookie}});
  if(context){assert.equal(history.res.code,200);assert.equal(history.res.body.pricing.referral,undefined);}
  else assert.equal(history.res.code,503);
 }
});

function creditSetup(country='US',credit_cents=3000){
 const environment={...env,...require('./helpers/fake-stripe.cjs').stripeEnv,STRIPE_CURRENCIES:'USD,CAD'};
 const card={...method,native_provider:'pure_gateway',currency:'CAD',countries:['CA','US']};
 const balance={credit_cents,points:0};
 const db=dbMock({paymentMethods:[card],environment,balance});
 const opts={db,deps:{env:environment},params:'checkout=customer&balance=usd',headers:{'x-vercel-ip-country':country}};
 const preview={action:'credit-estimate',method_id:mid,items:body.items,country,checkout_version:config.version,coupon:''};
 const input={...body,email:user.email,address:{...body.address,country},guest:false,points:0,billing_same:true,action:'quote'};
 return {opts,balance,preview,input};
}

test('gift credit uses verified USD balances in US checkout, including partial, minimum card and full payment',async()=>{
 const canada=creditSetup('CA');
 const {res:refused}=await call(canada.preview,canada.opts);
 assert.equal(refused.code,409);assert.match(refused.body.error,/United States/);
 for(const country of ['US'])for(const available of [3000,9999,15000]){
  const {opts,preview,input}=creditSetup(country,available);
  const {res:estimate}=await call(preview,opts);
  assert.equal(estimate.code,200,estimate.body.error);
  const total=estimate.body.subtotal_cents+estimate.body.shipping_cents-estimate.body.discount_cents;
  const credit=estimate.body.credit_redeemed_cents;
  assert.equal(estimate.body.account_email,user.email);
  assert.equal(estimate.body.currency,'USD');
  assert.equal(estimate.body.publishableKey,null);
  assert.equal(credit,available===9999?9950:Math.min(total,available));
  assert.equal(estimate.body.total_cents,total-credit);
  const choice={...input,delivery:estimate.body.delivery,credit_cents:credit};
  const {res:quote}=await call(choice,opts);
  assert.equal(quote.code,200,quote.body.error);
  for(const key of ['subtotal_cents','shipping_cents','tax_cents','total_cents','credit_redeemed_cents','currency'])
   assert.equal(quote.body[key],estimate.body[key],key);
  assert.equal(quote.body.config.currency,'USD');
  const {res:placed}=await call({...choice,action:'place',quote:quote.body.quote},opts);
  assert.equal(placed.code,201,placed.body.error);
  const save=opts.db.calls.find(c=>c.name==='commerce_place_checkout').args.p_data;
  assert.equal(save.currency,'USD');
  assert.equal(save.request.checkout.currency_country,country);
  assert.equal(save.request.checkout.guest,undefined);
  assert.equal(save.credit_redeemed_cents,credit);
  assert.equal(save.total_cents,total-credit);
 }
});

test('gift credit checks account, regular goods, payment route, opt-in and available credit again on place',async()=>{
 const {opts,preview,input,balance}=creditSetup();
 const {res:estimate}=await call(preview,opts);
 const choice={...input,delivery:estimate.body.delivery,credit_cents:estimate.body.credit_redeemed_cents};
 const {res:quote}=await call(choice,opts);
 assert.equal(quote.code,200,quote.body.error);
 for(const [body,override] of [
  [preview,{headers:{authorization:undefined}}],[preview,{headers:{'x-vercel-ip-country':'GB'}}],
  [preview,{db:dbMock()}],[{...preview,guest:true}],[{...preview,bulk_order:true}],
  [{...choice,email:'someone-else@example.test'}],
  [{...choice,credit_cents:0}],[{...choice,credit_cents:1}],[{...choice,credit_cents:4000}],
  [{...choice,membership_addon:{plan:'elite',period:'monthly'}}],[{...choice,points:100}],
  [{...choice,guest:true},{params:'checkout=guest&storefront=1',headers:{authorization:undefined}}]
 ]){
  const {res}=await call(body,{...opts,...override});
  assert.ok([400,401,403,409].includes(res.code),String(res.code)+' '+res.body.error);
 }
 const {res:ordinary}=await call(choice,{...opts,params:'checkout=customer'});
 assert.equal(ordinary.code,200);assert.equal(ordinary.body.credit_redeemed_cents,3000);
 const {res:fromCanada}=await call(preview,{...opts,headers:{'x-vercel-ip-country':'CA'}});
 assert.equal(fromCanada.code,200);assert.equal(fromCanada.body.currency,'USD');
 balance.credit_cents=0;
 const {res:stale}=await call({...choice,action:'place',quote:quote.body.quote},opts);
 assert.equal(stale.code,409);
 assert.equal((await call(preview,opts)).res.code,409);
 assert.ok(!opts.db.calls.some(c=>c.name==='commerce_place_checkout'));
});
