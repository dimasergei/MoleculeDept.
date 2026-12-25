'use strict';
const { orderThresholds } = require('./order-thresholds');
const cadShipping = require('./cad-shipping');
const holidaySale = require('./holiday-sale');
const { checkoutCampaign, campaignUnits } = require('./campaign-window');
const secondUnitOffer = require('./second-unit-offer');
const storefrontTerms=require('./storefront-terms');
const {createHash,randomUUID}=require('node:crypto');
const cosmeticPricing=require('./cosmetics-catalog');
const {storefrontCatalog}=require('./storefront-scope');
const base=require('./manual-commerce'),config=require('../config/checkout.json'),terms=require('../config/launch-commercial-terms.json');
const {normalizeCoupon,RETIRED_COUPON,CARD_TEST_COUPON}=require('./checkout-promotions');
const paymentPolicy=require('./pure-payment-policy');
const savings=require('./savings');
const INTERAC_VERSION='checkout-interac-cad-2026-11-v2';
const membershipBenefits=require('./membership-benefits');
const conversion=require('./conversion-pricing'),partners=require('./partner-program'),delivery=require('./delivery-options');
function capabilities(available,env){
 const method=available.find(m=>m.native_provider==='nmi');
 const c=method?gateway.configuration('nmi',env):null,ready=!!method&&!!c?.ready&&c.mode==='live';
 return{card:ready,card_method_id:ready?method.id:null,apple_pay:ready&&!!c.wallets.apple,google_pay:ready&&!!c.wallets.google};
}
function nmiPublicConfig(available,env){
 const method=available.find(m=>m.native_provider==='nmi');
 if(!method)return null;
 const c=gateway.configuration('nmi',env);
 return c.ready&&c.mode==='live'&&typeof c.tokenization_key==='string'
  ?{ready:true,method_id:method.id,tokenization_key:c.tokenization_key,three_ds:c.three_ds,wallets:{...c.wallets}}:null;
}
const gateway=require('./gateway-config'),options=require('./payment-provider-options');
const {parseBody,isAllowedOrigin,enforceRateLimit}=require('./checkout-security');
const {assertAdmin}=require('./admin-auth');
const guestCheckout=require('./guest-checkout');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
function checkoutCoupon(value, replay = false){
 const code=typeof value==='string'?value.trim().toUpperCase():value;
 // Only an existing invoice may replay its original coupon and request digest.
 if(replay&&code===RETIRED_COUPON)return {coupon:code};
 return typeof code==='string'&&partners.isReferralCode(code)?{coupon:'',affiliate_code:code}:{coupon:normalizeCoupon(value,true)};
}

const checked=r=>{if(r.error){if(r.error.message==='Finish or cancel the pending referred order first')fail(409,'Finish or cancel the pending referred order in your account first.');if(['P0001','23505','40001','PT409','23514','22023'].includes(r.error.code))fail(409,'The order, available balance or payment method changed. Refresh and review checkout again.');if(['P0002','PGRST116'].includes(r.error.code))fail(404,'Order not found.');fail(503,'Checkout is temporarily unavailable.');}return r.data;};
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const integer=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000000;
// Vercel overwrites this ingress header. Client-selected currencies, browser
// language and shipping addresses never authorize a different charge currency.
const settlementCurrency=req=>paymentPolicy.settlementCurrencyForCountry(require('./display-locale').country(req).country);
const publicConfig=req=>({...config,currency:settlementCurrency(req)});
function bindCurrency(record,req,method){
 if(paymentPolicy.kind(method)==='interac')return;
 record.request.checkout.currency=method.currency;
 record.request.checkout.currency_country=require('./display-locale').country(req).country;
 delete record.digest;record.digest=digest(record);
}

