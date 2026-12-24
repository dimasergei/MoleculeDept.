'use strict';
// Disposable PostgreSQL only. Set NODE_PATH to the pinned PGlite installation.
// No production credentials, provider calls, real transfers or remote DDL.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const checkout=require('../lib/direct-checkout'),config=require('../config/checkout.json');
const delivery=require('../lib/delivery-options'),polygon=require('../lib/polygon-usdc');
const read=name=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',name),'utf8');
const migration='20261118180549_pure_membership_checkout.sql';
const {campaignUnits}=require('../lib/campaign-window');
const recipient='0x'+'a'.repeat(40),payer='0x'+'b'.repeat(40);
const polygonTag=polygon.configuration({POLYGON_USDC_RECIPIENT:recipient}).account_tag;
const hash=()=> '0x'+randomBytes(32).toString('hex');
const catalog=[
 {id:'fixture-a',name:'Fixture A',category:'injectables',variants:[{size:'5mg',price:99.99}]},
 {id:'fixture-b',name:'Fixture B',category:'injectables',variants:[{size:'10mg',price:100.01}]},
 {id:'fixture-c',name:'Fixture C',category:'injectables',variants:[{size:'5mg',price:50}]},
 {id:'fixture-d',name:'Fixture D',category:'injectables',variants:[{size:'10mg',price:60}]}
];
const fxQuote=(rate=1375000)=>{const now=Date.now();return {fx_ppm:rate,source:'Bank of Canada',series:'FXUSDCAD',
 rate_date:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)),
 quoted_at:new Date(now).toISOString(),expires_at:new Date(now+1800000).toISOString(),token:'isolated-signed-fx-fixture'};};

