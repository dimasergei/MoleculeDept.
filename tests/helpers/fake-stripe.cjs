'use strict';
// A small stand-in for api.stripe.com, one payment at a time. It answers through
// the fetch function the store passes to the Stripe library, so the real library
// builds and reads every request. Tests describe the payment with the same facts
// that lib/stripe-payments.js returns. Nothing here reaches the network.
const Stripe=require('stripe');
const ACCOUNT='acct_fixture000001',WEBHOOK_SECRET='whsec_'+'b'.repeat(32),ORIGIN='https://www.moleculedept.com';
const stripeEnv={STRIPE_PAYMENTS_ENABLED:'true',STRIPE_ACCOUNT_ID:ACCOUNT,STRIPE_SECRET_KEY:'rk_live_'+'a'.repeat(32),
 STRIPE_PUBLISHABLE_KEY:'pk_live_'+'fixture'.repeat(6),STRIPE_WEBHOOK_SECRET:WEBHOOK_SECRET,SITE_URL:ORIGIN};
const testKeys={STRIPE_ALLOW_TEST_PAYMENTS:'true',STRIPE_SECRET_KEY:'sk_test_'+'a'.repeat(32),STRIPE_PUBLISHABLE_KEY:'pk_test_'+'fixture'.repeat(6)};
const payUrl=id=>ORIGIN+'/pay?pi='+id;
const seconds=value=>Math.floor(Date.parse(value)/1000);

function intent(f){
 const received=f.amountReceived??(f.status==='succeeded'?f.amount:0);
 return {id:f.paymentIntentId,object:'payment_intent',status:f.status,amount:f.amount,amount_received:received,currency:f.currency,livemode:f.livemode,
  client_secret:f.clientSecret??f.paymentIntentId+'_secret_fixturesecret',payment_method_types:f.methods??['card'],metadata:f.metadata??{},
  customer:f.customer??null,payment_method:f.paymentMethod??null,setup_future_usage:f.keep??null,
  latest_charge:f.chargeId?{id:f.chargeId,object:'charge',payment_intent:f.paymentIntentId,currency:f.currency,livemode:f.livemode,paid:!!f.paidAt,captured:received===f.amount,
   amount:f.amount,amount_captured:received,amount_refunded:f.amountRefunded??0,created:f.paidAt?seconds(f.paidAt):0}:null};
}
// Marks a payment as completed, as Stripe does when the customer or an agreed renewal pays.
const pay=(f,paymentMethod=f.paymentMethod)=>Object.assign(f,{status:'succeeded',amountReceived:f.amount,paymentMethod,chargeId:'ch_'+f.paymentIntentId.slice(3),paidAt:new Date().toISOString()});
const refundRow=(f,r)=>({id:r.id,object:'refund',payment_intent:f.paymentIntentId,charge:f.chargeId,amount:r.amount,currency:f.currency,status:r.status,created:seconds(r.createdAt)});

