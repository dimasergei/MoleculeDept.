'use strict';
// Payment flow for the card route: one persistent attempt per invoice, a Stripe payment bound to it before the
// customer sees the card form, and settlement only from what Stripe reports.
const gw=require('./pure-gateway');
const membershipPayment=require('./membership-payment');
const error=(status,message)=>Object.assign(Error(message),{status});
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function checked(result){if(result.error)throw error(503,'The card payment record could not be confirmed. Do not pay again.');return result.data;}
const bind=(db,attempt,session,config)=>db.rpc('commerce_bind_pure_gateway_session',{p_id:attempt.id,p_session:session.id,p_redirect:session.url,p_account_tag:config.account_tag});
function reversalChecked(result){
 if(result.error){
  if(['P0001','P0002','40001','PT409','22023','23505','23514'].includes(result.error.code))
   throw error(409,'Card payment state changed. Refresh the order and sync with Stripe.');
  throw error(503,'The Stripe result could not be recorded. Sync the order with Stripe before retrying.');
 }
 return result.data;
}
function assertInvoiceAttempt(invoice,attempt){
 if(!attempt||attempt.invoice_id!==invoice.id||!invoice.method_id||attempt.method_id!==invoice.method_id
    ||invoice.kind!=='goods'||attempt.amount_cents!==invoice.total_cents||attempt.currency!==invoice.currency)
  throw error(409,'The original card payment could not be matched to this order.');
}
function assertReversalsEnabled(env){
 if(!gw.configuration(env).reversals)throw error(409,'Stripe is not connected, so this payment cannot be canceled or refunded here.');
}
async function orderAttempts(db,invoice){
 return checked(await db.from('commerce_gateway_attempts').select('*').eq('invoice_id',invoice.id)
  .eq('provider','pure_gateway').eq('operation','sale').order('created_at',{ascending:false}).limit(10))||[];
}
async function applyTerminal(db,attempt,data,paymentState,actor,customerId){
 const common={p_invoice:attempt.invoice_id,p_attempt:attempt.id,p_account_tag:attempt.account_tag,p_evidence:data,p_actor:actor};
 const result=reversalChecked(await db.rpc(paymentState==='refunded'?'commerce_apply_pure_gateway_refund':'commerce_apply_pure_gateway_cancellation',
  paymentState==='refunded'?common:{...common,p_customer:customerId}));
 return {...result,state:paymentState==='refunded'?'refunded':'declined',pending:false};
}
async function notify(db,invoiceId,env,fetchImpl){
 try{await require('./invoice-notifications').dispatch(db,{invoiceId,env,limit:2,fetchImpl});}catch{}
}
function basicState(invoice,paymentState,attempt,providerStatus){
 return {id:invoice.id,status:invoice.status,payment_state:paymentState,
  pending:['awaiting_payment','refund_pending'].includes(paymentState),...(attempt?{state:attempt.state}:{}),
  ...(providerStatus?{provider_status:providerStatus}:{})};
}
function isVerifiedTestPayment(attempt){
 return attempt?.state==='review'&&attempt.error_code==='pure_gateway_test_payment';
}
async function cancelVerifiedTestOrder(db,invoice,attempt,{customerId,actor,env}){
 gw.assertBoundAttempt(attempt,env);
 if(actor!=='admin:unpaid-cancellation')throw error(409,'This Stripe test order can be closed from the order management dashboard.');
 // The RPC rechecks the server-recorded test-mode event, absence of real receipts,
 // and every other attempt while holding the invoice lock. A browser flag or a
 // missing Stripe object is never evidence that a payment was a sandbox payment.
 return reversalChecked(await db.rpc('commerce_cancel_verified_test_order',{
  p_invoice:invoice.id,p_attempt:attempt.id,p_customer:customerId,p_account_tag:attempt.account_tag,p_actor:actor
 }));
}
async function recoverAttempt(db,invoice,attempt,env,fetchImpl){
 // Stripe forgets an idempotency key after a day, so it is not a durable payment lookup.
 // Recovery reads Stripe by the saved order identity and never creates a charge.
 const session=await gw.lookup(attempt,invoice,env,fetchImpl);
 if(!session)return null;
 const config=gw.configuration(env);
 const bound=checked(await bind(db,attempt,session,config));
 return {...attempt,provider_session_id:session.id,redirect_url:session.url,state:bound.state};
}
async function confirmSale(db,attempt,data,env){
 const result=gw.result(data,attempt,env);
 const out=reversalChecked(await db.rpc('commerce_finish_gateway_attempt',{p_id:attempt.id,
  p_event:'pure-gateway-paid:'+attempt.provider_session_id,p_outcome:result.outcome,p_transaction:result.transaction,
  p_amount:result.amount,p_currency:result.currency,p_redirect:null,p_error:null}));
 return {id:attempt.invoice_id,status:out.invoice_status,payment_state:out.state==='paid'?'paid':'review',
  state:out.state,replayed:out.replayed===true};
}

