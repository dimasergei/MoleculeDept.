'use strict';
require('./helpers/earlier-payment-routes.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const checkout=require('../lib/direct-checkout'),policy=require('../lib/pure-payment-policy'),gateway=require('../lib/gateway-config');
const config=require('../config/checkout.json');
const id='a0000000-0000-4000-8000-000000000001',uid='a0000000-0000-4000-8000-000000000002',mid='a0000000-0000-4000-8000-000000000003';
const user={id:uid,email:'Customer@example.test',email_confirmed_at:'2026-11-01'};
const interac={id:mid,kind:'interac',provider_key:'interac',native_provider:null,currency:'CAD',label:'Interac business receiving',version:3,active:true,sale_scope:'goods',display_order:30,
 payee:'Private fixture recipient',instructions:'Private fixture instructions: receiving@example.test',acceptance_reference:'Private fixture confirmation'};
const env={SITE_URL:'https://www.moleculedept.com',CHECKOUT_RATE_LIMIT_SECRET:'isolated-interac-fixture-secret',
 RAMPEX_ENABLED:'true',RAMPEX_MODE:'live',RAMPEX_API_KEY:'isolated-rampex-key',RAMPEX_WEBHOOK_SECRET:'isolated-rampex-webhook-secret',
 POLYGON_USDC_ENABLED:'true',POLYGON_USDC_RECIPIENT:'0x1111111111111111111111111111111111111111',POLYGON_USDC_RPC_URL:'https://polygon-rpc.test',POLYGON_USDC_SECONDARY_RPC_URL:'https://polygon-second.test'};
const catalog=[{id:'fixture-product',name:'Fixture product',variants:[{size:'5mg',price:100}]}];
const fx={fx_ppm:1375000,source:'Bank of Canada',series:'FXUSDCAD',rate_date:'2026-11-17',quoted_at:'2026-11-18T07:00:00.000Z',expires_at:'2026-11-18T07:30:00.000Z',token:'fixture-signed-rate-token'};
const body={id,kind:'goods',method_id:mid,consent:true,research_use:true,checkout_version:config.version,name:'Fixture Researcher',organization:'Fixture Lab',
 items:[{id:'fixture-product',size:'5mg',qty:1}],address:{line1:'123 Fixture Street',city:'Fixture City',region:'ON',postal_code:'N2L 1A1',country:'CA'},
 delivery:{shipping:'standard',extras:['protection']},coupon:'',points:0,credit_cents:0};
function database({methods=[interac],balance={points:1000,credit_cents:5000},invoices=[],onMethodsRead=null}={}){
 const state={methods:structuredClone(methods),balance:structuredClone(balance),invoices:structuredClone(invoices),delivery:structuredClone(require('../config/delivery-options.json')),methodReads:0};
 const calls=[],reads=[];
 return {state,calls,reads,auth:{getUser:async()=>({data:{user}})},from(table){
  reads.push(table);const filters={};let one=false;
  const q={select(){return q;},eq(key,value){filters[key]=value;return q;},in(){return q;},is(){return q;},lte(){return q;},gt(){return q;},order(){return q;},limit(){return q;},maybeSingle(){one=true;return q;},then(resolve,reject){
   let value;
   if(table==='commerce_payment_methods'){state.methodReads++;if(onMethodsRead)onMethodsRead(state);value=state.methods;}
   else if(table==='commerce_gateway_accounts')value=state.methods.filter(m=>m.native_provider).map(m=>({method_id:m.id,provider:m.native_provider,mode:'live',account_tag:gateway.configuration(m.native_provider,env).account_tag,countries:m.countries||['US','CA'],rampex_provider:m.rampex_provider}));
   else if(table==='commerce_delivery_options')value=state.delivery;
   else if(table==='commerce_balance_accounts')value=state.balance;
   else if(table==='commerce_balance_events')value=[];
   else if(table==='commerce_memberships')value=[];
   else if(table==='commerce_referrals')value=null;
   else if(table==='commerce_invoices'){const matching=state.invoices.filter(r=>Object.entries(filters).every(([k,v])=>r[k]===v));value=one?matching[0]||null:matching;}
   else throw Error('Unexpected table: '+table);
   return Promise.resolve({data:structuredClone(value)}).then(resolve,reject);
  }};return q;
 },rpc:async(name,args)=>{
  calls.push({name,args:structuredClone(args)});
  assert.equal(name,'commerce_place_interac_checkout','Interac must use its atomic CAD placement, never native checkout or an invoice request');
  const r=args.p_data,existing=state.invoices.find(row=>row.id===r.id);
  if(existing){if(existing.customer_id!==r.customer_id||existing.request_digest!==r.digest)return{error:{code:'23505'}};return{data:{id:r.id,status:existing.status,created:false}};}
  state.invoices.push({id:r.id,customer_id:r.customer_id,status:'accepted',request_digest:r.digest,request_data:structuredClone(r.request),checkout_version:r.checkout_version,currency:'CAD',total_cents:r.total_cents});
  return{data:{id:r.id,status:'accepted',currency:'CAD',total_cents:r.total_cents,manual_transfer:true,created:true}};
 }};
}
async function call(input,{db=database(),cat=catalog,params='',headers={},method=input?'POST':'GET',exchange=fx}={}){
 let networkCalls=0;const fxCalls=[];
 const res={code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(value){this.body=value;return this;}};
 await checkout.handle({method,headers:{origin:env.SITE_URL,'x-vercel-ip-country':'US','content-type':'application/json',authorization:'Bearer isolated-fixture-token-long-enough',...headers},body:input},res,new URLSearchParams(params),
  {db,env,catalog:cat,rateLimit:async()=>{},interacFx:{resolve:async options=>{fxCalls.push(options);if(options.strict&&options.token!==fx.token)throw Object.assign(Error('CAD quote expired or invalid.'),{status:409});return structuredClone(exchange);}},fetchImpl:async()=>{networkCalls++;throw Error('No payment, fulfillment or message network call is allowed in this fixture.');}});
 assert.equal(networkCalls,0);return{res,db,fxCalls};
}

test('Interac is an active manual CAD route for Canada without a gateway account or public receiving details',async()=>{
 const db=database();
 const available=await checkout.methods(db,env,'CA');
 assert.equal(available.length,1);assert.deepEqual(available[0].countries,['CA']);
 assert.equal(db.reads.includes('commerce_gateway_accounts'),false);
 for(const country of ['US','GB'])assert.deepEqual(await checkout.methods(db,env,country),[]);
 const {res}=await call(null,{db,params:'checkout=public',headers:{authorization:''}});
 assert.equal(res.code,200);assert.equal(res.body.methods.length,1);
 assert.deepEqual(res.body.methods[0],{id:mid,label:'Interac e-Transfer',kind:'interac',currency:'CAD',native_provider:null,provider_key:'interac',sale_scope:'goods',payment_kind:'interac',countries:['CA'],display_order:3,manual_transfer:true,payment_currency:'CAD',mode:'direct_transfer'});
 assert.deepEqual(res.body.payment_options.map(x=>[x.key,x.status]),[['card','setup_pending'],['interac','available']]);
 assert.doesNotMatch(JSON.stringify(res.body),/Private fixture|acceptance_reference|payee|receiving@example/);
 assert.equal(res.body.capabilities.card,false);assert.equal(db.calls.length,0);
 const description=require('../lib/gateway-public').describe(available);
 const choice=description.payment_options.find(x=>x.key==='interac');
 assert.equal(choice.mode,'direct_transfer');assert.equal(choice.request_only,undefined);assert.equal(choice.manual_transfer,true);assert.equal(choice.payment_currency,'CAD');assert.deepEqual(choice.currencies,['CAD']);
 assert.equal(description.card_to_crypto_connected,false);
});

test('inactive, wrong currency, wrong provider, native hybrids and membership-only Interac cannot enter new checkout',async()=>{
 for(const change of [{active:false},{currency:'USD'},{provider_key:'bank_transfer'},{kind:'bank_transfer'},
  {native_provider:'rampex',rampex_provider:'hosted'},{currency:'USD',native_provider:'rampex',rampex_provider:'hosted'},
  {native_provider:'polygon_usdc'},{currency:'USD',native_provider:'polygon_usdc'},{sale_scope:'membership'}]){
  const db=database({methods:[{...interac,...change}]});
  assert.deepEqual(await checkout.methods(db,env,'CA'),[],JSON.stringify(change));
  const {res}=await call({...body,action:'quote'},{db});assert.equal(res.code,409);assert.equal(db.calls.length,0);
 }
 assert.equal(policy.kind({...interac,currency:'USD',native_provider:'polygon_usdc'}),null);
});

test('Interac quote has exact CAD products and separately rounded delivery components at a signed rate',async()=>{
 const {res,db}=await call({...body,action:'quote'});
 assert.equal(res.code,200);assert.equal(res.body.currency,'CAD');assert.equal(res.body.payment_currency,'CAD');assert.equal(res.body.request_only,undefined);assert.equal(res.body.manual_transfer,true);
 assert.equal(res.body.subtotal_cents,13750);assert.equal(res.body.discount_cents,0);assert.equal(res.body.shipping_cents,4119);assert.equal(res.body.tax_cents,0);assert.equal(res.body.total_cents,17869);
 assert.equal(res.body.pricing.lines[0].unit_price_cents,13750);assert.equal(res.body.pricing.lines[0].unit_price_usd_cents,10000);
 assert.equal(res.body.pricing.delivery.currency,'CAD');assert.equal(res.body.pricing.delivery.shipping_cents,3431);assert.equal(res.body.pricing.delivery.extras[0].amount_cents,688);
 assert.equal(res.body.pricing.fx_ppm,1375000);assert.equal(res.body.pricing.fx.token,undefined);assert.equal(res.body.fx_quote,fx.token);
 assert.deepEqual(res.body.pricing.usd_basis,{currency:'USD',subtotal_cents:10000,coupon_discount_cents:0,membership_discount_cents:0,merchandise_cents:10000});
 assert.equal(res.body.pricing.coupon_code,'');assert.equal(res.body.pricing.crypto_discount_cents,0);assert.equal(res.body.pricing.payment_discount,undefined);
 assert.equal(res.body.points_redeemed,0);assert.equal(res.body.credit_redeemed_cents,0);assert.equal(res.body.earned_points,0);
 assert.match(res.body.quote,/^[a-f0-9]{64}$/);assert.equal(db.calls.length,0);
 for(const coupon of ['BLACKFRIDAY15',' blackFriday10 ']){
  const {res:retired}=await call({...body,action:'quote',coupon},{db});
  assert.equal(retired.code,400);assert.match(retired.body.error,/coupon code is not available/);
 }
 assert.deepEqual(db.state.balance,{points:1000,credit_cents:5000});
});

test('USD points or credit, non-Canadian destinations and disabled delivery are rejected before any request or debit',async()=>{
 for(const change of [{points:100},{credit_cents:1},{points:100,credit_cents:100},{address:{...body.address,country:'US'}},{address:{...body.address,country:'GB'}}]){
  const {res,db}=await call({...body,action:'quote',...change});assert.equal(res.code,409);assert.equal(db.calls.length,0);assert.deepEqual(db.state.balance,{points:1000,credit_cents:5000});
 }
 const db=database();db.state.delivery.find(x=>x.id==='protection').enabled=false;
 const {res}=await call({...body,action:'quote'},{db});assert.equal(res.code,400);assert.equal(db.calls.length,0);
});

test('placement atomically accepts an unpaid CAD bulk order at the exclusive bulk price',async t=>{
 let notifications=0;t.mock.method(require('../lib/invoice-notifications'),'dispatch',async()=>{notifications++;throw Error('This isolated checkout fixture must not dispatch messages.');});
 const db=database(),input={...body,bulk_order:true,coupon:'',items:[{...body.items[0],qty:10,price:.01,unit_price_usd_cents:1}],
  customer_id:'forged',customer_email:'forged@example.test',currency:'CAD',total_cents:1,checkout_version:config.version,
  preferred_payment:{method_id:'forged',provider_key:'rampex',currency:'USD'},request:{checkout:{coupon:'FAKE',payment_kind:'crypto'}},payment_kind:'crypto',pricing:{discount_cents:999999},status:'paid'};
 const {res:combined}=await call({...input,action:'quote',coupon:'PARTNER20'},{db});
 assert.equal(combined.code,400);assert.match(combined.body.error,/Bulk pricing cannot be combined/);assert.equal(db.calls.length,0);
 const {res:q}=await call({...input,action:'quote'},{db});assert.equal(q.code,200);
 const {res,fxCalls}=await call({...input,action:'place',quote:q.body.quote,fx_quote:q.body.fx_quote},{db});assert.equal(res.code,201);assert.equal(res.body.status,'accepted');assert.equal(res.body.request_only,undefined);assert.equal(res.body.manual_transfer,true);assert.equal(res.body.currency,'CAD');assert.equal(res.body.total_cents,q.body.total_cents);assert.equal(fxCalls[0].strict,true);
 assert.equal(db.calls.length,1);const saved=db.calls[0].args.p_data;
 assert.equal(saved.customer_id,uid);assert.equal(saved.customer_email,'customer@example.test');assert.equal(saved.consent,true);
 for(const field of ['payment_snapshot','paid_at','status','request_only'])assert.equal(saved[field],undefined,field);
 assert.equal(saved.checkout_version,checkout.INTERAC_VERSION);assert.equal(saved.currency,'CAD');assert.equal(saved.total_cents,69438);assert.equal(saved.pricing.currency,'CAD');
 assert.equal(saved.request.items[0].unit_price_usd_cents,10000);assert.equal(saved.request.items[0].qty,10);assert.equal(saved.request.bulk_order,true);
 assert.deepEqual(saved.request.preferred_payment,{method_id:mid,provider_key:'interac',label:interac.label,currency:'CAD'});
 assert.equal(saved.request.checkout.payment_kind,'interac');assert.equal(saved.request.checkout.request_only,undefined);assert.equal(saved.request.checkout.payment_method_version,3);
 assert.equal(saved.request.checkout.coupon,'');assert.equal(saved.request.checkout.points,0);assert.equal(saved.request.checkout.credit_cents,0);assert.deepEqual(saved.request.checkout.delivery,body.delivery);
 assert.equal(saved.request.checkout.usd_estimate,undefined);assert.deepEqual(saved.pricing.usd_basis,{currency:'USD',subtotal_cents:100000,coupon_discount_cents:0,membership_discount_cents:0,merchandise_cents:50000});
 assert.equal(saved.request.checkout.input_digest,(await checkout.normalize({},user,input,catalog)).digest);assert.match(saved.digest,/^[a-f0-9]{64}$/);
 assert.equal(db.state.invoices[0].checkout_version,checkout.INTERAC_VERSION);assert.deepEqual(db.state.balance,{points:1000,credit_cents:5000});assert.equal(notifications,1,'A failed mocked post-commit email attempt cannot fail or undo placement');
 db.state.methods[0].active=false;
 const {res:again,fxCalls:replayedFx}=await call({...input,action:'place',quote:q.body.quote,fx_quote:'expired-token'},{db});assert.equal(again.code,200);assert.equal(again.body.replayed,true);assert.equal(again.body.manual_transfer,true);assert.equal(again.body.total_cents,69438);assert.equal(db.calls.length,1);assert.equal(replayedFx.length,0);
 const {res:conflict}=await call({...input,action:'place',quote:q.body.quote,fx_quote:q.body.fx_quote,note:'Changed after submitting'},{db});assert.equal(conflict.code,409);assert.equal(db.calls.length,1);
});

test('changed cart, delivery, address, catalog, request reference or method version invalidates the quoted request',async()=>{
 for(const change of [{body:{items:[{...body.items[0],qty:2}]}},{body:{address:{...body.address,city:'Another City'}}},
  {body:{delivery:{shipping:'express',extras:[]}}},{body:{id:'a0000000-0000-4000-8000-000000000009'}},
  {body:{quote:'0'.repeat(64)}},{catalog:[{...catalog[0],variants:[{size:'5mg',price:101}]}]},{method:{version:4}},{method:{active:false}}]){
  const db=database(),{res:q}=await call({...body,action:'quote'},{db});
  if(change.method)Object.assign(db.state.methods[0],change.method);
  const {res}=await call({...body,action:'place',quote:q.body.quote,fx_quote:q.body.fx_quote,...change.body},{db,cat:change.catalog||catalog});
  assert.equal(res.code,409,JSON.stringify(change));assert.equal(db.calls.length,0);
 }
 const db=database(),retail={...body,items:[{...body.items[0],qty:10}],coupon:''};
 const {res:q}=await call({...retail,action:'quote'},{db});assert.equal(q.code,200);
 const {res}=await call({...retail,action:'place',bulk_order:true,quote:q.body.quote,fx_quote:q.body.fx_quote},{db});
 assert.equal(res.code,409);assert.equal(db.calls.length,0);
});

test('receiving method is revalidated just before request creation',async()=>{
 for(const change of [{active:false},{version:4},{label:'Changed receiving route'},{currency:'USD'},{native_provider:'rampex'}]){
  const db=database({onMethodsRead:state=>{if(state.methodReads===3)Object.assign(state.methods[0],change);}});
  const {res:q}=await call({...body,action:'quote'},{db});assert.equal(q.code,200);
  const {res}=await call({...body,action:'place',quote:q.body.quote,fx_quote:q.body.fx_quote},{db});assert.equal(res.code,409);assert.equal(db.calls.length,0);
 }
});

test('foreign or conflicting invoice references cannot replay another request',async()=>{
 const db=database({invoices:[{id,customer_id:'a0000000-0000-4000-8000-000000000099',status:'requested',request_digest:'unrelated',checkout_version:null}]});
 const {res:q}=await call({...body,action:'quote'},{db});
 const {res}=await call({...body,action:'place',quote:q.body.quote,fx_quote:q.body.fx_quote},{db});assert.equal(res.code,409);assert.equal(db.state.invoices.length,1);assert.deepEqual(db.state.balance,{points:1000,credit_cents:5000});
 for(const change of [{consent:false},{research_use:false},{checkout_version:'outdated'},{method_id:'forged'}]){
  const {res:invalid,db:untouched}=await call({...body,action:'quote',...change});assert.equal(invalid.code,400);assert.equal(untouched.calls.length,0);
 }
});

test('CAD cart preview reuses or refreshes signed FX, while placing needs the validated existing token',async()=>{
 const db=database(),{res:cart,fxCalls}=await call({...body,country:'CA',fx_quote:'expired-token'},{db,params:'checkout=cart'});
 assert.equal(cart.code,200);assert.equal(cart.body.currency,'CAD');assert.equal(cart.body.fx_quote,fx.token);assert.equal(fxCalls[0].strict,false);assert.equal(db.calls.length,0);
 const {res:q}=await call({...body,action:'quote',fx_quote:cart.body.fx_quote},{db});assert.equal(q.body.total_cents,cart.body.total_cents);assert.deepEqual(q.body.pricing,cart.body.pricing);
 for(const token of [undefined,'forged-token','expired-token']){const {res}=await call({...body,action:'place',quote:q.body.quote,fx_quote:token},{db});assert.equal(res.code,409);assert.equal(db.calls.length,0);}
 const {res:changed}=await call({...body,action:'place',quote:q.body.quote,fx_quote:fx.token},{db,exchange:{...fx,fx_ppm:1400000}});assert.equal(changed.code,409);assert.equal(db.calls.length,0);
 const {res:anonymous,fxCalls:anonymousFx}=await call({...body,country:'CA'},{db,params:'checkout=cart',headers:{authorization:''}});assert.equal(anonymous.body.currency,'USD');assert.equal(anonymousFx.length,1);assert.equal(anonymous.body.free_shipping_threshold_cad_cents,15000);assert.equal(anonymous.body.shipping_fx_quote,fx.token);
});