// `payment` is the state Stripe holds. `after.create`, `after.cancel` and
// `after.refund` change it. `fail(op, params)` may return {status, code, type} or
// throw to stand for a lost connection. `intents` holds several payments by id.
function fakeStripe({payment=null,intents,after={},fail,charges_enabled=true,account=ACCOUNT}={}){
 const state={payment},requests=[];
 const stripeFetch=async(input,init={})=>{
  const url=new URL(input);
  if(url.origin!=='https://api.stripe.com')throw Error('Unexpected request to '+url.origin);
  const params=Object.fromEntries(new URLSearchParams(init.body?String(init.body):url.search)),path=url.pathname.replace('/v1/',''),write=init.method==='POST';
  const op=path==='account'?'account':path==='refunds'?write?'refund':'refunds':path==='payment_intents'?write?'create':'lookup':path==='customers'?'customer':path.endsWith('/cancel')?'cancel':path.endsWith('/confirm')?'confirm':write?'update':'status';
  const headers=new Headers(init.headers);
  requests.push({op,path,params,authorization:headers.get('authorization'),idempotencyKey:headers.get('idempotency-key'),version:headers.get('stripe-version')});
  const send=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','request-id':'req_fixture'}});
  const failure=fail?.(op,params);
  if(failure)return send({error:{type:failure.type??'invalid_request_error',code:failure.code,message:'fixture failure'}},failure.status??400);
  const change=name=>{const next=after[name];state.payment=typeof next==='function'?next(state.payment,params):next??state.payment;};
  if(intents)state.payment=intents.get(params.payment_intent??decodeURIComponent(path.split('/')[1]??''))??null;
  const missing=()=>send({error:{type:'invalid_request_error',code:'resource_missing',message:'No such payment_intent'}},404);
  if(op==='account')return send({id:account,object:'account',charges_enabled});
  if(op==='customer')return send({id:'cus_fixture000001',object:'customer'});
  if(op==='create'){
   if(after.create)change('create');
   else state.payment={paymentIntentId:intents?'pi_'+params['metadata[orderId]'].replaceAll('-',''):'pi_fixture123456',status:params.payment_method?'requires_confirmation':'requires_payment_method',
    customer:params.customer,paymentMethod:params.payment_method,keep:params.setup_future_usage,amount:Number(params.amount),amountReceived:0,currency:params.currency,
    livemode:!headers.get('authorization').includes('_test_'),chargeId:null,paidAt:null,amountRefunded:0,
    metadata:Object.fromEntries(Object.entries(params).filter(([k])=>k.startsWith('metadata[')).map(([k,v])=>[k.slice(9,-1),v]))};
   intents?.set(state.payment.paymentIntentId,state.payment);
   return send(intent(state.payment));
  }
  if(op==='lookup')return send({object:'list',data:state.payment?[intent(state.payment)]:[],has_more:false});
  if(!state.payment)return missing();
  if(op==='refunds'){const r=state.payment.refund;return send({object:'list',data:r?[refundRow(state.payment,r)]:[],has_more:false});}
  if(op==='refund'){
   if(after.refund)change('refund');
   else state.payment={...state.payment,amountRefunded:state.payment.amount,refund:{id:'re_fixture000001',status:'succeeded',amount:state.payment.amount,createdAt:'2026-11-25T01:04:00.000Z'}};
   return send(refundRow(state.payment,state.payment.refund));
  }
  if(decodeURIComponent(path.split('/')[1])!==state.payment.paymentIntentId)return missing();
  if(op==='update')state.payment.keep=params.setup_future_usage;
  if(op==='confirm')pay(state.payment);
  if(op==='cancel'){if(after.cancel)change('cancel');else state.payment={...state.payment,status:'canceled',amountReceived:0,chargeId:null,paidAt:null};}
  return send(intent(state.payment));
 };
 // What the store asked Stripe to do, without the refund list that follows each read.
 Object.defineProperty(stripeFetch,'ops',{get:()=>requests.filter(r=>r.op!=='refunds').map(r=>r.op)});
 return Object.assign(stripeFetch,{requests,state});
}
// A signed event exactly as Stripe sends it.
function signedEvent(type,{paymentIntentId='pi_fixture123456',livemode=true,object,secret=WEBHOOK_SECRET,timestamp}={}){
 const data=object??(type.startsWith('payment_intent.')?{id:paymentIntentId,object:'payment_intent'}:{id:'obj_fixture',payment_intent:paymentIntentId});
 const raw=JSON.stringify({id:'evt_fixture00001',object:'event',type,livemode,data:{object:data}});
 const signature=Stripe.webhooks.generateTestHeaderString({payload:raw,secret,...(timestamp?{timestamp}:{})});
 return {raw:Buffer.from(raw),signature,req:{headers:{'stripe-signature':signature}}};
}
module.exports={ACCOUNT,ORIGIN,WEBHOOK_SECRET,stripeEnv,testKeys,payUrl,pay,fakeStripe,signedEvent};
