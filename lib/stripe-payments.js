'use strict';
// The store's own connection to Stripe. Card details go from the customer's
// browser straight to Stripe; this file opens, reads, cancels and refunds the
// payment for one order and never sees a card number. Every answer has the same
// "facts" shape, read from Stripe at that moment, for lib/pure-gateway.js to check.
const {createHash}=require('node:crypto');
const Stripe=require('stripe');
const brand=require('../config/brand.json');
const API='https://api.stripe.com/v1/',THREE_DS_MIN_CENTS=15_000,LOOKUP_PAGES=20;
const UNPAID=new Set(['requires_payment_method','requires_confirmation','requires_action']);
const error=(status,message)=>Object.assign(Error(message),{status});
const id=value=>typeof value==='string'?value:value?.id;

function client(env=process.env,fetchImpl=fetch){
 if(!env.STRIPE_SECRET_KEY)throw error(503,'Card payments are not configured.');
 return new Stripe(env.STRIPE_SECRET_KEY,{apiVersion:'2026-10-28.endive',httpClient:Stripe.createFetchHttpClient(fetchImpl),
  maxNetworkRetries:1,timeout:9000,telemetry:false});
}
const code=cause=>typeof cause?.code==='string'?cause.code:null;
// Stripe refused the request itself, so there is no payment. A timeout, a
// server fault or an idempotency conflict says nothing about that.
const refused=cause=>['StripeInvalidRequestError','StripeAuthenticationError','StripePermissionError'].includes(cause?.type);
async function ask(work,message='Stripe could not confirm this payment. Do not submit another payment.'){
 try{return await work();}
 catch(cause){
  if(cause?.status&&!cause.type)throw cause;
  if(code(cause)==='resource_missing')throw Object.assign(error(502,'Stripe has no record of this payment in the connected account.'),{missing:true});
  throw error(502,message);
 }
}

function facts(intent,refund){
 const charge=intent.latest_charge&&typeof intent.latest_charge==='object'?intent.latest_charge:null;
 return {paymentIntentId:intent.id,status:intent.status,amount:intent.amount,amountReceived:intent.amount_received,
  currency:intent.currency,livemode:intent.livemode,chargeId:charge?.id??null,
  paidAt:charge?.paid?new Date(charge.created*1000).toISOString():null,amountRefunded:charge?.amount_refunded??0,
  ...(refund?{refund}:{}),metadata:{orderId:intent.metadata?.orderId??null,orderNumber:intent.metadata?.orderNumber??null}};
}
function capturedCharge(intent){
 const charge=intent.latest_charge;
 if(intent.status!=='succeeded'||intent.amount_received!==intent.amount||!charge||typeof charge==='string'||
    id(charge.payment_intent)!==intent.id||charge.currency!==intent.currency||charge.livemode!==intent.livemode||
    !charge.paid||!charge.captured||charge.amount_captured!==intent.amount||charge.amount!==intent.amount||
    !Number.isSafeInteger(charge.amount_refunded)||charge.amount_refunded<0||charge.amount_refunded>intent.amount)return null;
 return charge;
}
function matchingRefund(row,intent,charge){
 if(id(row.payment_intent)!==intent.id||id(row.charge)!==charge.id||row.amount!==intent.amount||row.currency!==intent.currency||
    !Number.isSafeInteger(row.created)||row.created<=0)return undefined;
 return {id:row.id,amount:row.amount,status:row.status,createdAt:new Date(row.created*1000).toISOString()};
}
// Only one exact full refund can serve as proof. Partial or repeated refunds stay visible through amountRefunded.
async function refundState(stripe,intent,charge){
 const {data,has_more}=await stripe.refunds.list({payment_intent:intent.id,limit:100});
 const active=data.filter(row=>!['failed','canceled'].includes(row.status));
 const only=active.length===1?active[0]:!active.length&&data.length===1?data[0]:undefined;
 return {any:has_more||data.length>0,refund:!has_more&&only?matchingRefund(only,intent,charge):undefined};
}
const retrieve=(stripe,payment)=>stripe.paymentIntents.retrieve(payment,{expand:['latest_charge']});
async function currentFacts(stripe,intent){
 const charge=capturedCharge(intent);
 return facts(intent,charge?(await refundState(stripe,intent,charge)).refund:undefined);
}

