'use strict';
const brand = require('../config/brand.json');
// The gateway opens one Stripe PaymentIntent per accepted invoice. Card details are collected on its
// hosted page. Eligible wallets can also confirm the same intent through Stripe.js on the storefront.
// PURE never sees card data. The payment gateway is responsible for verifying settlement: it
// reads the real state from Stripe and sends PURE a signed message (verifyPing) with the facts. PURE records a
// payment only from such a signed message, or from the page's status answer when PURE asks for it (customer
// return, admin reconcile). A redirect or a browser query string proves nothing.
const {createHmac,createHash,timingSafeEqual}=require('node:crypto');
const {CARD_TEST_COUPON}=require('./checkout-promotions');
const error=(status,message)=>Object.assign(Error(message),{status});
const PAYMENT=/^pi_[A-Za-z0-9_]{6,120}$/,CHARGE=/^(?:ch|py)_[A-Za-z0-9]{6,100}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const LOCAL_HOSTS=new Set(['localhost','127.0.0.1']);
const SITE_FALLBACK=brand.origin;
const PING_EVENTS=['succeeded','failed','refunded','canceled'];
const REFUND=/^re_[A-Za-z0-9]{6,120}$/;
const ACCOUNT=/^acct_[A-Za-z0-9]{6,100}$/;
const production=env=>env.VERCEL_ENV==='production';