async function cancelOrder(db,invoice,attempt,{customerId,actor,env,fetchImpl}){
 assertReversalsEnabled(env);
 assertInvoiceAttempt(invoice,attempt);
 if(invoice.customer_id!==customerId||invoice.status!=='accepted')throw error(409,'Only an unpaid order can be canceled.');
 if(isVerifiedTestPayment(attempt))return cancelVerifiedTestOrder(db,invoice,attempt,{customerId,actor,env});
 if(!['started','redirected','unknown','review'].includes(attempt.state))throw error(409,'A paid order requires a refund.');
 if(!attempt.provider_session_id&&attempt.state==='unknown'){
  attempt=await recoverAttempt(db,invoice,attempt,env,fetchImpl);
  if(!attempt)throw error(409,'No matching Stripe payment was found for this older order. The original account needs reconciliation before it can be closed.');
 }
 gw.assertBoundAttempt(attempt,env);
 // Reconcile automatically in the same action. A local review/unknown state can
 // be stale, and a successful previous cancellation can have lost its response.
 // Only fresh, exactly bound provider facts may resolve either case.
 const prior=await gw.status(attempt,env,fetchImpl),priorState=gw.paymentState(prior,attempt,env);
 if(priorState==='canceled')return applyTerminal(db,attempt,prior,priorState,actor||'customer:'+customerId,customerId);
 if(priorState==='refunded'&&actor==='admin:unpaid-cancellation')
  return applyTerminal(db,attempt,prior,priorState,'admin:card-reconciliation');
 if(priorState==='refund_pending')return basicState(invoice,priorState,attempt,prior.status);
 if(priorState==='paid'){
  await confirmSale(db,attempt,prior,env);
  await notify(db,invoice.id,env,fetchImpl);
  throw error(409,'Stripe shows that the card payment was received. A paid order requires a refund.');
 }
 if(priorState!=='awaiting_payment')throw error(409,'Stripe has not confirmed an unpaid payment. No cancellation was recorded.');
 const {data,paymentState}=await gw.operate('cancel',attempt,env,fetchImpl);
 if(paymentState==='canceled')return applyTerminal(db,attempt,data,paymentState,actor||'customer:'+customerId,customerId);
 if(paymentState==='refunded'&&actor==='admin:unpaid-cancellation')
  return applyTerminal(db,attempt,data,paymentState,'admin:card-reconciliation');
 if(paymentState==='refund_pending')return basicState(invoice,paymentState,attempt,data.status);
 if(paymentState==='paid'){
  await confirmSale(db,attempt,data,env);
  await notify(db,invoice.id,env,fetchImpl);
  throw error(409,'Stripe shows that the card payment was received. A paid order requires a refund.');
 }
 throw error(409,'Stripe has not confirmed cancellation. Sync the order before trying again.');
}

async function refundOrder(db,invoice,{env,fetchImpl}){
 assertReversalsEnabled(env);
 if(!['paid','processing','shipped','delivered','refunded'].includes(invoice.status))throw error(409,'A paid card order is required for a full refund.');
 const attempt=(await orderAttempts(db,invoice)).find(a=>['paid','refunded'].includes(a.state));
 assertInvoiceAttempt(invoice,attempt);
 gw.assertBoundAttempt(attempt,env);
 if(invoice.status==='refunded')return reconcileOrder(db,invoice,{attempt,env,fetchImpl});
 const prior=await gw.status(attempt,env,fetchImpl),priorState=gw.paymentState(prior,attempt,env);
 if(priorState==='refunded')return applyTerminal(db,attempt,prior,priorState,'admin:card-reconciliation');
 if(['refund_pending','refund_review'].includes(priorState))return basicState(invoice,priorState,attempt,prior.status);
 if(priorState!=='paid')throw error(409,'Stripe has not verified the original paid card charge.');
 const {data,paymentState}=await gw.operate('refund',attempt,env,fetchImpl);
 if(paymentState==='refunded')return applyTerminal(db,attempt,data,paymentState,'admin:card-refund');
 if(['refund_pending','refund_review'].includes(paymentState))return basicState(invoice,paymentState,attempt,data.status);
 throw error(409,'Stripe has not confirmed a full refund. Sync the order before trying again.');
}

