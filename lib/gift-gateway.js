'use strict';
// Hosted gift payments use the store's gateway and the existing gift ledger.
// Only a service-role RPC can bind a PaymentIntent or transition a card order.
const {createHash} = require('node:crypto');
const gw = require('./pure-gateway');
const {country} = require('./display-locale');
const {enforceRateLimit} = require('./checkout-security');
const terms = require('../config/launch-commercial-terms.json');
const isCard = row => row?.payment?.provider === 'pure_gateway';
const error = (status,message) => Object.assign(new Error(message),{status});
const unavailable = () => error(503,'We could not confirm this card order. Check your gift cards before trying again.');
const designs = new Set(['ruby','ocean','iris','graphite']);

// Scope the browser's idempotency key to a verified buyer. A customer cannot
// substitute a known invoice UUID, another buyer’s gift ID, or a wire ID.
function orderId(buyer,key) {
  const hash=createHash('sha256').update('pure-gift-card/v1/'+buyer+'/'+key).digest('hex');
  return [hash.slice(0,8),hash.slice(8,12),'8'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-');
}
async function rpc(db,id,action,config,details={}) {
  const {data,error:failure}=await db.rpc('pure_gift_card',{
    p_id:id,p_action:action,p_data:{...details,account_tag:config.account_tag}
  });
  if (!failure) return data;
  if (failure.code==='23505') throw error(409,'This order reference is already in use. Check your gift cards.');
  if (failure.code==='P0002') throw error(404,'Gift card not found.');
  if (['22023','23514','22007','23502'].includes(failure.code)) throw error(400,'Check the gift amount, recipient and delivery date.');
  if (failure.code==='P0001') throw error(409,'This gift card needs review. Check your gift cards or contact support.');
  throw unavailable();
}
function eligible(req,env,config) {
  return ['CA','US'].includes(country(req).country) && terms.gift_cards_enabled &&
    env.RESEND_API_KEY && env.ORDER_CONFIRMATION_FROM && env.SITE_URL &&
    (env.COMMERCE_NOTIFICATION_JOB_SECRET||'').length>=32 && (env.CHECKOUT_RATE_LIMIT_SECRET||'').length>=32 &&
    config.ready && !config.test_payments && config.currencies.includes('USD');
}
async function options(db,req,env) {
  const config=gw.configuration(env);
  return Boolean(eligible(req,env,config) &&
    await rpc(db,null,'options',config,{country:country(req).country})===true);
}
async function load(db,id,where={}) {
  let query=db.from('pure_gift_orders').select('*').eq('id',id);
  for (const [key,value] of Object.entries(where)) query=query.eq(key,value);
  const {data,error:failure}=await query.maybeSingle();
  if (failure) throw unavailable();
  return data;
}
function attempt(row) {
  return {
    id:row.id,invoice_id:row.id,provider:'pure_gateway',mode:'live',operation:'sale',
    account_tag:row.payment.account_tag,provider_session_id:row.payment.provider_session_id,
    provider_transaction_id:row.payment_reference,amount_cents:row.amount_cents,currency:'USD'
  };
}
// Always read the live intent from the authenticated provider. A stale signed
// success ping (including one sent before a refund) does not by itself pay a gift.
async function reconcile(db,row,env,deps,eventType) {
  const config=gw.configuration(env), bound=attempt(row);
  gw.assertBoundAttempt(bound,env);
  const evidence=await gw.status(bound,env,deps.fetchImpl);
  const state=gw.paymentState(evidence,bound,env);
  // A signed reversal can arrive while the status endpoint still reports
  // the original charge. Retry rather than releasing the gift in that race.
  if (state==='paid' && ['refunded','canceled'].includes(eventType)) throw unavailable();
  if (state==='review') throw unavailable();
  if (state==='awaiting_payment') {
    if (row.status!=='pending') throw unavailable();
    return {row,payable:['requires_payment_method','requires_confirmation','requires_action'].includes(evidence.status)};
  }
  if (state==='paid' && ['funded','claimed'].includes(row.status)) return {row};
  const updated=await rpc(db,row.id,state,config,{provider_session_id:bound.provider_session_id,evidence});
  if (updated?.id!==row.id || updated.payment?.provider_session_id!==bound.provider_session_id) throw unavailable();
  if (state==='paid' && updated.status==='funded' && updated.notification_status==='waiting') {
    try { await require('./gift-orders').notify(db,row.id,env,deps); }
    catch { /* The registered worker retries delivery. Funding already committed. */ }
  }
  return {row:updated};
}
async function checkout(db,req,user,normalized,design,env,deps) {
  if (!designs.has(design)) throw error(400,'Choose a gift card design.');
  const config=gw.configuration(env);
  if (!eligible(req,env,config)) throw error(409,'Card purchases are unavailable for this location.');
  const id=orderId(user.id,normalized.id);
  const digest=createHash('sha256').update(normalized.digest+'/'+design).digest('hex');
  await enforceRateLimit(db,'gift-checkout:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
  const row=await rpc(db,id,'create',config,{...normalized,id,digest,design,country:country(req).country});
  if (row?.id!==id || row.digest!==digest || row.amount_cents!==normalized.amount_cents) throw unavailable();
  return resume(db,req,row,user,env,deps,true);
}
async function sync(db,req,id,user,env,deps) {
  await enforceRateLimit(db,'gift-sync:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
  const row=await load(db,id,{purchaser_id:user.id});
  return resume(db,req,row,user,env,deps,false);
}
async function resume(db,req,row,user,env,deps,ready) {
  if (!isCard(row) || row.purchaser_id!==user.id) throw error(404,'Gift card not found.');
  const config=gw.configuration(env);
  if (row.payment.account_tag!==config.account_tag) throw unavailable();
  if (row.status!=='pending') return {row,redirect_url:null};
  if (!row.payment.provider_session_id) {
    // Stripe's idempotent create uses the exact same order, amount and return
    // path on a short retry. Never re-create a bound or old, uncertain intent.
    const age=Date.now()-Date.parse(row.created_at);
    if (!Number.isFinite(age) || age>20*3600000 || (!ready && !await options(db,req,env))) throw unavailable();
    const session=await gw.create(attempt(row),{gift_card:true},env,deps.fetchImpl);
    const bound=await rpc(db,row.id,'bind',config,{purchaser_id:user.id,provider_session_id:session.id});
    if (bound?.id!==row.id || bound.purchaser_id!==user.id || bound.payment?.provider_session_id!==session.id) throw unavailable();
    row=bound;
    ready=true;
  }
  const {row:updated,payable}=await reconcile(db,row,env,deps);
  let redirect_url=null;
  if (payable && (ready || await options(db,req,env))) {
    const pi=updated.payment.provider_session_id;
    redirect_url=gw.payUrl(config.origin+'/pay?pi='+pi,pi,config.origin);
  }
  return {row:updated,redirect_url};
}
async function event(db,ping,env,fetchImpl) {
  const row=await load(db,ping.orderId);
  if (!isCard(row)) return null;
  if (!row.payment.provider_session_id) throw unavailable();
  if (row.payment.provider_session_id!==ping.paymentIntentId) throw error(409,'The card payment does not match this order.');
  const {row:updated}=await reconcile(db,row,env,{fetchImpl},ping.eventType);
  const paid=['funded','claimed'].includes(updated.status);
  if (updated.status==='pending') throw unavailable();
  return {received:true,verified:true,live_payment_applied:paid,
    refunded:updated.status==='refunded',canceled:updated.status==='cancelled',review:updated.status==='refund_pending'};
}
async function beforeClaim(db,user,id,env,deps) {
  const row=await load(db,id,{recipient_email:user.email.trim().toLowerCase()});
  if (!row) throw error(404,'Gift card not found.');
  if (!isCard(row) || row.status!=='funded') return;
  await enforceRateLimit(db,'gift-claim:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
  const {row:verified}=await reconcile(db,row,env,deps);
  if (verified.status!=='funded') throw error(409,'This gift is not available to claim.');
}
module.exports={isCard,options,load,checkout,sync,event,beforeClaim};
