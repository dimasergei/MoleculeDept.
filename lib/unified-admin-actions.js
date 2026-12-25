'use strict';
const {randomUUID}=require('node:crypto');
const {cancelCheckout}=require('./commerce-cancellation');
const membershipPayment=require('./membership-payment');
const cardPayments=require('./pure-gateway-payments');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const bad=(status,error)=>({status,error});
const RETURN_STEPS=['request','approve','decline','tracking','receive','close'];
function postalAddress(input,use,extra={}){
 const fields={...extra,line1:[3,180],line2:[0,180],city:[2,80],region:[1,80],postal_code:[2,20],country:[2,2]},address={};
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!(key in fields)))return {error:`Enter a complete ${use} address.`};
 for(const [key,[min,max]] of Object.entries(fields)){
  const value=key==='line2'&&input[key]===undefined?'':input[key];
  if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||/[\u0000-\u001f\u007f]/.test(value))return {error:`Invalid ${use} ${key}.`};
  address[key]=value.trim();
 }
 address.country=address.country.toUpperCase();
 return /^[A-Z]{2}$/.test(address.country)?{address}:{error:'Use a two-letter country code.'};
}
function settlement(order){
 const snapshot=order.payment_snapshot;
 if(order.currency==='USD'&&order.request_data?.payment_choice==='per_invoice'&&snapshot?.kind==='interac'&&snapshot.currency==='CAD'&&Number.isSafeInteger(snapshot.settlement_cents)&&snapshot.settlement_cents>0)
  return {amount_cents:snapshot.settlement_cents,currency:'CAD'};
 return {amount_cents:order.total_cents,currency:order.currency};
}
function manualPaymentAllowed(order,method){
 return order?.status==='accepted'&&order.total_cents>0&&!!method&&order.method_id===method.id&&
  (order.kind==='goods'||membershipPayment.supportsMembershipPayment(order,method))&&
  ['bank_transfer','interac'].includes(method.kind)&&!method.native_provider&&method.currency===settlement(order).currency&&order.payment_snapshot?.kind===method.kind;
}
async function execute(db,body,{env=process.env,fetchImpl=fetch,notificationsDispatch,lotusRun}={}){
 if(!body||!['cancel_order','update_order','update_tracking','record_payment','record_verified_refund','edit_shipping','order_return','refund_card_order','reconcile_card_order'].includes(body.action))return bad(400,'Unknown order action.');
 if(!UUID.test(body.id||''))return bad(400,'Invalid order reference.');
 const row=await db.from('commerce_invoices').select('*').eq('id',body.id).maybeSingle();
 if(row.error)return bad(503,'Order lookup is unavailable.');
 const order=row.data;if(!order)return bad(404,'Order not found.');
 const notify=async(result,{payment=false}={})=>{
  // The database commit is authoritative. Delivery failures leave durable queues
  // for the signed worker and must never cause a payment to be recorded twice.
  const [mail,supplier]=await Promise.allSettled([
   Promise.resolve().then(()=>(notificationsDispatch||require('./invoice-notifications').dispatch)(db,{invoiceId:order.id,env,limit:3,fetchImpl})),
   payment&&order.kind==='goods'&&!result.replayed&&env.LOTUS_FULFILLMENT_ENABLED==='true'
    ?Promise.resolve().then(()=>(lotusRun||require('./lotus-fulfillment').run)(db,{env,fetchImpl}))
    :Promise.resolve(null)
  ]);
  return{status:200,data:{...result,notification:mail.status==='fulfilled'&&mail.value?.accepted?'accepted':'queued',...(payment?{supplier:supplier.status==='fulfilled'?supplier.value:{status:'queued'}}:{})}};
 };
 if(body.action==='cancel_order'){
  if(body.confirm_unpaid!==true)return bad(400,'Confirm no funds were sent before canceling.');
  if(order.status==='void')return{status:200,data:{id:order.id,status:'void',already_canceled:true}};
  try{
   const result=await cancelCheckout(db,order,{customerId:order.customer_id,actor:'admin:unpaid-cancellation',env,fetchImpl});
   return notify(result);
  }catch(e){return bad([400,409,503].includes(e.status)?e.status:503,e.message||'Cancellation unavailable.');}
 }
 if(body.action==='record_payment'){
  const reference=typeof body.external_reference==='string'?body.external_reference.trim():'';
  if(body.confirm_funds_received!==true||!UUID.test(body.receipt_id||'')||!UUID.test(body.method_id||'')||
    !Number.isSafeInteger(body.expected_version)||body.expected_version<1||reference.length<8||reference.length>150||!/^[A-Za-z0-9:_./ -]+$/.test(reference))
   return bad(400,'Confirm received funds and enter the actual bank transaction reference, 8–150 characters.');
  if(body.method_id!==order.method_id)return bad(409,'Payment method changed. Refresh the order before recording funds.');
  // An exact receipt replay is checked under the database lock, even after the
  // invoice advances beyond paid. New writes require its current version.
  const method=await db.from('commerce_payment_methods').select('id,kind,label,currency,native_provider,provider_key,active,sale_scope').eq('id',order.method_id).maybeSingle();
  if(method.error)return bad(503,'Payment method lookup is unavailable.');
  if(!manualPaymentAllowed({...order,status:'accepted'},method.data))return bad(409,'Only verified manual bank payments can be recorded here. Processor payments must be reconciled with their provider.');
  const result=await db.rpc('commerce_admin_record_bank_payment',{p_invoice:order.id,p_data:{method_id:body.method_id,expected_version:body.expected_version,receipt_id:body.receipt_id,external_reference:reference,confirm_funds_received:true}});
  if(result.error)return bad(409,'Payment was not recorded. Verify the received transfer, current order, and whether this bank reference was already used.');
  return notify(result.data,{payment:true});
 }
 if(!Number.isSafeInteger(body.version)||body.version<0||body.version!==order.version)
  return bad(409,'Order changed. Refresh before saving.');
 if(['refund_card_order','reconcile_card_order'].includes(body.action)){
  const method=await db.from('commerce_payment_methods').select('native_provider').eq('id',order.method_id).maybeSingle();
  if(method.error)return bad(503,'The original payment method could not be verified.');
  if(method.data?.native_provider!=='pure_gateway')return bad(409,'This order does not use the Stripe card gateway.');
  if(body.action==='refund_card_order'&&body.confirm_full_refund!==true)return bad(400,'Confirm the full refund to the original Stripe payment method.');
  const trace=require('./checkout-diagnostics').observeCardRequest(fetchImpl);
  try{
   const result=body.action==='refund_card_order'?await cardPayments.refundOrder(db,order,{env,fetchImpl})
    :await cardPayments.reconcileOrder(db,order,{env,fetchImpl:trace.request});
   return result.status!==order.status?notify(result):{status:200,data:result};
  }catch(e){
   trace.report();
   return bad([400,409,503].includes(e.status)?e.status:503,e.message||'Card payment status is unavailable.');
  }
 }
 if(body.action==='order_return'){
  if(order.kind!=='goods')return bad(409,'Only a physical order can be returned.');
  if(!RETURN_STEPS.includes(body.step))return bad(400,'Choose a return step.');
  if(typeof body.note!=='string'||body.note.trim().length<8||body.note.length>1000)return bad(400,'An audit note of at least eight characters is required.');
  let data={};
  if(body.step==='approve'){
   const checked=postalAddress(body.address,'return',{name:[2,120]});
   if(checked.error)return bad(400,checked.error);
   data=checked.address;
  }
  if(body.step==='tracking'){
   const carrier=typeof body.carrier==='string'?body.carrier.trim():'',tracking=typeof body.tracking_number==='string'?body.tracking_number.trim():'';
   if(carrier.length<2||carrier.length>100||tracking.length<4||tracking.length>160||/[\u0000-\u001f\u007f]/.test(carrier+tracking))return bad(400,'Enter the carrier and tracking number of the return parcel.');
   data={carrier,tracking_number:tracking};
  }
  const result=await db.rpc('commerce_admin_return_order',{p_invoice:order.id,p_version:order.version,p_step:body.step,p_data:data,p_note:body.note.trim()});
  if(result.error)return bad(409,'Return not updated. Refresh the order: it must be shipped or delivered, and the steps go in order.');
  // Only an approval and an arrival send the customer an email.
  return ['approve','receive'].includes(body.step)?notify(result.data):{status:200,data:result.data};
 }
 if(body.action==='edit_shipping'){
  if(order.kind!=='goods'||!['paid','processing'].includes(order.status))return bad(409,'Only a paid physical order awaiting fulfillment can change its shipping address.');
  if(typeof body.note!=='string'||body.note.trim().length<8||body.note.length>1000)return bad(400,'An audit note of at least eight characters is required.');
  const {address,error}=postalAddress(body.address,'shipping');
  if(error)return bad(400,error);
  const result=await db.rpc('commerce_admin_edit_shipping',{p_invoice:order.id,p_version:order.version,p_address:address,p_note:body.note.trim()});
  if(result.error)return bad(409,'Address update blocked. Refresh and review any fulfillment already in progress.');
  return {status:200,data:{saved:true,version:result.data?.version}};
 }
 if(body.action==='update_order'||body.action==='update_tracking'){
  if(order.kind!=='goods')return bad(409,'Membership purchases do not have a shipping workflow.');
  if((body.action==='update_order'&&!['processing','shipped','delivered'].includes(body.status))||typeof body.note!=='string'||body.note.trim().length<8||body.note.length>1000)
   return bad(400,'Select an allowed order status and provide a reason.');
  const carrier=typeof body.tracking_carrier==='string'?body.tracking_carrier.trim():'',tracking=typeof body.tracking_number==='string'?body.tracking_number.trim():'';
  if((body.status==='shipped'||body.action==='update_tracking')&&(carrier.length<2||carrier.length>100||tracking.length<4||tracking.length>160||/[\u0000-\u001f\u007f]/.test(carrier+tracking)))
   return bad(400,'Enter the confirmed carrier and tracking number.');
  const args={action:body.action,version:order.version,status:body.status||null,note:body.note.trim(),tracking_carrier:carrier,tracking_number:tracking};
  const result=await db.rpc('commerce_admin_fulfill_order',{p_invoice:order.id,p_data:args});
  if(result.error)return bad(409,'Update blocked. Refresh the order and review its payment, tracking, and any fulfillment already in progress.');
  return notify(result.data);
 }
 if(body.action==='record_verified_refund'){
  if(body.confirm_external_refund!==true||!['paid','processing','shipped','delivered'].includes(order.status)||order.total_cents<=0)
   return bad(409,'First complete and verify the external refund with the actual payment provider.');
  const reference=String(body.external_reference||'').trim();
  if(reference.length<8||reference.length>150||!/^[A-Za-z0-9:_./ -]+$/.test(reference))
   return bad(400,'Enter a verified refund transaction reference, 8–150 characters.');
  const method=await db.from('commerce_payment_methods').select('native_provider').eq('id',order.method_id).maybeSingle();
  if(method.error)return bad(503,'The original payment method could not be verified.');
  if(method.data?.native_provider==='pure_gateway'&&require('./pure-gateway').configuration(env).reversals)
   return bad(409,'Sync this order with Stripe to record the refund from the original provider.');
  const result=await db.rpc('commerce_admin_command',{p_action:'record_refund',p_data:{id:order.id,version:order.version,receipt_id:randomUUID(),external_reference:reference,...settlement(order),funds_confirmed:true},p_actor:'admin:external-refund-verified'});
  if(result.error)return bad(409,'Refund was not recorded. Reconcile the provider transaction first.');
  return notify(result.data);
 }
 return bad(400,'Unsupported order action.');
}
module.exports={execute,manualPaymentAllowed,settlement};