async function reconcileOrder(db,invoice,{attempt,env,fetchImpl,recover=false}={}){
 assertReversalsEnabled(env);
 const attempts=attempt?[attempt]:await orderAttempts(db,invoice);
 let selected=attempts.find(a=>['paid','refunded'].includes(a.state))||attempts.find(a=>a.state!=='declined')||attempts[0];
 if(!selected)return basicState(invoice,invoice.status==='accepted'?'awaiting_payment':invoice.status==='void'?'canceled':'review');
 assertInvoiceAttempt(invoice,selected);
 if(isVerifiedTestPayment(selected))return basicState(invoice,'test_payment',selected);
 if(!selected.provider_session_id){
  if(selected.state!=='unknown')return basicState(invoice,'review',selected,'unbound');
  const recovered=await recoverAttempt(db,invoice,selected,env,fetchImpl);
  if(!recovered)return basicState(invoice,'payment_not_found',selected,'unbound');
  selected=recovered;
 }
 gw.assertBoundAttempt(selected,env);
 const data=await gw.status(selected,env,fetchImpl),paymentState=gw.paymentState(data,selected,env);
 if(paymentState==='refunded'||paymentState==='canceled')
  return applyTerminal(db,selected,data,paymentState,'admin:card-reconciliation',invoice.customer_id);
 if(paymentState==='paid'&&invoice.status==='accepted')return confirmSale(db,selected,data,env);
 return basicState(invoice,paymentState,selected,data.status);
}

