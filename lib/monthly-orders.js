'use strict';
// Monthly orders. The customer's first paid order starts a plan (the database does that when the payment is recorded).
// Each month the signed worker places the same order again through the normal checkout, so prices, stock, the lab account
// and the address pass every usual check, and charges the Stripe payment method the customer agreed to use. It never
// charges without a reminder first, and never more than the total the customer agreed to.
const {createHash}=require('node:crypto');
const brand=require('../config/brand.json');
const {monthly}=require('../config/savings.json');
const {isAllowedOrigin,parseBody,enforceRateLimit}=require('./checkout-security');
const {verifiedUser,labStatus,productIds}=require('./storefront-scope');
const DAY=86400000,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const checked=result=>{if(result.error)throw Object.assign(Error('Monthly orders are unavailable.'),{status:503});return result.data;};
const plans=db=>db.from('store_subscriptions');
const iso=time=>new Date(time).toISOString();
// Same day next month, or the last day of a shorter month.
function nextMonth(value){
 const from=new Date(value),to=new Date(from);
 to.setUTCDate(1);to.setUTCMonth(to.getUTCMonth()+1);
 to.setUTCDate(Math.min(from.getUTCDate(),new Date(Date.UTC(to.getUTCFullYear(),to.getUTCMonth()+1,0)).getUTCDate()));
 return to.toISOString();
}
// A repeated run finds the order and the payment it already made instead of making new ones.
function reference(...parts){
 const hex=createHash('sha256').update(parts.join(':')).digest('hex');
 return [hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-');
}
async function ready(db){
 const result=await plans(db).select('id').limit(1);
 if(result.error)fail(409,'Monthly delivery is not available right now. Choose one-time delivery to order today.');
}
// Applies only if nobody changed the plan since it was read.
async function change(db,plan,values){
 return checked(await plans(db).update({...values,version:plan.version+1,updated_at:iso(Date.now())}).eq('id',plan.id).eq('version',plan.version).select('*').maybeSingle());
}

function view(plan,first,open){
 const payable=open?.status==='accepted'&&Date.parse(open.expires_at)>Date.now();
 return {id:plan.id,version:plan.version,status:plan.status,total_cents:plan.total_cents,next_at:plan.status==='active'?plan.next_at:null,
  pause_reason:plan.pause_reason,items:(first?.request_data?.items||[]).map(({id,name,size,qty})=>({id,name,size,qty})),pay_invoice:payable?open.id:null};
}
async function handle(req,res,deps={}){
 res.setHeader('Cache-Control','no-store');res.setHeader('Vary','Authorization');
 const env=deps.env||process.env;
 try{
  const db=deps.db||require('./inventory-db').inventoryDb();
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');fail(405,'Method not allowed.');}
  if(req.method==='POST'&&!isAllowedOrigin(req.headers.origin,env.SITE_URL))fail(403,'Origin not allowed.');
  const user=await verifiedUser(req,db);
  if(req.method==='POST'){
   const body=parseBody(req.body);
   if(!UUID.test(body.id||'')||!Number.isSafeInteger(body.version)||!['skip','cancel','resume'].includes(body.action))fail(400,'Refresh this page and try again.');
   await (deps.rateLimit||enforceRateLimit)(db,'monthly-order:'+user.id,env.CHECKOUT_RATE_LIMIT_SECRET);
   const plan=checked(await plans(db).select('*').eq('id',body.id).eq('customer_id',user.id).maybeSingle());
   if(!plan)fail(404,'Monthly order not found.');
   if(plan.version!==body.version)fail(409,'This monthly order changed. Refresh the page and try again.');
   if(Date.parse(plan.lease_until)>Date.now())fail(409,'We are working on this month’s order. Try again in a few minutes.');
   const soon=Date.now()+monthly.minimum_notice_days*DAY;
   const values={
    skip:plan.status==='active'&&{next_at:nextMonth(plan.next_at),reminded_for:null},
    // Resuming never charges at once. The reminder goes out first.
    resume:plan.status==='paused'&&{status:'active',pause_reason:null,notice:null,reminded_for:null,next_at:iso(Math.max(Date.parse(plan.next_at),soon))},
    cancel:plan.status!=='canceled'&&{status:'canceled',notice:'canceled'}
   }[body.action];
   if(!values||!await change(db,plan,values))fail(409,'This monthly order changed. Refresh the page and try again.');
   if(body.action==='cancel')try{await notices(db,{...deps,env,plan:plan.id});}catch{ /* The worker sends it later. */ }
  }
  const rows=checked(await plans(db).select('*').eq('customer_id',user.id).order('created_at',{ascending:false}).limit(50));
  const ids=[...new Set(rows.flatMap(row=>[row.id,row.open_invoice_id]).filter(Boolean))];
  const orders=ids.length?checked(await db.from('commerce_invoices').select('id,status,expires_at,request_data').in('id',ids)):[];
  const order=id=>orders.find(row=>row.id===id);
  return res.status(200).json({plans:rows.map(row=>view(row,order(row.id),order(row.open_invoice_id)))});
 }catch(error){
  const known=[400,401,403,404,405,409,413,429].includes(error.status);
  return res.status(known?error.status:503).json({error:known?error.message:'Monthly orders are temporarily unavailable. Please try again.'});
 }
}

const money=cents=>'$'+(cents/100).toFixed(2);
const day=value=>new Date(value).toLocaleDateString('en-US',{timeZone:'America/New_York',month:'long',day:'numeric',year:'numeric'});
const reasons={
 price_changed:'The price of your order went up, so we did not charge you. To continue at the new price, cancel this plan and place a new monthly order.',
 unavailable:'Something in your order is not available right now, so we did not charge you. You can resume from your account or place a new order.',
 account:'Your lab account is not approved at the moment, so we did not charge you. Reply to this email if you think that is a mistake.',
 refunded:'We refunded your last order, so we stopped the next one. You can resume from your account at any time.'
};
function message(plan,first,kind){
 const items=(first.request_data.items||[]).map(item=>`${item.name}, ${item.size}, quantity ${item.qty}`);
 const manage=[brand.origin+'/subscriptions','Manage monthly orders'];
 const always='Skip a month or cancel at any time from your account. There is no minimum term and no fee.';
 const text={
  started:['Your monthly order is set up',[`We will send this order every month and charge ${money(plan.total_cents)}, including shipping, to the payment method you used today.`,`Next charge: ${day(plan.next_at)}. We email you ${monthly.reminder_days} days before every charge.`,always],manage],
  reminder:[`Your next monthly order is on ${day(plan.next_at)}`,[`On ${day(plan.next_at)} we will charge up to ${money(plan.total_cents)}, including shipping, to your saved payment method and prepare this order.`,'To skip this month or cancel, open your monthly orders before that date.'],manage],
  payment_failed:['We could not charge your payment method',['Your monthly order is on hold and nothing was charged.','Pay within 24 hours to send this month’s order. The card or wallet you use will be charged for later months. After that, you can resume the plan from your account.'],[brand.origin+'/pay?invoice='+plan.open_invoice_id,'Pay for this order']],
  paused:['Your monthly order is paused',[reasons[plan.pause_reason]||reasons.unavailable],manage],
  canceled:['Your monthly order is canceled',['We will not charge you for this plan again. Orders you already paid for are not affected.'],[brand.origin+'/peptides','See all peptides']]
 }[kind];
 return {title:text[0],paragraphs:text[1],items,action:text[2]};
}
async function send(plan,first,to,kind,key,env,fetchImpl){
 if(!require('./invoice-notifications').configured(env))return false;
 const {emailSender}=require('./brand-display'),{emailLayout,escapeHtml:esc}=require('./order-email-layout');
 const {title,paragraphs,items,action:[url,label]}=message(plan,first,kind);
 const p=text=>'<p style="margin:0 0 14px;line-height:1.6;color:#444444;">'+esc(text)+'</p>';
 const html=emailLayout({label:'Monthly order',body:'<h2 style="margin:0 0 16px;font-size:24px;line-height:1.25;">'+esc(title)+'</h2>'+paragraphs.map(p).join('')+
  '<ul style="margin:0 0 22px;padding:14px 18px 14px 34px;background:#f5f5f5;line-height:1.7;">'+items.map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul>'+
  '<p style="margin:0;"><a href="'+esc(url)+'" style="display:inline-block;background:#111111;color:#ffffff;padding:13px 20px;text-decoration:none;font-weight:700;">'+esc(label)+'</a></p>'});
 const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(8000),
  headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'monthly-order/'+key},
  body:JSON.stringify({from:emailSender(env.ORDER_CONFIRMATION_FROM),to:[to],reply_to:brand.support,subject:brand.name+': '+title,html,
   text:[title,...paragraphs,...items.map(item=>'- '+item),label+': '+url,'Support: '+brand.support].join('\n\n')})});
 return response.ok;
}