// What Stripe, the bank and the customer's statement show for a payment. It names
// this store and says what was sold, so nobody has to guess.
// A monthly order keeps the payment method for the later charges its customer agreed to.
function parameters({attemptId,orderId,orderNumber,amountCents,currency,gift,monthly,customer,paymentMethod}){
 return {amount:amountCents,currency,allowed_payment_method_types:['card'],
  description:gift?`${brand.name} gift card`:`${brand.name} order${orderNumber?' '+orderNumber:''}: research peptides and laboratory solutions`,
  statement_descriptor_suffix:brand.statement,
  // Strong customer authentication for larger orders moves fraud liability to the card issuer.
  // A renewal has no customer present to answer the bank.
  ...(customer?{customer}:{}),...(paymentMethod?{payment_method:paymentMethod}:monthly?{setup_future_usage:'off_session'}:{}),
  ...(amountCents>=THREE_DS_MIN_CENTS&&!paymentMethod?{payment_method_options:{card:{request_three_d_secure:'any'}}}:{}),
  metadata:{orderId,attemptId,...(orderNumber?{orderNumber}:{}),store:new URL(brand.origin).hostname}};
}
async function create(order,env,fetchImpl){
 try{
  const stripe=client(env,fetchImpl);
  const customer=order.customer||order.monthly&&(await stripe.customers.create({email:order.email,name:order.name,metadata:{store:new URL(brand.origin).hostname}},
   {idempotencyKey:`store-customer-${order.attemptId}`})).id;
  const params=parameters({...order,customer});
  const print=createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0,16);
  return facts(await stripe.paymentIntents.create(params,{idempotencyKey:`store-pay-${order.attemptId}-${print}`}));}
 catch(cause){
  if(refused(cause))throw Object.assign(error(422,'Stripe rejected this payment setup before creating a payment. No card payment was started.'),
   {paymentNotCreated:{accountId:env.STRIPE_ACCOUNT_ID,livemode:!env.STRIPE_SECRET_KEY.includes('_test_')}});
  throw error(502,'Stripe could not confirm this payment. Do not submit another payment.');
 }
}
const status=(payment,env,fetchImpl)=>ask(async()=>{
 const stripe=client(env,fetchImpl);
 return currentFacts(stripe,await retrieve(stripe,payment));
});
// The browser needs the client secret to enter a card for this one payment.
const secret=(payment,env,fetchImpl)=>ask(async()=>{
 const intent=await retrieve(client(env,fetchImpl),payment);
 return {facts:facts(intent),clientSecret:intent.client_secret,payable:UNPAID.has(intent.status),methods:intent.payment_method_types||[]};
});
// The payment method a customer agreed to use for their monthly order.
const saved=(payment,env,fetchImpl)=>ask(async()=>{
 const intent=await retrieve(client(env,fetchImpl),payment),customer=id(intent.customer),paymentMethod=id(intent.payment_method);
 return customer&&paymentMethod?{customer,paymentMethod}:null;
});
// Charges a renewal once. If the bank refuses, the same payment stays open and whatever the customer pays it with is kept.
const charge=(payment,env,fetchImpl)=>ask(async()=>{
 const stripe=client(env,fetchImpl);
 let intent=await retrieve(stripe,payment);
 if(intent.status==='requires_confirmation'){
  try{await stripe.paymentIntents.confirm(payment,{off_session:true});}
  catch(cause){if(cause?.type!=='StripeCardError')throw cause;}
  intent=await retrieve(stripe,payment);
 }
 if(intent.status==='requires_payment_method'&&!intent.setup_future_usage)await stripe.paymentIntents.update(payment,{setup_future_usage:'off_session'});
});
// Finds the payment of an order whose reference was lost, for example after a
// timeout. It reads the account's payments from the order's own start time.
const lookup=({orderId,attemptId,createdAt},env,fetchImpl)=>ask(async()=>{
 const stripe=client(env,fetchImpl),since=Math.floor(Date.parse(createdAt)/1000)-300,found=[];
 let after;
 for(let page=0;page<LOOKUP_PAGES;page++){
  const {data,has_more}=await stripe.paymentIntents.list({limit:100,created:{gte:since},...(after?{starting_after:after}:{})});
  found.push(...data.filter(row=>row.metadata?.orderId===orderId&&row.metadata.attemptId===attemptId));
  if(!has_more){
   if(found.length>1)throw error(409,'Stripe has more than one payment for this order. Review them in Stripe.');
   return found.length?currentFacts(stripe,await retrieve(stripe,found[0].id)):null;
  }
  after=data.at(-1)?.id;
  if(!after)break;
 }
 throw error(409,'Too many Stripe payments to search. Find this order in Stripe by its order number.');
});