async function start(db,invoice,account,config,body,user,env,fetchImpl,rateLimit,{saved}={}){
 if(!config.ready)throw error(503,'Card collection is disabled.');
 if(invoice.kind!=='goods'||!['CAD','USD'].includes(invoice.currency)||!config.currencies.includes(invoice.currency)||!membershipPayment.allowsPayment(invoice,account))throw error(409,'This order cannot be paid by card.');
 if(typeof body.attempt_id!=='string'||!UUID.test(body.attempt_id))throw error(400,'Invalid invoice or attempt reference.');
 await rateLimit(db,'native-payment:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
 const attempt=checked(await db.rpc('commerce_begin_gateway_attempt',{p_id:body.attempt_id,p_invoice:invoice.id,p_customer:user.id,p_operation:'sale',p_account_tag:config.account_tag}));
 if(!attempt.claimed)return{attempt_id:attempt.id,state:attempt.state,already_started:true,redirect_url:attempt.state==='redirected'?attempt.redirect_url:null};
 try{
  const session=await gw.create(attempt,invoice,env,fetchImpl,saved);
  const done=checked(await bind(db,attempt,session,config));
  const response={...done,attempt_id:attempt.id,redirect_url:done.state==='redirected'?session.url:null};
  if(['apple_pay','google_pay'].includes(body.express_wallet)&&attempt.claimed===true&&attempt.id===body.attempt_id&&
     user.id===invoice.customer_id&&done.id===attempt.id&&done.invoice_id===invoice.id&&done.replayed===false&&done.state==='redirected'){
   // The wallet button is optional. Failure here cannot invalidate the already bound payment,
   // create a new one, or change the address of the payment page.
   try{
    assertInvoiceAttempt(invoice,attempt);
    const {payable,...wallet}=await gw.browserSession({...attempt,provider_session_id:session.id},env,fetchImpl);
    if(payable)response.wallet=wallet;
   }catch{ /* Continue on the payment page. */ }
  }
  return response;
 }catch(cause){
  if(cause?.paymentNotCreated){
   const done=checked(await db.rpc('commerce_finish_gateway_attempt',{p_id:attempt.id,
    p_event:'pure-gateway-create-rejected:'+attempt.id+':'+cause.paymentNotCreated.accountId,p_outcome:'declined',p_transaction:null,
    p_amount:attempt.amount_cents,p_currency:attempt.currency,p_redirect:null,p_error:'pure_gateway_not_created'}));
   return{attempt_id:attempt.id,state:done.state,redirect_url:null};
  }
  // A timeout may still have opened a PaymentIntent. Keep one unknown
  // attempt; reconciliation will look up the original payment without creating one.
  checked(await db.rpc('commerce_finish_gateway_attempt',{p_id:attempt.id,p_event:'pure-gateway-create:'+attempt.id,p_outcome:'unknown',p_transaction:null,p_amount:null,p_currency:null,p_redirect:null,p_error:'pure_gateway_session_uncertain'}));
  return{attempt_id:attempt.id,state:'unknown',redirect_url:null};
 }
}

// Opens the card form for a payment that is already bound to this order.
async function session(db,invoice,account,env,fetchImpl){
 const attempt=(await orderAttempts(db,invoice)).find(row=>row.state!=='declined');
 assertInvoiceAttempt(invoice,attempt);
 if(attempt.state!=='redirected'||attempt.account_tag!==account.account_tag)throw error(409,'This payment is not open. Refresh the order status.');
 return gw.browserSession(attempt,env,fetchImpl);
}

// Record the outcome. `payment` is what Stripe reported a moment ago for a signed event; without it, Stripe is asked. `finish` is the shared recorder from native-gateway.
async function settle(db,attempt,env,fetchImpl,{finish,invoice,recover=false,payment}={}){
 const config=gw.configuration(env);
 if(attempt.provider!=='pure_gateway'||attempt.operation!=='sale'||!config.ready||attempt.account_tag!==config.account_tag||attempt.mode!=='live')throw error(503,'Card payment verification is unavailable.');
 if(!attempt.provider_session_id){
  if(!recover||attempt.state!=='unknown')return{state:attempt.state,confirmed:false,pending:true,provider_status:'unbound'};
  const recovered=await recoverAttempt(db,invoice,attempt,env,fetchImpl);
  if(!recovered)return{state:attempt.state,confirmed:false,pending:true,provider_status:'unbound'};
  attempt=recovered;
 }
 const data=payment??await gw.status(attempt,env,fetchImpl),result=gw.result(data,attempt,env);
 if(result.outcome==='unknown')return{state:attempt.state,confirmed:false,pending:true,provider_status:data.status};
 const key=result.outcome==='approved'?'pure-gateway-paid:'+attempt.provider_session_id
  :'pure-gateway-'+(result.outcome==='declined'?'canceled':'review')+':'+attempt.provider_session_id+(result.outcome==='review'?':'+result.error:'');
 const done=await finish(db,attempt,key,result,env);
 return{state:done.state,confirmed:done.state==='paid',pending:false,provider_status:data.status};
}

// A Stripe event. The payment it names is read again from Stripe and checked against the store's own record (this invoice,
// the payment bound to the attempt, exact amount and currency) before anything is recorded.
const quiet={received:true,verified:true,live_payment_applied:false};
async function event(db,raw,req,env,fetchImpl,{finish}={}){
 const ping=await gw.verifiedEvent(raw,req.headers['stripe-signature'],env,fetchImpl);
 if(!ping)return{...quiet,ignored:true};
 const rows=checked(await db.from('commerce_gateway_attempts').select('*').eq('invoice_id',ping.orderId).eq('provider','pure_gateway').eq('operation','sale').order('created_at',{ascending:false}).limit(10))||[];
 if(!rows.length){
  // Gift checkout uses service-generated version 8 UUIDs. Invoice payments
  // keep their existing routing, including the unmatched-event response.
  if(ping.orderId[14]==='8'){
   const gift=await require('./gift-gateway').event(db,ping,env,fetchImpl);
   if(gift)return gift;
  }
  return{...quiet,unmatched:true};
 }
 const config=gw.configuration(env);
 if(config.missing.length)throw error(503,'Card payment verification is unavailable. Retry delivery.');
 const attempt=rows.find(row=>row.provider_session_id===ping.paymentIntentId);
 if(!attempt){
  if(rows.some(row=>!row.provider_session_id&&row.state!=='declined'))throw error(503,'The card payment session is not recorded yet. Retry delivery.');
  throw error(409,'The card payment does not match this order.');
 }
 if(attempt.account_tag!==config.account_tag||attempt.mode!=='live')throw error(503,'Card payment verification is unavailable. Retry delivery.');
 if(['refunded','canceled'].includes(ping.eventType)){
  const data=ping.payment;
  if(config.test_payments&&data.livemode===false)return{...quiet,ignored:true};
  const paymentState=gw.paymentState(data,attempt,env);
  if(paymentState==='refunded'){
   await applyTerminal(db,attempt,data,paymentState,'verified-gateway:pure_gateway');
   await notify(db,attempt.invoice_id,env,fetchImpl);
   return{...quiet,refunded:true};
  }
  if(ping.eventType==='canceled'&&paymentState==='canceled'){
   const order=checked(await db.from('commerce_invoices').select('id,customer_id,status').eq('id',attempt.invoice_id).maybeSingle());
   if(!order||!['accepted','void'].includes(order.status))return{...quiet,ignored:true};
   // A late notification for an earlier attempt must never stop a newer payment.
   if(rows.some(row=>row.id!==attempt.id&&row.state!=='declined'))return{...quiet,ignored:true};
   await applyTerminal(db,attempt,data,paymentState,'verified-gateway:pure_gateway',order.customer_id);
   await notify(db,attempt.invoice_id,env,fetchImpl);
   return{...quiet,canceled:true};
  }
  return{...quiet,payment_state:paymentState,review:paymentState!=='refund_pending'};
 }
 const done=await settle(db,attempt,env,fetchImpl,{finish,payment:ping.payment});
 if(done.pending)throw error(503,'The card payment is not confirmed yet. Retry delivery.');
 return{received:true,verified:true,live_payment_applied:done.state==='paid',review:done.state==='review'};
}
module.exports={start,session,settle,event,cancelOrder,refundOrder,reconcileOrder};