const order=async(db,id)=>checked(await db.from('commerce_invoices').select('*').eq('id',id).maybeSingle());
async function customer(db,plan){
 const {data,error}=await db.auth.admin.getUserById(plan.customer_id);
 if(error&&error.status!==404)throw Error('Account lookup unavailable.');
 return data?.user?.email&&data.user.email_confirmed_at?data.user:null;
}
// One worker at a time per plan. A lease that runs out lets the next run continue the same order.
const claim=(db,plan,minutes)=>change(db,plan,{lease_until:iso(Date.now()+minutes*60000)});
const free=query=>query.or('lease_until.is.null,lease_until.lte.'+iso(Date.now()));

async function notices(db,{env,fetchImpl=fetch,plan:only}){
 if(!require('./invoice-notifications').configured(env))return 0;
 let query=plans(db).select('*').not('notice','is',null);
 if(only)query=query.eq('id',only);
 let sent=0;
 for(const row of checked(await free(query).order('updated_at',{ascending:true}).limit(5))){
  const plan=await claim(db,row,10);
  if(!plan)continue;
  const user=await customer(db,plan),first=await order(db,plan.id);
  const done=!user||await send(plan,first,user.email,plan.notice,[plan.id,plan.notice,plan.cycle,plan.tries].join('/'),env,fetchImpl);
  if(done){await change(db,plan,{notice:null,lease_until:null});sent++;}
 }
 return sent;
}
async function remind(db,row,env,fetchImpl){
 const plan=await claim(db,row,10);
 if(!plan)return;
 const user=await customer(db,plan);
 if(!user)return pause(db,plan,'account');
 // A late reminder moves the charge back, so there is always time to skip or cancel.
 const next_at=iso(Math.max(Date.parse(plan.next_at),Date.now()+monthly.minimum_notice_days*DAY));
 if(await send({...plan,next_at},await order(db,plan.id),user.email,'reminder',[plan.id,'reminder',plan.next_at].join('/'),env,fetchImpl))
  await change(db,plan,{next_at,reminded_for:next_at,lease_until:null});
}
const pause=(db,plan,pause_reason)=>change(db,plan,{status:'paused',pause_reason,notice:'paused',tries:plan.tries+1,lease_until:null});

