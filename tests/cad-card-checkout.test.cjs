'use strict';
require('./helpers/earlier-payment-routes.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const checkout=require('../lib/direct-checkout'),config=require('../config/checkout.json');
const display=require('../display-pricing'),fx=require('../lib/storefront-fx');
const user={id:randomUUID(),email:'cad-checkout@example.test',email_confirmed_at:'2026-01-01'};
const env={SITE_URL:'https://www.moleculedept.com',CHECKOUT_RATE_LIMIT_SECRET:'catalog-api-fixture-secret-with-32-characters',PURE_GATEWAY_URL:'https://pay.example.test',PURE_GATEWAY_API_SECRET:'a'.repeat(40),PURE_GATEWAY_WEBHOOK_SECRET:'b'.repeat(40),PURE_GATEWAY_CURRENCIES:'USD,CAD',PURE_GATEWAY_ENABLED:'true',POLYGON_USDC_ENABLED:'true',POLYGON_USDC_RECIPIENT:'0x'+'1'.repeat(40),POLYGON_USDC_RPC_URL:'https://rpc-a.fixture.test',POLYGON_USDC_SECONDARY_RPC_URL:'https://rpc-b.fixture.test'};
const card={id:randomUUID(),active:true,kind:'hosted_link',native_provider:'pure_gateway',version:1,currency:'USD',sale_scope:'goods',label:'Card',countries:['US','CA','GB']};
const interac={id:randomUUID(),active:true,kind:'interac',provider_key:'interac',version:1,currency:'CAD',sale_scope:'both',label:'Interac',countries:['CA']};
const crypto={...card,id:randomUUID(),native_provider:'polygon_usdc',label:'Crypto'};
const networks=[crypto,...['base_usdc','ethereum_usdc'].map(native_provider=>({...crypto,id:randomUUID(),native_provider}))];
for(const network of networks.slice(1))for(const [key,value] of Object.entries(env)){
 if(key.startsWith('POLYGON_USDC_'))env[key.replace('POLYGON_USDC',network.native_provider.toUpperCase())]=value;
}
const catalog=[{id:'fixture',name:'Fixture',variants:[{size:'5mg',price:19.99}]}];
const body=()=>({id:randomUUID(),kind:'goods',method_id:card.id,checkout_version:config.version,consent:true,research_use:true,name:'Fixture Buyer',items:[{id:'fixture',size:'5mg',qty:3}],address:{line1:'123 Fixture Street',city:'Waterloo',region:'ON',postal_code:'N2L 1A1',country:'CA'},delivery:{shipping:'standard',extras:[]}});
function database({methods=[card,interac,...networks],balance={points:0,credit_cents:0}}={}){
 const calls=[],saved=new Map();
 return {calls,saved,auth:{getUser:async()=>({data:{user}})},from(table){
  let id;const q={select(){return q},eq(k,v){if(k==='id')id=v;return q},in(){return q},ilike(){return q},is(){return q},lte(){return q},gt(){return q},order(){return q},limit(){return q},maybeSingle(){return q},then(resolve,reject){
   const value=table==='commerce_payment_methods'?methods:table==='commerce_gateway_accounts'?methods.filter(m=>m.native_provider).map(m=>({method_id:m.id,provider:m.native_provider,mode:'live',account_tag:require('../lib/gateway-config').configuration(m.native_provider,env).account_tag,countries:m.countries})):table==='commerce_delivery_options'?require('../config/delivery-options.json'):table==='commerce_invoices'?saved.get(id)||null:table==='commerce_balance_accounts'?balance:table==='commerce_memberships'?[]:null;
   return Promise.resolve({data:value}).then(resolve,reject);
  }};return q;
 },async rpc(name,args){if(name==='commerce_referral_email_context')return {data:{has_paid_history:false,partner:null}};if(name.startsWith('commerce_place_')){calls.push({name,args});const p=args.p_data;saved.set(p.id,{...p,request_data:p.request,request_digest:p.digest,status:'accepted'});return {data:{id:p.id,status:'accepted',currency:p.currency,total_cents:p.total_cents,manual_transfer:p.manual_transfer===true}};}return{data:[]};}};
}
function response(){return{code:200,headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(value){this.body=value;return this}};}
async function call(b,{country,db=database(),params='',guest=false,headers={},now=Date.now(),catalogSource=catalog}={}){
 const req={method:b?'POST':'GET',headers:{origin:env.SITE_URL,'content-type':'application/json',...(guest?{}:{authorization:'Bearer fixture-authorization-token-valid'}),...(country?{'x-vercel-ip-country':country}:{}),...headers},body:b};
 const res=response();await checkout.handle(req,res,new URLSearchParams(params),{db,env,catalog:catalogSource,rateLimit:async()=>{},now});return{res,db};
}

test('non-US visitors get CAD card and Interac alongside configured native USD crypto networks',async()=>{
 for(const country of [undefined,'CA','GB','DE','ZZ','us,ca']){
  const {res}=await call(null,{country,params:'checkout=public'});assert.equal(res.code,200);
  assert.equal(res.body.config.currency,'CAD');assert.equal(res.body.methods.find(m=>m.id===card.id).currency,'CAD');
  assert.equal(res.body.methods.find(m=>m.id===interac.id).currency,'CAD');
  for(const network of networks){
   const method=res.body.methods.find(m=>m.id===network.id);
   assert.equal(method.currency,'USD');assert.equal(method.sale_scope,'goods');
   assert.equal(method.native_provider,network.native_provider);assert.ok(res.body.guest_methods.includes(network.id));
  }
 }
 const {res}=await call(null,{country:'US',params:'checkout=public'});assert.equal(res.body.config.currency,'USD');assert.equal(res.body.methods.find(m=>m.id===card.id).currency,'USD');assert.equal(res.body.methods.some(m=>m.id===crypto.id),true);
});

test('homepage units, Canadian card cart, quote and saved invoice use the exact published CAD schedule',async()=>{
 const b=body(),db=database(),now=Date.now();
 const {res:cart}=await call({...b,country:'CA'},{country:'CA',db,params:'checkout=cart',now});assert.equal(cart.code,200);
 assert.equal(cart.body.currency,'CAD');assert.equal(cart.body.pricing.lines[0].unit_price_cents,display.cadCents(1999));
 const locked={...b,fx_quote:cart.body.fx_quote};
 const {res:quote}=await call({...locked,action:'quote'},{country:'CA',db,now});assert.equal(quote.code,200);
 assert.equal(quote.body.total_cents,cart.body.total_cents);assert.deepEqual(quote.body.pricing.lines,cart.body.pricing.lines);assert.equal(quote.body.manual_transfer,false);assert.match(quote.body.fx_quote,/^cfx1\./);
 const {res:placed}=await call({...locked,action:'place',quote:quote.body.quote},{country:'CA',db,now});assert.equal(placed.code,201);assert.equal(placed.body.currency,'CAD');assert.equal(placed.body.total_cents,quote.body.total_cents);
 assert.equal(db.calls[0].args.p_data.request.checkout.currency_country,'CA');assert.equal(db.calls[0].args.p_data.currency,'CAD');
 const {res:replayed}=await call({...locked,action:'place',quote:quote.body.quote},{country:'US',db,now});assert.equal(replayed.code,200);assert.equal(db.calls.length,1);
});

test('every purchasable catalog strength matches the real CAD card unit schedule and the USD base',async t=>{
 const catalogSource=require('../lib/catalog.json'),db=database();
 let verified=0;
 for(const product of catalogSource)for(const variant of product.variants){
  const pair=[];
  for(const country of ['US','CA']){
   const items=[{id:product.id,size:variant.size,qty:1}];
   const {res}=await call({items,country,delivery:{shipping:'economy',extras:[]}},{country,db,catalogSource,params:'checkout=cart'});
   if(variant.stock_status && variant.stock_status!=='in_stock'){
    assert.equal(res.code,409);assert.match(res.body.error,/unavailable/);pair.push('unavailable');continue;
   }
   assert.equal(res.code,200,product.id+' '+variant.size+' '+JSON.stringify(res.body.error));
   const target=Math.round(variant.price*100),expected=country==='US'?target:display.cadCents(target);
   assert.equal(res.body.currency,country==='US'?'USD':'CAD');
   assert.equal(res.body.subtotal_cents,expected,product.id+' '+variant.size+' '+country);
   if(country==='CA'){
    assert.equal(res.body.pricing.fx_ppm,fx.FX_PPM);
    assert.match(res.body.fx_quote,/^cfx1\./);
   }
   pair.push('quoted');
  }
  assert.equal(pair[0],pair[1],product.id+' '+variant.size);
  if(pair[0]==='quoted')verified++;
 }
 assert.ok(verified>0);
 t.diagnostic(verified+' product/size pairs verified in two currencies');
});
test('bulk checkout applies the compound unit boundaries to mixed strengths in the settlement currency',async()=>{
 const catalogSource=require('../lib/catalog.json');
 const bpc=catalogSource.find(p=>p.id==='bpc-157');
 for(const country of ['US','CA'])for(const qty of [9,10,49,50]){
  const items=[{id:bpc.id,size:'5mg',qty:1},{id:bpc.id,size:'10mg',qty:qty-1}];
  const {res}=await call({items,country,bulk_order:true,delivery:{shipping:'standard',extras:[]}},
   {country,catalogSource,params:'checkout=cart'});
  if(qty===9){assert.equal(res.code,400);assert.match(res.body.error,/10 units of each compound/);continue;}
  assert.equal(res.code,200);
  assert.equal(res.body.currency,country==='CA'?'CAD':'USD');
  for(const line of res.body.pricing.lines){
   const v=bpc.variants.find(v=>v.size===line.size),usd=Math.round(v.bulk_price*100);
   const unit=country==='CA'?display.cadCents(usd):usd,rate=qty===50?6000:5000;
   const gross=unit*line.qty,discount=Math.round(gross*rate/10000);
   assert.equal(line.unit_price_cents,unit);assert.equal(line.discount_bps,rate);
   assert.equal(line.line_total_cents,gross-discount);
  }
 }
});

test('shipping address and browser request fields cannot turn a Canadian or unknown visitor into USD',async()=>{
 for(const country of [undefined,'CA','GB']){
  const b={...body(),action:'quote',currency:'USD',country:'US',locale:'en-US',address:{...body().address,country:'US'}};
  const {res}=await call(b,{country});assert.equal(res.code,200);assert.equal(res.body.currency,'CAD');
 }
 const {res}=await call({...body(),action:'quote',currency:'CAD'},{country:'US'});assert.equal(res.code,200);assert.equal(res.body.currency,'USD');
});

test('a USD quote cannot be placed after ingress changes to Canada; expired or forged CAD quotes do not write',async()=>{
 const b=body(),db=database(),now=Date.now();
 const {res:us}=await call({...b,action:'quote'},{country:'US',db,now});assert.equal(us.code,200);
 const {res:changed}=await call({...b,action:'place',quote:us.body.quote,shipping_fx_quote:us.body.shipping_fx_quote},{country:'CA',db,now});assert.equal(changed.code,409);assert.equal(db.calls.length,0);
 const {res:ca}=await call({...b,action:'quote'},{country:'CA',db,now});assert.equal(ca.code,200);
 for(const token of [undefined,'forged',ca.body.fx_quote.slice(0,-1)+'!']){
  const {res}=await call({...b,action:'place',quote:ca.body.quote,fx_quote:token},{country:'CA',db,now});assert.equal(res.code,409);assert.equal(db.calls.length,0);
 }
 const {res:expired}=await call({...b,action:'place',quote:ca.body.quote,fx_quote:ca.body.fx_quote},{country:'CA',db,now:now+fx.QUOTE_TTL_MS});assert.equal(expired.code,409);assert.equal(db.calls.length,0);
});

test('signed catalog rates remain catalog prices across days but each payment quote expires after thirty minutes',async()=>{
 const now=Date.parse('2026-12-20T18:00:00Z'),q=await fx.resolve({env,now});
 assert.equal(q.source,'PURE published catalog');assert.equal(q.fx_ppm,1423800);assert.equal(q.rate_date,display.reference.rateDate);
 assert.deepEqual(await fx.resolve({env,now:now+1,token:q.token,strict:true}),q);
 await assert.rejects(fx.resolve({env,now:now+fx.QUOTE_TTL_MS,token:q.token,strict:true}),/refreshed/);
});

test('US and Canadian signed-in and guest orders settle the exact USD crypto preview on every network',async()=>{
 for(const country of ['CA','US'])for(const guest of [false,true])for(const network of networks){
  const options={country,guest,db:database(),now:Date.now()};
  const b={...body(),method_id:network.id,currency:'CAD',...(guest?{guest:true,email:'crypto@example.test'}:{})};
  const {res:cart}=await call({...b,country:'CA'},{...options,params:'checkout=cart'});
  assert.equal(cart.code,200);assert.equal(cart.body.currency,'USD');
  assert.equal(cart.body.pricing.lines[0].unit_price_cents,1999);
  assert.equal(cart.body.pricing.crypto_discount_eligible,true);
  assert.equal(cart.body.pricing.crypto_discount_cents,Math.round((cart.body.subtotal_cents-cart.body.discount_cents+cart.body.pricing.crypto_discount_cents)*0.05));
  assert.ok(cart.body.shipping_fx_quote);assert.equal(cart.body.fx_quote,undefined);
  if(country==='CA')assert.equal(cart.body.membership_offer,null);
  const order={...b,shipping_fx_quote:cart.body.shipping_fx_quote};
  const {res:quote}=await call({...order,action:'quote'},options);
  assert.equal(quote.code,200);assert.equal(quote.body.currency,'USD');
  assert.equal(quote.body.total_cents,cart.body.total_cents);
  assert.deepEqual(quote.body.pricing.shipping_policy,cart.body.pricing.shipping_policy);
  const headers=guest?{cookie:quote.headers['Set-Cookie'].split(';')[0]}:{};
  const {res:placed}=await call({...order,action:'place',quote:quote.body.quote},{...options,headers});
  assert.equal(placed.code,201);assert.equal(placed.body.currency,'USD');assert.equal(placed.body.total_cents,quote.body.total_cents);
  const saved=options.db.calls[0].args.p_data;
  assert.equal(saved.request.checkout.currency_country,country);assert.equal(saved.request.checkout.currency,'USD');
  assert.equal(saved.method_id,network.id);assert.equal(saved.request.checkout.guest===true,guest);
 }
});

test('CAD storefront crypto refuses unsupported destinations, mixed memberships, modified networks and missing shipping quotes',async()=>{
 const options={country:'CA',db:database(),now:Date.now()},b={...body(),action:'quote',method_id:crypto.id};
 const {res:unavailable}=await call(b,{...options,db:database({methods:[{...crypto,countries:['US']}]})});
 assert.equal(unavailable.code,409);
 const {res:mixed}=await call({...b,membership_addon:{plan:'vip',period:'monthly'}},options);
 assert.equal(mixed.code,409);
 const {res:quote}=await call(b,options);assert.equal(quote.code,200);
 const place={...b,action:'place',quote:quote.body.quote,shipping_fx_quote:quote.body.shipping_fx_quote};
 for(const change of [{method_id:networks[1].id},{shipping_fx_quote:undefined},{shipping_fx_quote:'forged'}]){
  const {res}=await call({...place,...change},options);assert.equal(res.code,409);
 }
 const {res}=await call(place,{...options,country:'US'});assert.equal(res.code,409);
 assert.equal(options.db.calls.length,0);
});

test('USD balances remain available for Canadian native crypto checkout only when authorized',async()=>{
 const b={...body(),method_id:crypto.id,action:'quote',points:100,credit_cents:50};
 const {res:denied}=await call(b,{country:'CA'});assert.equal(denied.code,409);
 const db=database({balance:{points:100,credit_cents:50}});
 const {res}=await call(b,{country:'CA',db});assert.equal(res.code,200);
 assert.equal(res.body.currency,'USD');assert.equal(res.body.points_redeemed,100);assert.equal(res.body.credit_redeemed_cents,50);
 assert.equal(res.body.total_cents,res.body.subtotal_cents-res.body.discount_cents+res.body.shipping_cents-150);
});