function usable(m,env){
 if(!paymentPolicy.accepted(m))return false;
 if(m.kind==='interac'||m.provider_key==='interac')return m.active&&paymentPolicy.kind(m)==='interac';
 if(!m.active||(m.native_provider==='pure_gateway'?!['USD','CAD'].includes(m.currency):m.currency!=='USD')||(!paymentPolicy.isUsdcProvider(m.native_provider)&&!['rampex','pure_gateway'].includes(m.native_provider)))return false;
 const config=gateway.configuration(m.native_provider,env);
 return config.ready&&config.mode==='live';
}
// Direct checkout alone can quote another settlement currency for goods.
// Repeat invoices and membership purchases keep their existing currency rules.
function directMethods(db,env,req,country=null,order={},spendCredit=false){
 const goodsOnly=(!order.kind||order.kind==='goods')&&!order.membership_addon&&order.research_builder_mode!=='member_stack';
 // Only a verified customer spending their USD ledger can opt in to USD card
 // settlement here. Keep real ingress and shipping countries on the invoice.
 // Delivery is US only. A US laboratory may still place the order from Canada.
 if(spendCredit&&(!goodsOnly||!storefrontCountries.includes(country)||
     !['CA','US'].includes(require('./display-locale').country(req).country)))
  fail(409,'Checkout is available for United States orders only.');
 const available=methods(db,env,country,spendCredit?'USD':settlementCurrency(req),{allowGoodsUsdc:goodsOnly});
 if(!cosmeticPricing.basket(order.items).cosmetics)return available;
 return available.then(list=>list.filter(m=>['interac','crypto'].includes(paymentPolicy.kind(m))));
}
async function methods(db,env,country=null,currency=null,{allowGoodsUsdc=false}={}){
 const rows=(checked(await db.from('commerce_payment_methods').select('*').order('display_order',{ascending:true}))||[]).filter(m=>usable(m,env)&&options.allowedFor(m,'goods'));
 if(!rows.length)return [];
 const accounts=rows.some(m=>paymentPolicy.kind(m)!=='interac')
  ?checked(await db.from('commerce_gateway_accounts').select('method_id,provider,mode,account_tag,countries,rampex_provider'))||[]:[];
 const available=[];
 for(const method of rows){
  if(paymentPolicy.kind(method)==='interac'){
   if((!country||country==='CA')&&!available.some(m=>paymentPolicy.kind(m)==='interac'))available.push({...method,countries:['CA']});
   continue;
  }
  const account=accounts.find(a=>a.method_id===method.id&&a.provider===method.native_provider&&a.mode==='live'&&a.account_tag===gateway.configuration(method.native_provider,env).account_tag);
  if(!account||!Array.isArray(account.countries)||!account.countries.length||country&&!account.countries.includes(country))continue;
  // Native USDC amounts always come from USD prices, even on a CAD storefront.
  // Preserve the trusted ingress country and the destination restrictions above.
  const usdGoods=allowGoodsUsdc&&currency==='CAD'&&paymentPolicy.isUsdcProvider(method.native_provider);
  const settlement=usdGoods?'USD':currency||method.currency;
  const route=gateway.configuration(method.native_provider,env);
  if(currency&&(!route.currencies.includes(settlement)||(method.native_provider!=='pure_gateway'&&method.currency!==settlement)))continue;
  const item={...method,...(usdGoods?{sale_scope:'goods'}:{}),currency:settlement,countries:account.countries,rampex_provider:account.rampex_provider,...(method.native_provider==='pure_gateway'?{gateway_origin:gateway.configuration('pure_gateway',env).origin}:{})};
  const paymentKind=paymentPolicy.kind(item),page=item.native_provider==='pure_gateway';
  // Preserve one method per USDC network and one Card route of each family.
  if(paymentKind&&!available.some(m=>paymentPolicy.kind(m)===paymentKind&&
    (paymentKind==='crypto'?m.native_provider===item.native_provider:(m.native_provider==='pure_gateway')===page)))available.push(item);
 }
 // When the payment page serves every destination another Card route serves, it takes the goods orders and that route keeps
 // only what the page does not offer (memberships). If it serves fewer destinations (e.g. no Canada) both stay listed.
 const stripe=available.find(m=>m.native_provider==='pure_gateway');
 if(stripe)
  for(let index=available.length-1;index>=0;index--){
   const m=available[index];
   if(m===stripe||paymentPolicy.kind(m)!=='card'||!m.countries.every(c=>stripe.countries.includes(c)))continue;
   if(options.allowedFor(m,'membership'))available[index]={...m,sale_scope:'membership'};else available.splice(index,1);
  }
 const order={card:0,crypto:1,interac:2},page=m=>['pure_gateway','polygon_usdc'].includes(m.native_provider)?0:1;
 return available.sort((a,b)=>order[paymentPolicy.kind(a)]-order[paymentPolicy.kind(b)]||page(a)-page(b));
}
function publicMethods(available){return available.map(paymentPolicy.publicMethod);}
const storefrontCountries=require('../config/storefront-scope.json').countries;
const storefrontCard=method=>method.native_provider==='pure_gateway'&&guestCheckout.methodAllowed(method);
function storefrontConfig(req,methods){
 return {version:config.version,currency:settlementCurrency(req),
  shipping_countries:storefrontCountries.filter(country=>methods.some(m=>m.countries.includes(country)))};
}
function storefrontDelivery(options,country){
 if(!storefrontCountries.includes(country))fail(400,'Shipping is available to United States addresses only.');
 const rates=delivery.countryRates(country);
 const eligible=options.filter(o=>o.kind==='shipping'&&o.enabled&&Number.isSafeInteger(rates[o.id]));
 const service=eligible.find(o=>o.id==='economy')||eligible.sort((a,b)=>rates[a.id]-rates[b.id]||a.id.localeCompare(b.id))[0];
 if(!service)fail(409,'Shipping is unavailable for this destination.');
 return {shipping:service.id,extras:[]};
}
function checkStorefrontCode(code,pricing){
 if(code&&!(pricing.coupon_discount_cents>0))fail(400,'That code does not apply to this order.');
}
function appliedCredit(total,balance){
 if(!integer(balance)||balance<1)fail(409,'No store credit is available. Claim a gift card or turn off gift credit to continue.');
 // Avoid stranding an order with a card remainder below the payment minimum.
 const applied=balance>=total?total:Math.min(balance,total-50);
 if(applied<1)fail(409,'Gift credit cannot be applied to this amount.');
 return applied;
}
function storefrontContact(body,request){
 const checkout=request.checkout;
 for(const key of ['email_opt_in','sms_opt_in','billing_same']){
  if(body[key]!==undefined&&typeof body[key]!=='boolean')fail(400,'Review your checkout preferences.');
 }
 checkout.email_opt_in=body.email_opt_in===true;
 if(body.billing_same===undefined&&body.billing_address)checkout.billing_same=false;
 const phone=body.contact_phone??'';
 if(typeof phone!=='string'||phone.length>30)fail(400,'Enter a valid phone number.');
 const number=phone.replace(/[(). -]/g,'');
 if(number||checkout.sms_opt_in){
  if(!/^\+?[1-9]\d{6,14}$/.test(number))fail(400,'Enter a valid phone number.');
  checkout.contact_phone=number;
 }
 if(!checkout.billing_same){
  if(!body.billing_address||typeof body.billing_address!=='object'||Array.isArray(body.billing_address))fail(400,'Enter the billing address.');
  checkout.billing_address=base.invoiceAddress(body.billing_address);
 }
}
// The customer chooses monthly delivery in the bag and confirms its terms with the order. `renewal` comes only from the
// signed worker (lib/monthly-orders.js), never from a web request.
function monthlyOrder(body,request,renewal){
 if(body.monthly!==undefined&&typeof body.monthly!=='boolean')fail(400,'Choose one-time or monthly delivery.');
 if(!body.monthly)return;
 if(body.monthly_consent!==true)fail(400,'Accept the monthly delivery terms to continue.');
 if(body.use_credit!==false)fail(400,'Store credit cannot pay for monthly orders. Turn off store credit or choose one-time delivery.');
 request.monthly={terms:savings.config.monthly.terms,interval:'month'};
 if(renewal)request.monthly_order_of=renewal.of;
}
function catalogForReplay(catalog,existing){
 if(existing?.kind!=='goods'||!existing.checkout_version)return catalog;
 const items=existing.request_data?.items;
 if(!Array.isArray(items)||!items.length)fail(409,'This order reference is already in use. Open the existing order from your account.');
 const historical=new Map();
 for(const item of items){
  if(!Number.isSafeInteger(item.unit_price_usd_cents)||item.unit_price_usd_cents<1||item.unit_price_usd_cents>1000000)
   fail(409,'This order reference is already in use. Open the existing order from your account.');
  const current=catalog.find(p=>p.id===item.id);
  // The accepted invoice is the authority for its original names and prices.
  // Re-run the normal input validation against that snapshot, then compare the
  // original request digest; changed quantities, address or method still fail.
  const product=historical.get(item.id)||{...current,id:item.id,name:item.name,category:current?.category||'injectables',variants:[]};
  const price=item.unit_price_usd_cents/100;
  product.variants.push({...current?.variants.find(v=>v.size===item.size),size:item.size,price,bulk_price:price,invoice_replay:true});
  historical.set(item.id,product);
 }
 return [...historical.values()];
}
async function balances(db,uid){return checked(await db.from('commerce_balance_accounts').select('points,credit_cents').eq('customer_id',uid).maybeSingle())||{points:0,credit_cents:0};}
async function cardTestAccess(db,user,record,method){
 if(record.request.checkout.coupon!==CARD_TEST_COUPON)return false;
 if(!user)fail(400,'That coupon code is not available.');
 if(method.native_provider!=='pure_gateway'||method.currency!=='USD')fail(400,'Choose Credit/Debit card to use CARDTEST.');
 const grant=checked(await db.from('commerce_card_test_entitlements').select('expires_at,redeemed_invoice_id').eq('customer_id',user.id).maybeSingle());
 if(!grant||grant.redeemed_invoice_id||!(Date.parse(grant.expires_at)>Date.now()))fail(400,'That coupon code is not available.');
 return true;
}
async function normalize(db,user,body,catalog,replay=false){
 if(body.checkout_version!==config.version||!UUID.test(body.method_id||'')||!integer(body.points??0)||!integer(body.credit_cents??0))fail(400,'Review the current checkout options.');
 let record;
 // The catalog/address validator is shared with historical orders; this facade never writes a request.
 await base.requestInvoice({rpc:async(name,args)=>{record=args.p_data;return{data:{}};}},user,{...body,terms_version:terms.version},catalog,{direct:true});
 if(record.kind==='goods'&&cosmeticPricing.basket(record.request.items).research)record.request.research_use_confirmed=true;
 if(body.membership_addon!==undefined){
   if(record.kind!=='goods'||body.bulk_order===true||body.research_builder_mode==='member_stack'||record.request.research_builder_mode==='member_stack')
     fail(400,'Membership can be added to a normal merchandise order.');
   const addon=body.membership_addon;
   if(!addon||typeof addon!=='object'||Array.isArray(addon)||!['vip','elite'].includes(addon.plan)||
     !['monthly','annual'].includes(addon.period)||Object.keys(addon).sort().join(',')!=='period,plan')
     fail(400,'Choose a current PURE WHITE or PURE BLACK membership.');
   record.request.membership_addon={plan:addon.plan,period:addon.period};
 }
 if(body.bulk_order===true){if(record.kind!=='goods')fail(400,'Bulk orders require products.');record.request.bulk_order=true;}
 else if(body.bulk_order!==undefined&&body.bulk_order!==false)fail(400,'Invalid order type.');
 if(body.research_builder!==undefined&&body.research_builder!==false)fail(409,'Use the current Member Stack checkout.');
 if(record.request.research_builder_mode==='member_stack'){
   if(record.kind!=='goods'||record.request.address.country!=='US'||body.bulk_order===true)fail(409,'Member Stack requires US delivery.');
   if(body.points||body.credit_cents||body.coupon)fail(400,'Member Stack cannot combine with coupons or redemptions.');
   const selected=delivery.selection(body.delivery);
   if(!['standard','express'].includes(selected.shipping)||selected.extras.length)fail(400,'Choose the included Member Stack delivery method.');
 }
 if(body.research_plan_id!==undefined)fail(400,'Member Stack does not have a separate subscription.');
 record.request.checkout={version:config.version,method_id:body.method_id,points:body.points||0,credit_cents:body.credit_cents||0,...checkoutCoupon(body.coupon,replay),delivery:delivery.selection(body.delivery),
  sms_opt_in:body.sms_opt_in===true,billing_same:body.billing_same!==false};
 if(record.request.bulk_order&&record.request.address.country==='US')record.request.checkout.delivery.shipping='express';
 if(record.kind==='goods'&&typeof body.phone==='string'){
  const phone=body.phone.trim();if(phone.length>30||phone.length<7||!/^[0-9+(). -]+$/.test(phone))fail(400,'Enter a valid order contact telephone number.');
  record.request.phone=phone;
 }
 delete record.digest;record.digest=digest(record);return record;
}
function memberStackPrice(record,method,membership,deliveryOptions,fx=null){
  if(!membership?.invoice_id||!['vip','elite'].includes(membership.plan))fail(403,'An active PURE membership is required to purchase a Member Stack.');
  if(record.kind!=='goods'||record.request.address.country!=='US'||record.request.bulk_order===true||
     record.request.checkout.coupon||record.request.checkout.points||record.request.checkout.credit_cents||
     !['card','crypto'].includes(paymentPolicy.kind(method)))fail(409,'Member Stack accepts Card or Crypto for US delivery only.');
  const selected=record.request.checkout.delivery;
  const benefits=require('./research-builder-pricing').tierBenefits[membership.plan];
  if(selected.shipping!==benefits.shipping||selected.extras.length)
    fail(400,'Select the included '+benefits.shipping+' shipping for your membership tier.');
  const cadPayment=method.currency==='CAD';
  if(cadPayment&&!require('./storefront-fx').schedule(fx))fail(409,'Refresh your current Member Stack price.');
  const pricing=base.priceLines(record.request.items,'member',cadPayment?'CAD':'USD',cadPayment?fx.fx_ppm:1000000);
  if(pricing.lines.length!==4||new Set(pricing.lines.map(x=>x.id)).size!==4||pricing.lines.some(x=>x.qty!==1))fail(400,'Choose four unique compounds.');
  pricing.lines=pricing.lines.map(line=>{
    const discount=Math.floor(line.gross_cents*benefits.discount_bps/10000);
    return {...line,discount_cents:discount,discount_bps:benefits.discount_bps,discount_reason:'member_stack',
      membership_discount_cents:0,coupon_discount_cents:0,crypto_discount_cents:0,bogo_free_units:0,
      line_total_cents:line.gross_cents-discount};
  });
  pricing.discount_cents=pricing.lines.reduce((n,x)=>n+x.discount_cents,0);
  const deliveryQuote={...delivery.price(selected,false,deliveryOptions,'US'),...(cadPayment?{currency:'CAD'}:{}),shipping_cents:0,extras:[],extras_cents:0,total_cents:0};
  Object.assign(pricing,{delivery:deliveryQuote,checkout_version:config.version,conversion_version:conversion.config.version,
    billing_period:null,billing_mode:'member_purchase',automatic_renewal:false,research_builder_pricing_version:'pure-member-stack-2026-11-v2',
    membership_plan:null,membership_name:null,membership_discount_bps:0,membership_discount_cents:0,
    membership_benefits:{free_shipping:false,priority_fulfillment:false,free_bac_water_3ml:false},
    coupon_code:'',coupon_discount_cents:0,promotion_version:config.promotions.version,bogo_free_units:0,
    payment_discount_version:paymentPolicy.VERSION,crypto_discount_eligible:false,crypto_discount_suppressed_for_balance:false,
    crypto_discount_cents:0,discount_source:'member_stack',redeemed_points:0,credit_cents:0,
    usd_earned_points_basis_cents:0,
    bundled_items:[{id:'gift-bac-3',name:'Reconstitution Solution',size:'3 mL',qty:1,unit_price_cents:0,line_total_cents:0}],
    shipping_note:'US '+benefits.shipping+' shipping and Reconstitution Solution 3mL are included with this Member Stack purchase.'});
  if(cadPayment){
    const {token,...metadata}=fx;pricing.fx=metadata;
    const subtotal=record.request.items.reduce((sum,item)=>sum+item.unit_price_usd_cents,0);
    const savings=record.request.items.reduce((sum,item)=>sum+Math.floor(item.unit_price_usd_cents*benefits.discount_bps/10000),0);
    pricing.usd_basis={currency:'USD',subtotal_cents:subtotal,coupon_discount_cents:0,membership_discount_cents:0,merchandise_cents:subtotal-savings};
  }
  return {pricing,subtotal_cents:pricing.subtotal_cents,discount_cents:pricing.discount_cents,shipping_cents:0,tax_cents:0,
    total_cents:pricing.subtotal_cents-pricing.discount_cents,points_redeemed:0,credit_redeemed_cents:0,earned_points:0,
    membership_invoice_id:membership?.invoice_id||null,method_version:method.version,currency:cadPayment?'CAD':'USD',method_id:method.id,
    ...(cadPayment?{payment_currency:'CAD',manual_transfer:false,fx_quote:fx.token}:{}),
    total_cad_cents:cadPayment?pricing.subtotal_cents-pricing.discount_cents:undefined};
}
function applyBulkSavings(pricing,request){
 if(request.bulk_order!==true)return false;
 const counts=new Map();
 for(const item of request.items)counts.set(item.id,(counts.get(item.id)||0)+item.qty);
 const units=[...counts.values()].reduce((sum,count)=>sum+count,0);
 const bulk=require('../quantity-pricing');
 if([...counts.values()].some(count=>count<10))fail(400,'Bulk orders require 10 units of each compound. Strengths of the same compound count together.');
 pricing.quantity_discount_version=bulk.VERSION;
 pricing.bulk_unit_count=units;
 pricing.quantity_discount_cents=0;
 pricing.membership_discount_cents=0;
 pricing.coupon_discount_cents=0;
 pricing.lines=pricing.lines.map(line=>{
  const count=counts.get(line.id),rate=bulk.bulkRate(count);
  const discount=bulk.bulkDiscountCents(line.gross_cents,count);
  pricing.quantity_discount_cents+=discount;
  return {...line,discount_cents:discount,discount_bps:rate,discount_reason:count>=50?'bulk_50':'bulk_10',
   quantity_discount_cents:discount,membership_discount_cents:0,coupon_discount_cents:0,crypto_discount_cents:0,
   line_total_cents:line.gross_cents-discount};
 });
 pricing.discount_cents=pricing.quantity_discount_cents;
 return true;
}
function checkBulkCoupon(request) {
 if(request.bulk_order&&(request.checkout.coupon||request.checkout.affiliate_code))fail(400,'Bulk pricing cannot be combined with coupon or partner codes.');
}
// Only the signed first-touch cookie or a manually entered code can identify a partner.
async function checkoutReferral(db,user,request,cookieCode,now=Date.now()) {
 checkBulkCoupon(request);
 const explicit=request.checkout.affiliate_code;
 if(!user&&!explicit&&!cookieCode)return null;
 const resolve=code=>user?partners.referral(db,user.id,code,user.email):partners.lookup(db,code);
 if(explicit&&holidaySale.active(now)){
  const activation=await partners.lookup(db,explicit,user?.id);
  if(!activation)fail(400,'This partner code is not available.');
  // Discount activation and commission attribution are separate. A returning
  // customer can enter an active code without changing the existing partner.
  request.checkout={...request.checkout,coupon:holidaySale.config.promo_code,
   holiday_activation:{code:explicit,partner_id:activation.customer_id}};
  delete request.checkout.affiliate_code;
  let neutral=await resolve(cookieCode||explicit);
  if(!neutral&&cookieCode&&cookieCode!==explicit)neutral=await resolve(explicit);
  return user||!neutral?neutral:{...neutral,first_order:true};
 }
 let partner=await resolve(cookieCode||explicit);
 if(explicit&&cookieCode&&explicit!==cookieCode){
  if(!partner)partner=await resolve(explicit);
  else if(partner.first_order!==false){
   const alias=await partners.lookup(db,explicit,user?.id);
   if(!alias||alias.customer_id!==partner.customer_id)fail(400,'A different partner link is already associated with this visit.');
   partner={...partner,code:alias.code};
  }
 }
 return user||!partner?partner:{...partner,first_order:true};
}
function pricePartnerVisit(record,method,membership,balance,referral,deliveryOptions,fx,secondUnit,allowAutomatic,cardTest=false,campaign=null,shippingFx=null,now=Date.now()) {
 const checkout=record.request.checkout;
 const standard=price(record,method,membership,balance,referral,deliveryOptions,fx,secondUnit,cardTest,campaign,shippingFx,now);
 if(allowAutomatic&&referral?.first_order&&!checkout.affiliate_code&&!holidaySale.isCode(checkout.coupon)&&!record.request.bulk_order&&!record.request.savings&&!record.request.research_builder_mode&&!standard.pricing.bogo_campaign){
  const effective={...checkout,coupon:'',affiliate_code:referral.code};
  try{
   const result=price({...record,request:{...record.request,checkout:effective}},method,membership,balance,referral,deliveryOptions,fx,secondUnit,cardTest,campaign,shippingFx,now);
   if(result.total_cents<standard.total_cents){
    record.request.checkout=effective;
    result.automatic_partner_offer=true;
    return result;
   }
  }catch(error){if(error.code!=='PARTNER_MINIMUM')throw error;}
 }
 return standard;
}
function price(record,method,membership,balance,referral=null,deliveryOptions=delivery.defaults,fx=null,secondUnit=null,cardTest=false,campaign=null,shippingFx=null,now=Date.now()){
 const goods=record.kind==='goods',basket=cosmeticPricing.basket(record.request.items);
 if(goods&&method.id!==null&&basket.cosmetics&&
    !['interac','crypto'].includes(paymentPolicy.kind(method)))fail(409,'This payment method is unavailable for cosmetics.');
 checkBulkCoupon(record.request);
 if(cardTest&&(!goods||membership||record.request.membership_addon||record.request.research_builder_mode||record.request.checkout.points||record.request.checkout.credit_cents))
  fail(400,'CARDTEST requires a regular order without membership or account balance.');
  if(record.request.research_builder_mode==='member_stack')return memberStackPrice(record,method,membership,deliveryOptions,fx);
 if(!goods&&record.kind!=='membership'||record.request.research_builder===true||record.request.subscription===true)fail(409,'Automatic subscription payments are not connected.');
 if(!config.shipping_countries.includes(record.request.address.country))fail(400,'Checkout is unavailable for the selected country.');
 if(!options.allowedFor(method,record.kind))fail(409,'This payment method does not support this purchase.');
 if(!goods&&membership)fail(409,'Your membership is already active. You can purchase another term after it expires.');
 const membershipAddon=goods?record.request.membership_addon:null;
 if(membershipAddon&&(membership||record.request.bulk_order||record.request.research_builder_mode==='member_stack'))
   fail(409,'Your membership purchase is already active or this purchase type cannot combine.');
 const effectiveMember=membershipAddon?{plan:membershipAddon.plan,invoice_id:null}:membership;
 const interac=paymentPolicy.kind(method)==='interac',cadPayment=method.currency==='CAD';
 if(cadPayment&&(!fx||!Number.isSafeInteger(fx.fx_ppm)||fx.fx_ppm<100000||fx.fx_ppm>10000000))fail(409,'Your price changed. Refresh the total before placing your order.');
 if(interac&&record.request.address.country!=='CA')fail(409,'Interac is available for Canadian addresses only.');
 const cad=amount=>Math.round(amount*fx.fx_ppm/1000000);
 const pricing=base.priceLines(record.request.items,'member',cadPayment?'CAD':'USD',cadPayment?fx.fx_ppm:1000000);
 const points=record.request.checkout.points,credit=record.request.checkout.credit_cents;
 if(!integer(points)||!integer(credit))fail(400,'Invalid account redemption.');
 if(!goods&&(points||credit||(record.request.checkout.coupon||record.request.checkout.affiliate_code)))fail(400,'Membership fees cannot use coupons, points or store credit.');
 if(cadPayment&&(points!==0||credit!==0))fail(409,'Account balances cannot be applied to this payment. Remove points and store credit to continue. Your balances remain available.');
 if(points&&(points<config.minimum_points_redemption||points>Math.max(0,balance.points)))fail(409,'Use at least 100 points, up to your available points balance.');
 if(credit>balance.credit_cents)fail(409,'The requested store credit exceeds your available balance.');
 let deliveryQuote=null,usdBasis=null;
 if(goods){
  const affiliateCode=record.request.checkout.affiliate_code;
  if(affiliateCode&&(!referral?.first_order||referral.code!==affiliateCode||record.request.bulk_order))
   fail(400,'This affiliate code is unavailable for this order.');
  const affiliateRate=affiliateCode?referral.customer_discount_bps??conversion.config.partner.customer_discount_bps:0;
  const holiday=holidaySale.snapshot(pricing,record.request,shippingFx||fx,now);
  const applyMerchandiseOffers=quote=>{
   membershipBenefits.apply(quote,effectiveMember,record.request.checkout.coupon,affiliateRate,cardTest,holiday);
   if(!basket.research)quote.membership_benefits.free_bac_water_3ml=false;
   const bulk=applyBulkSavings(quote,record.request);
   secondUnitOffer.choose(quote,record.request,secondUnit);
   quote.merchandise_offer=bulk?'bulk':quote.second_unit_discount_cents?'second_unit':quote.membership_discount_cents?'membership':quote.coupon_discount_cents?(affiliateCode?'affiliate':'coupon'):'none';
   return bulk;
  };
  const qualifiedBulk=applyMerchandiseOffers(pricing);
  paymentPolicy.applyDiscount(pricing,method,{excludeBulk:qualifiedBulk});
  if(referral)pricing.referral={partner_id:referral.customer_id,code:referral.code,first_order:referral.first_order};
  if(cadPayment){
   const usd=base.priceLines(record.request.items,'member');applyMerchandiseOffers(usd);
   usdBasis={currency:'USD',subtotal_cents:usd.subtotal_cents,coupon_discount_cents:usd.coupon_discount_cents,membership_discount_cents:usd.membership_discount_cents,merchandise_cents:usd.subtotal_cents-usd.discount_cents};
   if(usd.second_unit_discount_cents)usdBasis.second_unit_discount_cents=usd.second_unit_discount_cents;
   pricing.usd_basis=usdBasis;
  }
  const thresholds=()=>{
   const result=orderThresholds(usdBasis?.merchandise_cents??(pricing.subtotal_cents-pricing.discount_cents),{
   // Historical invoices without a signed shipping snapshot use the original USD basis.
   shippingThreshold:config.legacy_unsigned_shipping_threshold_usd_cents,
   affiliateCodeEntered:!!affiliateCode,
   includesMembershipBac:false,
   // Solutions are only ever sold as their own line, never added to an order.
   allowCampaignGift:false,
   });
   if(shippingFx){
    pricing.shipping_policy=cadShipping.policy(pricing,cadPayment?'CAD':'USD',shippingFx);
    result.freeShipping=pricing.shipping_policy.merchandise_cents>=pricing.shipping_policy.threshold_cents;
   }
   return result;
  };
  const quoteDelivery=()=>membershipBenefits.deliveryQuote(delivery.price(record.request.checkout.delivery,
   thresholds().freeShipping,
   deliveryOptions,record.request.address.country),effectiveMember);
  deliveryQuote=quoteDelivery();
  if(qualifiedBulk&&record.request.address.country==='US')deliveryQuote={...deliveryQuote,shipping_cents:0,total_cents:deliveryQuote.extras_cents};
  if(pricing.crypto_discount_eligible&&points+credit>=pricing.subtotal_cents-pricing.discount_cents+deliveryQuote.total_cents){
   applyMerchandiseOffers(pricing);
   paymentPolicy.applyDiscount(pricing,method,{suppressForBalance:true});deliveryQuote=quoteDelivery();
  }
  if(cadPayment){
   const extras=deliveryQuote.extras.map(item=>({...item,amount_cents:cad(item.amount_cents)}));
   const shipping=cad(deliveryQuote.shipping_cents),extrasCents=extras.reduce((sum,item)=>sum+item.amount_cents,0);
   deliveryQuote={...deliveryQuote,currency:'CAD',shipping_cents:shipping,extras,extras_cents:extrasCents,total_cents:shipping+extrasCents};
  }
  const {bundledItems,campaignBac,affiliateError}=thresholds();
  if(affiliateError)throw Object.assign(Error(affiliateError),{status:400,code:'PARTNER_MINIMUM'});
  if(affiliateCode)pricing.affiliate_code=affiliateCode;
  if(bundledItems.length)pricing.bundled_items=bundledItems;
  if(campaignBac)pricing.campaign_bac=true;
  if(!cardTest&&!membershipAddon&&!affiliateCode&&pricing.merchandise_offer==='none'&&!record.request.checkout.coupon){
   const freeUnits=campaignUnits(pricing,record.request,campaign);
   if(freeUnits.length)pricing.bogo_campaign={ends_at:campaign.ends_at,free_units:freeUnits};
  }
 }else{
  // Memberships are individual prepaid fees; product and payment incentives never reduce them.
  pricing.lines=pricing.lines.map(line=>({...line,bogo_free_units:0,coupon_discount_cents:0,membership_discount_cents:0,crypto_discount_cents:0}));
  Object.assign(pricing,{coupon_code:'',coupon_discount_cents:0,membership_discount_cents:0,membership_discount_bps:0,membership_plan:null,
   membership_benefits:{free_shipping:false,priority_fulfillment:false,free_bac_water_3ml:false},bogo_free_units:0,crypto_discount_cents:0,
   crypto_discount_eligible:false,crypto_discount_suppressed_for_balance:false,payment_discount_version:paymentPolicy.VERSION,discount_source:'none',
   billing_mode:'prepaid',automatic_renewal:false});
 }
 if(membershipAddon){
   const feeUsd=require('./membership-payment').PLANS[membershipAddon.plan][membershipAddon.period];
   const fee=cadPayment?cad(feeUsd):feeUsd;
   pricing.membership_addon={plan:membershipAddon.plan,period:membershipAddon.period,fee_usd_cents:feeUsd,fee_cents:fee,
     name:membershipAddon.plan==='vip'?'PURE WHITE':'PURE BLACK',currency:cadPayment?'CAD':'USD'};
 }
 if(cadPayment){const {token,...metadata}=fx;pricing.fx=metadata;}
 const merchandise=pricing.subtotal_cents-pricing.discount_cents,shipping=deliveryQuote?.total_cents||0,addonFee=pricing.membership_addon?.fee_cents||0;
 pricing.delivery=deliveryQuote;
 if(points>merchandise||points+credit>merchandise+shipping)fail(400,'Redeemed value cannot exceed the order amount. Points apply to merchandise only.');
 const earningsBasis=goods?Math.max(0,(usdBasis?.merchandise_cents??merchandise)-points-credit):0;
 pricing.usd_earned_points_basis_cents=earningsBasis;
 pricing.checkout_version=interac?INTERAC_VERSION:config.version;pricing.billing_period=goods?null:record.request.billing_period;
 pricing.conversion_version=conversion.config.version;pricing.redeemed_points=points;pricing.credit_cents=credit;
 pricing.shipping_note=goods?(record.request.bulk_order&&record.request.address.country==='US'?'Free two-day US express shipping after dispatch.':deliveryQuote.membership_shipping?'Your membership includes this US delivery service.':config.shipping_note):null;
 return {pricing,subtotal_cents:pricing.subtotal_cents+addonFee,discount_cents:pricing.discount_cents,shipping_cents:shipping,tax_cents:0,total_cents:merchandise+addonFee+shipping-points-credit,
  points_redeemed:points,credit_redeemed_cents:credit,earned_points:goods&&!cardTest&&!record.request.checkout.guest?conversion.earnings(earningsBasis,effectiveMember):0,
  membership_invoice_id:goods?membership?.invoice_id||null:null,method_version:method.version,currency:cadPayment?'CAD':'USD',method_id:method.id,
  ...(cadPayment?{payment_currency:'CAD',manual_transfer:interac,fx_quote:fx.token}:{}),
  ...(shippingFx?cadShipping.quoteFields(pricing,cadPayment?'CAD':'USD',merchandise+addonFee+shipping-points-credit,shippingFx):{})};
}

