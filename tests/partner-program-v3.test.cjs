'use strict';
// Partners who join now get the current rates. Partners from before keep theirs, in the ledger, at checkout and for payouts.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const program=require('../lib/partner-program'),checkout=require('../lib/direct-checkout'),delivery=require('../lib/delivery-options');
const {methods,fxQuote}=require('./holiday-sale-fixture.cjs');
const terms=require('../config/partner-program.json'),earlier=require('../config/conversion.json').partner;
const read=name=>readFileSync(join(__dirname,'../supabase/migrations',name),'utf8');
const between=(source,from,to)=>source.slice(source.indexOf(from),to?source.indexOf(to):undefined);
const member=name=>{const source=read('20261118180549_pure_membership_checkout.sql'),start=source.indexOf('create function commerce_internal.'+name+'(');return source.slice(start,source.indexOf('$$;',start)+3);};

async function database(){
 const db=new PGlite(),plain=sql=>sql.replace(/^(?:begin|commit);\s*$/gm,'');
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema commerce_internal;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create table public.store_orders(id uuid primary key,customer_email text,payment_status text);`);
 await db.exec(between(read('20261110040926_manual_invoice_commerce.sql'),'','create function public.commerce_request_invoice'));
 const partners=read('20261111163930_conversion_memberships_partners.sql'),banks=read('20261111174353_partner_settings_supplier_queue.sql');
 await db.exec(plain(partners.slice(0,partners.indexOf('create function public.commerce_join_partner'))));
 await db.exec(plain(banks.slice(0,banks.indexOf('create or replace function public.commerce_join_partner'))));
 await db.exec(between(partners,'create function public.commerce_refresh_partner','create function commerce_internal.membership_term'));
 await db.exec(between(partners,'create function public.commerce_partner_summary','-- Records an external payment'));
 await db.exec(`alter table commerce_partner_commissions drop constraint commerce_partner_commissions_rate_bps_check,
  add constraint commerce_partner_commissions_rate_bps_check check (rate_bps in (1000,2000,4000));`);
 await db.exec(read('20261202054000_partner_payout_batches_usdc.sql'));
 return db;
}
const v3=read('20261225130000_partner_program_v3.sql');

test('the settings match what the database gives a new partner',()=>{
 assert.match(v3,new RegExp(`values\\(p_customer,p_code,p_terms,${terms.first_order_bps},${terms.repeat_order_bps},${terms.customer_discount_bps}\\)`));
 assert.ok(v3.includes(terms.version));
 assert.deepEqual([earlier.first_order_bps,earlier.repeat_order_bps,earlier.customer_discount_bps],[4000,1000,2000]);
});

test('new and earlier partners each keep their own rates, discount and payout terms',{timeout:60000},async t=>{
 const db=await database(),old=randomUUID(),fresh=randomUUID();
 t.after(()=>db.close());
 const one=async(sql,values)=>(await db.query(sql,values)).rows[0];
 for(const [id,email] of [[old,'old@example.test'],[fresh,'fresh@example.test']])await db.query('insert into auth.users values($1,$2,now())',[id,email]);
 await db.query("insert into commerce_partners(customer_id,code,terms_version) values($1,'OLDCODE','partner-2026-11-v1')",[old]);
 await db.query("insert into commerce_partner_codes(code,partner_id) values('OLDCODE',$1)",[old]);
 // The checkout validator and the commission trigger as they stand in production.
 for(const option of await columns(db))await db.exec(option);
 await db.query('insert into commerce_payment_methods(id,kind,label,currency,payee,instructions,acceptance_reference,active,native_provider) values($1,$2,$3,$4,$5,$6,$7,true,$8)',[methods.card.id,'hosted_link','Card','USD','Fixture','Pay on the hosted page','fixture-reference',methods.card.native_provider]);
 for(const name of ['checkout_discount_parts'])await db.exec(member(name));
 await db.exec(read('20261122001500_shipping_thresholds.sql'));
 await db.exec(member('membership_delivery_quote'));
 await db.exec(read('20261123000100_exclusive_merchandise_offers.sql').split('-- Verify current offer totals')[0]);
 await db.exec(readFileSync(join(__dirname,'fixtures/holiday-checkout-validator-base.sql'),'utf8'));
 for(const name of ['20261209013029_cad_free_shipping_threshold.sql','20261210235000_flat_shipping_thresholds.sql','20261209015615_holiday_cad_tier_discounts.sql','20261209042510_guest_partner_attribution.sql'])await db.exec(read(name));
 if(!(await db.query("select 1 from pg_trigger where tgname='commerce_partner_order_transition'")).rows.length)await db.exec('create trigger commerce_partner_order_transition after update of status on commerce_invoices for each row execute function commerce_internal.partner_order_transition()');
 await db.exec(v3);

 await t.test('joining needs the current terms and never rewrites an earlier partner',async()=>{
  const enroll=(id,code,version)=>db.query('select commerce_join_partner($1,$2,$3)',[id,code,version]);
  for(const version of ['partner-2026-11-v1','partner-2026-12-v2',null])await assert.rejects(enroll(fresh,'NEWCODE',version),/Invalid enrollment/);
  await enroll(fresh,'NEWCODE',terms.version);await enroll(old,'OTHERCODE',terms.version);
  const rates=async id=>{const row=await one('select code,terms_version,first_order_bps,repeat_order_bps,customer_discount_bps from commerce_partners where customer_id=$1',[id]);return Object.values(row);};
  assert.deepEqual(await rates(fresh),['NEWCODE',terms.version,terms.first_order_bps,terms.repeat_order_bps,terms.customer_discount_bps]);
  assert.deepEqual(await rates(old),['OLDCODE','partner-2026-11-v1',4000,1000,2000]);
 });

 await t.test('checkout and the database agree on each partner’s customer discount',async()=>{
  for(const [id,code,bps] of [[fresh,'NEWCODE',terms.customer_discount_bps],[old,'OLDCODE',2000]]){
   const quote=await order({partner_id:id,code,bps});
   assert.equal(quote.discount_cents,20000*bps/10000);
   const check=data=>db.query('select commerce_internal.validate_membership_checkout($1)',[JSON.stringify(data)]);
   await check(quote);
   await assert.rejects(check(await order({partner_id:id,code,bps:bps===2000?1500:2000})));
  }
 });

 await t.test('the ledger pays each partner at the rate they accepted',async()=>{
  for(const [id,code,first,repeat] of [[fresh,'NEWCODE',terms.first_order_bps,terms.repeat_order_bps],[old,'OLDCODE',4000,1000]]){
   const buyer=randomUUID(),email=code.toLowerCase()+'-buyer@example.test',earned=[];
   for(const first_order of [true,false]){
    const invoice=randomUUID();
    await db.query('insert into auth.users values($1,$2,now()) on conflict do nothing',[buyer,email]);
    await ledgerInvoice(db,invoice,buyer,email,{referral:{partner_id:id,code,first_order}});
    await db.query("update commerce_invoices set status='paid',paid_at=now() where id=$1",[invoice]);
    earned.push(await one('select partner_id,basis_cents,rate_bps,amount_cents from commerce_partner_commissions where invoice_id=$1',[invoice]));
   }
   assert.deepEqual(earned.map(row=>[row.partner_id,row.rate_bps,row.amount_cents]),[[id,first,first],[id,repeat,repeat]]);
  }
 });

 await t.test('a payout choice needs the terms that partner joined on, and does not move them to other terms',async()=>{
  const save=(id,version)=>db.query('select commerce_partner_save_payout_preference($1,$2,$3,$4,true)',[id,'usdc_polygon','0x'+'1'.repeat(40),version]);
  await assert.rejects(save(fresh,'partner-2026-12-v2'),/current payout terms/);await assert.rejects(save(old,terms.version),/current payout terms/);
  await save(fresh,terms.version);await save(old,'partner-2026-12-v2');
  assert.equal((await one('select terms_version v from commerce_partners where customer_id=$1',[fresh])).v,terms.version);
  assert.equal((await one('select first_order_bps v from commerce_partners where customer_id=$1',[old])).v,4000);
 });
});

const wares=[{id:'partner-fixture',name:'Partner fixture',category:'injectables',variants:[{size:'5mg',price:200}]}];
async function order({partner_id,code,bps}){
 const method=methods.card,user={id:randomUUID(),email:'fixture@example.test'};
 const record=await checkout.normalize({},user,{id:randomUUID(),kind:'goods',method_id:method.id,checkout_version:require('../config/checkout.json').version,consent:true,research_use:true,name:'Fixture',coupon:code,
  items:[{id:'partner-fixture',size:'5mg',qty:1}],points:0,credit_cents:0,address:{line1:'123 Fixture Street',city:'Albany',region:'NY',postal_code:'12207',country:'US'},delivery:{shipping:'economy',extras:[]}},wares);
 assert.equal(record.request.checkout.affiliate_code,code);
 const priced=checkout.price(record,method,null,{points:0,credit_cents:0},{customer_id:partner_id,code,first_order:true,customer_discount_bps:bps},delivery.defaults,null,null,false,null,fxQuote());
 return {...record,...priced,checkout_version:require('../config/checkout.json').version};
}
const ledgerInvoice=(db,id,buyer,email,pricing)=>db.query(`insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,request_digest,request_data,status,checkout_version,currency,pricing,subtotal_cents,discount_cents,shipping_cents,tax_cents,total_cents,points_redeemed,credit_redeemed_cents)
 values($1,$2,$3,'Fixture','goods',$4,'{"checkout":{}}','accepted','checkout-2026-11-v8','USD',$5,10000,0,0,0,10000,0,0)`,[id,buyer,email,'0'.repeat(64),JSON.stringify(pricing)]);
async function columns(db){
 const has=async(table,column)=>(await db.query('select 1 from information_schema.columns where table_schema=$1 and table_name=$2 and column_name=$3',['public',table,column])).rows.length>0;
 const wanted={commerce_invoices:{checkout_version:'text',currency:'text',points_redeemed:'integer default 0',credit_redeemed_cents:'integer default 0',pricing:'jsonb',request_data:'jsonb',paid_at:'timestamptz',discount_cents:'integer default 0'},
  commerce_payment_methods:{provider_key:'text',native_provider:'text',currency:'text'}};
 const out=[];
 for(const [table,list] of Object.entries(wanted))for(const [name,type] of Object.entries(list))if(!await has(table,name))out.push(`alter table public.${table} add column ${name} ${type};`);
 out.push(`create table if not exists public.commerce_gateway_accounts(method_id uuid,provider text,rampex_provider text);
  create table if not exists public.commerce_delivery_options(id text primary key,kind text,label text,price_cents integer,enabled boolean,description text);
  create table if not exists public.commerce_memberships(invoice_id uuid,plan text);
  create or replace function commerce_internal.active_paid_membership(uuid,timestamptz) returns public.commerce_memberships language sql stable as $$select null::public.commerce_memberships$$;`);
 for(const row of delivery.defaults)out.push(`insert into commerce_delivery_options values(${[row.id,row.kind,row.label].map(value=>`'${value.replaceAll("'","''")}'`).join(',')},${row.price_cents},${row.enabled},'');`);
 return out;
}