// Runs the customer checkout for the plan's owner. `renewal` cannot be set by a web request.
async function checkout(db,body,renewal,{env,fetchImpl,...deps}){
 let status=200,result;
 const res={setHeader(){},getHeader(){},status(code){status=code;return this;},json(value){result=value;return value;}};
 const headers={origin:new URL(env.SITE_URL||brand.origin).origin,'content-type':'application/json','x-vercel-ip-country':'US'};
 await require('./direct-checkout').handle({method:'POST',headers,body},res,new URLSearchParams('checkout=customer&balance=usd'),{...deps,db,env,fetchImpl,renewal});
 if(status>=500||status===429)throw Error('Checkout is unavailable.');
 return {ok:status<300,...result};
}
function repeat(first,id,email,method){
 const {items,address,name,organization,checkout:saved}=first.request_data;
 return {kind:'goods',id,email,guest:false,use_credit:false,credit_cents:0,points:0,coupon:'',monthly:true,monthly_consent:true,
  items:items.map(({id,size,qty})=>({id,size,qty})),address,name,organization:organization||'',research_use:true,consent:true,method_id:method.id,
  delivery:saved.delivery,checkout_version:require('../config/checkout.json').version,contact_phone:saved.contact_phone||'',sms_opt_in:saved.sms_opt_in===true,
  billing_same:saved.billing_same!==false,...(saved.billing_address?{billing_address:saved.billing_address}:{})};
}
async function renew(db,row,{env,fetchImpl=fetch,...deps}){
 const plan=await claim(db,row,60);
 if(!plan)return;
 const user=await customer(db,plan);
 if(!user||labStatus(user)!=='approved')return pause(db,plan,'account');
 const id=reference(plan.id,plan.cycle+1,plan.tries);
 let invoice=await order(db,id);
 if(!invoice){
  const method=(await require('./direct-checkout').methods(db,env,'US','USD')).find(row=>row.native_provider==='pure_gateway');
  // Card payments are switched off or misconfigured. That is ours to fix, so the plan waits.
  if(!method)throw Error('Card payment is unavailable.');
  const body=repeat(await order(db,plan.id),id,user.email,method),renewal={user,of:plan.id};
  if(body.items.some(item=>!productIds.has(item.id)))return pause(db,plan,'unavailable');
  const quote=await checkout(db,{...body,action:'quote'},renewal,{...deps,env,fetchImpl});
  if(!quote.ok)return pause(db,plan,'unavailable');
  if(quote.total_cents>plan.total_cents)return pause(db,plan,'price_changed');
  const placed=await checkout(db,{...body,action:'place',quote:quote.quote,shipping_fx_quote:quote.shipping_fx_quote},renewal,{...deps,env,fetchImpl});
  if(!placed.ok)return pause(db,plan,'unavailable');
  invoice=await order(db,id);
 }
 const native=require('./native-gateway'),payments=require('./pure-gateway-payments');
 if(invoice.status==='accepted'){
  const rows=checked(await db.from('commerce_gateway_attempts').select('provider_session_id').eq('invoice_id',plan.last_invoice_id).eq('provider','pure_gateway').eq('state','paid').limit(1));
  const saved=rows[0]&&await require('./stripe-payments').saved(rows[0].provider_session_id,env,fetchImpl);
  if(saved){
   const account=await native.account(db,invoice),attempt_id=reference(id,'payment');
   const load=async()=>checked(await db.from('commerce_gateway_attempts').select('*').eq('id',attempt_id).single());
   const settle=async attempt=>payments.settle(db,attempt,env,fetchImpl,{finish:native.finish,invoice,recover:true});
   await payments.start(db,invoice,account,require('./pure-gateway').configuration(env),{attempt_id},user,env,fetchImpl,deps.rateLimit||enforceRateLimit,{saved});
   let attempt=await load();
   // A lost answer may still have opened the payment. Find it instead of opening another.
   if(attempt.state==='unknown'){await settle(attempt);attempt=await load();}
   if(attempt.state!=='declined'){
    if(attempt.provider_session_id)await require('./stripe-payments').charge(attempt.provider_session_id,env,fetchImpl);
    const result=await settle(attempt);
    // Paid orders advance the plan in the database. Anything uncertain waits for Stripe; it is never charged again.
    if(!result.confirmed&&!/^requires_/.test(result.provider_status||''))return;
   }
   invoice=await order(db,id);
  }
 }
 if(invoice.status!=='accepted'){
  try{await require('./invoice-notifications').dispatch(db,{invoiceId:id,env,limit:2,fetchImpl});}catch{ /* The worker sends it later. */ }
  const latest=checked(await plans(db).select('*').eq('id',plan.id).single());
  // The plan did not advance, so this order was canceled or expired before it was paid. Start a fresh one next time.
  return change(db,latest,{lease_until:null,...(latest.cycle===plan.cycle?{tries:plan.tries+1}:{})});
 }
 await change(db,plan,{status:'paused',pause_reason:'payment_failed',notice:'payment_failed',open_invoice_id:id,tries:plan.tries+1,lease_until:null});
}
async function run(db,deps){
 const {env,fetchImpl=fetch}=deps,summary={renewed:0,reminded:0,notices:0,failed:0};
 const each=async(rows,key,work)=>{for(const row of rows)try{await work(row);summary[key]++;}catch{summary.failed++;}};
 const active=()=>free(plans(db).select('*').eq('status','active'));
 // The reminder comes first. A plan without one is never charged.
 await each(checked(await active().lte('next_at',iso(Date.now())).not('reminded_for','is',null).order('next_at',{ascending:true}).limit(2)),'renewed',row=>renew(db,row,{...deps,env,fetchImpl}));
 if(require('./invoice-notifications').configured(env))
  await each(checked(await active().lte('next_at',iso(Date.now()+monthly.reminder_days*DAY)).is('reminded_for',null).order('next_at',{ascending:true}).limit(5)),'reminded',row=>remind(db,row,env,fetchImpl));
 summary.notices=await notices(db,{env,fetchImpl});
 return summary;
}
module.exports={handle,run,ready,nextMonth,message};