async function handle(req,res,params,deps={}){
 const env=deps.env||process.env;res.setHeader('Cache-Control','no-store');res.setHeader('Vary','Authorization, Cookie');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');fail(405,'Method not allowed.');}
  const db=deps.db||require('./inventory-db').inventoryDb();
  const storefront=params.get('storefront')==='1';
  // The signed-in storefront checkout. Store credit is optional on it.
  const spendCredit=params.get('checkout')==='customer'&&params.get('balance')==='usd';
  if(spendCredit&&(storefront||req.method!=='POST'))fail(400,'Choose account checkout.');
  if(params.get('checkout')==='public'&&req.method==='GET'){
   let available=await directMethods(db,env,req);
   if(storefront){
    available=available.filter(storefrontCard).map(m=>({...m,countries:m.countries.filter(c=>storefrontCountries.includes(c))})).filter(m=>m.countries.length);
   }
   return res.status(200).json({config:storefront?storefrontConfig(req,available):publicConfig(req),terms:storefront?{version:terms.version}:storefrontTerms(),
    delivery_options:await delivery.load(db),shipping_zones:delivery.zones,
    capabilities:storefront?{card:guestCheckout.enabled(env)&&available.length>0}:capabilities(available,env),
    nmi:nmiPublicConfig(available,env),methods:publicMethods(available),
    payment_options:paymentPolicy.choices(available).filter(option=>!storefront||option.key==='card'&&option.status==='available'),
    guest_methods:guestCheckout.enabled(env)?available.filter(guestCheckout.methodAllowed).map(method=>method.id):[]});
  }
  if(storefront&&(params.get('checkout')!=='guest'||req.method!=='POST'))fail(400,'Choose guest checkout.');
  if(req.method==='POST'){
   if(!isAllowedOrigin(req.headers.origin,env.SITE_URL))fail(403,'Origin not allowed.');
   if(String(req.headers['content-type']||'').split(';')[0]!=='application/json')fail(415,'JSON required.');
  }
  if(params.get('checkout')==='cart'&&req.method==='POST')return await cartPreview(req,res,db,env,deps);
  if(params.get('checkout')==='admin'){
   await assertAdmin(req,{...deps,env,db});
   if(req.method!=='POST')fail(405,'Use POST.');const b=parseBody(req.body);
   if(b.action==='refund_balance'){
    if(!UUID.test(b.id||'')||!Number.isSafeInteger(b.version)||b.version<1||b.confirmed!==true)fail(400,'Confirm the full account-balance refund.');
    const result=checked(await db.rpc('commerce_refund_balance_order',{p_id:b.id,p_version:b.version,p_actor:'admin:'+randomUUID()}));
    try{await require('./invoice-notifications').dispatch(db,{invoiceId:b.id,env,limit:2,fetchImpl:deps.fetchImpl});}catch{}
    return res.status(200).json(result);
   }
   if(b.action!=='issue_credit'||!UUID.test(b.id||'')||!UUID.test(b.customer_id||'')||!Number.isSafeInteger(b.amount_cents)||b.amount_cents<1||b.amount_cents>100000||typeof b.reason!=='string'||b.reason.trim().length<12||b.reason.length>500)fail(400,'Enter a customer ID, an amount up to US$1,000 and an audit reason.');
   return res.status(200).json(checked(await db.rpc('commerce_issue_credit',{p_id:b.id,p_customer:b.customer_id,p_amount:b.amount_cents,p_reason:b.reason.trim(),p_actor:'admin:'+randomUUID()})));
  }
  const body=req.method==='POST'?parseBody(req.body):null;
  const guest=body?.guest===true;
  const rateLimit=deps.rateLimit||enforceRateLimit;
  if(spendCredit&&(guest||!['credit-estimate','quote','place'].includes(body.action)))
   fail(400,'Use your account to apply gift credit.');
  if(params.get('checkout')==='guest'&&body?.action==='wallet-estimate'){
   // The wallet sheet needs a destination-based preview before it can supply an address.
   // No guest identity, invoice, checkout credential or binding quote exists at this stage.
   if(req.headers.authorization!==undefined||body.guest!==undefined&&!guest)fail(400,'Choose guest checkout or sign in.');
   if(!guestCheckout.enabled(env))fail(503,'Guest checkout is temporarily unavailable.');
   if(body.checkout_version!==config.version||!UUID.test(body.method_id||'')||!['CA','US'].includes(body.country)||
      Object.keys(body).some(key=>!['action','guest','items','method_id','country','checkout_version','delivery','coupon'].includes(key)))
    fail(400,'Review the current wallet checkout options.');
   const selected=delivery.selection(body.delivery);
   if(selected.extras.length)fail(400,'Choose a shipping service without extras for express checkout.');
   // A non-binding total refreshes as items, destination and codes change.
   // Use a dedicated, short server-time window in the shared database limiter.
   // The separate IP and email limits for real orders below never rotate here.
   const estimateScope=storefront?'storefront-preview:'+Math.floor(Date.now()/10000):'wallet-estimate';
   await rateLimit(db,'guest-checkout-ip:'+estimateScope+':'+guestCheckout.networkKey(req,env),env.CHECKOUT_RATE_LIMIT_SECRET);
   return await cartPreview(req,res,db,env,deps,{guest:true,items:body.items,country:body.country,method_id:body.method_id,
    delivery:selected,coupon:body.coupon,storefront});
  }
  if(storefront&&!guest)fail(400,'Choose guest checkout.');
  let user,credential;
  if(guest){
   if(req.headers.authorization!==undefined)fail(400,'Choose guest checkout or sign in.');
   if(!guestCheckout.enabled(env))fail(503,'Guest checkout is temporarily unavailable.');
   if(!['quote','place'].includes(body.action)||typeof body.id!=='string'||!UUID.test(body.id))fail(400,'Invalid guest checkout reference.');
   // Authenticate the order credential before looking up a replay.
   if(body.action==='quote')guestCheckout.validatePurchase(body,checkoutCoupon(body.coupon));
   const email=guestCheckout.email(body.email);
   await rateLimit(db,'guest-checkout-ip:'+body.action+':'+guestCheckout.networkKey(req,env),env.CHECKOUT_RATE_LIMIT_SECRET);
   await rateLimit(db,'guest-checkout-email:'+body.action+':'+email,env.CHECKOUT_RATE_LIMIT_SECRET);
   credential=guestCheckout.readCredential(req,body.id,env);
   if(!credential){
    if(body.action==='place')fail(401,'This guest checkout session has expired. Review checkout again.');
    // An existing order may continue only with the credential that placed it.
    const exists=checked(await db.from('commerce_invoices').select('id').eq('id',body.id).maybeSingle());
    if(exists)fail(409,'Start a new checkout if you can no longer open this order.');
    credential=guestCheckout.createCredential(body.id,res,env);
   }
   user={id:credential.id,email};
  }else if(deps.renewal)user=deps.renewal.user;
  else{
   const token=/^Bearer ([A-Za-z0-9._~-]{20,8192})$/.exec(req.headers.authorization||'');if(!token)fail(401,'Sign in to check out.');
   const auth=await db.auth.getUser(token[1]);user=auth.data?.user;if(auth.error||!user?.email_confirmed_at||!user.email)fail(401,'Sign in with a verified email.');
  }
  if(spendCredit){
   if(body.checkout_version!==config.version||!UUID.test(body.method_id||'')||body.bulk_order||
      body.membership_addon!==undefined||body.research_builder_mode||body.points||body.kind&&body.kind!=='goods')
    fail(400,'Choose a regular product order to use gift credit.');
   if(body.action==='credit-estimate'){
    await rateLimit(db,'credit-preview:'+user.id+':'+Math.floor(Date.now()/10000),env.CHECKOUT_RATE_LIMIT_SECRET);
    return await cartPreview(req,res,db,env,deps,{storefront:true,items:body.items,country:body.country,
      method_id:body.method_id,delivery:{shipping:'economy',extras:[]},coupon:body.coupon,use_credit:body.use_credit,monthly:body.monthly},user);
   }
   if(!integer(body.credit_cents)||(body.use_credit===false?body.credit_cents!==0:body.credit_cents<1)||body.email!==user.email)
    fail(409,'Review the gift credit and email for your signed-in account.');
  }
  if(req.method==='GET'){
   const [available,b,events,membership,pending]=await Promise.all([directMethods(db,env,req),balances(db,user.id),db.from('commerce_balance_events').select('id,invoice_id,asset,delta,reason,created_at').eq('customer_id',user.id).order('created_at',{ascending:false}).limit(100),membershipBenefits.active(db,user.id),membershipBenefits.pending(db,user.id)]);
   return res.status(200).json({config:publicConfig(req),terms:storefrontTerms(),delivery_options:await delivery.load(db),shipping_zones:delivery.zones,capabilities:capabilities(available,env),nmi:nmiPublicConfig(available,env),methods:publicMethods(available),payment_options:paymentPolicy.choices(available),membership:membershipBenefits.publicMembership(membership),membership_pending:pending,balances:b,events:checked(events)||[]});
  }
  if(body.action==='cancel'){
   if(!UUID.test(body.id||'')||body.no_payment_sent!==true)fail(400,'Confirm that this order is unpaid before canceling.');
   const invoice=checked(await db.from('commerce_invoices').select('id,customer_id,kind,status,currency,total_cents,method_id,created_at').eq('id',body.id).eq('customer_id',user.id).maybeSingle());
   if(!invoice)fail(404,'Order not found.');
   if(invoice.status==='void')return res.status(200).json({id:body.id,status:'void',already_canceled:true});
   const done=await require('./commerce-cancellation').cancelCheckout(db,invoice,{customerId:user.id,env,fetchImpl:deps.fetchImpl||fetch});
   try{await require('./invoice-notifications').dispatch(db,{invoiceId:body.id,env,limit:2,fetchImpl:deps.fetchImpl});}catch{}
   return res.status(200).json(done);
  }
  if(!['quote','place'].includes(body.action))fail(400,'Unknown checkout action.');
  if(!guest)await rateLimit(db,'direct-checkout:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
  const catalog=deps.catalog||storefrontCatalog();
  if(!UUID.test(body.id||''))fail(400,'Invalid checkout reference.');
  const existing=body.action==='place'
   ?checked(await db.from('commerce_invoices').select('id,kind,status,request_digest,checkout_version,request_data,currency,total_cents').eq('id',body.id).eq('customer_id',user.id).maybeSingle())
   :null;
  const replay=!!existing?.checkout_version;
  if(guest&&body.action==='place')guestCheckout.validatePurchase(body,checkoutCoupon(body.coupon,replay));
  const record=await normalize(db,user,body,catalogForReplay(catalog,existing),replay);
  let storefrontOptions;
  if(storefront||spendCredit){
   storefrontContact(body,record.request);
   // A replay must use the accepted shipping service even after a rate change.
   if(replay)record.request.checkout.delivery=delivery.selection(existing.request_data.checkout.delivery);
   else{
    storefrontOptions=await delivery.load(db);
    record.request.checkout.delivery=storefrontDelivery(storefrontOptions,record.request.address.country);
   }
  }
  if(spendCredit){
   monthlyOrder(body,record.request,deps.renewal);
   // An accepted order already carries its lower unit prices.
   if(!replay)savings.apply(record.request);
   else if(existing.request_data?.savings)record.request.savings=existing.request_data.savings;
   if(record.request.monthly&&!replay)await require('./monthly-orders').ready(db);
   delete record.digest;record.digest=digest(record);
  }
  if(guest){record.request.checkout.guest=true;delete record.digest;record.digest=digest(record);}
  // Reopening an accepted order preserves its original currency and digest.
  // Append after guest identity exactly as the original quote did.
  if(existing?.request_data?.checkout?.currency){
   record.request.checkout.currency=existing.request_data.checkout.currency;
   record.request.checkout.currency_country=existing.request_data.checkout.currency_country;
   delete record.digest;record.digest=digest(record);
  }
  const requestedCoupon=record.request.checkout.affiliate_code||record.request.checkout.coupon;
  if(existing){
   if(existing.checkout_version===INTERAC_VERSION){
    if(existing.request_data?.checkout?.input_digest!==record.digest)fail(409,'This checkout reference is already in use.');
    return res.status(200).json({id:existing.id,status:existing.status,currency:existing.currency,total_cents:existing.total_cents,replayed:true,manual_transfer:true});
   }
   if(existing.checkout_version){if(existing.request_digest!==record.digest||existing.checkout_version!==config.version||guest&&!guestCheckout.isGuestInvoice(existing))fail(409,'This checkout reference is already in use.');return res.status(200).json({id:existing.id,status:existing.status,replayed:true});}
   fail(409,'This checkout reference is already in use.');
  }
  const m=(await directMethods(db,env,req,record.request.address.country,{...record.request,kind:record.kind},spendCredit)).find(m=>m.id===body.method_id);if(!m)fail(409,'This payment method is currently unavailable.');
  if((storefront||spendCredit)&&!storefrontCard(m))fail(409,'Choose an available card payment.');
  if(guest&&!guestCheckout.methodAllowed(m))fail(409,'Choose an available guest payment method.');
  bindCurrency(record,req,m);
  const interac=paymentPolicy.kind(m)==='interac',cadPayment=m.currency==='CAD';
  if(interac){
   record.request.checkout.input_digest=record.digest;
   record.request.preferred_payment={method_id:m.id,provider_key:'interac',label:m.label,currency:'CAD'};
   record.request.checkout.payment_kind='interac';record.request.checkout.payment_method_version=m.version;
   delete record.digest;record.digest=digest(record);
  }
  const cardTest=await cardTestAccess(db,user,record,m);
  const [balance,membership]=guest?[{points:0,credit_cents:0},null]:await Promise.all([balances(db,user.id),membershipBenefits.active(db,user.id)]);
  const cookieCode=cardTest?null:partners.readCookie(req.headers.cookie,env.CHECKOUT_RATE_LIMIT_SECRET);
  const offerTime=(typeof deps.now==='function'?deps.now():deps.now)??Date.now();
  const referral=!guest&&record.kind==='goods'&&!cardTest?await checkoutReferral(db,user,record.request,cookieCode,offerTime):null;
  const guestReferral=guest?await partners.guestAttribution(db,cookieCode):null;
  const fx=cadPayment?await (deps.interacFx||deps.shippingFx||require('./storefront-fx')).resolve({token:body.fx_quote,strict:body.action==='place',env,fetchImpl:deps.fetchImpl,now:deps.now}):null;
  const shippingFx=record.kind==='goods'&&record.request.research_builder_mode!=='member_stack'
   ?fx||await (deps.shippingFx||deps.interacFx||require('./storefront-fx')).resolve({token:body.shipping_fx_quote,strict:body.action==='place',env,fetchImpl:deps.fetchImpl,now:deps.now}):null;
  const [deliveryOptions,secondUnit]=await Promise.all([storefrontOptions||delivery.load(db),secondUnitOffer.available(db,catalog)]);
  const campaign=checkoutCampaign(env,typeof deps.now==='function'?deps.now():deps.now,catalog);
  const result=pricePartnerVisit(record,m,membership,balance,referral,deliveryOptions,fx,secondUnit,!!cookieCode,cardTest,campaign,shippingFx,offerTime);
  if(storefront||spendCredit)checkStorefrontCode(requestedCoupon,result.pricing);
  if(spendCredit&&body.use_credit===false&&result.total_cents<50)fail(400,'Your order total must be at least $0.50.');
  if(spendCredit&&body.use_credit!==false&&appliedCredit(result.total_cents+result.credit_redeemed_cents,balance.credit_cents)!==result.credit_redeemed_cents)
   fail(409,'Your gift credit or order changed. Refresh the total before placing your order.');
  if(guest&&result.total_cents<50)fail(400,'Your order total must be at least $0.50.');
  if(guestReferral)result.pricing.guest_referral=guestReferral;
  const quote=digest({...result,record_digest:record.digest});
  if(body.action==='quote'){
   if(guest)guestCheckout.credentialFor(body.id,res,env,credential.id).issue(interac?24*60*60:undefined);
   const publicResult=guestReferral?{...result,pricing:{...result.pricing}}:result;
   if(guestReferral)delete publicResult.pricing.guest_referral;
   const quoteConfig=spendCredit?{...storefrontConfig(req,[m]),currency:'USD'}:storefront?storefrontConfig(req,[m]):publicConfig(req);
   return res.status(200).json({...publicResult,quote,config:quoteConfig,requested_coupon:requestedCoupon});
  }
  if(body.quote!==quote)fail(409,'The total or account balance changed. Review the updated checkout.');
  const measurement=require('./mobile-funnel').checkoutAttribution(req,body,record);
  if(measurement)record.request.measurement=measurement;
  const attribution=require('./trybe-attribution').checkoutAttribution(req,record,env);
  if(attribution)record.request.attribution=attribution;
  if(interac){
   const current=(await methods(db,env,record.request.address.country,settlementCurrency(req))).find(method=>method.id===m.id);
   if(!current||paymentPolicy.kind(current)!=='interac'||current.version!==m.version||current.label!==m.label)fail(409,'The Interac receiving method changed. Review the updated checkout.');
   const out=checked(await db.rpc('commerce_place_interac_checkout',{p_data:{...record,...result,checkout_version:INTERAC_VERSION}}));
   try{await require('./invoice-notifications').dispatch(db,{invoiceId:out.id,env,limit:2,fetchImpl:deps.fetchImpl});}catch{}
   return res.status(out.replayed?200:201).json(out);
  }
  const out=checked(await db.rpc('commerce_place_checkout',{p_data:{...record,...result,checkout_version:config.version}}));
  try{await require('./invoice-notifications').dispatch(db,{invoiceId:out.id,env,limit:2,fetchImpl:deps.fetchImpl});}catch{}
  return res.status(201).json(out);
 }catch(e){const status=[400,401,403,404,405,409,413,415,429].includes(e.status)?e.status:503;return res.status(status).json({error:status===503?'Checkout could not be confirmed. Keep your order reference and check your orders before retrying.':e.message});}
}
async function cartPreview(req,res,db,env,deps,walletEstimate=null,creditUser=null){
 const body=walletEstimate||parseBody(req.body),catalog=deps.catalog||storefrontCatalog();
 const lines=base.itemsFromCatalog(body.items,catalog,{bulk:body.bulk_order===true}),available=await directMethods(db,env,req,body.country||'CA',body,!!creditUser);
 // A cart preview without an eligible selected method uses standard pricing.
 const quoteOnly={id:null,kind:'hosted_link',currency:settlementCurrency(req),sale_scope:'goods',label:'Order estimate',native_provider:null};
 let user=null,membership=null;
 const guest=body.guest===true;
 if(guest&&req.headers.authorization!==undefined)fail(400,'Choose guest checkout or sign in.');
 if(guest&&!guestCheckout.enabled(env))fail(503,'Guest checkout is temporarily unavailable.');
 if(creditUser){user=creditUser;membership=await membershipBenefits.active(db,user.id);}
 else if(req.headers.authorization){const token=/^Bearer ([A-Za-z0-9._~-]{20,8192})$/.exec(req.headers.authorization);if(!token)fail(401,'Sign in again.');const a=await db.auth.getUser(token[1]);if(a.error||!a.data?.user?.email_confirmed_at)fail(401,'Sign in again.');user=a.data.user;membership=await membershipBenefits.active(db,user.id);}
 const coupon=checkoutCoupon(body.coupon);
 if(guest)guestCheckout.validatePurchase(body,coupon);
 const method=(user||guest)&&body.method_id?available.find(m=>m.id===body.method_id&&(!guest||guestCheckout.methodAllowed(m))):
  user&&coupon.coupon===CARD_TEST_COUPON?available.find(m=>m.native_provider==='pure_gateway')||quoteOnly:quoteOnly;
 if(!method||walletEstimate&&method.native_provider!=='pure_gateway')fail(409,'This payment method is unavailable for the selected destination.');
 if(body.research_builder===true||body.subscription===true||body.kind&&body.kind!=='goods'||body.plan||body.billing_period)fail(409,'Use the membership checkout for a paid term. Automatic monthly research billing is not connected.');
 if(body.membership_addon!==undefined){
   const addon=body.membership_addon;
   if(body.bulk_order===true||body.research_builder_mode||!addon||typeof addon!=='object'||Array.isArray(addon)||
      !['vip','elite'].includes(addon.plan)||!['monthly','annual'].includes(addon.period)||
      Object.keys(addon).sort().join(',')!=='period,plan')fail(400,'Choose a valid PURE membership with regular merchandise.');
   if(membership)fail(409,'Your membership benefits are already active.');
 }
 if(body.bulk_order!==undefined&&typeof body.bulk_order!=='boolean')fail(400,'Invalid order type.');
 const record={kind:'goods',request:{items:lines,bulk_order:body.bulk_order===true,...(body.membership_addon?{membership_addon:{plan:body.membership_addon.plan,period:body.membership_addon.period}}:{}),address:{country:body.country||'CA'},checkout:{...coupon,points:0,credit_cents:0,delivery:delivery.selection(body.delivery),...(guest?{guest:true}:{})}}};
 if(record.request.bulk_order&&record.request.address.country==='US')record.request.checkout.delivery.shipping='express';
 if(creditUser){
  monthlyOrder({...body,monthly_consent:true},record.request);
  savings.apply(record.request);
  if(record.request.monthly)await require('./monthly-orders').ready(db);
 }
 bindCurrency(record,req,method);
 const fx=method.currency==='CAD'?await (deps.interacFx||deps.shippingFx||require('./storefront-fx')).resolve({token:body.fx_quote,strict:false,env,fetchImpl:deps.fetchImpl,now:deps.now}):null;
 const shippingFx=fx||await (deps.shippingFx||deps.interacFx||require('./storefront-fx')).resolve({token:body.shipping_fx_quote,strict:false,env,fetchImpl:deps.fetchImpl,now:deps.now});
 const cardTest=await cardTestAccess(db,user,record,method);
 const cookieCode=guest||cardTest?null:partners.readCookie(req.headers.cookie,env.CHECKOUT_RATE_LIMIT_SECRET);
 const offerTime=(typeof deps.now==='function'?deps.now():deps.now)??Date.now();
 const referral=guest||cardTest?null:await checkoutReferral(db,user,record.request,cookieCode,offerTime);
 const [deliveryOptions,secondUnit]=await Promise.all([delivery.load(db),secondUnitOffer.available(db,catalog)]);
 if(walletEstimate?.storefront)record.request.checkout.delivery=storefrontDelivery(deliveryOptions,body.country);
 const campaign=checkoutCampaign(env,typeof deps.now==='function'?deps.now():deps.now,catalog);
 const q=pricePartnerVisit(record,method,membership,{points:0,credit_cents:0},user||coupon.affiliate_code?referral:null,deliveryOptions,fx,secondUnit,!!(user&&cookieCode),cardTest,campaign,shippingFx,offerTime);
 if(walletEstimate){
  const {currency,shipping_cents,subtotal_cents,method_id}=q;
  if(walletEstimate.storefront)checkStorefrontCode(coupon.coupon,q.pricing);
  if(!Number.isSafeInteger(q.total_cents)||q.total_cents<50||q.total_cents>99999999)fail(400,'Check the order amount.');
  const balance=creditUser?await balances(db,creditUser.id):null;
  const credit=balance&&body.use_credit!==false?appliedCredit(q.total_cents,balance.credit_cents):0;
  let publishableKey=null;
  // Card totals remain usable when the express buttons cannot be shown.
  if(!creditUser)try{publishableKey=require('./pure-gateway').walletKey(env);}catch(cause){if(!walletEstimate.storefront)throw cause;}
  return res.status(200).json({currency,total_cents:q.total_cents-credit,shipping_cents,subtotal_cents,method_id,publishableKey,
   ...(creditUser?{account_email:creditUser.email,credit_redeemed_cents:credit,credit_balance_cents:balance.credit_cents}:{}),
   ...(walletEstimate.storefront?{discount_cents:q.discount_cents,tax_cents:q.tax_cents,requested_coupon:coupon.coupon,
    delivery:q.pricing.delivery.selection,pricing:{lines:q.pricing.lines.map(({id,size,gross_cents})=>({id,size,gross_cents}))}}:{})});
 }
 if(!user&&referral){
  delete q.pricing.referral;
  if(!coupon.coupon&&!record.request.bulk_order)q.partner_offer_pending=true;
 }
 const usdCryptoOnly=paymentPolicy.isUsdcProvider(method.native_provider)&&settlementCurrency(req)==='CAD';
 const membershipOffer=guest||usdCryptoOnly||cardTest||record.request.bulk_order||membership||record.request.membership_addon||coupon.affiliate_code||q.automatic_partner_offer?null:{currency:q.currency,plans:Object.fromEntries(['vip','elite'].map(plan=>{
  const withMembership=price(record,method,{plan,invoice_id:null},{points:0,credit_cents:0},referral,deliveryOptions,fx,secondUnit,false,null,shippingFx,offerTime);
  return [plan,{name:conversion.config.plans[plan].name,merchandise_savings_cents:Math.max(0,withMembership.discount_cents-q.discount_cents),
   shipping_savings_cents:Math.max(0,q.shipping_cents-withMembership.shipping_cents),total_savings_cents:Math.max(0,q.total_cents-withMembership.total_cents),
   earned_points:withMembership.earned_points}];
 }))};
 const threshold=q.free_shipping_threshold_cents;
 const giftThreshold=null;
 return res.status(200).json({...q,requested_coupon:coupon.affiliate_code||coupon.coupon,method_label:method.id?paymentPolicy.publicMethod(method).label:method.label,free_shipping_threshold_cents:threshold,recon_solution_threshold_cents:giftThreshold,shipping_note:q.pricing.shipping_note,estimate:true,sign_in_for_benefits:!user&&!guest,wallets:capabilities(available,env),membership:membershipBenefits.publicMembership(membership),membership_offer:membershipOffer,membership_savings_cents:q.pricing.membership_discount_cents,delivery_options:deliveryOptions});
}
module.exports={handle,price,normalize,member:membershipBenefits.active,usable,cartPreview,capabilities,nmiPublicConfig,methods,publicMethods,INTERAC_VERSION,settlementCurrency};
