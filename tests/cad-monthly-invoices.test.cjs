'use strict';
require('./helpers/earlier-payment-routes.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const repeat=require('../lib/repeat-orders'),delivery=require('../lib/delivery-options');
const fx=require('../lib/storefront-fx'),display=require('../display-pricing');
const catalog=[{id:'fixture',name:'Fixture',category:'injectables',variants:[{size:'small',price:11.13}]}];
const items=[{id:'fixture',size:'small',qty:4}];

test('recurring product invoices use their own USD and CAD thresholds after monthly discounts',()=>{
 // The native per-unit discount and rate must produce exact adjacent invoice cents.
 const specimens=[
  ['USD',11110,1,9999],['USD',11111,1,10000],['USD',11112,1,10001],
  ['CAD',11705,1,14999],['CAD',11706,1,15000],['CAD',11707,1,15001],['CAD',247,47,14899]
 ];
 for(const [currency,unitUsdCents,qty,net] of specimens){
  const item={id:'fixture',name:'Fixture',category:'injectables',variants:[{size:'S',price:unitUsdCents/100}]};
  const q=repeat.pricedBasket('product',[{id:item.id,size:'S',qty}],[item],'US',delivery.defaults,false,currency);
  assert.equal(q.pricing.subtotal_cents-q.pricing.discount_cents,net);
  assert.ok(q.pricing.discount_cents>0);
  assert.equal(q.pricing.delivery.shipping_cents===0,net>=(currency==='CAD'?15000:10000));
 }
});

test('monthly CAD units, discounts, shipping and protection are rounded once in the published currency',()=>{
 const cad=repeat.pricedBasket('builder',items,catalog,'CA',delivery.defaults,true,'CAD');
 const usd=repeat.pricedBasket('builder',items,catalog,'CA',delivery.defaults,true,'USD');
 assert.equal(cad.currency,'CAD');assert.equal(cad.pricing.currency,'CAD');
 assert.equal(cad.pricing.lines[0].unit_price_cents,1585);
 assert.equal(cad.pricing.lines[0].line_total_cents,951*4);
 assert.equal(cad.pricing.delivery.shipping_cents,0);
 assert.equal(cad.pricing.delivery.extras_cents,712);
 assert.equal(cad.pricing.delivery.extras[0].amount_cents,712);
 assert.equal(cad.total_cents,4516);
 assert.deepEqual(cad.pricing.usd_basis,{currency:'USD',subtotal_cents:4452,coupon_discount_cents:0,membership_discount_cents:0,merchandise_cents:2672});
 assert.equal(usd.total_cents,668*4+500);
 const shipped=repeat.pricedBasket('product',[{...items[0],qty:1}],catalog,'CA',delivery.defaults,false,'CAD');
 assert.equal(shipped.pricing.delivery.shipping_cents,display.cadCents(1495));
 const free=repeat.pricedBasket('product',[{...items[0],qty:12}],catalog,'CA',delivery.defaults,false,'CAD');
 assert.equal(free.pricing.delivery.shipping_cents,0);
 const regular=repeat.pricedBasket('product',items,catalog,'CA',delivery.defaults,false,'USD','regular-price-v1');
 assert.equal(regular.pricing.discount_cents,0);assert.equal(regular.pricing.retail_price_policy,'regular-price-v1');
 assert.equal(fx.schedule(cad.pricing.price_schedule),true);
});

function response(){return {code:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(value){this.body=value;return this;}};}
const owner={id:randomUUID(),email:'owner@example.test',email_confirmed_at:'2026-01-01'};
const auth={getUser:async()=>({data:{user:owner}})};
const request=(body,geo)=>({method:'POST',url:'/api/customer-config?repeat_orders=1',headers:{origin:'https://www.moleculedept.com','content-type':'application/json',authorization:'Bearer fixture_owner_verified_session',...(geo?{'x-vercel-ip-country':geo}:{})},body});
const env={SITE_URL:'https://www.moleculedept.com'};
const query=data=>{const chain={select:()=>chain,order:()=>chain,eq:()=>chain,maybeSingle:async()=>({data}),then:(resolve,reject)=>Promise.resolve({data}).then(resolve,reject)};return chain;};

test('monthly preview trusts visitor geo, ignores submitted currency and preserves a saved USD plan',async()=>{
 const legacy={id:randomUUID(),snapshot:{kind:'builder',pricing:{currency:'USD'}}};
 const db={auth,from:()=>query(delivery.defaults),rpc:async()=>({data:[legacy]})};
 for(const geo of ['CA','GB','US',undefined,'xx']){
  const res=response();await repeat.handle(request({action:'preview',kind:'builder',items,country:'US',currency:geo==='US'?'CAD':'USD',protection:true},geo),res,{db,env,catalog});
  assert.equal(res.code,200,JSON.stringify(res.body));
  assert.equal(res.body.currency,geo==='US'?'USD':'CAD');
  assert.equal(res.body.total_cents,geo==='US'?3172:4516);
 }
 const saved=response();await repeat.handle(request({action:'preview',kind:'builder',items,country:'CA',protection:true,plan_id:legacy.id},'CA'),saved,{db,env,catalog});
 assert.equal(saved.body.currency,'USD');assert.equal(saved.body.total_cents,3172);
 const denied=response();const req=request({action:'preview',kind:'builder',items,country:'CA',plan_id:legacy.id},'CA');delete req.headers.authorization;
 await repeat.handle(req,denied,{db,env,catalog});assert.equal(denied.code,401);
});

test('native CAD monthly Interac selects the unchanged invoice amount without fetching an exchange rate',async()=>{
 const mid=randomUUID(),id=randomUUID(),calls=[];
 const method={id:mid,kind:'interac',provider_key:'interac',label:'Interac',currency:'CAD',sale_scope:'goods',version:1,active:true,payee:'Fixture merchant',instructions:'Fixture instructions'};
 const invoice={id,status:'accepted',total_cents:4516,currency:'CAD',customer_id:owner.id,expires_at:new Date(Date.now()+60000).toISOString(),method_id:null,payment_snapshot:null,request_data:{payment_choice:'per_invoice',address:{country:'CA'}}};
 const db={auth,from:table=>query(table==='commerce_invoices'?invoice:[method]),rpc:async(name,args)=>{calls.push({name,args});invoice.method_id=mid;invoice.payment_snapshot={method_version:1,settlement_cents:4516,payee:method.payee,instructions:method.instructions,payment_reference:'FIXTURE-1'};return {data:null};}};
 const res=response();await repeat.handle(request({action:'select_payment',id,total_cents:4516,method_id:mid},'CA'),res,{db,env,catalog,interacFx:{resolve:async()=>assert.fail('Native CAD must not be converted again')}});
 assert.equal(res.code,200,JSON.stringify(res.body));assert.equal(calls.length,1);assert.equal(calls[0].name,'pure_repeat_choose_payment');assert.equal(calls[0].args.p_fx,null);
 assert.equal(res.body.currency,'CAD');assert.equal(res.body.transfer.amount_cents,4516);assert.equal(res.body.transfer.currency,'CAD');
});