const same=(intent,b)=>intent.id===b.paymentIntentId&&intent.metadata?.orderId===b.orderId&&intent.amount===b.amountCents&&
 intent.currency===b.currency&&intent.livemode===b.livemode&&Number.isSafeInteger(intent.amount_received)&&
 intent.amount_received>=0&&intent.amount_received<=b.amountCents;
const cancel=(b,env,fetchImpl)=>ask(async()=>{
 const stripe=client(env,fetchImpl);
 let intent=await retrieve(stripe,b.paymentIntentId);
 if(!same(intent,b))throw error(409,'The card provider record did not match the original order.');
 if(intent.amount_received!==0||!UNPAID.has(intent.status))return currentFacts(stripe,intent);
 try{intent=await stripe.paymentIntents.cancel(intent.id,{expand:['latest_charge']},{idempotencyKey:`store-cancel-${intent.id}-${b.operationId}`});}
 catch(cause){
  // The customer may have paid between the read and the cancel.
  if(code(cause)!=='payment_intent_unexpected_state')throw cause;
  intent=await retrieve(stripe,intent.id);
 }
 if(!same(intent,b))throw error(502,'Stripe could not confirm the cancellation.');
 return currentFacts(stripe,intent);
},'Stripe could not confirm the cancellation. Sync the order before trying again.');
const refund=(b,env,fetchImpl)=>ask(async()=>{
 const stripe=client(env,fetchImpl),intent=await retrieve(stripe,b.paymentIntentId);
 if(!same(intent,b))throw error(409,'The card provider record did not match the original order.');
 const charge=capturedCharge(intent);
 if(!charge)return facts(intent);
 const prior=await refundState(stripe,intent,charge);
 if(charge.amount_refunded!==0||prior.any)return facts(intent,prior.refund);
 // One full refund per payment, even if two people press the button at once.
 let sent;
 try{sent=await stripe.refunds.create({payment_intent:intent.id,amount:b.amountCents},{idempotencyKey:`store-refund-${intent.id}`});}
 catch(cause){if(!['charge_already_refunded','amount_too_large'].includes(code(cause)))throw cause;}
 const submitted=sent&&matchingRefund(sent,intent,charge);
 if(sent&&!submitted)throw error(502,'Stripe could not confirm the refund.');
 const current=await retrieve(stripe,intent.id),settled=capturedCharge(current);
 if(!same(current,b)||settled?.id!==charge.id)throw error(502,'Stripe could not confirm the refund.');
 const updated=await refundState(stripe,current,settled);
 return facts(current,updated.refund??(!updated.any&&['pending','requires_action'].includes(submitted?.status)?submitted:undefined));
},'Stripe could not confirm the refund. Sync the order before trying again.');

// Used once, when an administrator connects the account: the key must belong to it.
const account=(env,fetchImpl)=>ask(async()=>{
 const row=await client(env,fetchImpl).accounts.retrieve();
 return {id:row.id,charges_enabled:row.charges_enabled===true};
},'Stripe did not accept the secret key. Check the key and its permissions.');

const EVENTS={'payment_intent.succeeded':'succeeded','payment_intent.canceled':'canceled','charge.refunded':'refunded',
 'refund.created':'refunded','refund.updated':'refunded','refund.failed':'refunded'};
// The signature proves the message came from Stripe. Its contents only say which
// payment to look at: the amount and status are always read again.
function webhookEvent(raw,signature,env=process.env){
 if(!env.STRIPE_WEBHOOK_SECRET)throw error(503,'The Stripe webhook secret is not configured.');
 let event;
 try{event=Stripe.webhooks.constructEvent(raw,typeof signature==='string'?signature:'',env.STRIPE_WEBHOOK_SECRET);}
 catch{throw error(400,'Invalid Stripe signature.');}
 const object=event.data?.object,eventType=EVENTS[event.type];
 return {event,eventType,livemode:event.livemode,paymentIntentId:event.type.startsWith('payment_intent.')?object?.id:id(object?.payment_intent)};
}
module.exports={API,client,create,status,secret,saved,charge,lookup,cancel,refund,account,webhookEvent,parameters,facts};
