'use strict';
const brand = require('../config/brand.json');
// The card route. It opens one Stripe PaymentIntent per accepted invoice and the customer pays on this site, in fields
// that Stripe serves, so the store never sees card data. A payment is recorded only from what Stripe reports: read after a
// signed Stripe event, when the customer returns, or when an administrator syncs an order. A redirect or a browser query
// string proves nothing. Saved records keep the route's first name, pure_gateway.
const {createHash}=require('node:crypto');
const stripe=require('./stripe-payments');
const error=(status,message)=>Object.assign(Error(message),{status});
const PAYMENT=/^pi_[A-Za-z0-9_]{6,120}$/,CHARGE=/^(?:ch|py)_[A-Za-z0-9]{6,100}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const LOCAL_HOSTS=new Set(['localhost','127.0.0.1']);
const SITE_FALLBACK=brand.origin;
const REFUND=/^re_[A-Za-z0-9]{6,120}$/;
const ACCOUNT=/^acct_[A-Za-z0-9]{6,100}$/;
const production=env=>env.VERCEL_ENV==='production';

function siteOrigin(env=process.env){
 let url;try{url=new URL(env.SITE_URL||SITE_FALLBACK);}catch{throw error(503,'The store address is not configured.');}
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['https:','http:'].includes(url.protocol))throw error(503,'The store address is not configured.');
 return require('./checkout-security').currentOrigin(url.origin);
}
// https everywhere; plain http only for a loopback host outside production.
function payOrigin(env){
 let url;try{url=new URL(siteOrigin(env));}catch{return null;}
 return url.protocol==='https:'||LOCAL_HOSTS.has(url.hostname)&&!production(env)?url.origin:null;
}
const keyMode=(value,kind)=>typeof value==='string'?new RegExp('^'+kind+'_(live|test)_[A-Za-z0-9_]{12,240}$').exec(value)?.[1]:undefined;
function configuration(env=process.env){
 const missing=[],origin=payOrigin(env);
 const requestedTest=env.STRIPE_ALLOW_TEST_PAYMENTS==='true',mode=requestedTest?'test':'live';
 if(!origin)missing.push('SITE_URL (https address of the store)');
 if(keyMode(env.STRIPE_SECRET_KEY,'(?:sk|rk)')!==mode)missing.push('STRIPE_SECRET_KEY ('+mode+' key)');
 if(keyMode(env.STRIPE_PUBLISHABLE_KEY,'pk')!==mode)missing.push('STRIPE_PUBLISHABLE_KEY ('+mode+' key)');
 if(!/^whsec_[A-Za-z0-9+/=_-]{16,}$/.test(env.STRIPE_WEBHOOK_SECRET||''))missing.push('STRIPE_WEBHOOK_SECRET (whsec_…)');
 const account=ACCOUNT.test(env.STRIPE_ACCOUNT_ID||'')?env.STRIPE_ACCOUNT_ID:null;
 if(!account)missing.push('STRIPE_ACCOUNT_ID (acct_…)');
 const currencies=[...new Set((env.STRIPE_CURRENCIES||'USD').split(',').map(x=>x.trim().toUpperCase()).filter(x=>['CAD','USD'].includes(x)))];
 if(!currencies.length)missing.push('STRIPE_CURRENCIES=USD');
 if(requestedTest&&production(env))missing.push('STRIPE_ALLOW_TEST_PAYMENTS must be off in production');
 const enabled=env.STRIPE_PAYMENTS_ENABLED==='true';
 // The route's identity (mode live + Stripe account) does not depend on the switch, so an administrator can register it while
 // the switch is off. STRIPE_PAYMENTS_ENABLED alone then shows or hides Credit/Debit at checkout (see ready).
 return{provider:'pure_gateway',mode:'live',enabled,ready:enabled&&!missing.length,missing,currencies,origin,
  // Cancellations and refunds use the same keys as payments.
  reversals:!missing.length,
  // Stripe test-mode payments may settle a development database. Never in production.
  test_payments:requestedTest&&!production(env),
  account_tag:account?createHash('sha256').update('pure_gateway:live:'+account).digest('hex'):null,
  three_ds:false,wallets:{apple:false,google:false}};
}
// The publishable key is made for browsers. It can only start a payment form.
function walletKey(env){
 const config=configuration(env);
 if(!config.ready)throw error(503,'Wallet configuration unavailable.');
 return env.STRIPE_PUBLISHABLE_KEY;
}
// What the payment form needs for one bound attempt. Never pass a client secret to a database
// routine, and never derive the payment reference from the browser.
async function browserSession(attempt,env,fetchImpl){
 const config=configuration(env);
 if(!config.ready||attempt.provider!=='pure_gateway'||attempt.operation!=='sale'||attempt.mode!==config.mode||
    attempt.account_tag!==config.account_tag||!PAYMENT.test(attempt.provider_session_id||''))throw error(409,'This payment is not open.');
 const {facts,clientSecret,payable,methods}=await stripe.secret(attempt.provider_session_id,env,fetchImpl);
 const prefix=attempt.provider_session_id+'_secret_';
 if(facts.paymentIntentId!==attempt.provider_session_id||facts.metadata.orderId!==attempt.invoice_id||facts.amount!==attempt.amount_cents||
    facts.currency!==attempt.currency.toLowerCase()||facts.livemode!==!config.test_payments||!methods.includes('card')||
    typeof clientSecret!=='string'||!clientSecret.startsWith(prefix)||!/^[A-Za-z0-9_]{8,256}$/.test(clientSecret.slice(prefix.length)))
  throw error(502,'This payment could not be verified. Do not submit another payment.');
 return payable?{payable,clientSecret,publishableKey:env.STRIPE_PUBLISHABLE_KEY,paymentIntentId:attempt.provider_session_id}:{payable};
}
// The page on this site that takes the payment. The database stores exactly this address with the attempt.
function payUrl(value,id,origin){
 let url;try{url=new URL(value);}catch{throw error(502,'Invalid card payment destination.');}
 if(url.origin!==origin||url.pathname!=='/pay'||url.search!=='?pi='+id||url.hash||url.username||url.password)throw error(502,'Invalid card payment destination.');
 return url.href;
}
async function create(attempt,invoice,env,fetchImpl,saved){
 if(!configuration(env).currencies.includes(attempt.currency)||!['CAD','USD'].includes(attempt.currency)||!Number.isSafeInteger(attempt.amount_cents)||attempt.amount_cents<50||attempt.amount_cents>99999999)throw error(400,'Order amount is outside the card route limits.');
 if(!UUID.test(attempt.id||'')||!UUID.test(attempt.invoice_id||''))throw error(400,'Invalid payment attempt.');
 const gift=invoice?.gift_card===true;
 const orderNumber=gift?'G-'+attempt.invoice_id.replace(/-/g,'').toUpperCase():
  typeof invoice?.public_order_number==='string'&&/^P[0-9]{8}$/.test(invoice.public_order_number)?invoice.public_order_number:undefined;
 const config=configuration(env);
 const opened=await stripe.create({attemptId:attempt.id,orderId:attempt.invoice_id,orderNumber,amountCents:attempt.amount_cents,currency:attempt.currency.toLowerCase(),gift,
  ...(invoice?.request_data?.monthly?{monthly:true,email:invoice.customer_email,name:invoice.customer_name,...saved}:{})},env,fetchImpl);
 if(!PAYMENT.test(opened.paymentIntentId||'')||opened.metadata.orderId!==attempt.invoice_id||opened.amount!==attempt.amount_cents||
    opened.currency!==attempt.currency.toLowerCase()||opened.livemode!==!config.test_payments)throw error(502,'Invalid card payment reference.');
 return {id:opened.paymentIntentId,url:payUrl(config.origin+'/pay?pi='+opened.paymentIntentId,opened.paymentIntentId,config.origin)};
}
async function status(attempt,env,fetchImpl){
 if(!PAYMENT.test(attempt.provider_session_id||''))throw error(409,'The original card payment was not recorded. Reconcile the original attempt; do not create another charge.');
 return stripe.status(attempt.provider_session_id,env,fetchImpl);
}
async function lookup(attempt,invoice,env,fetchImpl){
 const config=configuration(env);
 if(config.missing.length||config.test_payments||attempt?.provider!=='pure_gateway'||attempt.operation!=='sale'
    ||attempt.mode!=='live'||attempt.account_tag!==config.account_tag||attempt.invoice_id!==invoice?.id
    ||!['CAD','USD'].includes(attempt.currency)||!Number.isFinite(Date.parse(invoice.created_at)))
  throw error(409,'The original card payment account or creation time could not be verified.');
 const payment=await stripe.lookup({orderId:attempt.invoice_id,attemptId:attempt.id,createdAt:invoice.created_at},env,fetchImpl);
 if(!payment)return null;
 if(!PAYMENT.test(payment.paymentIntentId||''))throw error(409,'Stripe order lookup did not return the original payment reference.');
 const recovered={...attempt,provider_session_id:payment.paymentIntentId};
 paymentState(payment,recovered,env);
 return {id:payment.paymentIntentId,url:config.origin+'/pay?pi='+payment.paymentIntentId,payment};
}
function assertBoundAttempt(attempt,env){
 const config=configuration(env);
 if(config.account_tag&&attempt?.account_tag&&attempt.account_tag!==config.account_tag)
  throw error(409,'This order was paid through an earlier Stripe connection. Open it in that Stripe account to refund or cancel it.');
 if(config.missing.length||config.test_payments||attempt?.provider!=='pure_gateway'||attempt.operation!=='sale'||attempt.mode!=='live'||!config.account_tag)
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
 const data=await stripe[action]({paymentIntentId:attempt.provider_session_id,orderId:attempt.invoice_id,
  amountCents:attempt.amount_cents,currency:attempt.currency.toLowerCase(),livemode:true,operationId:attempt.id},env,fetchImpl);
 return {data,paymentState:paymentState(data,attempt,env)};
}
// A signed Stripe event, followed by a fresh read of the payment it names. Null when the event is not about an order here.
async function verifiedEvent(raw,signature,env,fetchImpl){
 const {eventType,livemode,paymentIntentId}=stripe.webhookEvent(raw,signature,env);
 if(!eventType||!PAYMENT.test(paymentIntentId||''))return null;
 let payment;
 // Sample events from the Stripe dashboard name payments that do not exist.
 try{payment=await stripe.status(paymentIntentId,env,fetchImpl);}catch(cause){if(cause.missing)return null;throw cause;}
 const orderId=payment.metadata.orderId;
 if(payment.livemode!==livemode||!UUID.test(orderId||''))return null;
 return {orderId:orderId.toLowerCase(),paymentIntentId,eventType,payment};
}
// Turn Stripe's report into a payment outcome. 'unknown' with error pure_gateway_pending means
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
module.exports={configuration,create,walletKey,browserSession,status,lookup,verifiedEvent,result,payUrl,assertBoundAttempt,paymentState,operate};
