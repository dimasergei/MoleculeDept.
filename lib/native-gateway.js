'use strict';
const {randomUUID,createHash}=require('node:crypto');
const cfg=require('./gateway-config'),provider=require('./gateway-providers');
const peptidepay=require('./peptidepay');
const rampex=require('./rampex'),rampexPayments=require('./rampex-payments');
const membershipPayment=require('./membership-payment');
const pureGatewayPayments=require('./pure-gateway-payments');
const {assertAdmin}=require('./admin-auth');
const {isAllowedOrigin,enforceRateLimit}=require('./checkout-security');
const guestCheckout=require('./guest-checkout');
const guestWallet=require('./guest-wallet-handoff');
const {isUsdcProvider,accepted}=require('./pure-payment-policy');
const {error}=cfg,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function checked(r){if(r.error){const code=r.error.code;if(['P0001','40001','PT409','23505','23514'].includes(code))throw error(409,'Payment state changed or an attempt already exists. Reload and reconcile before trying again.');if(['P0002','PGRST116'].includes(code))throw error(404,'Invoice or payment not found.');throw error(503,'Payment record could not be confirmed. Do not submit another charge.');}return r.data;}
function uuid(v){if(typeof v!=='string'||!UUID.test(v))throw error(400,'Invalid invoice or attempt reference.');return v;}
async function rawBody(req){
 // Vercel restores the original stream but exposes parsed JSON through a lazy
 // body getter. Consume the stream without accessing that getter: signatures
 // cover the original bytes, including whitespace and JSON number formatting.
 if(typeof req[Symbol.asyncIterator]==='function'){
  let size=0;const parts=[];
  for await(const chunk of req){const raw=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=raw.length;if(size>65536)throw error(413,'Request too large.');parts.push(raw);}
  return Buffer.concat(parts);
 }
 // Support explicitly buffered adapters; parsed objects can never recover the
 // signed bytes and must not be serialized as a substitute.
 const body=Object.getOwnPropertyDescriptor(req,'body')?.value;
 if(Buffer.isBuffer(body)||typeof body==='string'){const raw=Buffer.isBuffer(body)?body:Buffer.from(body);if(raw.length>65536)throw error(413,'Request too large.');return raw;}
 throw error(400,'Raw gateway body required.');
}
function jsonBody(raw){if(raw.length>16384)throw error(413,'Request too large.');let b;try{b=JSON.parse(raw.toString('utf8'));}catch{throw error(400,'Invalid JSON.');}if(!b||typeof b!=='object'||Array.isArray(b))throw error(400,'Invalid request.');return b;}
function scalarForm(raw,contentType){if(contentType.includes('application/json'))return jsonBody(raw);if(!contentType.includes('application/x-www-form-urlencoded'))throw error(415,'Unsupported callback format.');const p=new URLSearchParams(raw.toString('utf8')),result={};for(const [k,v]of p){if(Object.hasOwn(result,k)||k.length>60||v.length>4000)throw error(400,'Ambiguous callback fields.');result[k]=v;}return result;}
async function user(req,db){const token=/^Bearer ([A-Za-z0-9._~-]{20,8192})$/.exec(req.headers?.authorization||'');if(!token)throw error(401,'Sign in to view and pay your invoice.');const r=await db.auth.getUser(token[1]);if(r.error||!r.data?.user?.email_confirmed_at||!r.data.user.email)throw error(401,'Sign in again with a verified email.');return r.data.user;}
async function account(db,invoice){const a=checked(await db.from('commerce_gateway_accounts').select('*').eq('method_id',invoice.method_id).maybeSingle());if(!a)throw error(409,'This invoice does not use a native gateway.');const m=checked(await db.from('commerce_payment_methods').select('*').eq('id',invoice.method_id).single());return{...a,method:m};}
async function invoiceFor(db,id,uid){let q=db.from('commerce_invoices').select('*').eq('id',uuid(id));if(uid)q=q.eq('customer_id',uid);const i=checked(await q.single());if(!i)throw error(404,'Invoice not found.');return i;}
// The payment page is opened with Stripe's reference. It only selects the order: the caller must still be allowed to see it.
async function invoiceOfPayment(db,payment){
 if(!/^pi_[A-Za-z0-9_]{6,120}$/.test(payment))throw error(400,'Invalid payment reference.');
 const row=checked(await db.from('commerce_gateway_attempts').select('invoice_id').eq('provider','pure_gateway').eq('provider_session_id',payment).maybeSingle());
 if(!row)throw error(404,'Invoice not found.');
 return row.invoice_id;
}
// What the payment page lists beside the card form. Every amount is the one saved with the order.
function orderSummary(i){
 const lines=[...(i.pricing?.lines||[]),...(i.pricing?.bundled_items||[])].map(line=>({id:line.id,name:line.name,size:line.size,qty:line.qty,total_cents:line.gross_cents??line.line_total_cents}));
 if(i.kind!=='goods'||!lines.length||!lines.every(line=>Number.isSafeInteger(line.total_cents)))return null;
 return {lines,subtotal_cents:i.subtotal_cents,discount_cents:i.discount_cents,shipping_cents:i.shipping_cents,tax_cents:i.tax_cents,credit_cents:i.credit_redeemed_cents};
}
async function customerInvoice(req,db,id,env){
 if(req.headers.authorization!==undefined){
  const customer=await user(req,db);
  return {customer,invoice:await invoiceFor(db,id,customer.id),guest:false};
 }
 const credential=guestCheckout.readCredential(req,id,env);
 if(!credential)throw error(401,'Open this guest order in the browser used to check out, or sign in to view an account order.');
 const invoice=await invoiceFor(db,id,credential.id);
 if(!guestCheckout.isGuestInvoice(invoice)||!['CAD','USD'].includes(invoice.currency))throw error(404,'Invoice not found.');
 return {customer:{id:credential.id,email:invoice.customer_email},invoice,guest:true};
}
// Keep private routing and settlement fields server-side. An uncertain create
// can only request a hold. The database checks receipts and events under lock.
const attemptFields='id,state,operation,redirect_url,error_code';
const cardHoldFields=attemptFields+',invoice_id,method_id,account_tag,provider,mode,amount_cents,currency,provider_session_id,provider_transaction_id,settlement_address,rampex_link_id,rampex_provider';
function guestCardAttempt(invoice,owner,account,config,attempts,{retry=false}={}){
 const pending=invoice.cancellation_status==='pending'&&!!invoice.cancellation_requested_at;
 if((invoice.cancellation_status!=null||invoice.cancellation_requested_at!=null)&&!(retry&&pending))return null;
 if(!guestCheckout.isGuestInvoice(invoice)||invoice.customer_id!==owner.id||invoice.status!=='accepted'||
    !invoice.checkout_version||!invoice.accepted_at||invoice.paid_at!=null||!(Date.parse(invoice.expires_at)>Date.now())||
    invoice.payment_snapshot?.kind!=='hosted_link'||!Number.isSafeInteger(invoice.total_cents)||invoice.total_cents<50||
    invoice.tracking_number!=null||invoice.tracking_carrier!=null||invoice.fulfillment_note!=null)return null;
 if(account.provider!=='pure_gateway'||account.mode!=='live'||account.method_id!==invoice.method_id||
    account.method.id!==invoice.method_id||account.method.kind!=='hosted_link'||account.method.native_provider!==account.provider||
    !account.method.active||!guestCheckout.methodAllowed(account.method)||!config.ready||config.mode!=='live'||
    config.account_tag!==account.account_tag||!config.currencies.includes(invoice.currency))return null;
 const a=attempts[0];
 if(attempts.length!==1||!a||!UUID.test(a.id)||a.invoice_id!==invoice.id||a.method_id!==invoice.method_id||
    a.provider!==account.provider||a.mode!==account.mode||a.account_tag!==account.account_tag||a.operation!=='sale'||
    a.amount_cents!==invoice.total_cents||a.currency!==invoice.currency||a.state!=='unknown'||
    a.error_code!=='pure_gateway_session_uncertain'||a.provider_session_id!=null||a.provider_transaction_id!=null||
    a.redirect_url!=null||a.settlement_address!=null||a.rampex_link_id!=null||a.rampex_provider!=null)return null;
 return a;
}
async function guestCardHold(req,body,db,env,rateLimit){
 if(req.headers.authorization!==undefined)throw error(403,'Use your guest order access to request a hold.');
 if(body.no_payment_sent!==true||Object.keys(body).length!==3)throw error(400,'Confirm that no payment was sent.');
 const id=uuid(body.invoice_id);
 const {customer,invoice,guest}=await customerInvoice(req,db,id,env);
 if(!guest||invoice.id!==id||invoice.customer_id!==customer.id)throw error(404,'Invoice not found.');
 await rateLimit(db,'guest-card-hold:'+customer.id,env.CHECKOUT_RATE_LIMIT_SECRET);
 const gateway=await account(db,invoice);
 const attempts=checked(await db.from('commerce_gateway_attempts').select(cardHoldFields).eq('invoice_id',id).limit(2))||[];
 const attempt=guestCardAttempt(invoice,customer,gateway,cfg.configuration('pure_gateway',env),attempts,{retry:true});
 if(!attempt)throw error(409,'This payment needs review. Refresh the order before proceeding.');
 // The RPC also verifies that a duplicate is the same pending card hold.
 const held=checked(await db.rpc('commerce_request_unbound_card_cancellation',{
  p_id:id,p_attempt:attempt.id,p_customer:customer.id,p_actor:'customer:'+customer.id
 }));
 if(held?.id!==id||held.status!=='accepted'||held.cancellation_status!=='pending')
  throw error(409,'The hold could not be confirmed. Refresh the order to check its status.');
 return {id,status:'accepted',cancellation_status:'pending'};
}
function requireGuestWallet(invoice,gateway){
 if(!guestCheckout.isGuestInvoice(invoice)||invoice.currency!=='USD'||!isUsdcProvider(gateway.provider)||
    gateway.method.native_provider!==gateway.provider||!guestCheckout.methodAllowed(gateway.method))
  throw error(404,'Guest wallet order not found.');
 if(invoice.status!=='accepted'||invoice.cancellation_requested_at||!(Date.parse(invoice.expires_at)>Date.now()))
  throw error(409,'This order is no longer available for wallet payment.');
}
function billing(body,email,countries){const result={email};for(const [key,max]of Object.entries({first_name:50,last_name:50,address1:100,city:50,state:50,zip:20,country:2})){const v=body?.[key];if(typeof v!=='string'||!v.trim()||v.length>max||/[\r\n\u0000]/.test(v))throw error(400,'Complete your card billing address.');result[key]=v.trim();}result.country=result.country.toUpperCase();if(!countries.includes(result.country))throw error(400,'This billing country is not supported by the gateway route.');return result;}
function threeDS(body,required){if(!body){if(required)throw error(400,'Complete cardholder authentication first.');return null;}if(!['verified','attempted'].includes(body.status)||typeof body.cavv!=='string'||! /^[A-Za-z0-9+/=]{8,50}$/.test(body.cavv))throw error(400,'Invalid cardholder authentication.');const out={status:body.status,cavv:body.cavv};for(const key of ['xid','three_ds_version','directory_server_id'])if(body[key]){if(typeof body[key]!=='string'||body[key].length>50)throw error(400,'Invalid authentication details.');out[key]=body[key];}return out;}
async function finish(db,attempt,event,result,env){const data=checked(await db.rpc('commerce_finish_gateway_attempt',{p_id:attempt.id,p_event:event,p_outcome:result.outcome,p_transaction:result.transaction||null,p_amount:result.amount??null,p_currency:result.currency||null,p_redirect:result.redirect||null,p_error:result.error||null}));if(['paid','refunded'].includes(data.state)){try{await require('./invoice-notifications').dispatch(db,{invoiceId:attempt.invoice_id,env,limit:2});}catch{}}return data;}
async function startPayment(db,i,a,c,body,u,env,fetchImpl,rateLimit){
 if(!accepted({native_provider:a.provider}))throw error(409,'This payment method is closed. Contact support to pay by card.');
 if(body.express_wallet!==undefined&&(a.provider!=='pure_gateway'||!['apple_pay','google_pay'].includes(body.express_wallet)))
  throw error(400,'Choose a supported wallet for this payment method.');
 if(!membershipPayment.allowsPayment(i,a))throw error(409,'This membership or subscription payment is unavailable. Start a current membership checkout.');
 if(i.cancellation_requested_at)throw error(409,'Cancellation has been requested for this order. Do not send payment.');
 if(!a.method.active||c.account_tag!==a.account_tag||c.mode!==a.mode||!c.currencies.includes(i.currency))throw error(409,'This gateway account or currency is unavailable.');
 if(i.status!=='accepted'||Date.parse(i.expires_at)<=Date.now())throw error(409,'Accept a current final invoice before paying.');
 if(body.confirm_amount_cents!==i.total_cents||body.confirm_currency!==i.currency)throw error(409,'Review the current final amount before paying.');
 if(body.consent!==true)throw error(400,'Confirm the one-time charge.');
 if(a.provider==='peptidepay'&&(body.crypto_conversion_consent!==true||i.total_cents<100||i.total_cents>10000000))throw error(400,'Review the card-to-crypto payment disclosure and confirm the supported invoice amount.');
 let request;
 if(isUsdcProvider(a.provider)){uuid(body.attempt_id);await rateLimit(db,'native-payment:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);return require('./polygon-usdc').start(db,i,a,c,body,u,env,fetchImpl);}
 if(a.provider==='rampex'){uuid(body.attempt_id);return rampexPayments.start(db,i,a,c,body,u,env,fetchImpl,rateLimit);}
 if(a.provider==='pure_gateway')return require('./checkout-diagnostics').monitorCardStart(fetchImpl,
  request=>pureGatewayPayments.start(db,i,a,c,body,u,env,request,rateLimit));
 if(a.provider==='nmi'){const bill=billing(body.billing,u.email,a.countries);request=provider.nmiSaleBody({id:uuid(body.attempt_id),invoice_id:i.id,amount_cents:i.total_cents,currency:i.currency},body.payment_token,bill,threeDS(body.cardholder_auth,c.three_ds));}
 else if(!a.countries.includes(String(body.billing?.country||'').toUpperCase()))throw error(400,'Choose a supported billing country.');
 await rateLimit(db,'native-payment:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
 const attempt=checked(await db.rpc('commerce_begin_gateway_attempt',{p_id:uuid(body.attempt_id),p_invoice:i.id,p_customer:u.id,p_operation:'sale',p_account_tag:c.account_tag}));
 if(!attempt.claimed)return{attempt_id:attempt.id,state:attempt.state,redirect_url:attempt.state==='redirected'?attempt.redirect_url:null,already_started:true};
 let result;
 try{
  if(a.provider==='nmi')result=provider.nmiResult(await provider.nmiRequest('/sale','POST',request,env,fetchImpl),attempt);
  else if(a.provider==='peptidepay'){
   const session=await peptidepay.create(attempt,env,fetchImpl);
   const done=checked(await db.rpc('commerce_bind_peptidepay_session',{p_id:attempt.id,p_session:session.id,p_address:session.address,p_redirect:session.url}));
   return{...done,attempt_id:attempt.id,redirect_url:done.state==='redirected'?session.url:null};
  }
  else result={outcome:'redirected',redirect:await provider.payerCreate(attempt,i,env,fetchImpl)};
 }catch{result={outcome:'unknown',error:'provider_result_uncertain'};}
 const done=await finish(db,attempt,'response:'+attempt.id,result,env);
 return{...done,attempt_id:attempt.id,redirect_url:done.state==='redirected'?result.redirect:null};
}
async function webhook(db,kind,raw,req,env,fetchImpl){
 if(kind==='peptidepay-webhook'){
  const event=peptidepay.verify(raw,req.headers['x-peptidepay-signature'],env);
  if(event.event!=='order.paid')return{received:true,verified:true,ignored:true,live_payment_applied:false};
  // Provider simulator events never grant production entitlement, even with a valid signature.
  if(event.test===true||event.livemode===false||event.mode==='test'||String(event.session_id||'').startsWith('cs_test_'))return{received:true,verified:true,test:true,live_payment_applied:false};
  if(!UUID.test(event.order_id||''))return{received:true,verified:true,unmatched:true,live_payment_applied:false};
  const attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',event.order_id).eq('provider','peptidepay').maybeSingle());
  if(!attempt)return{received:true,verified:true,unmatched:true,live_payment_applied:false};
  const c=cfg.configuration('peptidepay',env);
  if(c.missing.length||c.mode!=='live'||attempt.mode!=='live'||attempt.account_tag!==c.account_tag)throw error(503,'PeptidePay settlement verification is not configured.');
  if(!attempt.provider_session_id)throw error(503,'PeptidePay session recording is not confirmed yet. Retry delivery.');
  if(event.session_id!==attempt.provider_session_id)throw error(409,'PeptidePay session does not match this invoice attempt.');
  const session=await peptidepay.retrieve(attempt,env,fetchImpl),result=peptidepay.result(session,attempt,event);
  if(result.outcome==='unknown')throw error(503,'PeptidePay settlement is not confirmed yet. Retry delivery.');
  const done=await finish(db,attempt,'peptidepay-paid:'+attempt.provider_session_id,result,env);
  return{received:true,verified:true,live_payment_applied:done.state==='paid',review:done.state==='review'};
 }
 if(kind==='nmi-webhook'){
  const c=cfg.configuration('nmi',env);if(c.missing.length||!['sandbox','live'].includes(c.mode))throw error(503,'NMI callback is not configured.');
  const event=provider.verifyNmi(raw,req.headers['webhook-signature'],env),body=event.event_body;
  if(!['transaction.sale.success','transaction.sale.failure','transaction.sale.unknown','transaction.refund.success','transaction.void.success'].includes(event.event_type))return{received:true,ignored:true};
  let attempt;if(UUID.test(body.order_id||''))attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',body.order_id).eq('provider','nmi').maybeSingle());
  if(!attempt)return{received:true,unmatched:true};
  if(attempt.account_tag!==c.account_tag||attempt.mode!==c.mode)throw error(401,'Gateway account mismatch.');
  const tx=String(body.transaction_id||'');if(!/^[A-Za-z0-9_-]{2,100}$/.test(tx))throw error(400,'Invalid transaction reference.');
  const originalSale=attempt;
  if(event.event_type.includes('refund')||event.event_type.includes('void')){
   const ref=checked(await db.from('commerce_gateway_attempts').select('*').eq('invoice_id',attempt.invoice_id).eq('operation','refund').maybeSingle());
   if(!ref){await finish(db,attempt,'nmi-event:'+event.event_id,{outcome:'review',transaction:tx,error:'external_reversal_requires_reconciliation'},env);return{received:true,review:true};}attempt=ref;
  }
  const transaction=await provider.nmiRequest('/'+encodeURIComponent(tx),'GET',null,env,fetchImpl);
  const result=provider.nmiResult(transaction,{...attempt,provider_transaction_id:attempt.provider_transaction_id||tx},attempt.operation,originalSale);await finish(db,attempt,'nmi-event:'+event.event_id,result,env);return{received:true};
 }
 const c=cfg.configuration('payerurl',env);if(c.missing.length||c.mode!=='live')throw error(503,'Crypto callback is not configured.');
 const body=scalarForm(raw,String(req.headers['content-type']||'')),result=provider.verifyPayer(body,req.headers.authorization,env);
 const attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',uuid(result.attempt_id)).eq('provider','payerurl').maybeSingle());
 if(!attempt)throw error(404,'Crypto order not found.');if(attempt.account_tag!==c.account_tag||attempt.mode!==c.mode)throw error(401,'Crypto account mismatch.');
 await finish(db,attempt,'payer-event:'+result.transaction+':'+String(body.status_code),result,env);return{status:2040,message:'Notification recorded'};
}
// What the owner's card page shows. Routes and payments of an earlier account are marked, not hidden, and the
// account fingerprint itself stays on the server.
async function adminView(db,env){
 const tag=cfg.configuration('pure_gateway',env).account_tag;
 const rows=result=>(checked(result)||[]).map(({account_tag,...row})=>({...row,current:!!tag&&account_tag===tag}));
 return{
  configuration:cfg.publicStatus(env).filter(c=>accepted({native_provider:c.provider})),
  // The same answer checkout gets.
  cards_on:(await require('./direct-checkout').methods(db,env,'US','USD')).some(m=>m.native_provider==='pure_gateway'),
  accounts:rows(await db.from('commerce_gateway_accounts').select('method_id,provider,mode,countries,account_tag').order('created_at',{ascending:false})),
  methods:checked(await db.from('commerce_payment_methods').select('id,label,currency,active,version,payee,sale_scope,acceptance_reference,native_provider').in('native_provider',cfg.PROVIDERS)),
  attempts:rows(await db.from('commerce_gateway_attempts').select('id,invoice_id,provider,mode,operation,state,amount_cents,currency,provider_transaction_id,provider_session_id,error_code,updated_at,account_tag').order('created_at',{ascending:false}).limit(50)),
  events:checked(await db.from('commerce_gateway_events').select('*').eq('outcome','review').order('created_at',{ascending:false}).limit(20))
 };
}
async function handle(req,res,params,deps={}){
 const env=deps.env||process.env,kind=params.get('native'),fetchImpl=deps.fetchImpl||fetch;
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Vary','Authorization, Cookie');
 try{
  if(kind==='polygon-usdc-readiness'){
   if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Use GET.'});}
   return res.status(200).json(await require('./polygon-usdc').readiness(env,fetchImpl));
  }
  if(!['customer','admin','nmi-webhook','payerurl-webhook','peptidepay-webhook'].includes(kind))throw error(404,'Unknown payment endpoint.');
  if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed.'});
  if(kind.endsWith('webhook')){if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});const raw=await rawBody(req);const db=deps.db||require('./inventory-db').inventoryDb();return res.status(200).json(await webhook(db,kind,raw,req,env,fetchImpl));}
  if(kind==='admin')await assertAdmin(req,{...deps,env});
  const db=deps.db||require('./inventory-db').inventoryDb();
  if(req.method==='GET'){
   if(kind==='admin')return res.status(200).json(await adminView(db,env));
   const id=params.has('payment')?await invoiceOfPayment(db,params.get('payment')):params.get('invoice');
   const {customer:u,invoice:i,guest}=await customerInvoice(req,db,id,env);
   const a=await account(db,i),c=cfg.configuration(a.provider,env);
   if(guest&&!guestCheckout.methodAllowed(a.method))throw error(404,'Invoice not found.');
   const guestCard=guest&&a.provider==='pure_gateway'&&i.id===id;
   const attempts=checked(await db.from('commerce_gateway_attempts').select(guestCard?cardHoldFields:attemptFields).eq('invoice_id',i.id).order('created_at',{ascending:false}).limit(10))||[];
   const canHold=guestCard&&guestCardAttempt(i,u,a,c,attempts);
   const publicAttempts=attempts.map(({id,state,operation,error_code,redirect_url})=>({id,state,operation,error_code,redirect_url:state==='redirected'?redirect_url:null}));
   return res.status(200).json({invoice:{id:i.id,status:i.status,cancellation_status:i.cancellation_status,cancellation_requested_at:i.cancellation_requested_at,amount_cents:i.total_cents,currency:i.currency,expires_at:i.expires_at,kind:i.kind,order_number:i.public_order_number,...(i.request_data?.monthly?{monthly:true}:{}),...(guest?{guest:true}:{}),...(canHold?{can_request_card_hold:true}:{})},gateway:{provider:a.provider,mode:a.mode,ready:!i.cancellation_requested_at&&i.status==='accepted'&&membershipPayment.allowsPayment(i,a)&&c.ready&&a.method.active&&c.account_tag===a.account_tag&&c.currencies.includes(i.currency),countries:a.countries,tokenization_key:a.provider==='nmi'&&c.ready?c.tokenization_key:undefined,three_ds:c.three_ds,wallets:c.wallets,...(a.provider==='pure_gateway'?{origin:c.origin}:{})},...(a.provider==='pure_gateway'?{summary:orderSummary(i)}:{}),...(isUsdcProvider(a.provider)?{crypto:await require('./polygon-usdc').customerState(db,i,u,env,a.provider)}:{}),attempts:publicAttempts,...((guest&&isUsdcProvider(a.provider))?{}:{customer:{email:u.email,name:i.customer_name,address:i.request_data.address||{},...(i.request_data.checkout?.billing_address?{billing_address:i.request_data.checkout.billing_address}:{})}})});
  }
  if(!isAllowedOrigin(req.headers.origin,env.SITE_URL))throw error(403,'Origin not allowed.');
  if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw error(415,'JSON required.');
  const body=jsonBody(await rawBody(req));
  if(kind==='customer'){
   const rateLimit=deps.rateLimit||enforceRateLimit;
   if(body.action==='guest_card_hold')return res.status(200).json(await guestCardHold(req,body,db,env,rateLimit));
   if(body.action==='guest_wallet_exchange'){
    if(req.headers.authorization!==undefined)throw error(400,'Use guest order access to open this wallet link.');
    const id=uuid(body.invoice_id),identity=guestWallet.verify(id,body.ticket,env);
    if(!identity)throw error(401,'This wallet link is invalid or expired. Copy a new link from your checkout browser.');
    await rateLimit(db,'guest-wallet-exchange:'+identity,env.CHECKOUT_RATE_LIMIT_SECRET);
    const invoice=await invoiceFor(db,id,identity);
    requireGuestWallet(invoice,await account(db,invoice));
    guestCheckout.credentialFor(id,res,env,identity).issue();
    return res.status(200).json({ready:true});
   }
   if(!['pay','card_session','confirm_crypto','confirm_card','guest_wallet_link'].includes(body.action))throw error(400,'Unsupported customer payment action.');
   const {customer:u,invoice:i,guest}=await customerInvoice(req,db,body.invoice_id,env);
   const a=await account(db,i);
   if(guest&&!guestCheckout.methodAllowed(a.method))throw error(404,'Invoice not found.');
   if(body.action==='guest_wallet_link'){
    if(!guest)throw error(403,'Wallet links are only used for guest orders.');
    requireGuestWallet(i,a);
    await rateLimit(db,'guest-wallet-link:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
    return res.status(200).json({ticket:guestWallet.issue(i.id,u.id,env)});
   }
   if(body.action==='card_session'){
    if(a.provider!=='pure_gateway')throw error(400,'This order is not paid by card.');
    if(i.status!=='accepted'||i.cancellation_requested_at||!(Date.parse(i.expires_at)>Date.now()))throw error(409,'This order is not open for payment.');
    await rateLimit(db,'card-session:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
    return res.status(200).json(await pureGatewayPayments.session(db,i,a,env,fetchImpl));
   }
   if(body.action==='confirm_card'){
    // The customer finished the card form. This only asks Stripe what really happened; the browser proves nothing.
    if(a.provider!=='pure_gateway')throw error(400,'This order is not paid by card.');
    await rateLimit(db,'card-confirm:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
    const attempts=checked(await db.from('commerce_gateway_attempts').select('*').eq('invoice_id',i.id).eq('provider','pure_gateway').eq('operation','sale').order('created_at',{ascending:false}).limit(5))||[];
    const attempt=attempts.find(x=>x.state!=='declined');
    if(!attempt)throw error(404,'No card payment is in progress for this order.');
    return res.status(200).json(await pureGatewayPayments.settle(db,attempt,env,fetchImpl,{finish}));
   }
   if(body.action==='confirm_crypto'){
    if(!isUsdcProvider(a.provider))throw error(400,'This invoice does not use direct USDC.');
    const c=cfg.configuration(a.provider,env);
    await (deps.rateLimit||enforceRateLimit)(db,'crypto-confirm:'+u.id,env.CHECKOUT_RATE_LIMIT_SECRET);
    return res.status(200).json(await require('./polygon-usdc').confirm(db,i,a,c,body,u,env,fetchImpl));
   }
   const c=cfg.assertReady(a.provider,env);
   return res.status(200).json(await startPayment(db,i,a,c,body,u,env,fetchImpl,deps.rateLimit||enforceRateLimit));
  }
  if(body.action==='configure'){
   if(body.active===true&&!accepted({native_provider:body.provider}))throw error(409,'New payments are taken through Stripe only.');
   const c=cfg.configuration(body.provider,env);if(!c.account_tag)throw error(409,'Configure your own gateway identity and server credentials first.');
   // The card route is shown at checkout only while STRIPE_PAYMENTS_ENABLED is on, so it may be registered active while it is off.
   if(body.active===true&&!c.ready&&body.provider!=='pure_gateway')throw error(409,'The gateway is not ready for activation. Complete its missing configuration and tests.');
   if(!c.currencies.includes(body.currency)||!['goods','membership','both'].includes(body.sale_scope)||body.confirmed!==true||!Number.isInteger(body.version)||body.version<0)throw error(400,'Confirm the actual approved currency and sale scope.');
   for(const [key,min,max]of [['label',3,80],['payee',2,180],['approval_reference',8,400]])if(typeof body[key]!=='string'||body[key].length<min||body[key].length>max)throw error(400,'Complete gateway identity and approval fields.');
   const usdc=isUsdcProvider(body.provider);
   const shippingCountries=usdc?require('../config/checkout.json').shipping_countries.filter(code=>!require('../config/shipping-zones.json').unavailable_countries.includes(code)):null;
   if(!Array.isArray(body.countries)||!body.countries.length||body.countries.length>(shippingCountries?.length||60)||body.countries.some(x=>typeof x!=='string'||! /^[A-Z]{2}$/.test(x))
    ||shippingCountries&&(new Set(body.countries).size!==body.countries.length||body.countries.some(code=>!shippingCountries.includes(code))))throw error(400,shippingCountries?'Choose unique countries from the supported shipping destinations.':'Enter approved two-letter country codes.');
   if(body.provider==='rampex'){if(body.rampex_provider!=='hosted'||body.currency!=='USD'||!['goods','both'].includes(body.sale_scope))throw error(400,'Rampex requires hosted USD checkout for products and supported prepaid memberships.');rampex.assertRail(body.rampex_provider);}
   if(body.provider==='polygon_usdc'&&(body.currency!=='USD'||!['goods','both'].includes(body.sale_scope)))throw error(400,'Direct USDC requires USD checkout for products and supported prepaid memberships.');
   if(usdc&&body.provider!=='polygon_usdc'&&(body.currency!=='USD'||body.sale_scope!=='goods'))throw error(400,'This USDC network supports USD merchandise checkout only.');
   if(body.provider==='pure_gateway'&&(!['CAD','USD'].includes(body.currency)||body.sale_scope!=='goods'))throw error(400,'Card payments support Canadian or US dollars for products only.');
   if(body.provider==='pure_gateway'){
    if(c.missing.length)throw error(409,'Add these Stripe settings to the store first: '+c.missing.join(', ')+'.');
    const owner=await require('./stripe-payments').account(env,fetchImpl);
    if(owner.id!==env.STRIPE_ACCOUNT_ID)throw error(409,'The Stripe secret key belongs to a different account than STRIPE_ACCOUNT_ID.');
    if(body.active===true&&!owner.charges_enabled)throw error(409,'Stripe has not enabled charges on this account yet.');
   }
   if(usdc&&body.active===true){const state=await require('./polygon-usdc').readiness(env,fetchImpl,body.provider);if(!state.ready)throw error(409,'USDC chain, token and finality verification must pass before activation.');}
   const data={...body,id:uuid(body.id||randomUUID()),mode:c.mode,account_tag:c.account_tag,active:body.active===true,...(usdc?{[body.provider==='polygon_usdc'?'polygon_recipient':body.provider+'_recipient']:c.recipient}:{})};
   return res.status(200).json(checked(await db.rpc(body.provider==='rampex'?'commerce_configure_rampex_gateway':usdc?'commerce_configure_'+body.provider+'_gateway':body.provider==='pure_gateway'?'commerce_configure_pure_gateway':'commerce_configure_native_gateway',{p_data:data,p_actor:'admin-native:'+randomUUID()})));
  }
  if(body.action==='reconcile'||body.action==='refund'){
   const i=await invoiceFor(db,body.invoice_id),a=await account(db,i),c=cfg.configuration(a.provider,env);
   if(isUsdcProvider(a.provider)){
    if(body.action==='refund')throw error(409,'Direct crypto refunds require a separately confirmed customer destination and an owner-authorized wallet transaction. No refund is sent automatically.');
    return res.status(200).json(await require('./polygon-usdc').confirm(db,i,a,c,{...body,tx_hash:body.tx_hash||body.transaction_hash}, {id:i.customer_id},env,fetchImpl));
   }
   if(a.provider==='rampex'){
    if(body.action==='refund')throw error(409,'Rampex has no documented refund API. Verify the refund destination and network directly with the customer and provider; never automatically refund to an on-ramp source address.');
    if(c.missing.length||c.account_tag!==a.account_tag)throw error(409,'Rampex account verification is unavailable.');
    const attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',uuid(body.attempt_id)).eq('invoice_id',i.id).eq('provider','rampex').single());
    return res.status(200).json(await rampexPayments.settle(db,attempt,env,fetchImpl));
   }
   if(a.provider==='pure_gateway'){
    if(body.action==='refund')throw error(409,'Open Manage Order to confirm a full card refund.');
    if(c.missing.length||c.account_tag!==a.account_tag)throw error(409,'Card payment verification is unavailable.');
    const attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',uuid(body.attempt_id)).eq('invoice_id',i.id).eq('provider','pure_gateway').single());
    const outcome=await pureGatewayPayments.reconcileOrder(db,i,{attempt,env,fetchImpl,recover:true});
    if(outcome.status!==i.status){try{await require('./invoice-notifications').dispatch(db,{invoiceId:i.id,env,limit:2,fetchImpl});}catch{}}
    return res.status(200).json(outcome);
   }
   if(a.provider==='peptidepay'){
    if(body.action==='refund')throw error(409,'PeptidePay has no refund API. Coordinate a verified refund destination and network with the customer/provider, then record the completed refund in the payment desk. Do not automatically return funds to an on-ramp source address.');
    if(c.missing.length||c.mode!=='live'||c.account_tag!==a.account_tag)throw error(409,'PeptidePay verification configuration is unavailable.');
    const attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',uuid(body.attempt_id)).eq('invoice_id',i.id).eq('provider','peptidepay').single());
    if(attempt.mode!=='live'||attempt.account_tag!==c.account_tag)throw error(409,'PeptidePay account mismatch.');
    const session=await peptidepay.retrieve(attempt,env,fetchImpl),result=peptidepay.result(session,attempt);
    return res.status(200).json(await finish(db,attempt,'peptidepay-query:'+randomUUID(),result,env));
   }
   if(a.provider!=='nmi'||c.missing.length||c.account_tag!==a.account_tag)throw error(409,'NMI reconciliation credentials are not available.');
   const sale=checked(await db.from('commerce_gateway_attempts').select('*').eq('invoice_id',i.id).eq('operation','sale').eq('state','paid').maybeSingle());
   let attempt;
   if(body.action==='reconcile')attempt=checked(await db.from('commerce_gateway_attempts').select('*').eq('id',uuid(body.attempt_id)).eq('invoice_id',i.id).single());
   else{
    if(body.confirm_refund!==true||body.confirm_amount_cents!==i.total_cents)throw error(400,'Explicitly confirm the full external refund amount.');
    cfg.assertReady('nmi',env);
    if(!sale?.provider_transaction_id)throw error(409,'Original successful NMI sale is required.');
    const original=await provider.nmiRequest('/'+encodeURIComponent(sale.provider_transaction_id),'GET',null,env,fetchImpl);
    if(provider.nmiResult(original,sale).outcome!=='approved')throw error(409,'The original sale could not be verified. Reconcile it before refunding.');
    if(c.mode==='live'&&!['complete','settled'].includes(String(original.status).toLowerCase()))throw error(409,'NMI only refunds settled transactions. This payment has not settled; review cancellation/void options in the gateway.');
    attempt=checked(await db.rpc('commerce_begin_gateway_attempt',{p_id:uuid(body.attempt_id),p_invoice:i.id,p_customer:i.customer_id,p_operation:'refund',p_account_tag:c.account_tag}));
    if(!attempt.claimed)return res.status(200).json({state:attempt.state,already_started:true});
   }
   let transactionId=body.action==='refund'?sale?.provider_transaction_id:(attempt.provider_transaction_id||body.transaction_id||(attempt.operation==='refund'?sale?.provider_transaction_id:null));
   if(typeof transactionId!=='string'||! /^[A-Za-z0-9_-]{2,100}$/.test(transactionId))throw error(400,'Use the exact transaction reference from your NMI account.');
   let result;try{
    if(body.action==='refund'){
     const submitted=await provider.nmiRequest('/'+encodeURIComponent(transactionId)+'/refund','POST',{amount:Number(provider.decimal(attempt.amount_cents))},env,fetchImpl);
     const refundId=String(submitted.id||'');if(!/^[A-Za-z0-9_-]{2,100}$/.test(refundId))throw error(502,'Refund response has no transaction reference. Reconcile before retrying.');
     transactionId=refundId;
     await finish(db,attempt,'refund-submitted:'+attempt.id,{outcome:'unknown',transaction:refundId,error:'refund_query_pending'},env);
    }
    result=provider.nmiResult(await provider.nmiRequest('/'+encodeURIComponent(transactionId),'GET',null,env,fetchImpl),{...attempt,provider_transaction_id:transactionId},attempt.operation,sale);
   }catch{result={outcome:'unknown',transaction:transactionId,error:'reconciliation_uncertain'};}
   return res.status(200).json(await finish(db,attempt,'admin-query:'+randomUUID(),result,env));
  }
  throw error(400,'Unknown native gateway action.');
 }catch(e){const status=[400,401,403,404,409,413,415,429,502,503].includes(e.status)?e.status:503;return res.status(status).json({error:status===503?'Payment confirmation is unavailable. Do not repeat a charge; check the invoice or contact support.':e.message});}
}
module.exports={adminView,handle,rawBody,jsonBody,billing,threeDS,startPayment,webhook,finish,account};
