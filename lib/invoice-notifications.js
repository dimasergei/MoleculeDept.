'use strict';
const brand = require('../config/brand.json');
const {emailSender,alertInbox}=require('./brand-display');
const {emailLayout,orderSummary}=require('./order-email-layout');
const membershipPayment=require('./membership-payment');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const EMAIL=/^[^\s@\r\n,;<>]+@[^\s@\r\n,;<>]+\.[^\s@\r\n,;<>]+$/;
const check=r=>{if(r.error)throw Error('Notification storage unavailable.');return r.data;};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function notificationEnv(env){
 if(env.VERCEL_ENV!=='preview'||env.SUPABASE_URL!=='https://sjkctzhxytraaxeyfsea.supabase.co')return env;
 return {...env,RESEND_API_KEY:env.QA_RESEND_API_KEY,ORDER_CONFIRMATION_FROM:env.QA_ORDER_CONFIRMATION_FROM};
}
function configured(env){env=notificationEnv(env);return !!env.RESEND_API_KEY&&typeof env.ORDER_CONFIRMATION_FROM==='string'&&env.ORDER_CONFIRMATION_FROM.length>3;}
function membershipEnvelope(n,env){
 const snapshot=n.snapshot,admin=n.audience==='admin',to=admin?alertInbox(env):snapshot.customer_email;
 if(!EMAIL.test(to||'')||!UUID.test(snapshot.id||''))return null;
 // Membership fees are never reconstructed from today's plan or an old USD
 // catalog amount. Missing or mismatched saved term details hold the message.
 const membership=membershipPayment.membershipDetails({...n.detail,...snapshot});
 if(!membership)return null;
 const membershipName=membership.name.replace(/^PURE /,'');
 const ref=require('./order-display').shortOrder(snapshot.id,snapshot.public_order_number);
 const amount=new Intl.NumberFormat('en-US',{style:'currency',currency:membership.currency}).format(membership.amount_cents/100)+' '+membership.currency;
 const term=membership.period==='annual'?'12-month prepaid term':'1-month prepaid term';
 let title=membershipName+' membership purchase update',message='View your account for the latest status of your membership purchase.',paymentStatus='Pending',membershipStatus='Payment pending';
 if(n.event_action==='checkout_placed'){
  title=membershipName+' membership purchase — payment pending';
  message='Your membership purchase is saved. Payment is not yet confirmed. Your membership benefits activate only after the payment is verified.';
 }else if(n.event_action==='payment_recorded'){
  const entitlement=n.membership,start=Date.parse(entitlement?.starts_at),end=Date.parse(entitlement?.expires_at);
  if(snapshot.status!=='paid'||entitlement?.invoice_id!==snapshot.id||entitlement?.plan!==membership.plan
   ||entitlement.revoked_at||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  paymentStatus='Paid';
  const active=start<=Date.now()&&end>Date.now();
  membershipStatus=active?'Active':start>Date.now()?'Scheduled':'Term ended';
  title=membershipName+' membership payment verified';
  message='Your membership payment has been verified. '+(active?'Your membership benefits are active.':start>Date.now()?'Your membership benefits begin on the saved start date.':'Your purchased membership term has ended. View your account for current membership options.');
 }else if(n.event_action==='full_refund_recorded'&&snapshot.status==='refunded'){
  title=membershipName+' membership refund recorded';paymentStatus='Refunded';membershipStatus='Revoked';
  message='A verified refund has been recorded for this membership purchase. The benefits associated with this purchase have been revoked. Your payment provider determines when funds become available.';
 }else if(snapshot.status==='void'){
  title=membershipName+' membership purchase canceled';membershipStatus='Canceled';
  message='Your unpaid membership purchase has been canceled. No membership benefits were activated by this purchase. This notice does not confirm a refund.';
 }
 const link=brand.origin+'/'+(admin?'admin-orders.html':'account/purchases?id='+encodeURIComponent(snapshot.id));
 const paragraphs=[title,'Order: '+ref,message,'Membership: '+membershipName,'Term: '+term,'Total: '+amount,
  'This is a one-time payment. Your membership does not renew or charge you automatically.'];
 if(n.event_action==='payment_recorded')paragraphs.push('Term starts: '+n.membership.starts_at,'Term ends: '+n.membership.expires_at);
 paragraphs.push('View your membership purchase: '+link,'Support: '+brand.support);
 const summary=orderSummary({orderNumber:ref,paymentStatus,orderStatus:membershipStatus,customerEmail:snapshot.customer_email,
  orderUrl:link,actionLabel:admin?'View membership purchase':'View my membership'});
 const html=emailLayout({label:'Membership purchase',body:'<h2 style="margin:0 0 16px;font-size:24px;line-height:1.25;">'+esc(title)+'</h2>'
  +paragraphs.slice(2,-2).map(p=>'<p style="margin:0 0 12px;line-height:1.6;color:#444444;">'+esc(p)+'</p>').join('')+summary,
  footer:'This is a transactional membership update.'});
 return{from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[to],reply_to:brand.support,
  subject:(admin?'Store alert — ':brand.name+' — ')+title,text:paragraphs.join('\n\n'),html};
}
function checkoutEnvelope(n,env){
 if(n.snapshot.kind==='membership')return membershipEnvelope(n,env);
 const snapshot=n.snapshot,admin=n.audience==='admin',to=admin?alertInbox(env):snapshot.customer_email;
 if(!EMAIL.test(to||'')||!UUID.test(snapshot.id||''))return null;
 const ref=require('./order-display').shortOrder(snapshot.id,snapshot.public_order_number);
 const details=n.detail||{},lines=details.pricing?.lines||details.request_data?.items||[],address=details.request_data?.address||{};
 const guest=details.request_data?.checkout?.guest===true;
 // CAD checkout must use its recorded CAD prices. A failed detail read must not
 // turn the request's original USD catalog amounts into CAD-labelled email rows.
 if(snapshot.currency==='CAD'&&(details.pricing?.currency!=='CAD'||!Array.isArray(details.pricing.lines)||!details.pricing.lines.length||
  !details.pricing.lines.every(line=>[line.gross_cents,line.line_total_cents,line.unit_price_cents].some(value=>Number.isSafeInteger(value)&&value>=0))||
  !['subtotal_cents','discount_cents','shipping_cents','tax_cents'].every(key=>Number.isSafeInteger(details[key])&&details[key]>=0)))return null;
 const state=snapshot.status;
 const notificationType=n.event_action==='checkout_placed'||n.event_action==='checkout_reminder'?'pending':n.event_action==='payment_recorded'?'confirmation':
   n.event_action==='full_refund_recorded'?'refunded':n.event_action==='status_changed'?
   ({void:'canceled',processing:'processing',shipped:'shipped',delivered:'delivered',refunded:'refunded'}[state]||'processing'):'pending';
 const order={order_number:ref,customer_name:snapshot.customer_name,customer_email:snapshot.customer_email,
  payment_status:state==='accepted'?'pending':state==='void'?'pending':state==='refunded'?'refunded':state==='paid'?'paid':state==='processing'||state==='shipped'||state==='delivered'?'paid':'pending',
  fulfillment_status:state==='void'?'canceled':state==='accepted'?'unfulfilled':state,
  store_order_items:lines.map(x=>({product_name:x.name||'Research product',variant_size:x.size||'',quantity:x.qty||1,unit_price_cents:x.unit_price_cents??x.unit_price_usd_cents??0,gross_cents:x.gross_cents,line_total_cents:x.line_total_cents,discount_cents:x.discount_cents})),
  pricing:details.pricing,subtotal_cents:details.subtotal_cents??details.pricing?.subtotal_cents??snapshot.total_cents,
  discount_cents:details.discount_cents,shipping_cents:details.shipping_cents??0,tax_cents:details.tax_cents??0,total_cents:snapshot.total_cents,currency:snapshot.currency,
  points_redeemed:details.points_redeemed,credit_redeemed_cents:details.credit_redeemed_cents,
  shipping_name:details.request_data?.name||snapshot.customer_name,shipping_address:{...address,state:address.state||address.region||''},
  tracking_carrier:snapshot.tracking_carrier,tracking_number:snapshot.tracking_number};
 for(const free of details.pricing?.bogo_campaign?.free_units||[]){
  const paid=lines.find(line=>line.id===free.id&&line.size===free.size);
  if(paid)order.store_order_items.push({product_name:(paid.name||'Research product')+' — complimentary',variant_size:free.size,quantity:free.qty,unit_price_cents:0,gross_cents:0,line_total_cents:0,discount_cents:0});
 }
 for(const gift of details.pricing?.bundled_items||[]){
  order.store_order_items.push({product_name:gift.name,variant_size:gift.size,quantity:gift.qty,unit_price_cents:0,gross_cents:0,line_total_cents:0,discount_cents:0});
 }
 const guestPaymentPath='/pay.html?guest=1&invoice=';
 // A reminder resumes the payment itself; the account page still shows the same order, but one tap
 // back to the card form beats a click that asks them to sign in again.
 const reminderUrl=brand.origin+'/pay?invoice='+encodeURIComponent(snapshot.id);
 const link=n.event_action==='checkout_reminder'&&!admin?reminderUrl:admin?brand.origin+'/admin-orders.html':guest
   ?notificationType==='pending'?brand.origin+guestPaymentPath+encodeURIComponent(snapshot.id):null
   :brand.origin+'/account/purchases?id='+encodeURIComponent(snapshot.id);
 const guestPending=guest&&!admin&&notificationType==='pending';
 const monthlyInvoice=!admin&&notificationType==='pending'&&UUID.test(details.request_data?.repeat_plan_id||'')&&Number.isSafeInteger(details.request_data?.repeat_cycle)&&details.request_data.repeat_cycle>0;
 const orderUrl=monthlyInvoice&&details.request_data?.payment_choice==='per_invoice'?brand.origin+'/monthly-orders?invoice='+encodeURIComponent(snapshot.id):link;
 const mail=require('./customer-order-email').buildStatusEmail({order,notificationType,orderUrl,guestPending,monthlyInvoice,
  review:notificationType==='confirmation'&&!admin?require('./trustpilot').invitation():null});
 const reminderSubject=n.event_action==='checkout_reminder'
  ?(snapshot.reminder_stage===2?'Last call — your '+brand.name+' order expires today, '+ref:'Your '+brand.name+' order is still waiting, '+ref)
  :mail.subject;
 const adminSubject=n.event_action==='checkout_reminder'?'Order still unpaid':{pending:'New order, not paid yet',confirmation:'Order paid',refunded:'Order refunded',canceled:'Order canceled',shipped:'Order shipped',delivered:'Order delivered'}[notificationType]||'Order update';
 return{from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[to],reply_to:brand.support,
  subject:admin?adminSubject+' — '+ref:reminderSubject,
  text:mail.text,html:mail.html};
}
function returnEnvelope(n,env){
 const s=n.snapshot||{},a=s.return_address||{},approved=n.event_action==='return_approved';
 if(n.audience!=='customer'||!EMAIL.test(s.customer_email||'')||!UUID.test(s.id||'')||(approved&&!(a.name&&a.line1&&a.city)))return null;
 const corrected=approved&&s.return_corrected===true,refunded=s.status==='refunded';
 const ref=require('./order-display').shortOrder(s.id,s.public_order_number),title=corrected?'New return address':approved?'Your return is approved':'Your return has arrived';
 const where=[a.name,a.line1,a.line2,[a.city,[a.region,a.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', '),a.country].filter(Boolean);
 const before=corrected?['The return address for order '+ref+' has changed. Please use this one, not the address we sent before:']:approved?['You can now send back order '+ref+'. Please use this address:']
  :refunded?['The return for order '+ref+' is back with us. We already refunded this order, so there is nothing more to do.']:['The return for order '+ref+' is back with us. We will check the product, then refund your original payment method or add store credit, whichever you prefer. This can take up to 10 business days.'];
 const after=approved?['Write '+ref+' on the outside of the parcel, so we know whose it is.','Send the product unused, unopened and in its original packaging. Pack it securely, and protect temperature-sensitive items on the way.',
  'You pay for return shipping, unless we sent the wrong item or it arrived damaged.','Reply to this email with the carrier and tracking number once it is on its way.']:[refunded?'Reply to this email if you have a question.':'Reply to this email if you would like store credit, or if you have a question.'];
 const p=text=>'<p style="margin:0 0 12px;line-height:1.6;color:#444444;">'+text+'</p>';
 return {from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[s.customer_email],reply_to:brand.support,subject:title+' — '+ref,
  text:[title,...before,...(approved?[where.join('\n')]:[]),...after,'Support: '+brand.support].join('\n\n'),
  html:emailLayout({label:'Return',footer:'This is a transactional update, not a marketing subscription.',
   body:'<h2 style="margin:0 0 16px;font-size:24px;line-height:1.25;">'+esc(title)+'</h2>'+[...before.map(esc),...(approved?['<strong style="color:#111111;">'+where.map(esc).join('<br>')+'</strong>']:[]),...after.map(esc)].map(p).join('')})};
}
function envelope(n,env){
 if(['return_approved','return_received'].includes(n.event_action))return returnEnvelope(n,env);
 if(['guest_review_invitation','product_review_reminder','review_invitation'].includes(n.event_action) && n.snapshot?.review_code){
  const {id,customer_email:to,review_code:code}=n.snapshot;
  if(n.audience!=='customer'||!EMAIL.test(to||'')||!UUID.test(id||'')||!/^[a-f0-9]{32}$/.test(code))return null;
  const subject=n.event_action==='product_review_reminder'?'A final invitation to review your '+brand.name+' items':'How did your '+brand.name+' items arrive?';
  const text='You can now review the packaging and documentation for items in your delivery. Positive and critical feedback are equally welcome. Product reviews are optional, unpaid and may be published after moderation. Please leave out personal details.'+
    '\n\nOpen the form without an account or stop review reminders for this order.\n'+brand.origin+'/shop#write-review\n\nYour private review code\n'+code+
    '\n\nPlease keep this code private. It expires 52 days after your order was marked delivered.';
  const survey=n.event_action==='review_invitation'?'\n\nYour optional private order survey is separate and will not appear on a product page.\n'+brand.origin+'/account/purchases?review='+encodeURIComponent(id):'';
  return {from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[to],reply_to:brand.support,subject,text:text+survey};
 }
 if(['guest_review_invitation','product_review_reminder'].includes(n.event_action))return null;
 if(n.event_action==='review_invitation'){
  const {id,customer_email:to}=n.snapshot||{};
  if(n.audience!=='customer'||!EMAIL.test(to||'')||!UUID.test(id||''))return null;
  const url=brand.origin+'/account/purchases?review='+encodeURIComponent(id);
  const text='Tell us about your order with an honest review. Eligible customers receive US$50 in store credit, regardless of rating, once every 90 days.';
  return {from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[to],reply_to:brand.support,
   subject:'Review your '+brand.name+' order',text:text+'\n\n'+url+
     '\n\nOptional product feedback\nTo review an eligible item, sign in and choose Review beside it. Positive and critical feedback are equally welcome. Product reviews may be published. Please leave out personal details. The order credit does not depend on a product review.\n'+brand.origin+'/account/purchases'};
 }

 if(n.snapshot?.checkout_version)return checkoutEnvelope(n,env);
 const s=n.snapshot,admin=n.audience==='admin',recipient=admin?alertInbox(env):s.customer_email;
 if(!EMAIL.test(recipient||'')||!UUID.test(s.id||''))return null;
 const orderManagement=s.kind==='goods';
 const ref=s.public_order_number||'INV-'+s.id.toUpperCase(),link=brand.origin+'/'+(admin?(orderManagement?'admin-orders.html':'admin-payments.html'):'account/purchases?id='+encodeURIComponent(s.id));
 const titles={checkout_placed:admin?'New checkout order':'Order received — payment pending',requested:admin?(orderManagement?'Earlier order request needs review':'New invoice request'):(orderManagement?'Order request received':'Invoice request received'),issued:orderManagement?'Your order total is ready':'Your reviewed invoice is ready',accepted:orderManagement?'Customer accepted the order total':'Customer accepted an invoice',payment_recorded:'Payment receipt recorded',full_refund_recorded:'Full refund recorded',status_changed:'Order status: '+String(s.status).replace(/_/g,' ')};
 const title=titles[n.event_action]||(orderManagement?'Order update':'Invoice update');
 const amount=Number.isSafeInteger(s.total_cents)&&['USD','CAD'].includes(s.currency)?new Intl.NumberFormat('en-US',{style:'currency',currency:s.currency}).format(s.total_cents/100):null;
 const paragraphs=[title,ref,'Event recorded: '+s.event_at];
 if(n.event_action==='checkout_placed')paragraphs.push('Your order is saved. Sign in for the exact total and payment instructions. A bank transfer remains pending until receipt is confirmed.');
 if(n.event_action==='requested')paragraphs.push(admin?(orderManagement?'This earlier order request needs a final total. Open Orders and choose Review CAD order for an Interac request.':'A verified customer has requested an invoice. Review the order in the payment desk.'):orderManagement?'Your order request is saved. Payment is not due yet; we will send a separate message when the final total is ready.':'Your request is saved. This is not a payment request yet; we will send a separate message when the final invoice is ready.');
 if(n.event_action==='issued')paragraphs.push(orderManagement?'Sign in to review and accept the final order amount. Payment instructions are shown only inside your authenticated account. Do not pay after the deadline or after the order is canceled.':'Sign in to review the final amount and accept the invoice. Payment instructions are shown only inside your authenticated account. Do not pay an expired or void invoice.');
 if(n.event_action==='accepted')paragraphs.push(orderManagement?'The customer accepted the final order amount. Confirm actual receipt in the business bank/provider before recording payment.':'The customer accepted the final invoice. Confirm actual receipt in the business bank/provider before recording payment.');
 if(n.event_action==='payment_recorded')paragraphs.push(brand.name+' has recorded receipt after verification. '+(s.kind==='membership'?'Your nonrenewing annual pass has been activated.':'Your order is ready for manual fulfillment.'));
 if(n.event_action==='full_refund_recorded')paragraphs.push(brand.name+' has recorded a full refund. Redeemed account balances have been restored where applicable. Any pass associated with this order has been revoked. Bank/provider availability times may vary.');
 if(n.event_action==='status_changed')paragraphs.push('The recorded order status is '+s.status+'.');
 if(amount)paragraphs.push('Order amount: '+amount);
 if(n.event_action==='issued'&&s.expires_at)paragraphs.push((orderManagement?'Payment deadline: ':'Invoice expiry: ')+s.expires_at);
 if(n.event_action==='status_changed'&&s.status==='shipped'&&s.tracking_number)paragraphs.push('Carrier: '+s.tracking_carrier+' | Tracking: '+s.tracking_number);
 paragraphs.push('View the latest status in your account: '+link,'Support: '+brand.support,'This is a transactional update, not a marketing subscription.');
 const paymentStatus=s.status==='refunded'?'Refunded':['paid','processing','shipped','delivered'].includes(s.status)?'Paid':['requested','issued','accepted'].includes(s.status)?'Pending':'Not confirmed';
 const summary=orderSummary({orderNumber:ref,paymentStatus,orderStatus:String(s.status||'Unknown').replace(/_/g,' '),customerEmail:s.customer_email,orderUrl:link,actionLabel:admin?(orderManagement?'Open Orders':'Open secure payment desk'):'View secure order'});
 const html=emailLayout({label:admin?(orderManagement?'Order management update':'Payment desk update'):'Order update',
  body:'<h2 style="margin:0 0 16px;font-size:24px;line-height:1.25;letter-spacing:-.02em;">'+esc(title)+'</h2>'+paragraphs.slice(2,-3).map(p=>'<p style="margin:0 0 12px;line-height:1.6;color:#444444;">'+esc(p)+'</p>').join('')+summary+'<p style="margin:0;font-size:12px;color:#666666;">Sign in to view current information. Payment instructions are never included in this email.</p>',
  footer:'This is a transactional update, not a marketing subscription.'});
 return {from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[recipient],reply_to:brand.support,subject:brand.name+' — '+title+' — '+ref,
 text:paragraphs.join('\n\n'),html};
}
async function dispatch(db,{invoiceId=null,limit=4,env=process.env,fetchImpl=fetch,delay=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 env=notificationEnv(env);
 const summary={configured:configured(env),attempted:0,accepted:0,failed:0,held:0};
 if(!summary.configured)return summary;
 if(invoiceId&&!UUID.test(invoiceId))throw Error('Invalid invoice filter.');
 let q=db.from('commerce_notifications').select('id,invoice_id,audience,event_action,snapshot').in('state',['queued','failed','sending']).lte('next_attempt_at',new Date().toISOString());
 if(invoiceId)q=q.eq('invoice_id',invoiceId);
 const rows=check(await q.order('created_at',{ascending:true}).order('id',{ascending:true}).limit(Math.max(1,Math.min(10,limit))))||[];
 for(const n of rows){
  if(n.snapshot?.checkout_version&&UUID.test(n.invoice_id||'')){
   try{
    const fetched=await db.from('commerce_invoices').select('request_data,pricing,subtotal_cents,discount_cents,shipping_cents,tax_cents,points_redeemed,credit_redeemed_cents,earned_points').eq('id',n.invoice_id).maybeSingle();
    if(!fetched.error&&fetched.data)n.detail=fetched.data;
    if(n.snapshot.kind==='membership'&&n.event_action==='payment_recorded'){
     const entitlement=await db.from('commerce_memberships').select('invoice_id,plan,starts_at,expires_at,revoked_at').eq('invoice_id',n.invoice_id).maybeSingle();
     if(!entitlement.error&&entitlement.data)n.membership=entitlement.data;
    }
   }catch{}
  }
  const mail=envelope(n,env);if(!mail){summary.held++;continue;}
  const claim=check(await db.rpc('commerce_claim_notification',{p_id:n.id,p_envelope:mail}));
  if(!claim?.claimed){summary.held++;continue;}
  if(summary.attempted)await delay(550);summary.attempted++;
  let outcome='failed',provider=null,error='transport_uncertain';
  try{const r=await fetchImpl('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'altapure-invoice/'+n.id},body:JSON.stringify(claim.envelope),signal:AbortSignal.timeout(8000)});const data=await r.json().catch(()=>null);if(r.ok&&typeof data?.id==='string'){outcome='accepted';provider=data.id;error=null;}else error='provider_http_'+String(r.status||'unknown');}catch{}
  const done=await db.rpc('commerce_finish_notification',{p_id:n.id,p_claim:claim.claim,p_outcome:outcome,p_provider_id:provider,p_error:error});
  if(done.error||done.data!==true)summary.held++;else summary[outcome==='accepted'?'accepted':'failed']++;
 }
 return summary;
}
async function status(db,env){
 const methods=check(await db.from('commerce_payment_methods').select('id,kind,currency,active'))||[];
 const rows=check(await db.from('commerce_notifications').select('id,invoice_id,audience,event_action,state,attempts,last_error,created_at,updated_at').order('created_at',{ascending:false}).limit(100))||[];
 const outstanding=check(await db.from('commerce_invoices').select('id,status').in('status',['requested','issued','accepted']).limit(100))||[];
 return {active_receiving_methods:methods.filter(m=>m.active).length,native_gateway_connected:false,
  email_transport_configured:configured(env),admin_notifications_configured:configured(env)&&EMAIL.test(alertInbox(env)),
  automatic_send:'after_invoice_events',retry_worker_configured:typeof env.COMMERCE_NOTIFICATION_JOB_SECRET==='string'&&env.COMMERCE_NOTIFICATION_JOB_SECRET.length>=32,
  recent_notifications:rows,open_invoices:outstanding.length,
  owner_inputs:methods.some(m=>m.active)?['Confirm actual bank/provider receipt before marking paid.']:['Add a permitted business Interac receiving email and registered payee, business bank instructions, or an approved hosted-payment route.'],
  note:'Configured transport is not proof of inbox delivery. No bank receipt or processor approval can be inferred from email status.'};
}
module.exports={configured,envelope,dispatch,status};