// The payment page origin. https everywhere; plain http only for a loopback host outside production.
function gatewayOrigin(env=process.env){
 let url;try{url=new URL(env.PURE_GATEWAY_URL||'');}catch{return null;}
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;
 if(url.protocol==='https:')return url.origin;
 return url.protocol==='http:'&&LOCAL_HOSTS.has(url.hostname)&&!production(env)?url.origin:null;
}
function siteOrigin(env=process.env){
 let url;try{url=new URL(env.SITE_URL||SITE_FALLBACK);}catch{throw error(503,'The store address is not configured.');}
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['https:','http:'].includes(url.protocol))throw error(503,'The store address is not configured.');
 return require('./checkout-security').currentOrigin(url.origin);
}
function configuration(env=process.env){
 const missing=[],origin=gatewayOrigin(env);
 if(!origin)missing.push('PURE_GATEWAY_URL (https origin of the payment page; http only for localhost outside production)');
 for(const key of ['PURE_GATEWAY_API_SECRET','PURE_GATEWAY_WEBHOOK_SECRET'])if(!env[key]||env[key].length<32)missing.push(key+' (32+ characters)');
 if(env.PURE_GATEWAY_API_SECRET&&env.PURE_GATEWAY_API_SECRET===env.PURE_GATEWAY_WEBHOOK_SECRET)missing.push('distinct PURE_GATEWAY_API_SECRET and PURE_GATEWAY_WEBHOOK_SECRET');
 const currencies=[...new Set((env.PURE_GATEWAY_CURRENCIES||'').split(',').map(x=>x.trim().toUpperCase()).filter(x=>['CAD','USD'].includes(x)))];
 if(!currencies.length)missing.push('PURE_GATEWAY_CURRENCIES=CAD,USD');
 const requestedTest=env.PURE_GATEWAY_ALLOW_TEST_PAYMENTS==='true';
 if(requestedTest&&production(env))missing.push('PURE_GATEWAY_ALLOW_TEST_PAYMENTS must be off in production');
 const enabled=env.PURE_GATEWAY_ENABLED==='true';
 // The route's identity (mode live + account tag) does not depend on the switch, so an administrator can register it while the
 // switch is off. PURE_GATEWAY_ENABLED alone then shows or hides Credit/Debit at checkout (see ready).
 return{provider:'pure_gateway',mode:'live',enabled,ready:enabled&&!missing.length,missing,currencies,origin,
  reversals:env.PURE_GATEWAY_REVERSALS_ENABLED==='true',
  // Stripe test-mode payments may settle a development database. Never in production.
  test_payments:requestedTest&&!production(env),
  account_tag:origin?createHash('sha256').update('pure_gateway:live:'+origin).digest('hex'):null,
  three_ds:false,wallets:{apple:false,google:false}};
}
async function request(path,body,env,fetchImpl=fetch){
 const origin=gatewayOrigin(env);
 if(!origin||!env.PURE_GATEWAY_API_SECRET)throw error(503,'The card payment page is not configured.');
 let response;
 try{
  const express=path==='/api/payments/express';
  response=await fetchImpl(origin+path,{method:'POST',headers:{Authorization:'Bearer '+env.PURE_GATEWAY_API_SECRET,'Content-Type':'application/json'},
   ...(express?{cache:'no-store'}:{}),body:JSON.stringify(body),signal:AbortSignal.timeout(express||path==='/api/payments/status'?6000:18000),redirect:'error'});
 }catch{throw error(502,'The card payment page could not be reached. Do not submit another payment.');}
 const data=await response.json().catch(()=>null);
 if(path==='/api/payments/create'&&response.status===422&&data?.code==='payment_not_created'
    &&data.orderId===body.orderId&&data.amountCents===body.amountCents&&data.currency===body.currency
    &&data.livemode===!configuration(env).test_payments&&ACCOUNT.test(data.accountId||''))
  throw Object.assign(error(422,'Stripe rejected this payment setup before creating a payment. No card payment was started.'),
   {paymentNotCreated:{accountId:data.accountId,livemode:data.livemode}});
 if(!response.ok||!data||typeof data!=='object'||Array.isArray(data))throw error(502,'The card payment page could not confirm this payment. Do not submit another payment.');
 return data;
}
function checkWalletKey(key,config){
 if(typeof key!=='string'||!/^pk_(live|test)_[A-Za-z0-9_]{12,240}$/.test(key)||
    !key.startsWith(config.test_payments?'pk_test_':'pk_live_'))throw error(502,'Wallet configuration unavailable.');
 return key;
}
async function walletKey(env,fetchImpl){
 const config=configuration(env);
 if(!config.ready)throw error(503,'Wallet configuration unavailable.');
 const data=await request('/api/payments/express',{mode:'config'},env,fetchImpl);
 return checkWalletKey(data.publishableKey,config);
}
// Called only after a new attempt has been bound. Return a strict subset of the response, never
// pass a client secret to a database routine, and never derive the intent ID from the browser.
async function walletConfirmation(attempt,session,env,fetchImpl){
 const config=configuration(env);
 if(!config.ready||attempt.provider!=='pure_gateway'||attempt.operation!=='sale'||attempt.mode!==config.mode||
    attempt.account_tag!==config.account_tag||!PAYMENT.test(session.id))throw error(409,'Wallet session unavailable.');
 const body={paymentIntentId:session.id,orderId:attempt.invoice_id,amountCents:attempt.amount_cents,currency:attempt.currency.toLowerCase()};
 const data=await request('/api/payments/express',body,env,fetchImpl);
 const publishableKey=checkWalletKey(data.publishableKey,config);
 const prefix=session.id+'_secret_';
 if(data.paymentIntentId!==session.id||data.amountCents!==body.amountCents||data.currency!==body.currency||
    typeof data.clientSecret!=='string'||!data.clientSecret.startsWith(prefix)||
    !/^[A-Za-z0-9_]{8,256}$/.test(data.clientSecret.slice(prefix.length)))throw error(502,'Wallet session unavailable.');
 return {clientSecret:data.clientSecret,publishableKey,paymentIntentId:session.id};
}
// The payment page must hand back exactly its own /pay?pi=<id> address for this PaymentIntent.
function payUrl(value,id,origin){
 let url;try{url=new URL(value);}catch{throw error(502,'Invalid card payment destination.');}
 if(url.origin!==origin||url.pathname!=='/pay'||url.search!=='?pi='+id||url.hash||url.username||url.password)throw error(502,'Invalid card payment destination.');
 return url.href;
}
async function create(attempt,invoice,env,fetchImpl){
 const cardTest=invoice?.pricing?.coupon_code===CARD_TEST_COUPON;
 if(!configuration(env).currencies.includes(attempt.currency)||!['CAD','USD'].includes(attempt.currency)||!Number.isSafeInteger(attempt.amount_cents)||attempt.amount_cents<50||attempt.amount_cents>99999999)throw error(400,'Order amount is outside the card route limits.');
 if(!UUID.test(attempt.id||'')||!UUID.test(attempt.invoice_id||''))throw error(400,'Invalid payment attempt.');
 const origin=gatewayOrigin(env);
 const gift=invoice?.gift_card===true;
 const order=gift?'G-'+attempt.invoice_id.replace(/-/g,'').toUpperCase():
  typeof invoice?.public_order_number==='string'&&/^P[0-9]{8}$/.test(invoice.public_order_number)?invoice.public_order_number:undefined;
 const data=await request('/api/payments/create',{orderId:attempt.invoice_id,...(order?{orderNumber:order}:{}),amountCents:attempt.amount_cents,currency:attempt.currency.toLowerCase(),
  returnUrl:siteOrigin(env)+(gift?'/gift-cards?order=':'/pay.html?invoice=')+attempt.invoice_id},env,fetchImpl);
 if(typeof data.paymentIntentId!=='string'||!PAYMENT.test(data.paymentIntentId))throw error(502,'Invalid card payment reference.');
 const session={id:data.paymentIntentId,url:payUrl(data.payUrl,data.paymentIntentId,origin)};
 if(cardTest){
  const boundAttempt={...attempt,provider_session_id:session.id};
  const payment=await status(boundAttempt,env,fetchImpl);
  const verified=result(payment,boundAttempt,env);
  const expectLivePayment=!configuration(env).test_payments;
  if(payment.livemode!==expectLivePayment||!['unknown','approved'].includes(verified.outcome))
   throw error(502,'The card payment mode could not be verified.');
 }
 return session;
}
async function status(attempt,env,fetchImpl){
 if(!PAYMENT.test(attempt.provider_session_id||''))throw error(409,'The original card payment was not recorded. Reconcile the original attempt; do not create another charge.');
 return request('/api/payments/status',{paymentIntentId:attempt.provider_session_id},env,fetchImpl);
}
async function lookup(attempt,invoice,env,fetchImpl){
 const config=configuration(env);
 if(config.missing.length||config.test_payments||attempt?.provider!=='pure_gateway'||attempt.operation!=='sale'
    ||attempt.mode!=='live'||attempt.account_tag!==config.account_tag||attempt.invoice_id!==invoice?.id
    ||!['CAD','USD'].includes(attempt.currency)||!Number.isFinite(Date.parse(invoice.created_at)))
  throw error(409,'The original card payment account or creation time could not be verified.');
 const data=await request('/api/payments/lookup',{orderId:attempt.invoice_id,amountCents:attempt.amount_cents,
  currency:attempt.currency.toLowerCase(),livemode:true,createdAt:invoice.created_at},env,fetchImpl);
 if(typeof data.found!=='boolean'||data.orderId!==attempt.invoice_id||data.amountCents!==attempt.amount_cents
    ||data.currency!==attempt.currency.toLowerCase()||data.livemode!==true||!ACCOUNT.test(data.accountId||'')
    ||data.complete!==true||!Number.isFinite(Date.parse(data.checkedAt)))
  throw error(409,'Stripe order lookup did not return a verifiable result.');
 if(!data.found)return null;
 const id=data.payment?.paymentIntentId;
 if(!PAYMENT.test(id||''))throw error(409,'Stripe order lookup did not return the original payment reference.');
 const recovered={...attempt,provider_session_id:id};
 paymentState(data.payment,recovered,env);
 return {id,url:config.origin+'/pay?pi='+id,payment:data.payment};
}
function assertBoundAttempt(attempt,env){
 const config=configuration(env);
 if(config.missing.length||config.test_payments||attempt?.provider!=='pure_gateway'||attempt.operation!=='sale'||attempt.mode!=='live'||attempt.account_tag!==config.account_tag)
  throw error(409,'The original live card gateway account could not be verified.');
 if(!UUID.test(attempt.id||'')||!UUID.test(attempt.invoice_id||'')||!PAYMENT.test(attempt.provider_session_id||'')
    ||!['CAD','USD'].includes(attempt.currency)||!Number.isSafeInteger(attempt.amount_cents)||attempt.amount_cents<50||attempt.amount_cents>99999999)
  throw error(409,'A bound card payment is required. Reconcile the original payment first.');
 return config;
}
function paymentState(data,attempt,env){
 assertBoundAttempt(attempt,env);
 if(data?.paymentIntentId!==attempt.provider_session_id||typeof data.metadata?.orderId!=='string'||data.metadata.orderId.toLowerCase()!==attempt.invoice_id
    ||data.amount!==attempt.amount_cents||data.currency!==attempt.currency.toLowerCase()
    ||data.livemode!==true||!Number.isSafeInteger(data.amountReceived)||data.amountReceived<0||data.amountReceived>data.amount
    ||!Number.isSafeInteger(data.amountRefunded)||data.amountRefunded<0||data.amountRefunded>data.amountReceived
    ||(attempt.provider_transaction_id&&data.chargeId!==attempt.provider_transaction_id))
  throw error(409,'The card provider record did not match the original order.');
 const refund=data.refund;
 if(refund!==undefined&&refund!==null){
  if(!REFUND.test(refund.id||'')||!Number.isSafeInteger(refund.amount)||refund.amount<1||refund.amount>data.amountReceived
     ||!Number.isFinite(Date.parse(refund.createdAt))||!['succeeded','pending','requires_action','failed','canceled'].includes(refund.status))
   throw error(409,'The card provider did not return verifiable refund details.');
  if(data.status!=='succeeded'||data.amountReceived!==data.amount||!CHARGE.test(data.chargeId||'')||!Number.isFinite(Date.parse(data.paidAt)))
   return 'refund_review';
  if(refund.amount===data.amount&&refund.status==='succeeded'&&data.amountRefunded===data.amount)return 'refunded';
  if(refund.amount===data.amount&&['pending','requires_action'].includes(refund.status))return 'refund_pending';
  return 'refund_review';
 }
 if(data.amountRefunded>0)return 'refund_review';
 if(data.status==='canceled')return data.amountReceived===0?'canceled':'review';
 if(data.status==='succeeded')return data.amountReceived===data.amount&&result(data,attempt,env).outcome==='approved'?'paid':'review';
 return data.amountReceived===0&&result(data,attempt,env).outcome==='unknown'?'awaiting_payment':'review';
}
async function operate(action,attempt,env,fetchImpl){
 assertBoundAttempt(attempt,env);
 if(!['cancel','refund'].includes(action))throw error(400,'Unknown card payment operation.');
 const data=await request('/api/payments/'+action,{paymentIntentId:attempt.provider_session_id,orderId:attempt.invoice_id,
  amountCents:attempt.amount_cents,currency:attempt.currency.toLowerCase(),livemode:true,operationId:attempt.id},env,fetchImpl);
 return {data,paymentState:paymentState(data,attempt,env)};
}
// The payment page's messages are signed t=<unix>,v1=<hmac-sha256 of "t.<raw body>"> with the shared webhook secret.
// A message carries the facts the page read from Stripe (payment), in the same shape as its status answer.
function verifyPing(raw,header,env,now=Date.now()){
 const secret=env.PURE_GATEWAY_WEBHOOK_SECRET;
 if(!secret||secret.length<32)throw error(503,'The card payment webhook secret is not configured.');
 const match=typeof header==='string'&&header.length<=256?/^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(header):null;
 if(!match||Math.abs(now/1000-Number(match[1]))>300)throw error(401,'Invalid or stale card payment signature.');
 const expected=createHmac('sha256',secret).update(match[1]+'.').update(raw).digest();
 if(!timingSafeEqual(expected,Buffer.from(match[2],'hex')))throw error(401,'Invalid or stale card payment signature.');
 let ping;try{ping=JSON.parse(raw.toString('utf8'));}catch{throw error(400,'Invalid card payment event.');}
 if(!ping||typeof ping!=='object'||Array.isArray(ping)||!UUID.test(ping.orderId||'')||!PAYMENT.test(ping.paymentIntentId||'')||!PING_EVENTS.includes(ping.eventType))throw error(400,'Invalid card payment event.');
 if(ping.payment!==undefined&&(!ping.payment||typeof ping.payment!=='object'||Array.isArray(ping.payment)))throw error(400,'Invalid card payment event.');
 return{orderId:ping.orderId.toLowerCase(),paymentIntentId:ping.paymentIntentId,eventType:ping.eventType,...(ping.payment!==undefined?{payment:ping.payment}:{})};
}
// Turn the payment page's report into a PURE gateway outcome. 'unknown' with error pure_gateway_pending means
// "nothing final yet": callers must not write it.
function result(data,attempt,env=process.env){
 const review=reason=>({outcome:'review',error:'pure_gateway_'+reason});
 if(!PAYMENT.test(attempt.provider_session_id||''))return review('session_missing');
 const meta=data?.metadata;
 if(!meta||typeof meta.orderId!=='string'||meta.orderId.toLowerCase()!==attempt.invoice_id)return review('order_mismatch');
 if(data.amount!==attempt.amount_cents||typeof data.currency!=='string'||data.currency.toUpperCase()!==attempt.currency)return review('amount_currency_mismatch');
 if(typeof data.livemode!=='boolean')return review('mode_unknown');
 if(data.livemode===false&&!configuration(env).test_payments)return review('test_payment');
 if(!Number.isSafeInteger(data.amountRefunded)||data.amountRefunded<0)return review('refund_unknown');
 if(data.amountRefunded>0)return review('refund_review');
 switch(data.status){
  case 'succeeded':
   if(!CHARGE.test(data.chargeId||'')||!Number.isFinite(Date.parse(data.paidAt)))return review('settlement_unconfirmed');
   return{outcome:'approved',transaction:data.chargeId,amount:attempt.amount_cents,currency:attempt.currency};
  case 'canceled':
   return{outcome:'declined',error:'pure_gateway_canceled'};
  case 'requires_payment_method':case 'requires_confirmation':case 'requires_action':case 'requires_capture':case 'processing':
   return{outcome:'unknown',error:'pure_gateway_pending'};
  default:
   return review('status_unrecognised');
 }
}
module.exports={configuration,gatewayOrigin,create,walletKey,walletConfirmation,status,lookup,verifyPing,result,payUrl,assertBoundAttempt,paymentState,operate};
