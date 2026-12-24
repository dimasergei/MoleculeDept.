'use strict';
// Applies the commerce migration chain to a disposable PostgreSQL (PGlite), up to the newest checkout validators.
const fs=require('node:fs'),path=require('node:path');
const delivery=require('../../lib/delivery-options');
const read=name=>fs.readFileSync(path.join(__dirname,'../../supabase/migrations',name),'utf8');
const BASE=['20261110040926_manual_invoice_commerce.sql','20261110074742_payment_provider_options.sql','20261110164316_native_gateway_checkout.sql',
 '20261111013606_peptidepay_invoice_sessions.sql','20261110061306_invoice_notification_outbox.sql','20261111025932_direct_checkout_balances.sql','20261111163930_conversion_memberships_partners.sql',
 '20261111174353_partner_settings_supplier_queue.sql','20261111195957_unified_supplier_fulfillment.sql','20261111210000_single_supplier_per_order.sql',
 '20261112211215_rampex_order_payment_mapping.sql','20261112221052_rampex_multi_hosted.sql','20261113003946_rampex_stripe_only.sql','20261113030240_safe_checkout_cancellation.sql',
 '20261114211235_platinum_membership_benefits.sql','20261115090000_research_subscriptions.sql','20261116140000_unified_order_management.sql','20261116150000_purity_manual_fulfillment.sql'];
const PRICING=['20261117084413_pure_storefront_regular_pricing.sql','20261117192240_pure_canada_next_day_delivery.sql','20261117194109_pure_card_crypto_checkout.sql',
 '20261117221328_pure_stack_crypto_discount.sql','20261118020145_pure_generic_manual_fulfillment.sql','20261118070801_pure_interac_cad_checkout.sql'];
const LATER=['20261118180549_pure_membership_checkout.sql','20261118231100_pure_quantity_tiers.sql','20261118235500_pure_canadian_free_standard_shipping.sql',
 '20261119213000_pure_membership_only_stack.sql','20261119221500_pure_member_stack_tier_benefits.sql','20261119231000_pure_bulk_order_volume_tiers.sql'];
const NEWEST=['20261120103000_economy_shipping_lower_rates.sql','20261120115000_combined_member_checkout_validation.sql','20261120115500_combined_membership_lifecycle_part1.sql',
 '20261120120000_combined_membership_lifecycle_part2.sql','20261122000100_campaign_bac_fulfillment.sql','20261122000200_partner_commission_rates.sql','20261122000300_partner_chargebacks.sql',
 '20261122000400_storefront_reviews.sql','20261122000500_review_credit.sql','20261122000700_bogo_fulfillment.sql','20261122000800_blackfriday10_checkout.sql',
 '20261122001000_partner_first_order_discount.sql','20261122001100_bogo_shipping_threshold.sql','20261122001200_commerce_order_numbers.sql','20261122001300_compound_bulk_checkout.sql',
 '20261122001400_order_lot_coas.sql','20261122001500_shipping_thresholds.sql','20261122001700_catalog_bogo_eligibility.sql','20261122001900_bulk_offer_exclusivity.sql',
 '20261122002100_recon_gift_packed_lot.sql','20261109231123_enterprise_atomic_inventory_reservation.sql','20261109231602_enterprise_atomic_reservation_cancellation.sql',
 '20261122002000_manual_pilot_fulfillment.sql','20261122001600_first_paid_order_bac.sql','20261123000100_exclusive_merchandise_offers.sql'];
const apply=async(db,files)=>{for(const file of files){try{await db.exec(read(file));}catch(error){error.message=file+': '+error.message;throw error;}}};
async function commerceDatabase(db,{hosted,interac}){
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create schema commerce_internal;');
 await apply(db,BASE);
 await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,allowed_host,acceptance_reference,active,sale_scope,native_provider) values($1,'hosted_link','custom','Fixture Card','USD','Isolated business','Disposable verified payment fixture','getpurelabs.com','Isolated provider acceptance fixture',true,'goods','rampex')",[hosted]);
 await db.query("insert into commerce_gateway_accounts(method_id,provider,mode,account_tag,countries,rampex_provider) values($1,'rampex','live',$2,array['US','CA'],'hosted')",[hosted,'a'.repeat(64)]);
 await apply(db,PRICING);
 await db.exec("create schema cron;create table cron.job(jobname text primary key,schedule text,command text);create function cron.schedule(text,text,text) returns bigint language plpgsql as $$begin insert into cron.job values($1,$2,$3) on conflict(jobname) do update set schedule=$2,command=$3;return 1;end$$;create schema vault;create table vault.decrypted_secrets(name text,decrypted_secret text);create schema extensions;create function extensions.hmac(bytea,bytea,text) returns bytea language sql as $$select decode(repeat('a',64),'hex')$$;create schema net;create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 1::bigint$$;");
 await apply(db,['20261117193534_pure_direct_polygon_usdc.sql','20261117221400_pure_crypto_cancellation_requests.sql']);
 for(const option of delivery.defaults)await db.query('update commerce_delivery_options set label=$2,price_cents=$3,enabled=$4,description=$5 where id=$1',[option.id,option.label,option.price_cents,option.enabled,option.description]);
 await db.query("insert into commerce_payment_methods(id,kind,provider_key,label,currency,payee,instructions,acceptance_reference,active,sale_scope) values($1,'interac','interac','Fixture Interac','CAD','Fixture business','Disposable fixture: receiving@example.test','Isolated receiver approval',true,'goods')",[interac]);
 await apply(db,LATER);
 await db.exec('create table if not exists public.suppliers (id uuid primary key, name text not null)');
 await db.exec(read('20261109225035_enterprise_inventory_quality_foundation.sql'));
 await apply(db,NEWEST);
}
module.exports={apply,commerceDatabase};
