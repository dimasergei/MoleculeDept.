'use strict';
const {parseBody,isAllowedOrigin}=require('./checkout-security');
const {requireAdmin}=require('./admin-auth');
const adapter=require('./lotus-supplier'),{client}=require('./lotus-client');
const checked=r=>{if(r.error)throw Error('Order records unavailable.');return r.data;};
const fulfillmentProvider=Object.freeze({name:'PURE manual fulfillment',route:'manual',automatic_submission:false});
const lotusActions=new Set(['preview_lotus_order','label','catalog','run','save_mapping','retry','takeover']);
function lotusEnabled(env,configuration,settings){
 return env.LOTUS_FULFILLMENT_ENABLED==='true'&&configuration.configured&&configuration.mode==='live'&&settings?.enabled===true&&!!settings.verified_at&&settings.max_order_cents>0;
}
function publicHistory(events,receipts=[]){
 const references=new Map(receipts.map(r=>[r.id,r.external_reference]));
 return events.map(event=>{
  const d=event.details&&typeof event.details==='object'?event.details:{};
  const safe=value=>typeof value==='string'?value.slice(0,2000):null;
  return{id:event.id,action:event.action,actor:event.actor,created_at:event.created_at,
   note:safe(d.note||d.review_note),reference:safe(references.get(d.receipt_id)||d.external_reference),from:safe(d.from),to:safe(d.to)};
 });
}
async function handle(req,res,params,deps={}){
 const env=deps.env||process.env;res.setHeader('Cache-Control','no-store');
 try{
  if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed.'});
  if(!(await requireAdmin(req,res,{...deps,env,workspace:'orders'})))return;
  if(req.method==='POST'&&(!isAllowedOrigin(req.headers.origin,env.SITE_URL)||String(req.headers['content-type']||'').split(';')[0]!=='application/json'))return res.status(403).json({error:'Request not allowed.'});
  const fulfillmentViews=new Set(['notifications','orders','detail','manual_pilot','fulfillment_quote']);
  if(req.method==='GET'&&!fulfillmentViews.has(params.get('view'))&&!(await requireAdmin(req,res,{...deps,env,workspace:undefined})))return;
  const db=deps.db||require('./inventory-db').inventoryDb();
  if(req.method==='GET'&&params.get('view')==='notifications'){
   const offset=Math.min(5000,Math.max(0,Number(params.get('offset'))||0));
   const rows=checked(await db.from('commerce_notifications').select('id,invoice_id,audience,event_action,snapshot,state,attempts,last_error,created_at,updated_at').eq('audience','customer').order('created_at',{ascending:false}).range(offset,offset+24));
   return res.status(200).json({notifications:rows,offset,has_more:rows.length===25});
  }
  if(req.method==='GET'&&params.get('view')==='orders'){
   const offset=Math.min(100000,Math.max(0,Number(params.get('offset'))||0));
   const rows=checked(await db.from('commerce_invoices').select('id,customer_name,customer_email,kind,status,version,total_cents,currency,created_at,checkout_version,priority_fulfillment,membership_invoice_id').order('created_at',{ascending:false}).range(offset,offset+24));
   const ids=rows.map(x=>x.id);
   const jobs=ids.length?checked(await db.from('commerce_supplier_jobs').select('invoice_id,status,provider_status,settlement,owed_total,last_error,takeover_requested,updated_at').in('invoice_id',ids)):[];
   const allocations=ids.length?checked(await db.from('commerce_fulfillment_items').select('*').in('invoice_id',ids)):[];
   return res.status(200).json({orders:rows,jobs,allocations,offset,has_more:rows.length===25});
  }
  if(req.method==='GET'&&params.get('view')==='fulfillment_quote'){
   const id=params.get('id');
   if(!require('./manual-pilot').uuid.test(id||''))return res.status(400).json({error:'Invalid order.'});
   const basis=await require('./fulfillment-quote').load(db,id);
   if(!basis)return res.status(404).json({error:'Order not found.'});
   return res.status(200).json(basis);
  }
  if(req.method==='GET'&&params.get('view')==='manual_pilot'){
   const pilot=require('./manual-pilot'),id=params.get('id');
   if(!pilot.uuid.test(id||''))return res.status(400).json({error:'Invalid order.'});
   const order=checked(await db.from('commerce_invoices').select('id,kind,status,currency,request_data,pricing').eq('id',id).maybeSingle());
   if(!order)return res.status(404).json({error:'Order not found.'});
   const allocations=checked(await db.from('commerce_fulfillment_items').select('variant_key,item,route').eq('invoice_id',id));
   return res.status(200).json(await pilot.state(db,order,allocations));
  }
  if(req.method==='GET'&&params.get('view')==='detail'){
   const id=params.get('id');if(!/^[a-f0-9-]{36}$/i.test(id||''))return res.status(400).json({error:'Invalid order.'});
   const jobs=checked(await db.from('commerce_supplier_jobs').select('invoice_id,reference,status,supplier_id,provider_status,settlement,owed_total,tracking_number,carrier,last_error,takeover_requested,updated_at,payload').eq('invoice_id',id)).map(({payload,...job})=>({...job,has_payload:payload!=null}));
   const order=checked(await db.from('commerce_invoices').select('*').eq('id',id).single());
   const method=order.method_id?checked(await db.from('commerce_payment_methods').select('id,kind,label,currency,native_provider,provider_key,active,sale_scope').eq('id',order.method_id).maybeSingle()):null;
   const cardGateway=method?.native_provider==='pure_gateway';
   const cardReversals=cardGateway&&require('./pure-gateway').configuration(env).reversals;
   const cardAttempt=cardGateway?checked(await db.from('commerce_gateway_attempts').select('state,error_code').eq('invoice_id',id).eq('provider','pure_gateway').eq('operation','sale').order('created_at',{ascending:false}).limit(1).maybeSingle()):null;
   const events=checked(await db.from('commerce_events').select('id,action,actor,created_at,details').eq('invoice_id',id).order('created_at',{ascending:false}).limit(100));
   const receipts=checked(await db.from('commerce_receipts').select('id,external_reference').eq('invoice_id',id));
   const settings=checked(await db.from('commerce_supplier_settings').select('enabled,verified_at,max_order_cents').eq('id',true).single());
   const supplierConfiguration=adapter.configuration(env);
   const allocations=checked(await db.from('commerce_fulfillment_items').select('*').eq('invoice_id',id));
   const packedLots=allocations.length?(await db.from('commerce_packed_lots').select('variant_key,enterprise_inventory_lots(lot_number)').eq('invoice_id',id)).data||[]:[];
   let physicalItems,quantityError;
   if(order.kind==='goods'&&order.request_data?.items?.length){
    try{
     physicalItems=require('./physical-order-lines').physicalOrderLines(order,allocations).map(({item,purchased,free})=>({
      id:item.id,name:item.name,size:item.size,qty:item.qty,purchased,free
     }));
    }catch(error){quantityError=error.message;}
   }
   // Where this order was packed, so a return can go back there. Never guessed from another order.
   const packedAt=order.kind==='goods'?(await db.from('admin_shipping_labels').select('sender').eq('source','commerce').eq('order_id',id).eq('status','created').eq('test_mode',false).order('created_at',{ascending:false}).limit(1).maybeSingle()).data?.sender||null:null;
   return res.status(200).json({order,allocations,jobs,packed_at:packedAt,physical_items:physicalItems,quantity_error:quantityError,packed_lots:packedLots,
    manual_pilot_eligible:require('./manual-pilot').eligible(order,allocations),
    payment_method:method?{id:method.id,kind:method.kind,label:method.label,currency:method.currency}:null,
    card_gateway:cardGateway,card_reversals:cardReversals===true,card_attempt:cardAttempt,
    settlement:require('./unified-admin-actions').settlement(order),
    manual_payment_allowed:require('./unified-admin-actions').manualPaymentAllowed(order,method),history:publicHistory(events,receipts),
    mappings:checked(await db.from('commerce_supplier_mappings').select('variant_key,product,vials,supplier_name,verified_at')),
    fulfillment_provider:{route:'manual',automatic_submission:false},supplier_configuration:supplierConfiguration,supplier_verified:!!settings?.verified_at,
    supplier_enabled:lotusEnabled(env,supplierConfiguration,settings)});
  }
  if(req.method==='GET')return res.status(200).json({fulfillment_provider:fulfillmentProvider,api:adapter.configuration(env),settings:checked(await db.from('commerce_supplier_settings').select('*').eq('id',true).single()),mappings:checked(await db.from('commerce_supplier_mappings').select('*')),jobs:checked(await db.from('commerce_supplier_jobs').select('invoice_id,reference,status,supplier_id,provider_status,settlement,owed_total,tracking_number,carrier,last_error,attempts,updated_at').order('updated_at',{ascending:false}).limit(100))});
  const b=parseBody(req.body);
  const fulfillmentAction=['save_manual_pilot','record_packed_lot','retry_notification','update_order',
   'update_tracking','edit_shipping','shipment'].includes(b.action)||(b.action==='assign'&&b.route==='manual')
   // Packing staff log a return and its parcel. Agreeing to one, or ending it, is the owner's call.
   ||(b.action==='order_return'&&['request','tracking','receive'].includes(b.step));
  if(!fulfillmentAction&&!(await requireAdmin(req,res,{...deps,env,workspace:undefined})))return;
  if(lotusActions.has(b.action)||(b.action==='assign'&&b.route==='lotus')){
   const configuration=adapter.configuration(env);
   const settings=env.LOTUS_FULFILLMENT_ENABLED==='true'&&configuration.configured&&configuration.mode==='live'
    ?checked(await db.from('commerce_supplier_settings').select('enabled,verified_at,max_order_cents').eq('id',true).single()):null;
   if(!lotusEnabled(env,configuration,settings))return res.status(409).json({error:'Lotus fulfillment is disabled. Fulfill this order manually.'});
  }
  if(b.action==='assign'&&b.route==='manual')b.supplier_name=fulfillmentProvider.name;
  if(b.action==='save_manual_pilot'){
   const result=await require('./manual-pilot').save(db,b);
   return res.status(result.status).json(result.saved?{saved:true}:{error:result.error});
  }
  if(b.action==='record_packed_lot'){
   const {id,variant_key,lot_number,remove}=b;
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id||'')||
      typeof variant_key!=='string'||variant_key.length>200||typeof lot_number!=='string'||!lot_number.trim()||lot_number.length>120)
    return res.status(400).json({error:'Select a fulfillment line and enter its packed lot number.'});
   if(!checked(await db.rpc('commerce_record_packed_lot',{p_invoice:id,p_variant:variant_key,p_lot:lot_number.trim(),p_remove:remove===true})))
    return res.status(409).json({error:'The lot must uniquely match this SKU in the released inventory registry.'});
   return res.status(200).json({saved:true});
  }
  if(b.action==='preview_lotus_order'){
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.id||''))return res.status(400).json({error:'Invalid order.'});
   try{return res.status(200).json(await require('./lotus-order-preview').previewOrder(db,{invoiceId:b.id,env,fetchImpl:deps.fetchImpl||fetch}));}
   catch(e){if(e.status===404)return res.status(404).json({error:'Order not found.'});throw e;}
  }
  if(b.action==='retry_notification'){
   if(!/^[a-f0-9-]{36}$/i.test(b.id||''))return res.status(400).json({error:'Invalid notification.'});
   const result=checked(await db.from('commerce_notifications').select('invoice_id,state').eq('id',b.id).eq('audience','customer').maybeSingle());
   if(!result||result.state!=='failed')return res.status(409).json({error:'Only failed customer notifications may be retried.'});
   return res.status(200).json(await require('./invoice-notifications').dispatch(db,{invoiceId:result.invoice_id,env,limit:1,fetchImpl:deps.fetchImpl||fetch}));
  }
  if(['cancel_order','update_order','update_tracking','record_payment','record_verified_refund','refund_card_order','reconcile_card_order','edit_shipping','order_return'].includes(b.action)){
   const result=await require('./unified-admin-actions').execute(db,b,{env,fetchImpl:deps.fetchImpl||fetch});
   return res.status(result.status).json(result.status===200?result.data:{error:result.error});
  }

  if(b.action==='label'){
   let url;try{url=new URL(b.url);}catch{return res.status(400).json({error:'Enter a Pirate Ship HTTPS share link.'});}
   if(url.protocol!=='https:'||url.username||url.password||url.port||!(url.hostname==='pirateship.com'||url.hostname.endsWith('.pirateship.com'))||!/^([A-Za-z0-9 -]{8,160})$/.test(b.tracking||'')||!/^[a-f0-9-]{36}$/i.test(b.id||''))return res.status(400).json({error:'Check the Pirate Ship share link and tracking number.'});
   const job=checked(await db.from('commerce_supplier_jobs').select('*').eq('invoice_id',b.id).single());
   const order=checked(await db.from('commerce_invoices').select('status').eq('id',b.id).single());
   if(!job.supplier_id||job.takeover_requested||!['paid','processing'].includes(order.status)||['cancelled','shipped'].includes(job.status)||Date.parse(job.lease_until)>Date.now())return res.status(409).json({error:'Wait for an active, paid Lotus order with no cancellation or sync in progress.'});
   const remote=client({env,fetchImpl:deps.fetchImpl});let current=await remote.get(job.supplier_id);current=current.order||current;
   if(current.reference!==job.reference||current.mode!==remote.mode||current.id!==job.supplier_id||current.status!=='paid')return res.status(409).json({error:'Supplier order state changed. Refresh before attaching a label.'});
   await remote.label(job.supplier_id,{url:url.href,tracking:b.tracking.trim()});return res.status(200).json({saved:true});
  }
  if(['assign','shipment','retry','takeover'].includes(b.action)){
   if(!/^[a-f0-9-]{36}$/i.test(b.id||'')||typeof b.note!=='string'||b.note.trim().length<8)return res.status(400).json({error:'Choose an order and enter an audit note of at least eight characters.'});
   const result=await db.rpc('commerce_fulfillment_admin',{p_invoice:b.id,p_data:b});
   if(result.error)return res.status(409).json({error:'Update blocked. Refresh the order. Wait for active supplier requests, and cancel/reconcile Lotus before replacing a submitted shipment.'});
   return res.status(200).json({saved:true});
  }
  if(b.action==='catalog')return res.status(200).json(await client({env,fetchImpl:deps.fetchImpl}).products());
  if(b.action==='run')return res.status(200).json(await require('./lotus-fulfillment').run(db,{env,fetchImpl:deps.fetchImpl}));
  if(b.action==='save_mapping'){
   const catalog=require('node:fs').existsSync('lib/catalog.json')?JSON.parse(require('node:fs').readFileSync('lib/catalog.json')):[];
   const [id,size]=String(b.variant_key||'').split('|');if(!catalog.some(p=>p.id===id&&p.variants.some(v=>v.size===size)))return res.status(400).json({error:'Choose an exact PURE product and dosage.'});
   const data=await client({env,fetchImpl:deps.fetchImpl}).products(),product=data.products?.find(p=>p.id===b.product);
   if(!product?.packs?.some(p=>p.vials===b.vials)||b.confirmed!==true)return res.status(400).json({error:'Confirm the exact supplier product and supported vial pack.'});
   checked(await db.from('commerce_supplier_mappings').upsert({variant_key:b.variant_key,product:b.product,vials:b.vials,supplier_name:product.name,verified_at:new Date().toISOString()}));return res.status(200).json({saved:true});
  }
  return res.status(400).json({error:'Unknown action.'});
 }catch(e){return res.status(503).json({error:e.code==='api_not_configured'?'The external fulfillment connection is unavailable.':'The order action could not be completed. Refresh and review its current fulfillment status before retrying.'});}
}
module.exports={handle,publicHistory};