test('PURE memberships execute verified fees and goods benefits atomically in disposable PostgreSQL',{timeout:120000},async t=>{
 const db=new PGlite();
 const ids={card:randomUUID(),crypto:randomUUID(),interac:randomUUID(),stripe:randomUUID(),inactive:randomUUID()};
 const expiredCustomer=randomUUID(),expiredInvoice=randomUUID(),historicalOrder=randomUUID(),historicalSubscription=randomUUID();
 const expiringCustomer=randomUUID(),expiringInvoice=randomUUID();
 const rpc=async(name,args)=>(await db.query('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') result',args.map(v=>v!==null&&typeof v==='object'?JSON.stringify(v):v))).rows[0].result;
 const load=async id=>(await db.query('select * from public.commerce_invoices where id=$1',[id])).rows[0];
 const member=async customer=>(await db.query('select * from commerce_internal.active_paid_membership($1,now())',[customer])).rows[0];
 const count=async(table,id)=>(await db.query('select count(*)::int n from '+table+(id?' where invoice_id=$1':''),id?[id]:[])).rows[0].n;
 let methods={};
 async function make({kind='goods',plan='vip',period='monthly',customer=randomUUID(),route='card',coupon='',points=0,credit=0,shipping='standard',extras=[],country=route==='interac'?'CA':'US',items,cat=catalog,rate=1375000,builder=false,bulk=false,membershipAddon=null,referral=null,campaign=null,secondUnit=null}={}){
  const method=methods[route],user={id:customer,email:'membership-fixture@example.test'};
  const body={id:randomUUID(),kind,plan:kind==='membership'?plan:undefined,billing_period:kind==='membership'?period:undefined,
   method_id:method.id,checkout_version:config.version,consent:true,research_use:true,name:'Isolated researcher',
   coupon,points,credit_cents:credit,items:items||cat.slice(0,builder?4:2).map(x=>({id:x.id,size:x.variants[0].size,qty:1})),
   address:{line1:'123 Fixture Street',city:'Fixture City',region:country==='CA'?'ON':'NY',postal_code:country==='CA'?'N2L 1A1':'10001',country},
   delivery:{shipping,extras},...(builder?{research_builder_mode:'one_time'}:{}),...(bulk?{bulk_order:true}:{}),...(membershipAddon?{membership_addon:membershipAddon}:{})};
  const record=await checkout.normalize({},user,body,cat);
  if(route==='interac'){
   record.request.checkout.input_digest=record.digest;
   record.request.preferred_payment={method_id:method.id,provider_key:'interac',label:method.label,currency:'CAD'};
   record.request.checkout.payment_kind='interac';record.request.checkout.payment_method_version=method.version;
   delete record.digest;record.digest=createHash('sha256').update(JSON.stringify(record)).digest('hex');
  }
  const membership=await member(customer);
  const balance=(await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[customer])).rows[0]||{points:0,credit_cents:0};
  const result=checkout.price(record,method,membership?.invoice_id?membership:null,balance,referral,delivery.defaults,route==='interac'?fxQuote(rate):null,secondUnit);
  if(campaign){
   delete result.pricing.merchandise_offer;
   const freeUnits=campaignUnits(result.pricing,record.request,campaign);
   if(freeUnits.length)result.pricing.bogo_campaign={ends_at:campaign.ends_at,free_units:freeUnits};
  }
  return {...record,...result,checkout_version:route==='interac'?checkout.INTERAC_VERSION:config.version};
 }
 const place=p=>rpc(p.currency==='CAD'?'commerce_place_interac_checkout':'commerce_place_checkout',[p]);
 async function pay(p,{external,receipt=randomUUID(),version}={}){
  const saved=await load(p.id);
  if(saved.currency==='CAD')return rpc('commerce_admin_record_bank_payment',[p.id,{method_id:p.method_id,expected_version:version||saved.version,receipt_id:receipt,
   external_reference:external||'ISOLATED-INTERAC-'+receipt,confirm_funds_received:true}]);
  return rpc('commerce_admin_command',['record_payment',{id:p.id,version:version||saved.version,receipt_id:receipt,
   external_reference:external||'ISOLATED-PAYMENT-'+receipt,amount_cents:p.total_cents,currency:p.currency,funds_confirmed:true},'isolated-verified-payment']);
 }
 async function refund(p){const saved=await load(p.id);return rpc('commerce_admin_command',['record_refund',{id:p.id,version:saved.version,receipt_id:randomUUID(),
  external_reference:'ISOLATED-REFUND-'+randomUUID(),amount_cents:p.total_cents,currency:p.currency,funds_confirmed:true},'isolated-verified-refund']);}
 async function enroll({customer=randomUUID(),plan='vip',period='monthly',route='card'}={}){const p=await make({customer,kind:'membership',plan,period,route});await place(p);await pay(p);return p;}
 try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create schema commerce_internal;');
  for(const file of [
   '20261110040926_manual_invoice_commerce.sql','20261110074742_payment_provider_options.sql','20261110164316_native_gateway_checkout.sql',
   '20261111013606_peptidepay_invoice_sessions.sql','20261110061306_invoice_notification_outbox.sql','20261111025932_direct_checkout_balances.sql','20261111163930_conversion_memberships_partners.sql',
   '20261111174353_partner_settings_supplier_queue.sql','20261111195957_unified_supplier_fulfillment.sql','20261111210000_single_supplier_per_order.sql',
   '20261112211215_rampex_order_payment_mapping.sql','20261112221052_rampex_multi_hosted.sql','20261113003946_rampex_stripe_only.sql','20261113030240_safe_checkout_cancellation.sql',
   '20261114211235_platinum_membership_benefits.sql','20261115090000_research_subscriptions.sql','20261116140000_unified_order_management.sql',
   '20261116150000_purity_manual_fulfillment.sql'
  ]){try{await db.exec(read(file));}catch(error){error.message=file+': '+error.message;throw error;}}
  // Real historical rows exist before the retirement and restoration migrations.
  await db.query("insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,plan,request_digest,request_data,status,currency,subtotal_cents,discount_cents,shipping_cents,tax_cents,total_cents,checkout_version,paid_at) values($1,$2,'history@example.test','Expired member','membership','vip',repeat('a',64),'{\"items\":[],\"billing_period\":\"monthly\"}','paid','USD',1999,0,0,0,1999,'checkout-2026-11-v4','2020-01-01')",[expiredInvoice,expiredCustomer]);
  await db.query("insert into commerce_memberships(invoice_id,customer_id,plan,starts_at,expires_at) values($1,$2,'vip','2020-01-01','2020-02-01')",[expiredInvoice,expiredCustomer]);
  await db.query("insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,plan,request_digest,request_data,status,currency,subtotal_cents,discount_cents,shipping_cents,tax_cents,total_cents,checkout_version,paid_at) values($1,$2,'history@example.test','Expiring member','membership','elite',repeat('d',64),'{\"items\":[],\"billing_period\":\"monthly\"}','paid','USD',9999,0,0,0,9999,'checkout-2026-11-v4',now()-interval '1 month'+interval '30 minutes')",[expiringInvoice,expiringCustomer]);
  await db.query("insert into commerce_memberships(invoice_id,customer_id,plan,starts_at,expires_at) values($1,$2,'elite',now()-interval '1 month'+interval '30 minutes',now()+interval '30 minutes')",[expiringInvoice,expiringCustomer]);
  await db.query("insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,request_digest,request_data,status) values($1,$2,'history@example.test','Historical order','goods',repeat('b',64),'{\"items\":[]}','requested')",[historicalOrder,expiredCustomer]);
  await db.query('insert into auth.users values($1)',[expiredCustomer]);
  await db.query("insert into research_subscriptions(id,customer_id,customer_email,status,lines,shipping_address,retail_cents,discount_cents,monthly_cents) values($1,$2,'history@example.test','canceled','[]','{}',10000,4000,6000)",[historicalSubscription,expiredCustomer]);
  const historyBefore=(await db.query('select to_jsonb(m) row from commerce_memberships m where invoice_id=$1',[expiredInvoice])).rows[0].row;
  await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,allowed_host,acceptance_reference,active,sale_scope,native_provider) values($1,'hosted_link','custom','Fixture Card','USD','Isolated business','Disposable verified payment fixture','getpurelabs.com','Isolated provider acceptance fixture',true,'goods','rampex')",[ids.card]);
  await db.query("insert into commerce_gateway_accounts(method_id,provider,mode,account_tag,countries,rampex_provider) values($1,'rampex','live',$2,array['US','CA'],'hosted')",[ids.card,'a'.repeat(64)]);
  for(const file of ['20261117084413_pure_storefront_regular_pricing.sql','20261117192240_pure_canada_next_day_delivery.sql',
   '20261117194109_pure_card_crypto_checkout.sql','20261117221328_pure_stack_crypto_discount.sql','20261118020145_pure_generic_manual_fulfillment.sql',
   '20261118070801_pure_interac_cad_checkout.sql']){try{await db.exec(read(file));}catch(error){error.message=file+': '+error.message;throw error;}}
  // Network/scheduler stand-ins are never called by the financial test flow.
  await db.exec("create schema cron;create table cron.job(jobname text primary key,schedule text,command text);create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1,$2,$3) on conflict(jobname) do update set schedule=$2,command=$3;return 1;end$$;create schema vault;create table vault.decrypted_secrets(name text,decrypted_secret text);create schema extensions;create function extensions.hmac(bytea,bytea,text) returns bytea language sql as $$select decode(repeat('a',64),'hex')$$;create schema net;create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 1::bigint$$;");
  for(const file of ['20261117193534_pure_direct_polygon_usdc.sql','20261117221400_pure_crypto_cancellation_requests.sql']){try{await db.exec(read(file));}catch(error){error.message=file+': '+error.message;throw error;}}
  for(const option of delivery.defaults)await db.query('update commerce_delivery_options set label=$2,price_cents=$3,enabled=$4,description=$5 where id=$1',[option.id,option.label,option.price_cents,option.enabled,option.description]);
  for(const [route,provider,rail,active] of [['crypto','polygon_usdc',null,true],['stripe','rampex','stripe',true],['inactive','rampex','hosted',false]]){
   await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,allowed_host,acceptance_reference,active,sale_scope,native_provider) values($1,'hosted_link','custom',$2,'USD','Isolated business','Disposable verified payment fixture','getpurelabs.com','Isolated provider acceptance fixture',$3,'goods',$4)",[ids[route],'Fixture '+route,active,provider]);
   await db.query("insert into commerce_gateway_accounts(method_id,provider,mode,account_tag,countries,rampex_provider,polygon_recipient) values($1,$2,'live',$3,array['US','CA'],$4,$5)",[ids[route],provider,route==='crypto'?polygonTag:'a'.repeat(64),rail,route==='crypto'?recipient:null]);
  }
  await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,acceptance_reference,active,sale_scope) values($1,'interac','interac','Fixture Interac','CAD','Fixture business','Disposable fixture: receiving@example.test','Isolated receiver approval',true,'goods')",[ids.interac]);
  const historicalBefore=await load(historicalOrder);
  await db.exec(read(migration));
  await db.exec(read('20261118231100_pure_quantity_tiers.sql'));
  await db.exec(read('20261118235500_pure_canadian_free_standard_shipping.sql'));
  await db.exec(read('20261119213000_pure_membership_only_stack.sql'));
  await db.exec(read('20261119221500_pure_member_stack_tier_benefits.sql'));
  await db.exec(read('20261119231000_pure_bulk_order_volume_tiers.sql'));
  await db.exec('create table if not exists public.suppliers (id uuid primary key, name text not null)');
  await db.exec(read('20261109225035_enterprise_inventory_quality_foundation.sql'));
  for(const file of ['20261120103000_economy_shipping_lower_rates.sql',
     '20261120115000_combined_member_checkout_validation.sql',
     '20261120115500_combined_membership_lifecycle_part1.sql',
     '20261120120000_combined_membership_lifecycle_part2.sql',
     '20261122000100_campaign_bac_fulfillment.sql',
     '20261122000200_partner_commission_rates.sql',
     '20261122000300_partner_chargebacks.sql',
     '20261122000400_storefront_reviews.sql','20261122000500_review_credit.sql',
     '20261122000700_bogo_fulfillment.sql','20261122000800_blackfriday10_checkout.sql','20261122001000_partner_first_order_discount.sql','20261122001100_bogo_shipping_threshold.sql','20261122001200_commerce_order_numbers.sql','20261122001300_compound_bulk_checkout.sql','20261122001400_order_lot_coas.sql','20261122001500_shipping_thresholds.sql','20261122001700_catalog_bogo_eligibility.sql']){
   try{await db.exec(read(file));}catch(error){error.message=file+': '+error.message;throw error;}
  }
  for(const route of Object.keys(ids))methods[route]=(await db.query('select * from commerce_payment_methods where id=$1',[ids[route]])).rows[0];

  await t.test('new bulk checkouts exclude retired pooled tiers and coupon codes while existing invoices still settle',async()=>{
   const items=catalog.slice(0,2).map(product=>({id:product.id,size:product.variants[0].size,qty:25}));
   const pooled=async()=>{
    const order=await make({bulk:true,items});
    // Fifty pooled units used to earn the same 50% as these two current 25-unit tiers.
    order.pricing.quantity_discount_version='pure-bulk-2026-11-v1';
    for(const line of order.pricing.lines)line.discount_reason='bulk_50';
    return order;
   };
   const historical=await pooled();
   await place(historical);
   await db.exec(read('20261122001900_bulk_offer_exclusivity.sql'));
   await pay(historical);
   assert.equal((await load(historical.id)).total_cents,historical.total_cents);
   assert.equal((await load(historical.id)).status,'paid');
   await assert.rejects(place(await pooled()),/Bulk pricing/);
   for(const route of ['card','crypto','interac']){
    const coupon=await make({bulk:true,items,route});
    coupon.request.checkout.coupon='BLACKFRIDAY10';
    coupon.pricing.coupon_code='BLACKFRIDAY10';
    await assert.rejects(place(coupon),/Bulk pricing/);
    assert.equal(await load(coupon.id),undefined);
   }
  });

  await t.test('paid domestic and international orders retain their destination in the manual queue',async()=>{
   await db.query("update commerce_gateway_accounts set countries=array['US','CA','GB'] where method_id=$1",[ids.card]);
   try{
    const items=[{id:'fixture-a',size:'5mg',qty:3}];
    const campaign={ends_at:new Date(Date.now()+600000).toISOString(),eligible_variants:['fixture-a:5mg']};
    for(const [country,route,shipping] of [['US','card','standard'],['CA','interac','standard'],['GB','card','standard']]){
     const p=await make({items,campaign,country,route,shipping});
     await place(p);await pay(p);
     const order=await load(p.id);
     assert.equal(order.request_data.address.country,country);
     assert.equal(order.status,'paid');
     const rows=(await db.query('select variant_key,route,item from commerce_fulfillment_items where invoice_id=$1 order by variant_key',[p.id])).rows;
     assert.deepEqual(rows.map(({variant_key,route,item})=>[variant_key,route,item.qty]),
      [['fixture-a|5mg','manual',6]]);
     assert.equal(rows[0].item.bogo_free_qty,3);
     assert.equal(await count('commerce_supplier_jobs',p.id),0);
    }
   }finally{
    await db.query("update commerce_gateway_accounts set countries=array['US','CA'] where method_id=$1",[ids.card]);
   }
  });
  await t.test('BOGO sends one free unit per paid unit and preserves paid shipping and exact allowlist selection',async()=>{
   const cat=[{...catalog[0],variants:[{size:'5mg',price:40}]},
     {id:'klow',name:'KLOW',variants:[{size:'80mg',price:117}]}];
   const campaign={ends_at:new Date(Date.now()+600000).toISOString(),eligible_variants:['fixture-a:5mg']};
   const onlyPaid=[{id:'fixture-a',size:'5mg',qty:1}];
   const small=await make({cat,campaign,items:onlyPaid});
   assert.equal(small.subtotal_cents,4000);
   assert.ok(small.shipping_cents>0);
   const refundSafe=await make({cat,campaign:{...campaign,ends_at:'2000-01-01T00:00:00Z'},items:onlyPaid});
   await assert.rejects(place(refundSafe),/offer changed/);
   const p=await make({cat,campaign});
   assert.deepEqual(p.pricing.bogo_campaign.free_units,[{id:'fixture-a',size:'5mg',qty:1}]);
   assert.equal(p.subtotal_cents,15700);
   assert.equal(p.shipping_cents,1195);
   for(const cents of [24999,25000,25001,29899,29900,29901]){
    const thresholdCatalog=[{...cat[0],variants:[{size:'5mg',price:cents/100}]}];
    const thresholdOrder=await make({cat:thresholdCatalog,campaign});
    assert.equal(thresholdOrder.shipping_cents===0,cents>=25000);
    assert.equal(thresholdOrder.pricing.campaign_bac,undefined);
    await place(thresholdOrder);
   }
   await place(p);await pay(p);
   const rows=(await db.query('select item from commerce_fulfillment_items where invoice_id=$1 order by variant_key',[p.id])).rows;
   assert.deepEqual(rows.map(({item})=>[item.id,item.qty,item.bogo_free_qty||0]),[['fixture-a',2,1],['klow',1,0]]);
   const confirmation=(await db.query("select * from commerce_notifications where invoice_id=$1 and audience='customer' and event_action='payment_recorded'",[p.id])).rows;
   assert.equal(confirmation.length,1);
   const message=require('../lib/invoice-notifications').envelope({...confirmation[0],detail:await load(p.id)},
     {ORDER_CONFIRMATION_FROM:'PURE <orders@getpurelabs.com>'});
   assert.match(message.text,/Fixture A — complimentary/);
   assert.match(message.html,/Fixture A — complimentary/);
   assert.match(message.text,new RegExp((p.total_cents/100).toFixed(2).replace('.', '\\.')));
  });
  await t.test('catalog BOGO delivers each paid premix as two finished vials and counts paid supplies once',async()=>{
   const cat=require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../products.js'),'utf8')+';CATALOG');
   const campaign={ends_at:new Date(Date.now()+600000).toISOString(),eligible_variants:cat.filter(p=>p.category==='injectables').flatMap(p=>p.variants.map(v=>p.id+':'+v.size))};
   const ids=['semaglutide','bpc-tb-500','glow','klow','vip','bac-3','bac-10'];
   const items=ids.map(id=>({id,size:cat.find(p=>p.id===id).variants[0].size,qty:id==='semaglutide'?2:1}));
   const p=await make({cat,items,campaign});
   assert.equal(p.pricing.coupon_discount_cents,0);
   assert.deepEqual(p.pricing.bogo_campaign.free_units,items.slice(0,5));
   const subtotal=items.reduce((sum,item)=>sum+Math.round(cat.find(x=>x.id===item.id).variants[0].price*100)*item.qty,0);
   assert.equal(p.subtotal_cents,subtotal);assert.equal(p.discount_cents,0);
   const invalid=await make({cat,items,campaign});
   invalid.pricing.bogo_campaign.free_units.push(items.find(item=>item.id==='bac-3'));
   await assert.rejects(place(invalid),/excluded from BOGO/);
   await place(p);await pay(p);
   const rows=(await db.query('select item from commerce_fulfillment_items where invoice_id=$1',[p.id])).rows;
   for(const item of items){
    const fulfilled=rows.find(row=>row.item.id===item.id).item;
    const free=campaign.eligible_variants.includes(item.id+':'+item.size)?item.qty:0;
    assert.equal(fulfilled.bogo_free_qty||0,free);assert.equal(fulfilled.qty,item.qty+free);
   }
  });
  await t.test('review invitation waits seven days and earns one redeemable US$50 credit per customer',async()=>{
   const customer=randomUUID();
   async function deliver(){
    const order=await make({customer});await place(order);await pay(order);
    await db.query("update commerce_fulfillment_items set status='delivered' where invoice_id=$1",[order.id]);
    await db.query("update commerce_invoices set status='delivered' where id=$1",[order.id]);
    const notification=(await db.query("select *, extract(epoch from (next_attempt_at-created_at))::int delay from commerce_notifications where invoice_id=$1 and event_action='review_invitation'",[order.id])).rows[0];
    assert.equal(notification.delay,604800);
    const email=require('../lib/invoice-notifications').envelope(notification,{ORDER_CONFIRMATION_FROM:'PURE <orders@getpurelabs.com>'});
    assert.match(email.text,/regardless of rating/);
    assert.ok(email.text.includes('purchases?review='+order.id));
    assert.match(email.text,/order credit does not depend on a product review/);
    assert.ok(email.text.endsWith('https://www.moleculedept.com/account/purchases'));
    await assert.rejects(rpc('commerce_submit_review',[customer,order.id,1]),/unavailable/);
    await db.query("update commerce_review_invitations set due_at=now()-interval '1 second' where invoice_id=$1",[order.id]);
    return order;
   }
   const first=await deliver();
   await assert.rejects(rpc('commerce_submit_review',[randomUUID(),first.id,5]),/unavailable/);
   const reward=await rpc('commerce_submit_review',[customer,first.id,1]);
   assert.ok(reward.code);
   assert.equal((await rpc('commerce_redeem_review_credit',[customer,reward.code])).credited_cents,5000);
   await assert.rejects(rpc('commerce_redeem_review_credit',[customer,reward.code]),/already redeemed/);
   const second=await deliver();
   assert.equal((await rpc('commerce_submit_review',[customer,second.id,5])).code,null);
   assert.deepEqual(await rpc('commerce_storefront_review_summary',[]),{count:2,rating:3});
  });
  await t.test('three premixed blends checkout and allocate exactly one vial per SKU',async()=>{
   const variants={'bpc-tb-500':'5mg/5mg',glow:'70mg',klow:'80mg'};
   const source=fs.readFileSync(path.join(__dirname,'../products.js'),'utf8');
   const cat=require('node:vm').runInNewContext(source+'; CATALOG');
   const items=Object.entries(variants).map(([id,size])=>({id,size,qty:1}));
   const p=await make({cat,items});
   assert.equal(p.subtotal_cents,items.reduce((subtotal,item)=>subtotal+Math.round(cat.find(product=>product.id===item.id).variants.find(variant=>variant.size===item.size).price*100),0));
   assert.equal(p.pricing.campaign_bac,undefined);
   await place(p);await pay(p);
   const allocations=(await db.query("select item from commerce_fulfillment_items where invoice_id=$1 and variant_key<>'gift-bac-3|3 mL'",[p.id])).rows;
   assert.deepEqual(allocations.map(({item})=>[item.id,item.qty]).sort(),Object.keys(variants).sort().map(id=>[id,1]));
  });
  await t.test('paid partner orders accrue 40% first and 10% repeat, and refunds reverse commissions',async()=>{
   const customer=randomUUID(), partner=randomUUID(), code='FIXTUREPARTNER';
   await rpc('commerce_join_partner',[partner,code,'partner-2026-11-v1']);
   const first=await make({customer,coupon:code,referral:{customer_id:partner,code,first_order:true}});
   assert.equal(first.pricing.coupon_discount_cents,4000);
   await place(first);await pay(first);
   const ledger=async id=>(await db.query('select rate_bps,amount_cents,status from commerce_partner_commissions where invoice_id=$1',[id])).rows;
   assert.deepEqual(await ledger(first.id),[{rate_bps:4000,amount_cents:6400,status:'pending'}]);
   const secondCodeAttempt=await make({customer,coupon:code,referral:{customer_id:partner,code,first_order:true}});
   await assert.rejects(place(secondCodeAttempt),/already used/);
   const repeat=await make({customer});await place(repeat);await pay(repeat);
   assert.deepEqual(await ledger(repeat.id),[{rate_bps:1000,amount_cents:2000,status:'pending'}]);
   for(let i=0;i<2;i++) await rpc('commerce_reverse_partner_chargeback',[repeat.id,'FIXTURE-CHARGEBACK-1']);
   assert.deepEqual(await ledger(repeat.id),[{rate_bps:1000,amount_cents:2000,status:'reversed'}]);
   await assert.rejects(rpc('commerce_reverse_partner_chargeback',[repeat.id,'FIXTURE-CHARGEBACK-2']),/already recorded/);
   await refund(first);
   assert.deepEqual(await ledger(first.id),[{rate_bps:4000,amount_cents:6400,status:'reversed'}]);
  });
  await t.test('new orders never carry a free solution, while one promised on an earlier order is still sent once',async()=>{
   for(const route of ['card','interac']){
    for(const cents of [29899,29900,29901]){
     const cat=[{...catalog[0],variants:[{size:'5mg',price:cents/100}]}];
     const p=await make({cat,route});
     assert.equal(p.pricing.campaign_bac,undefined);
     const eligible=cents>=29900;
     // An order placed before the gift was withdrawn keeps its signed promise.
     if(eligible)p.pricing.campaign_bac=true;
     await place(p);await pay(p);
     await db.query('select commerce_internal.fulfillment_seed($1)',[p.id]);
     const gifts=(await db.query("select item from commerce_fulfillment_items where invoice_id=$1 and variant_key='gift-bac-3|3 mL'",[p.id])).rows;
     assert.equal(gifts.length,eligible?1:0);
     if(eligible)assert.deepEqual([gifts[0].item.qty,gifts[0].item.unit_price_usd_cents],[1,0]);
    }
   }
  });
  await t.test('migration preserves history, retired recurring guards, and inactive/old Stripe receiving routes',async()=>{
   assert.deepEqual((await db.query('select to_jsonb(m) row from commerce_memberships m where invoice_id=$1',[expiredInvoice])).rows[0].row,historyBefore);
   const after=await load(historicalOrder);delete after.membership_invoice_id;delete after.priority_fulfillment;assert.equal(after.public_order_number,null);delete after.public_order_number;assert.deepEqual(after,historicalBefore);
   for(const route of ['card','crypto','interac'])assert.equal(methods[route].sale_scope,'both');
   assert.equal(methods.inactive.active,false);assert.equal(methods.inactive.sale_scope,'goods');assert.equal(methods.inactive.version,1);
   assert.equal(methods.stripe.sale_scope,'goods');assert.equal(methods.stripe.version,1);
   await assert.rejects(db.query("insert into research_subscriptions(customer_id,customer_email,lines,shipping_address,retail_cents,discount_cents,monthly_cents) values($1,'fixture@example.test','[]','{}',10000,4000,6000)",[expiredCustomer]),/Subscription creation/);
   await assert.rejects(db.query("insert into research_subscription_cycles(subscription_id,cycle_number,provider_transaction_id,amount_cents,status,paid_at) values($1,1,'FORGED-RECURRING',6000,'paid',now())",[historicalSubscription]),/Subscription creation/);
  });

  await t.test('deployed v7 USD and v1 CAD goods still place and settle after migration without opening legacy programs',async()=>{
   const legacy=async route=>{
    const p=await make({route}),cad=p.currency==='CAD';
    p.checkout_version=p.pricing.checkout_version=cad?'checkout-interac-cad-2026-11-v1':'checkout-2026-11-v7';
    p.pricing.promotion_version='blackfriday15-2026-11-v1';p.request.checkout.version='checkout-2026-11-v7';p.pricing.conversion_version='conversion-2026-11-v2';
    for(const key of ['membership_plan','membership_name','membership_discount_bps','membership_discount_cents','membership_benefits','usd_earned_points_basis_cents'])delete p.pricing[key];
    for(const line of p.pricing.lines)delete line.membership_discount_cents;
    delete p.pricing.delivery.membership_shipping;
    if(cad)delete p.pricing.usd_basis.membership_discount_cents;
    p.digest=createHash('sha256').update(JSON.stringify(p.request)).digest('hex');return p;
   };
   for(const route of ['card','crypto','interac']){
    const p=await legacy(route),placed=await place(p);assert.equal(placed.status,'accepted');assert.equal((await place(p)).replayed,true);
    await pay(p);const saved=await load(p.id);assert.equal(saved.status,'paid');assert.equal(saved.checkout_version,p.checkout_version);
    assert.equal(saved.priority_fulfillment,false);assert.equal(saved.membership_invoice_id,null);assert.equal(saved.earned_points,0);
    assert.equal(await count('commerce_fulfillment_items',p.id),2);
    for(const change of [x=>x.kind='membership',x=>x.plan='elite',x=>x.membership_invoice_id=expiredInvoice,
     x=>x.request.subscription=true,x=>x.request.research_builder=true,x=>x.request.billing_period='monthly',x=>x.request.research_builder_mode='subscription']){
     const altered=await legacy(route);change(altered);await assert.rejects(place(altered));assert.equal(await load(altered.id),undefined);
    }
   }
   for(const name of ['legacy_pure_validate_checkout_v7','legacy_pure_place_checkout_v7','legacy_pure_validate_interac_v1','legacy_pure_place_interac_v1']){
    const grants=(await db.query("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') customer,has_function_privilege('service_role',$1,'EXECUTE') backend",['commerce_internal.'+name+'(jsonb)'])).rows[0];
    assert.deepEqual(grants,{anon:false,customer:false,backend:false});
   }
  });

  await t.test('admin saves preserve an explicit goods/both scope without reviving Stripe or changing receiving accounts',async()=>{
   for(const route of ['card','crypto']){
    const provider=route==='card'?'rampex':'polygon_usdc',name=route==='card'?'commerce_configure_rampex_gateway':'commerce_configure_polygon_usdc_gateway';
    const data={id:ids[route],version:methods[route].version,provider,mode:'live',currency:'USD',sale_scope:'both',confirmed:true,active:true,
     account_tag:route==='crypto'?polygonTag:'a'.repeat(64),countries:['US','CA'],label:'Fixture '+route,payee:'Isolated business',approval_reference:'Isolated approved scope fixture',
     ...(route==='card'?{rampex_provider:'hosted'}:{polygon_recipient:recipient})};
    const before=(await db.query('select to_jsonb(a) row from commerce_gateway_accounts a where method_id=$1',[ids[route]])).rows[0].row;
    await rpc(name,[data,'isolated-admin-save']);methods[route]=(await db.query('select * from commerce_payment_methods where id=$1',[ids[route]])).rows[0];
    assert.equal(methods[route].sale_scope,'both');assert.equal(methods[route].version,data.version+1);
    assert.deepEqual((await db.query('select to_jsonb(a) row from commerce_gateway_accounts a where method_id=$1',[ids[route]])).rows[0].row,before);
    for(const scope of ['goods','both']){
     await rpc(name,[{...data,version:methods[route].version,sale_scope:scope},'isolated-admin-save']);methods[route]=(await db.query('select * from commerce_payment_methods where id=$1',[ids[route]])).rows[0];assert.equal(methods[route].sale_scope,scope);
    }
    await assert.rejects(rpc(name,[{...data,version:methods[route].version,sale_scope:'membership'},'isolated-admin-save']),/Invalid/);
    const changed={...data,version:methods[route].version,...(route==='card'?{account_tag:'b'.repeat(64)}:{polygon_recipient:'0x'+'c'.repeat(40)})};
    await assert.rejects(rpc(name,[changed,'isolated-admin-save']),/different Rampex|Invalid Polygon/);
    if(route==='card')for(const rail of ['stripe','rampnetwork'])await assert.rejects(rpc(name,[{...data,version:methods[route].version,rampex_provider:rail},'isolated-admin-save']),/Invalid Rampex/);
   }
   assert.equal((await db.query('select sale_scope from commerce_payment_methods where id=$1',[ids.stripe])).rows[0].sale_scope,'goods');
  });

  await t.test('monthly and annual fees activate only after exact verified USD/CAD payment with calendar expiry and no shipping jobs',async()=>{
   for(const route of ['card','interac'])for(const plan of ['vip','elite'])for(const period of ['monthly','annual']){
    const p=await make({kind:'membership',route,plan,period});await place(p);
    assert.equal(await count('commerce_memberships',p.id),0);assert.equal(await count('commerce_fulfillment_items',p.id),0);
    await assert.rejects(rpc('commerce_admin_command',['record_payment',{id:p.id,version:1,receipt_id:randomUUID(),external_reference:'WRONG-ISOLATED-AMOUNT',amount_cents:p.total_cents-1,currency:p.currency,funds_confirmed:true},'isolated-payment']),/matching the accepted invoice/);
    await assert.rejects(db.query("insert into commerce_memberships(invoice_id,customer_id,plan,starts_at,expires_at) values($1,$2,$3,now(),now()+interval '1 year')",[p.id,p.customer_id,plan]),/Verified paid/);
    const receipt=randomUUID(),external='EXACT-ISOLATED-'+receipt;await pay(p,{receipt,external});await pay(p,{receipt,external,version:1});
    const membership=await member(p.customer_id);assert.equal(membership.plan,plan);assert.equal(membership.invoice_id,p.id);
    const duration=(await db.query("select expires_at=starts_at+case when $2='monthly' then interval '1 month' else interval '1 year' end correct from commerce_memberships where invoice_id=$1",[p.id,period])).rows[0];assert.equal(duration.correct,true);
    assert.equal(await count('commerce_memberships',p.id),1);assert.equal(await count('commerce_receipts',p.id),1);
    assert.equal(await count('commerce_fulfillment_items',p.id),0);assert.equal(await count('commerce_supplier_jobs',p.id),0);assert.equal(await count('commerce_balance_events',p.id),0);
   }
  });

  await t.test('membership source ownership, tier and receipt method must match before benefits activate or are revoked',async()=>{
   const p=await make({kind:'membership'});await place(p);
   // Simulate an incorrectly reconciled receipt in this disposable database.
   // Neither service_role nor customer roles have these direct write privileges.
   await db.exec('begin');
   try{
    await db.query("insert into commerce_receipts(id,invoice_id,kind,method_id,external_reference,amount_cents,currency,actor) values($1,$2,'payment',$3,'WRONG-PAYMENT-RAIL',$4,'USD','fixture')",[randomUUID(),p.id,ids.crypto,p.total_cents]);
    await db.query("update commerce_invoices set status='paid',paid_at=now() where id=$1",[p.id]);
    await assert.rejects(db.query("insert into commerce_memberships(invoice_id,customer_id,plan,starts_at,expires_at) values($1,$2,'vip',now(),now()+interval '1 month')",[p.id,p.customer_id]),/Verified paid membership/);
   }finally{await db.exec('rollback');}
   assert.equal(await count('commerce_memberships',p.id),0);await pay(p);
   const accepted=await make({customer:p.customer_id});await place(accepted);
   for(const [column,value] of [['customer_id',randomUUID()],['plan','elite'],['status','refunded']]){
    await db.exec('begin');
    try{
     await db.query('update commerce_invoices set '+column+'=$2 where id=$1',[p.id,value]);
     assert.equal((await member(p.customer_id)).invoice_id,null);
     await assert.rejects(pay(accepted),/Membership revoked|reconcile/);
    }finally{await db.exec('rollback');}
   }
   await db.exec('begin');
   try{
    await db.query("insert into commerce_receipts(id,invoice_id,kind,method_id,external_reference,amount_cents,currency,actor) values($1,$2,'refund',$3,'WRONG-REFUND-RAIL',$4,'USD','fixture')",[randomUUID(),p.id,ids.crypto,p.total_cents]);
    await db.query("update commerce_invoices set status='refunded' where id=$1",[p.id]);
    await assert.rejects(db.query('update commerce_memberships set revoked_at=now() where invoice_id=$1',[p.id]),/verified refund reconciliation/);
   }finally{await db.exec('rollback');}
   assert.equal((await member(p.customer_id)).invoice_id,p.id);await refund(p);assert.equal((await member(p.customer_id)).invoice_id,null);
  });

  await t.test('forged fees, tiers, billing modes, stale versions and method scopes cannot create an order',async()=>{
   const changes=[p=>p.plan='admin',p=>p.plan='elite',p=>p.request.billing_period='weekly',p=>p.request.items[0].unit_price_usd_cents=1,
    p=>p.pricing.automatic_renewal=true,p=>p.pricing.billing_mode='recurring',p=>p.request.automatic_renewal=true,
    p=>p.total_cents--,p=>p.pricing.lines[0].line_total_cents--,p=>p.discount_cents=1,p=>p.points_redeemed=100,p=>p.earned_points=1,
    p=>p.request.checkout.coupon='BLACKFRIDAY10',p=>p.pricing.crypto_discount_cents=1,p=>p.membership_invoice_id=expiredInvoice,
    p=>p.checkout_version='checkout-2026-11-v7',p=>p.method_version--,p=>p.request.subscription=true];
   for(const change of changes){const p=await make({kind:'membership'});change(p);await assert.rejects(place(p));assert.equal(await load(p.id),undefined);}
   const cad=await make({kind:'membership',route:'interac'});cad.pricing.fx.expires_at='2020-01-01T00:00:00Z';await assert.rejects(place(cad),/expired/);
   const p=await make({kind:'membership'});await db.query("update commerce_payment_methods set sale_scope='goods' where id=$1",[ids.card]);await assert.rejects(place(p),/method changed/);await db.query("update commerce_payment_methods set sale_scope='both' where id=$1",[ids.card]);
  });

  await t.test('duplicate pending/active purchases are blocked; expired memberships permit a new paid term',async()=>{
   const p=await make({kind:'membership'}),duplicate=await make({kind:'membership',customer:p.customer_id});await place(p);await assert.rejects(place(duplicate),/unpaid membership/);
   await pay(p);await assert.rejects(place(duplicate),/Membership changed/);
   await assert.rejects(make({kind:'membership',customer:p.customer_id}),/already active/);
   const renewed=await enroll({customer:expiredCustomer});assert.notEqual(renewed.id,expiredInvoice);
   assert.equal((await member(expiredCustomer)).invoice_id,renewed.id);
   assert.deepEqual((await db.query('select to_jsonb(m) row from commerce_memberships m where invoice_id=$1',[expiredInvoice])).rows[0].row,historyBefore);
  });

  await t.test('member savings, additional Crypto savings and delivery match server prices across rounding boundaries',async()=>{
   const white=await enroll({plan:'vip'}),black=await enroll({plan:'elite'});
   for(const customer of [randomUUID(),white.customer_id,black.customer_id])for(const route of ['card','crypto','interac'])for(const cents of [1,9,19,21,1999]){
    const cat=catalog.slice(0,2).map(x=>({...x,variants:[{...x.variants[0],price:cents/100}]}));
    const p=await make({customer,route,cat,shipping:'express',extras:['protection']});
    await db.query('select commerce_internal.validate_membership_checkout($1::jsonb)',[JSON.stringify(p)]);
    assert.equal(p.discount_cents,p.pricing.lines.reduce((sum,line)=>sum+line.discount_cents,0));
    assert.equal(p.pricing.coupon_discount_cents,0);
    if(customer!==white.customer_id&&customer!==black.customer_id)assert.equal(p.earned_points,0);
   }
   for(const [country,shipping,expected] of [['US','standard',0],['US','express',0],['US','next_day',5995],['CA','express',4995],['CA','next_day',6495]]){
    const p=await make({customer:white.customer_id,country,shipping});await db.query('select commerce_internal.validate_regular_checkout($1::jsonb)',[JSON.stringify(p)]);assert.equal(p.shipping_cents,expected);
   }
   const p=await make({customer:white.customer_id,shipping:'express',extras:['priority','protection']});assert.equal(p.shipping_cents,delivery.defaults.filter(x=>['priority','protection'].includes(x.id)).reduce((sum,x)=>sum+x.price_cents,0));
   for(const route of ['card','interac']){
    const included=await make({customer:black.customer_id,route,shipping:'express',extras:['priority','protection']});
    await db.query('select commerce_internal.validate_membership_checkout($1::jsonb)',[JSON.stringify(included)]);
    assert.deepEqual(included.pricing.delivery.extras.find(x=>x.id==='priority'),{id:'priority',label:delivery.defaults.find(x=>x.id==='priority').label,amount_cents:0,included_by_membership:true});
   }
  });

  await t.test('account value redemptions, Crypto suppression and balance-only refunds preserve the USD ledger',async()=>{
   const white=await enroll(),earnedOrder=await make({customer:white.customer_id});await place(earnedOrder);await pay(earnedOrder);
   await rpc('commerce_issue_credit',[randomUUID(),white.customer_id,20000,'Isolated account credit fixture','isolated-admin']);
   const paid=await make({customer:white.customer_id,route:'crypto',points:100,credit:500});
   assert.equal(paid.pricing.usd_earned_points_basis_cents,17450);assert.equal(paid.earned_points,872);
   await db.query('select commerce_internal.validate_regular_checkout($1::jsonb)',[JSON.stringify(paid)]);
   const p=await make({customer:white.customer_id,route:'crypto',points:100,credit:18900});
   assert.equal(p.total_cents,0);assert.equal(p.pricing.crypto_discount_suppressed_for_balance,true);assert.equal(p.pricing.crypto_discount_cents,0);assert.equal(p.earned_points,0);
   await place(p);assert.equal((await load(p.id)).status,'paid');assert.equal(await count('commerce_receipts',p.id),0);assert.equal(await count('commerce_gateway_attempts',p.id),0);
   assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[white.customer_id])).rows[0],{points:850,credit_cents:1100});
   const saved=await load(p.id);await rpc('commerce_refund_balance_order',[p.id,saved.version,'isolated-balance-refund']);
   assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[white.customer_id])).rows[0],{points:950,credit_cents:20000});
  });

  await t.test('tampered member snapshots, discounts, benefits and earnings fail before any order or balance mutation',async()=>{
   const black=await enroll({plan:'elite'});
   const changes=[p=>p.membership_invoice_id=randomUUID(),p=>p.pricing.membership_plan='vip',p=>p.pricing.membership_discount_bps=500,
    p=>p.pricing.membership_benefits.free_bac_water_3ml=false,p=>p.pricing.membership_discount_cents++,p=>p.pricing.lines[0].membership_discount_cents++,
    p=>p.pricing.lines[0].crypto_discount_cents++,p=>p.pricing.lines[0].discount_reason='coupon_blackfriday10',p=>p.pricing.usd_earned_points_basis_cents++,
    p=>p.earned_points++,p=>p.pricing.delivery.membership_shipping=false,p=>p.pricing.delivery.extras[0].amount_cents=100];
   for(const change of changes){const p=await make({customer:black.customer_id,route:'crypto',shipping:'express',extras:['priority']});change(p);await assert.rejects(place(p));assert.equal(await load(p.id),undefined);}
   assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[black.customer_id])).rows[0],{points:0,credit_cents:0});
  });

  await t.test('Black paid goods receive one BAC gift, priority, points and one USD monthly credit; refunds reverse earned value',async()=>{
   const black=await enroll({plan:'elite'}),p=await make({customer:black.customer_id});await place(p);
   assert.equal((await load(p.id)).priority_fulfillment,false);assert.equal(await count('commerce_fulfillment_items',p.id),0);
   await pay(p);const saved=await load(p.id);assert.equal(saved.priority_fulfillment,true);assert.equal(saved.membership_invoice_id,black.id);
   const allocations=(await db.query('select item,route,supplier_name from commerce_fulfillment_items where invoice_id=$1',[p.id])).rows;
   assert.equal(allocations.length,3);assert.equal(allocations.filter(x=>x.item.membership_gift===true).length,1);assert.ok(allocations.every(x=>x.route==='manual'&&x.supplier_name===''));
   await db.query('select commerce_internal.fulfillment_seed($1)',[p.id]);assert.equal(await count('commerce_fulfillment_items',p.id),3);assert.equal(await count('commerce_supplier_jobs',p.id),0);
   assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[p.customer_id])).rows[0],{points:1800,credit_cents:5000});
   const second=await make({customer:p.customer_id});await place(second);await pay(second);
   assert.equal((await db.query("select count(*)::int n from commerce_balance_events where customer_id=$1 and reference like 'platinum-monthly-credit:%'",[p.customer_id])).rows[0].n,1);
   assert.equal((await db.query('select credit_cents from commerce_balance_accounts where customer_id=$1',[p.customer_id])).rows[0].credit_cents,5000);
   await refund(p);assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[p.customer_id])).rows[0],{points:1800,credit_cents:0});
   const third=await make({customer:p.customer_id});await place(third);await pay(third);assert.equal((await db.query('select credit_cents from commerce_balance_accounts where customer_id=$1',[p.customer_id])).rows[0].credit_cents,0,'Refund does not allow another monthly reward');
   await refund(black);assert.equal((await member(p.customer_id)).invoice_id,null);assert.ok((await db.query('select revoked_at from commerce_memberships where invoice_id=$1',[black.id])).rows[0].revoked_at);
  });

  await t.test('CAD goods earn on canonical USD merchandise, never CAD cents, and cannot redeem USD balances',async()=>{
   const black=await enroll({plan:'elite',route:'interac'}),p=await make({customer:black.customer_id,route:'interac',rate:1429100});
   assert.equal(p.pricing.usd_basis.merchandise_cents,18000);assert.equal(p.pricing.usd_earned_points_basis_cents,18000);assert.equal(p.earned_points,1800);
   const bad=structuredClone(p);bad.pricing.usd_earned_points_basis_cents=bad.subtotal_cents-bad.discount_cents;await assert.rejects(place(bad),/earning basis/);
   const badCredit=structuredClone(p);badCredit.credit_redeemed_cents=100;await assert.rejects(place(badCredit));
   await place(p);await pay(p);assert.deepEqual((await db.query('select points,credit_cents from commerce_balance_accounts where customer_id=$1',[p.customer_id])).rows[0],{points:1800,credit_cents:5000});
   const under=await enroll({plan:'elite'}),small=await make({customer:under.customer_id,route:'interac',items:[{id:catalog[0].id,size:'5mg',qty:1}]});await place(small);await pay(small);
   assert.equal((await db.query('select credit_cents from commerce_balance_accounts where customer_id=$1',[small.customer_id])).rows[0].credit_cents,0,'CAD converted amount cannot make a sub-US$150 order qualify');
   assert.equal((await db.query("select count(*)::int n from commerce_fulfillment_items where invoice_id=$1 and item->>'membership_gift'='true'",[small.id])).rows[0].n,1,'BAC has no US$150 minimum');
  });

  await t.test('an accepted membership snapshot survives natural term expiry within its payment deadline',async()=>{
   const p=await make({customer:expiringCustomer});await place(p);
   const receipt=randomUUID();
   await db.exec('begin');
   await db.query("insert into commerce_receipts(id,invoice_id,kind,method_id,external_reference,amount_cents,currency,actor) values($1,$2,'payment',$3,$4,$5,'USD','isolated-time-boundary')",[receipt,p.id,p.method_id,'ISOLATED-LATE-TERM-'+receipt,p.total_cents]);
   await db.query("update commerce_invoices set status='paid',paid_at=(select expires_at+interval '1 minute' from commerce_memberships where invoice_id=$2),version=version+1 where id=$1",[p.id,expiringInvoice]);
   await db.exec('commit');
   const result=(await db.query('select i.priority_fulfillment,i.paid_at>m.expires_at term_expired,i.paid_at<i.expires_at within_deadline from commerce_invoices i join commerce_memberships m on m.invoice_id=i.membership_invoice_id where i.id=$1',[p.id])).rows[0];
   assert.deepEqual(result,{priority_fulfillment:true,term_expired:true,within_deadline:true});
   assert.equal((await db.query("select count(*)::int n from commerce_fulfillment_items where invoice_id=$1 and item->>'membership_gift'='true'",[p.id])).rows[0].n,1);
   assert.equal((await db.query('select credit_cents from commerce_balance_accounts where customer_id=$1',[expiringCustomer])).rows[0].credit_cents,5000);
  });

  await t.test('already-spent monthly reward enters refund reconciliation without creating negative credit or another reward',async()=>{
   const black=await enroll({plan:'elite'}),original=await make({customer:black.customer_id});await place(original);await pay(original);
   const spending=await make({customer:black.customer_id,credit:5000});await place(spending);await pay(spending);await refund(original);
   assert.equal((await db.query('select credit_cents from commerce_balance_accounts where customer_id=$1',[black.customer_id])).rows[0].credit_cents,0);
   assert.equal((await db.query("select count(*)::int n from commerce_events where invoice_id=$1 and action='platinum_credit_reconciliation_required'",[original.id])).rows[0].n,1);
   assert.equal((await db.query("select count(*)::int n from commerce_balance_events where customer_id=$1 and delta=5000 and reference like 'platinum-monthly-credit:%'",[black.customer_id])).rows[0].n,1);
  });

  await t.test('refund of a member fee invalidates an outstanding discounted order and stale entitlement quote',async()=>{
   const white=await enroll(),pending=await make({customer:white.customer_id}),quoted=await make({customer:white.customer_id});await place(pending);await refund(white);
   await assert.rejects(place(quoted),/Membership changed/);await assert.rejects(pay(pending),/Membership revoked/);
   assert.equal((await load(pending.id)).status,'accepted');assert.equal(await count('commerce_receipts',pending.id),0);assert.equal(await count('commerce_fulfillment_items',pending.id),0);
   const fake=await make();fake.membership_invoice_id=white.id;fake.pricing.membership_plan='elite';await assert.rejects(place(fake),/Membership changed/);
  });

  await t.test('standalone research subscriptions are retired and do not create a second paid plan',async()=>{
   await assert.rejects(make({builder:true}),/Member Stack|current AUTO-STACK/);
   assert.equal((await db.query("select count(*)::int n from public.commerce_invoices where request_data->>'research_builder_mode'='monthly_invoice'")).rows[0].n,0);
  });

  await t.test('10 and 50 units per compound get 50% and 60%; tampered totals cannot place',async()=>{
   const mixed=(a,b)=>[
    {id:catalog[0].id,size:catalog[0].variants[0].size,qty:a},
    {id:catalog[1].id,size:catalog[1].variants[0].size,qty:b}
   ];
   for(const [a,b,rate] of [[10,10,5000],[50,50,6000]]){
    const order=await make({bulk:true,items:mixed(a,b)});
    assert.equal(order.pricing.quantity_discount_version,'pure-bulk-2026-11-v2');
    assert.equal(order.pricing.bulk_unit_count,a+b);
    assert.ok(order.pricing.lines.every(line=>line.discount_bps===rate&&line.discount_reason==='bulk_'+(rate===6000?'50':'10')));
    const forged={...order,discount_cents:order.discount_cents-1};
    await assert.rejects(place(forged),/totals|discount|Checkout|amount|changed/i);
    await place(order);
    const saved=await load(order.id);assert.equal(saved.discount_cents,order.discount_cents);
   }
   const crypto=await make({bulk:true,route:'crypto',items:mixed(25,25)});
   assert.equal(crypto.pricing.crypto_discount_cents,0);
   assert.equal(crypto.pricing.crypto_discount_eligible,false);
   await place(crypto);
   const cad=await make({bulk:true,route:'interac',country:'CA',items:mixed(10,10)});
   assert.equal(cad.pricing.quantity_discount_version,'pure-bulk-2026-11-v2');
   await place(cad);
  });

  await t.test('packed COAs match the fulfilled strength and are visible only to the owner after shipment',async()=>{
   const customer=randomUUID(), supplier=randomUUID(), lot=randomUUID();
   await db.query("insert into suppliers(id,name) values($1,'Fixture supplier')",[supplier]);
   await db.query("insert into enterprise_inventory_lots(id,supplier_id,sku_key,lot_number,fulfillment_site,status,evidence_reference,reviewed_by,reviewed_at) values($1,$2,'fixture-a-5mg','LOT-123','US','released','intake-1','reviewer',now())",[lot,supplier]);
   await db.query("insert into enterprise_quality_documents(lot_id,report_id,lab_name,storage_object_key,verification_url,status,publication_approved,reviewer,reviewed_at) values($1,'CERT-123','Fixture Lab','fixture.pdf','https://example.test/report','verified',true,'reviewer',now())",[lot]);
   const order=await make({customer,items:[{id:'fixture-a',size:'5mg',qty:1}]});
   await place(order);await pay(order);
   const assign=(variant,remove=false)=>db.query("select commerce_record_packed_lot($1,$2,'LOT-123',$3) as saved",[order.id,variant,remove]);
   const reports=(owner)=>db.query("select * from commerce_order_coas($1,array[$2::uuid])",[owner,order.id]);
   assert.equal((await assign('fixture-a|10mg')).rows[0].saved,false);
   assert.equal((await assign('fixture-a|5mg')).rows[0].saved,true);
   assert.equal((await reports(customer)).rows.length,0);
   await db.query("update commerce_fulfillment_items set status='shipped' where invoice_id=$1",[order.id]);
   await db.query("update commerce_invoices set status='shipped' where id=$1",[order.id]);
   assert.equal((await reports(customer)).rows[0].report_id,'CERT-123');
   assert.equal((await reports(randomUUID())).rows.length,0);
   await assign('fixture-a|5mg',true);
   assert.equal((await reports(customer)).rows.length,0);

   await db.exec(read('20261122002100_recon_gift_packed_lot.sql'));
   await db.query("insert into commerce_fulfillment_items(invoice_id,variant_key,item,route,supplier_name) values($1,'gift-bac-3|3 mL',$2,'manual','') on conflict do nothing",[order.id,JSON.stringify({id:'gift-bac-3',size:'3 mL',name:'Complimentary Reconstitution Solution',qty:1})]);
   const giftLot=randomUUID();
   const addLot=(id,sku,code)=>db.query("insert into enterprise_inventory_lots(id,supplier_id,sku_key,lot_number,fulfillment_site,status,evidence_reference,reviewed_by,reviewed_at) values($1,$2,$3,$4,'US','released','intake-2','reviewer',now())",[id,supplier,sku,code]);
   const gift=(code,remove=false)=>db.query("select commerce_record_packed_lot($1,'gift-bac-3|3 mL',$2,$3) as saved",[order.id,code,remove]);
   await addLot(randomUUID(),'bac-10-10-ml','WRONG-LOT');
   assert.equal((await gift('WRONG-LOT')).rows[0].saved,false);
   await addLot(giftLot,'bac-3-3-ml','RECON-3');
   assert.equal((await gift('RECON-3')).rows[0].saved,true);
   assert.equal((await reports(customer)).rows.length,0);
   await db.query("insert into enterprise_quality_documents(lot_id,report_id,lab_name,storage_object_key,verification_url,status,publication_approved,reviewer,reviewed_at) values($1,'CERT-GIFT','Fixture Lab','gift.pdf','https://example.test/gift','verified',true,'reviewer',now())",[giftLot]);
   assert.equal((await reports(customer)).rows[0].variant_key,'gift-bac-3|3 mL');
   assert.equal((await reports(randomUUID())).rows.length,0);
   assert.equal((await gift('RECON-3',true)).rows[0].saved,true);
   await addLot(randomUUID(),'gift-bac-3-3-ml','RECON-3');
   assert.equal((await gift('RECON-3')).rows[0].saved,false);
   assert.equal((await reports(customer)).rows.length,0);

  });

  await t.test('US manual pilot links the exact released lot and reconciles a real paid receipt',async()=>{
   await db.exec(read('20261109231123_enterprise_atomic_inventory_reservation.sql'));
   await db.exec(read('20261109231602_enterprise_atomic_reservation_cancellation.sql'));
   await db.exec(read('20261122002000_manual_pilot_fulfillment.sql'));
   const supplier=randomUUID(),lot=randomUUID(),doc=randomUUID(),customer=randomUUID();
   await db.query("insert into suppliers(id,name) values($1,'Pilot fixture')",[supplier]);
   await db.query("insert into enterprise_inventory_lots(id,supplier_id,sku_key,lot_number,fulfillment_site,status,evidence_reference,reviewed_by,reviewed_at) values($1,$2,'tirzepatide-40mg','T40-01','US','released','verified-1','fixture',now())",[lot,supplier]);
   await db.query("update enterprise_inventory_lots set on_hand=5 where id=$1",[lot]);
   await db.query("insert into enterprise_quality_documents(id,lot_id,report_id,lab_name,storage_object_key,verification_url,status,publication_approved,reviewer,reviewed_at) values($1,$2,'TR-001','Pilot Lab','lab.pdf','https://example.test/lab','verified',true,'fixture',now())",[doc,lot]);
   const item={id:'tirzepatide',size:'40mg',qty:1},cat=[{id:item.id,name:'Tirzepatide',category:'injectables',variants:[{size:item.size,price:192.04}]}];
   const campaign={ends_at:new Date(Date.now()+600000).toISOString(),eligible_variants:['tirzepatide:40mg']};
   const order=await make({customer,items:[item],cat,campaign});
   await place(order);await pay(order);
   await db.query("insert into commerce_fulfillment_items(invoice_id,variant_key,item,route,supplier_name) values($1,'gift-bac-3|3 mL',$2,'manual','') on conflict do nothing",[order.id,JSON.stringify({id:'gift-bac-3',size:'3 mL',qty:1,campaign_gift:true})]);
   const save=data=>rpc('commerce_manual_pilot_save',[order.id,data]),state=()=>rpc('commerce_manual_pilot_state',[order.id]);
   const packed={revision:0,document_id:doc,lot_number:'T40-01',report_id:'TR-001',gift_lot_number:'G-0002'};
   const ship=()=>db.query("update commerce_invoices set status='shipped' where id=$1",[order.id]);
   const shipLine=()=>db.query("update commerce_fulfillment_items set status='shipped' where invoice_id=$1",[order.id]);
   const reports=owner=>db.query('select * from commerce_order_coas($1,array[$2::uuid])',[owner,order.id]);
   assert.equal((await state()).ready_to_ship,false);
   await assert.rejects(ship(),/verified lot report|Complete every supplier allocation/);await assert.rejects(shipLine(),/verified lot report/);
   await assert.rejects(save({...packed,gift_lot_number:null}),/gift lot/);
   await assert.rejects(save({...packed,document_id:randomUUID()}),/matching lot/);
   await assert.rejects(save(packed),/Gift lot must match/);
   const giftInventory=randomUUID();
   await db.query("insert into enterprise_inventory_lots(id,supplier_id,sku_key,lot_number,fulfillment_site,status,on_hand,evidence_reference,reviewed_by,reviewed_at) values($1,$2,'bac-3-3-ml','G-0002','US','released',1,'gift-intake','fixture',now())",[giftInventory,supplier]);
   await save(packed);assert.equal((await state()).record.profit_cents,null);
   assert.equal((await state()).ready_to_ship,true);
   assert.deepEqual((await db.query('select on_hand,reserved from enterprise_inventory_lots where id=$1',[giftInventory])).rows[0],{on_hand:1,reserved:1});
   await db.query("update enterprise_inventory_lots set status='hold' where id=$1",[giftInventory]);
   await assert.rejects(shipLine(),/verified lot report/);
   await db.query("update enterprise_inventory_lots set status='released' where id=$1",[giftInventory]);
   assert.equal((await reports(customer)).rows.length,0);
   await assert.rejects(save(packed),/revision/);
   await db.query("update enterprise_quality_documents set publication_approved=false where id=$1",[doc]);
   await assert.rejects(shipLine(),/verified lot report/);
   await db.query("update enterprise_quality_documents set publication_approved=true where id=$1",[doc]);
   assert.deepEqual((await db.query('select on_hand,reserved from enterprise_inventory_lots where id=$1',[lot])).rows[0],{on_hand:5,reserved:2});
   await shipLine();await ship();
   assert.deepEqual((await db.query('select on_hand,reserved from enterprise_inventory_lots where id=$1',[giftInventory])).rows[0],{on_hand:0,reserved:0});
   assert.deepEqual((await db.query('select on_hand,reserved from enterprise_inventory_lots where id=$1',[lot])).rows[0],{on_hand:3,reserved:0});
   const otherLot=randomUUID();
   await db.query("insert into enterprise_inventory_lots(id,supplier_id,sku_key,lot_number,fulfillment_site,status,on_hand,evidence_reference,reviewed_by,reviewed_at) values($1,$2,'tirzepatide-40mg','UNRELATED','US','released',1,'intake-3','fixture',now())",[otherLot,supplier]);
   await assert.rejects(rpc('commerce_record_packed_lot',[order.id,'tirzepatide|40mg','UNRELATED',false]),/managed pilot lots/);
   assert.equal((await reports(customer)).rows[0].report_id,packed.report_id);
   assert.equal((await reports(randomUUID())).rows.length,0);
   await save({...packed,revision:1,cost_reference:'FREIGHT-12',delivered_cost_cents:5000,processing_fee_cents:360,overhead_cents:1000,loss_allowance_cents:100});
   const reconciled=await state();
   assert.equal(reconciled.receipts_cents,order.total_cents-order.tax_cents);
   assert.equal(reconciled.record.profit_cents,reconciled.receipts_cents-6460);
   await assert.rejects(save({...packed,revision:2,gift_lot_number:'OTHER'}),/fixed after dispatch/);
   await refund(order);
   const refunded=await state();assert.equal(refunded.record.profit_cents,null);assert.equal(refunded.writable,false);
   const more=await make({customer:randomUUID(),items:[item],cat,campaign});await place(more);await pay(more);
   await db.query("update enterprise_inventory_lots set on_hand=1 where id=$1",[lot]);
   assert.equal((await rpc('commerce_manual_pilot_state',[more.id])).lots.some(row=>row.document_id===doc),false);
   await assert.rejects(rpc('commerce_manual_pilot_save',[more.id,{...packed,gift_lot_number:null}]),/stock is unavailable/);
   await db.query("update enterprise_inventory_lots set on_hand=2 where id=$1",[lot]);
   await rpc('commerce_manual_pilot_save',[more.id,{...packed,gift_lot_number:null}]);
   await refund(more);
   assert.deepEqual((await db.query('select on_hand,reserved from enterprise_inventory_lots where id=$1',[lot])).rows[0],{on_hand:2,reserved:0});
   const privileges=await db.query("select has_function_privilege('anon','public.commerce_manual_pilot_save(uuid,jsonb)','execute') as anon,has_function_privilege('authenticated','public.commerce_manual_pilot_state(uuid)','execute') as auth,has_table_privilege('service_role','public.commerce_manual_pilot_packs','insert') as raw");
   assert.deepEqual(privileges.rows[0],{anon:false,auth:false,raw:false});
  });

  await t.test('one merchandise invoice includes membership fee, activates on verified paid receipt',async()=>{
   for(const [plan,period,fee,rate] of [
     ['vip','monthly',1999,500],['vip','annual',19190,500],
     ['elite','monthly',9999,1000],['elite','annual',95990,1000]]){
    const customer=randomUUID(),addon={plan,period};
    const order=await make({customer,items:[{id:'fixture-a',size:'5mg',qty:1}],membershipAddon:addon});
    assert.equal(order.pricing.membership_addon.fee_cents,fee);
    assert.equal(order.pricing.membership_discount_bps,rate);
    assert.equal(order.pricing.coupon_discount_cents,0);
    assert.equal(order.pricing.membership_discount_cents,Math.round(9999*rate/10000));
    assert.equal(order.subtotal_cents,order.pricing.subtotal_cents+fee);
    assert.equal(order.membership_invoice_id,null);
    const forged=structuredClone(order);forged.pricing.membership_addon.fee_cents--;
    await assert.rejects(place(forged),/membership|price|Checkout|changed/i);
    await place(order);assert.equal(await count('commerce_receipts',order.id),0);
    assert.equal((await member(customer)).invoice_id,null);
    await pay(order);
    const m=await member(customer);assert.equal(m.plan,plan);assert.equal(m.invoice_id,order.id);
    assert.equal(await count('commerce_receipts',order.id),1);
    assert.equal((await db.query("select count(*)::int n from commerce_invoices where customer_id=$1 and kind='membership'",[customer])).rows[0].n,0);
    const term=(await db.query("select expires_at-starts_at as duration from commerce_memberships where invoice_id=$1",[order.id])).rows[0];
    assert.ok(term,'a membership term is created');
    if(plan==='elite')assert.equal((await db.query("select count(*)::int n from commerce_fulfillment_items where invoice_id=$1 and item->>'membership_gift'='true'",[order.id])).rows[0].n,1);
   }
  });
  await t.test('combined membership cannot duplicate, be falsely activated, or survive full refund',async()=>{
    const customer=randomUUID(),order=await make({customer,membershipAddon:{plan:'vip',period:'monthly'}});
    await place(order);
    const again=await make({customer,membershipAddon:{plan:'elite',period:'annual'}});
    await assert.rejects(place(again),/membership/i);
    assert.equal((await member(customer)).invoice_id,null);
    await pay(order);
    assert.equal((await member(customer)).plan,'vip');
    await assert.rejects(make({customer,membershipAddon:{plan:'elite',period:'monthly'}}),/membership/i);
    await refund(order);
    assert.equal((await member(customer)).invoice_id,null);
  });

  await t.test('current prepaid fees may use existing Rampex and Polygon payment attempt/receipt paths exactly once',async()=>{
   const card=await make({kind:'membership'});await place(card);const attempt=randomUUID();
   await rpc('commerce_begin_gateway_attempt',[attempt,card.id,card.customer_id,'sale','a'.repeat(64)]);
   await rpc('commerce_finish_gateway_attempt',[attempt,'ISOLATED-CARD-EVENT','approved','ISOLATED-CARD-TX',card.total_cents,'USD',null,null]);
   assert.equal((await member(card.customer_id)).invoice_id,card.id);assert.equal(await count('commerce_fulfillment_items',card.id),0);
   const crypto=await make({kind:'membership',plan:'elite',route:'crypto'});await place(crypto);assert.equal(crypto.total_cents,9999,'Crypto never discounts a membership fee');
   const now=Math.floor(Date.now()/1000),intent=await rpc('commerce_create_polygon_usdc_intent',[randomUUID(),crypto.id,crypto.customer_id,polygonTag,{chain_id:137,token:polygon.TOKEN,recipient,payer,amount_units:String(crypto.total_cents*10000),nonce:hash(),valid_after:now-60,valid_before:now+1800,start_block:'42'}]);
   const proof={chain_id:137,token:polygon.TOKEN,recipient,payer,nonce:intent.nonce,amount_units:intent.amount_units,tx_hash:hash(),log_index:1,block_number:'43',block_hash:hash(),block_timestamp:now+1,finalized_number:'44'};
   await rpc('commerce_finish_polygon_usdc_payment',[intent.attempt_id,polygonTag,proof]);await rpc('commerce_finish_polygon_usdc_payment',[intent.attempt_id,polygonTag,proof]);
   assert.equal((await member(crypto.customer_id)).invoice_id,crypto.id);assert.equal(await count('commerce_receipts',crypto.id),1);assert.equal(await count('commerce_fulfillment_items',crypto.id),0);
  });

  await t.test('welcome recon gift reaches fulfillment once per customer including bulk first purchases',async()=>{
   await db.exec(read('20261122001600_first_paid_order_bac.sql'));
   for(const route of ['card','interac'])for(const firstBulk of [false,true]){
    const customer=randomUUID();
    const cat=[{...catalog[0],variants:[{size:'5mg',price:10}]}];
    for(const first of [true,false]){
     const order=await make({customer,route,cat,bulk:first&&firstBulk,items:[{id:'fixture-a',size:'5mg',qty:first&&firstBulk?10:1}]});
     await place(order);await pay(order);
     const saved=await load(order.id);
     assert.equal(Boolean(saved.pricing.first_order_bac),first);
     const gifts=(await db.query("select item from commerce_fulfillment_items where invoice_id=$1 and variant_key='gift-bac-3|3 mL'",[order.id])).rows;
     assert.equal(gifts.length,first?1:0);
     assert.equal(saved.total_cents,order.total_cents);
    }
   }
  });

  await t.test('browser roles cannot mutate fees, benefits, priority or call financial validators directly',async()=>{
   const grants=(await db.query("select has_function_privilege('anon','public.commerce_place_checkout(jsonb)','EXECUTE') anon_place,has_function_privilege('authenticated','public.commerce_place_interac_checkout(jsonb)','EXECUTE') customer_place,has_function_privilege('service_role','public.commerce_place_checkout(jsonb)','EXECUTE') backend_place,has_function_privilege('service_role','commerce_internal.validate_membership_checkout(jsonb)','EXECUTE') backend_validator,has_table_privilege('authenticated','commerce_memberships','INSERT') customer_membership,has_table_privilege('service_role','commerce_invoices','UPDATE') direct_write")).rows[0];
   assert.deepEqual(grants,{anon_place:false,customer_place:false,backend_place:true,backend_validator:false,customer_membership:false,direct_write:false});
  });

  await t.test('SQL validates one merchandise offer and prevents automatic gifts on discounted checkout',async()=>{
   const existingMember=await enroll({plan:'vip'});
   const guarded=await make({customer:existingMember.customer_id});
   await db.exec(read('20261123000100_exclusive_merchandise_offers.sql'));
   await place(guarded);await pay(guarded);
   assert.equal((await load(guarded.id)).pricing.first_order_bac,undefined);
   const regular=await make();await place(regular);await pay(regular);
   assert.equal((await load(regular.id)).pricing.first_order_bac,true);

   const secondUnit={discount_bps:2500,eligible_variants:['fixture-a:5mg']};
   const options={items:[{id:'fixture-a',size:'5mg',qty:2}],secondUnit};
   await assert.rejects(place(await make(options)),/offer changed/);
   await db.exec("insert into public.commerce_second_unit_variants values ('fixture-a:5mg')");
   for(const route of ['card','interac','crypto']){
    const order=await make({...options,route});
    assert.equal(order.pricing.merchandise_offer,'second_unit');
    assert.equal(order.pricing.coupon_discount_cents,0);
    assert.equal(order.pricing.lines[0].qty,2);
    assert.equal(order.pricing.lines[0].second_unit_discounted_qty,1);
    const forged=structuredClone(order);forged.pricing.lines[0].second_unit_discounted_qty++;
    await assert.rejects(place(forged),/Second-unit line savings changed/);
    await place(order);
    assert.equal((await load(order.id)).total_cents,order.total_cents);
   }
  });
 }finally{await db.close();}
});
