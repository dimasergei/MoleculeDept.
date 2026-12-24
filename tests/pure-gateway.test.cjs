'use strict';
require('./helpers/earlier-payment-routes.cjs');
// The card route: the store's own Stripe payments. Stripe is a local stand-in (tests/helpers/fake-stripe.cjs). No network, no database.
const test=require('node:test'),assert=require('node:assert/strict');
const gw=require('../lib/pure-gateway'),flow=require('../lib/pure-gateway-payments'),g=require('../lib/native-gateway'),cfg=require('../lib/gateway-config');
const policy=require('../lib/pure-payment-policy');
const {ACCOUNT,ORIGIN,stripeEnv,testKeys,payUrl,fakeStripe,signedEvent}=require('./helpers/fake-stripe.cjs');
const env={...stripeEnv,CHECKOUT_RATE_LIMIT_SECRET:'x'.repeat(40)};
const config=gw.configuration(env);
const attempt={id:'91000000-0000-4000-8000-000000000001',invoice_id:'91000000-0000-4000-8000-000000000002',provider:'pure_gateway',operation:'sale',mode:'live',
 method_id:'stripe-fixture',account_tag:config.account_tag,amount_cents:12995,currency:'USD',state:'redirected',provider_session_id:'pi_fixture123456',redirect_url:payUrl('pi_fixture123456')};
const paid={paymentIntentId:attempt.provider_session_id,status:'succeeded',amount:12995,amountReceived:12995,currency:'usd',livemode:true,chargeId:'ch_3FixtureCharge01',paidAt:'2026-11-25T01:00:00.000Z',amountRefunded:0,
 metadata:{orderId:attempt.invoice_id,orderNumber:null,attemptId:attempt.id}};
const open={...paid,status:'requires_payment_method',amountReceived:0,chargeId:null,paidAt:null};
const never=async()=>assert.fail('Stripe must not be asked');
// A chainable table stand-in: every filter returns itself and the chain resolves to the rows.
function table(rows){const t={select:()=>t,eq:()=>t,neq:()=>t,order:()=>t,limit:()=>t,
 single:async()=>({data:rows[0]}),maybeSingle:async()=>({data:rows[0]??null}),then:(ok,no)=>Promise.resolve({data:rows}).then(ok,no)};return t;}
function dbMock({attempts=[attempt],invoices=[],accounts=[],methods=[],begin,bind}={}){
 const calls=[];
 return{calls,auth:{getUser:async()=>({data:{user:{id:'92000000-0000-4000-8000-000000000003',email:'buyer@example.test',email_confirmed_at:'2026-11-25'}}})},
  from:name=>table({commerce_gateway_attempts:attempts,commerce_invoices:invoices,commerce_gateway_accounts:accounts,commerce_payment_methods:methods}[name]||[]),
  async rpc(name,args){calls.push({name,args});
   if(name==='commerce_begin_gateway_attempt')return begin?begin(args):{data:{...attempt,state:'started',provider_session_id:null,claimed:true}};
   if(name==='commerce_bind_pure_gateway_session')return bind?bind(args):{data:{id:args.p_id,state:'redirected'}};
   return{data:{state:args.p_outcome==='approved'?'paid':args.p_outcome==='declined'?'declined':args.p_outcome==='review'?'review':'unknown',invoice_status:'accepted'}};}};
}
const finisher=calls=>async(db,att,key,result)=>{const r=await db.rpc('commerce_finish_gateway_attempt',{p_id:att.id,p_event:key,p_outcome:result.outcome,p_transaction:result.transaction||null,p_amount:result.amount??null,p_currency:result.currency||null,p_redirect:null,p_error:result.error||null});calls.push(key);return r.data;};

test('configuration needs every setting and never activates from credentials alone',()=>{
 assert.equal(gw.configuration({}).ready,false);
 assert.equal(config.ready,true);assert.equal(config.mode,'live');assert.equal(config.origin,ORIGIN);assert.match(config.account_tag,/^[a-f0-9]{64}$/);assert.deepEqual(config.currencies,['USD']);
 for(const delta of [{STRIPE_PAYMENTS_ENABLED:'false'},{STRIPE_SECRET_KEY:''},{STRIPE_SECRET_KEY:env.STRIPE_PUBLISHABLE_KEY},{STRIPE_PUBLISHABLE_KEY:env.STRIPE_SECRET_KEY},{STRIPE_WEBHOOK_SECRET:''},
  {STRIPE_WEBHOOK_SECRET:'short'},{STRIPE_ACCOUNT_ID:''},{STRIPE_ACCOUNT_ID:'other'},{STRIPE_CURRENCIES:'EUR'},{SITE_URL:'http://www.moleculedept.com'},{STRIPE_SECRET_KEY:testKeys.STRIPE_SECRET_KEY},{STRIPE_PUBLISHABLE_KEY:testKeys.STRIPE_PUBLISHABLE_KEY}])
  assert.equal(gw.configuration({...env,...delta}).ready,false,JSON.stringify(delta));
 const shown=JSON.stringify(cfg.publicStatus(env));
 for(const secret of [env.STRIPE_SECRET_KEY,env.STRIPE_WEBHOOK_SECRET])assert.equal(shown.includes(secret),false,'secrets are never reported');
 assert.ok(cfg.publicStatus(env).some(x=>x.provider==='pure_gateway'));
});
test('the on/off switch: the route can be registered while off, and only the switch shows or hides it',()=>{
 const off={...env,STRIPE_PAYMENTS_ENABLED:'false'},none={...env};delete none.STRIPE_PAYMENTS_ENABLED;
 for(const e of [off,none]){const c=gw.configuration(e);assert.equal(c.ready,false);assert.equal(c.enabled,false);assert.equal(c.mode,'live');assert.equal(c.account_tag,config.account_tag,'same identity on or off');assert.equal(c.reversals,true,'refunds keep working');}
 assert.equal(gw.configuration({...env,STRIPE_PAYMENTS_ENABLED:'TRUE'}).ready,false,'only the exact value true turns it on');
 assert.notEqual(gw.configuration({...env,STRIPE_ACCOUNT_ID:'acct_another00001'}).account_tag,config.account_tag,'another Stripe account is another route');
});
test('loopback http is for development only and test payments can never be enabled in production',()=>{
 const local={...env,SITE_URL:'http://localhost:3100'};
 assert.equal(gw.configuration(local).ready,true);
 assert.equal(gw.configuration({...local,VERCEL_ENV:'production'}).ready,false);
 const preview=gw.configuration({...env,...testKeys});
 assert.equal(preview.ready,true);assert.equal(preview.test_payments,true);
 assert.equal(gw.configuration({...env,STRIPE_ALLOW_TEST_PAYMENTS:'true'}).ready,false,'live keys never run as test payments');
 const prod=gw.configuration({...env,...testKeys,VERCEL_ENV:'production'});
 assert.equal(prod.ready,false);assert.equal(prod.test_payments,false);
});
test('opening a payment sends the server-priced amount and an honest description, nothing about the customer',async()=>{
 const stripe=fakeStripe();
 const out=await gw.create(attempt,{public_order_number:'P00000123',customer_email:'buyer@example.test'},env,stripe);
 assert.deepEqual(out,{id:'pi_fixture123456',url:payUrl('pi_fixture123456')});
 const [sent]=stripe.requests;
 assert.equal(stripe.requests.length,1);assert.equal(sent.op,'create');assert.equal(sent.authorization,'Bearer '+env.STRIPE_SECRET_KEY);
 assert.match(sent.idempotencyKey,new RegExp('^store-pay-'+attempt.id+'-[a-f0-9]{16}$'));
 assert.deepEqual(sent.params,{amount:'12995',currency:'usd','allowed_payment_method_types[0]':'card',description:'Molecule Dept. order P00000123: research peptides and laboratory solutions',
  statement_descriptor_suffix:'MOLECULE DEPT','metadata[orderId]':attempt.invoice_id,'metadata[attemptId]':attempt.id,'metadata[orderNumber]':'P00000123','metadata[store]':'www.moleculedept.com'});
 const large=fakeStripe();await gw.create({...attempt,amount_cents:15000},{},env,large);
 assert.equal(large.requests[0].params['payment_method_options[card][request_three_d_secure]'],'any');
 await assert.rejects(gw.create({...attempt,amount_cents:10},{},env,never),e=>e.status===400);
 await assert.rejects(gw.create({...attempt,currency:'CAD'},{},env,never),e=>e.status===400);
});
test('a Stripe answer that is not exactly this payment is refused',async()=>{
 for(const delta of [{paymentIntentId:'../etc'},{amount:1},{currency:'cad'},{livemode:false},{metadata:{orderId:attempt.id}}])
  await assert.rejects(gw.create(attempt,{},env,fakeStripe({after:{create:{...open,...delta}}})),e=>e.status===502,JSON.stringify(delta));
 await assert.rejects(gw.create(attempt,{},env,fakeStripe({fail:()=>{throw Error('network');}})),e=>e.status===502);
 await assert.rejects(gw.create(attempt,{},env,fakeStripe({fail:()=>({status:500,type:'api_error'})})),e=>e.status===502);
 for(const bad of ['https://evil.example/pay?pi=pi_fixture123456',ORIGIN+'/other?pi=pi_fixture123456',ORIGIN+'/pay?pi=pi_other0000001',ORIGIN+'/pay?pi=pi_fixture123456&next=x',ORIGIN+'/pay?pi=pi_fixture123456#x','javascript:alert(1)'])
  assert.throws(()=>gw.payUrl(bad,'pi_fixture123456',ORIGIN),e=>e.status===502,bad);
});
test('the card form gets the client secret only for the exact open payment',async()=>{
 const ok=await gw.browserSession(attempt,env,fakeStripe({payment:open}));
 assert.deepEqual(ok,{payable:true,clientSecret:'pi_fixture123456_secret_fixturesecret',publishableKey:env.STRIPE_PUBLISHABLE_KEY,paymentIntentId:'pi_fixture123456'});
 for(const status of ['processing','succeeded','canceled'])assert.deepEqual(await gw.browserSession(attempt,env,fakeStripe({payment:{...open,status}})),{payable:false});
 for(const delta of [{amount:1},{currency:'cad'},{livemode:false},{metadata:{orderId:attempt.id}},{methods:['us_bank_account']},{clientSecret:'pi_other_secret_fixture'}])
  await assert.rejects(gw.browserSession(attempt,env,fakeStripe({payment:{...open,...delta}})),e=>e.status===502,JSON.stringify(delta));
 for(const delta of [{account_tag:'f'.repeat(64)},{provider_session_id:null},{operation:'refund'},{mode:'test'}])
  await assert.rejects(gw.browserSession({...attempt,...delta},env,never),e=>e.status===409,JSON.stringify(delta));
});
test('events need the exact bytes, a fresh time and the endpoint secret',async()=>{
 const {raw,signature}=signedEvent('payment_intent.succeeded');
 assert.equal((await gw.verifiedEvent(raw,signature,env,fakeStripe({payment:paid}))).paymentIntentId,'pi_fixture123456');
 for(const bad of [signature.replace('v1=','v1=0'),signedEvent('payment_intent.succeeded',{timestamp:1}).signature,signedEvent('payment_intent.succeeded',{secret:'whsec_'+'c'.repeat(32)}).signature,'',undefined])
  await assert.rejects(gw.verifiedEvent(raw,bad,env,never),e=>e.status===400,String(bad));
 await assert.rejects(gw.verifiedEvent(Buffer.from(raw+' '),signature,env,never),e=>e.status===400);
 await assert.rejects(gw.verifiedEvent(raw,signature,{...env,STRIPE_WEBHOOK_SECRET:''},never),e=>e.status===503);
});
test('only an exact, fully matching succeeded payment is approved',()=>{
 assert.deepEqual(gw.result(paid,attempt,env),{outcome:'approved',transaction:'ch_3FixtureCharge01',amount:12995,currency:'USD'});
 for(const delta of [{amount:12994},{currency:'cad'},{metadata:{...paid.metadata,orderId:'91000000-0000-4000-8000-0000000000ff'}},{metadata:{...paid.metadata,orderId:attempt.id}},{metadata:{orderNumber:'P1'}},{metadata:null},
  {chargeId:'fake'},{chargeId:null},{paidAt:null},{livemode:false},{livemode:undefined},{amountRefunded:100},{amountRefunded:undefined},{status:'weird'}])
  assert.equal(gw.result({...paid,...delta},attempt,env).outcome,'review',JSON.stringify(delta));
 assert.equal(gw.result(paid,{...attempt,provider_session_id:null},env).outcome,'review');
 for(const status of ['requires_payment_method','requires_confirmation','requires_action','requires_capture','processing'])assert.deepEqual(gw.result({...open,status},attempt,env),{outcome:'unknown',error:'pure_gateway_pending'});
 assert.deepEqual(gw.result({...open,status:'canceled'},attempt,env),{outcome:'declined',error:'pure_gateway_canceled'});
});
test('a Stripe test-mode payment settles a development database only',()=>{
 const test_={...paid,livemode:false};
 assert.equal(gw.result(test_,attempt,env).error,'pure_gateway_test_payment');
 assert.equal(gw.result(test_,attempt,{...env,...testKeys}).outcome,'approved');
 assert.equal(gw.result(test_,attempt,{...env,...testKeys,VERCEL_ENV:'production'}).error,'pure_gateway_test_payment');
});
const deliver=(db,type,stripe,{environment=env,...options}={})=>{
 const e=signedEvent(type,options);return flow.event(db,e.raw,e.req,environment,stripe,{finish:finisher([])});
};
test('a signed event only names a payment: Stripe is read again and checked against the order record',async()=>{
 let db=dbMock(),stripe=fakeStripe({payment:paid});
 let out=await deliver(db,'payment_intent.succeeded',stripe);
 assert.equal(out.live_payment_applied,true);assert.equal(db.calls.length,1);assert.deepEqual(stripe.ops,['status']);
 assert.deepEqual([db.calls[0].args.p_outcome,db.calls[0].args.p_transaction,db.calls[0].args.p_amount,db.calls[0].args.p_currency],['approved','ch_3FixtureCharge01',12995,'USD']);
 assert.equal(db.calls[0].args.p_event,'pure-gateway-paid:pi_fixture123456');
 for(const [name,facts,error]of [['amount',{...paid,amount:100,amountReceived:100},'pure_gateway_amount_currency_mismatch'],['currency',{...paid,currency:'cad'},'pure_gateway_amount_currency_mismatch'],
  ['already refunded',{...paid,amountRefunded:12995},'pure_gateway_refund_review'],['no charge',{...paid,chargeId:null},'pure_gateway_settlement_unconfirmed'],['unknown status',{...paid,status:'weird'},'pure_gateway_status_unrecognised']]){
  db=dbMock();out=await deliver(db,'payment_intent.succeeded',fakeStripe({payment:facts}));
  assert.equal(out.live_payment_applied,false,name);assert.equal(db.calls[0].args.p_outcome,'review',name);assert.equal(db.calls[0].args.p_error,error,name);
 }
 // The live state wins over the event's name: not final yet means Stripe delivers again.
 db=dbMock();await assert.rejects(deliver(db,'payment_intent.succeeded',fakeStripe({payment:{...open,status:'processing'}})),e=>e.status===503);assert.equal(db.calls.length,0);
 // The right order, but a payment that is not the one bound to the attempt.
 db=dbMock();await assert.rejects(deliver(db,'payment_intent.succeeded',fakeStripe({payment:{...paid,paymentIntentId:'pi_otherPayment0001'}}),{paymentIntentId:'pi_otherPayment0001'}),e=>e.status===409);assert.equal(db.calls.length,0);
 // An order with a newer attempt: the event is matched to the attempt that owns the payment.
 db=dbMock({attempts:[{...attempt,id:'91000000-0000-4000-8000-0000000000aa',provider_session_id:'pi_newer1234567'},{...attempt,state:'declined'}]});
 await deliver(db,'payment_intent.succeeded',fakeStripe({payment:paid}));assert.equal(db.calls[0].args.p_id,attempt.id);
});
test('events about other payments, unknown orders or an unconfigured route record nothing',async()=>{
 const asks=()=>fakeStripe({payment:paid});let db=dbMock();
 assert.equal((await deliver(db,'payment_intent.payment_failed',never)).ignored,true);
 assert.equal((await deliver(db,'charge.refunded',never,{object:{id:'ch_x',payment_intent:null}})).ignored,true);
 assert.equal((await deliver(db,'payment_intent.succeeded',fakeStripe({payment:null}))).ignored,true,'a sample event names no real payment');
 assert.equal((await deliver(db,'payment_intent.succeeded',fakeStripe({payment:{...paid,metadata:{}}}))).ignored,true,'a payment made elsewhere in the account');
 assert.equal((await deliver(db,'payment_intent.succeeded',fakeStripe({payment:{...paid,livemode:false}}))).ignored,true,'the event and the payment must be in the same mode');
 assert.equal(db.calls.length,0);
 assert.equal((await deliver(dbMock({attempts:[]}),'payment_intent.succeeded',asks())).unmatched,true);
 for(const [attempts,status] of [[[{...attempt,provider_session_id:null}],503],[[{...attempt,provider_session_id:'pi_somethingelse1'}],409],[[{...attempt,account_tag:'f'.repeat(64)}],503]]){
  db=dbMock({attempts});await assert.rejects(deliver(db,'payment_intent.succeeded',asks()),e=>e.status===status);assert.equal(db.calls.length,0);
 }
 await assert.rejects(deliver(dbMock(),'payment_intent.succeeded',asks(),{environment:{...env,STRIPE_PAYMENTS_ENABLED:'false'}}),e=>e.status===503);
});
const invoice={id:attempt.invoice_id,kind:'goods',status:'accepted',currency:'USD',total_cents:12995,created_at:'2026-11-25T00:00:00.000Z',expires_at:new Date(Date.now()+3600000).toISOString(),public_order_number:'P00000123'};
const reversalsEnv={...env,VERCEL_ENV:'production'};
const reversalOrder={...invoice,customer_id:'92000000-0000-4000-8000-000000000003',version:2,method_id:'stripe-fixture'};
const reversalCanceled={...open,status:'canceled'};
const reversalRefund=(status='succeeded',amount=paid.amount)=>({...paid,amountRefunded:status==='succeeded'?amount:0,
 refund:{id:'re_fixture000001',status,amount,createdAt:'2026-11-25T01:04:00.000Z'}});
function reversalDb({attempts=[attempt],order=reversalOrder}={}){
 const db=dbMock({attempts,invoices:[order],methods:[{native_provider:'pure_gateway'}]});
 const rpc=db.rpc;
 db.rpc=async(name,args)=>{
  if(name==='commerce_cancel_verified_test_order'){
   db.calls.push({name,args});return {data:{id:order.id,status:'void',payment_state:'test_canceled',test_order:true}};
  }
  if(!name.startsWith('commerce_apply_pure_gateway_'))return rpc(name,args);
  db.calls.push({name,args});
  const isRefund=name.endsWith('refund');
  return {data:{id:order.id,status:isRefund?'refunded':'void',payment_state:isRefund?'refunded':'canceled'}};
 };
 return db;
}
const cancelOptions={customerId:reversalOrder.customer_id,env:reversalsEnv};
test('customer card cancellation requires exact bound proof and a connected account',async()=>{
 const cancel=require('../lib/commerce-cancellation').cancelCheckout;
 const inactive=reversalDb();
 await assert.rejects(cancel(inactive,reversalOrder,{...cancelOptions,env:{...reversalsEnv,STRIPE_SECRET_KEY:''},fetchImpl:never}),/in progress or requires review/);
 assert.equal(inactive.calls.length,0);
 for(const delta of [{livemode:false},{amount:attempt.amount_cents-1},{currency:'cad'},{metadata:{orderId:'93000000-0000-4000-8000-000000000004'}},{amountReceived:1}]){
  const db=reversalDb(),stripe=fakeStripe({payment:{...reversalCanceled,...delta}});
  await assert.rejects(cancel(db,reversalOrder,{...cancelOptions,fetchImpl:stripe}),e=>e.status===409);
  assert.equal(db.calls.length,0);assert.deepEqual(stripe.ops,['status']);
 }
 const unbound=reversalDb({attempts:[{...attempt,state:'unknown',provider_session_id:null}]}),empty=fakeStripe();
 await assert.rejects(cancel(unbound,reversalOrder,{...cancelOptions,fetchImpl:empty}),/No matching Stripe payment/);
 assert.deepEqual(empty.ops,['lookup']);assert.equal(unbound.calls.length,0);
 const db=reversalDb(),stripe=fakeStripe({payment:open});
 const result=await cancel(db,reversalOrder,{...cancelOptions,fetchImpl:stripe});
 assert.deepEqual(stripe.ops,['status','status','cancel']);
 assert.equal(stripe.requests.find(r=>r.op==='cancel').idempotencyKey,'store-cancel-pi_fixture123456-'+attempt.id);
 assert.equal(result.status,'void');assert.equal(result.payment_state,'canceled');
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_apply_pure_gateway_cancellation']);
 assert.equal(db.calls[0].args.p_customer,reversalOrder.customer_id);
});

test('one cancellation automatically verifies bound review and uncertain attempts',async()=>{
 const cancel=require('../lib/commerce-cancellation').cancelCheckout;
 for(const state of ['started','unknown','review']){
  const db=reversalDb({attempts:[{...attempt,state}]}),stripe=fakeStripe({payment:{...open,status:'requires_action'}});
  const out=await cancel(db,reversalOrder,{...cancelOptions,actor:'admin:unpaid-cancellation',fetchImpl:stripe});
  assert.equal(out.status,'void');assert.equal(stripe.ops.at(-1),'cancel');
  assert.equal(db.calls[0].name,'commerce_apply_pure_gateway_cancellation');
 }
});

test('a payment the bank is still processing is never canceled',async()=>{
 const db=reversalDb(),stripe=fakeStripe({payment:{...open,status:'processing'}});
 await assert.rejects(flow.cancelOrder(db,reversalOrder,attempt,{...cancelOptions,fetchImpl:stripe}),/has not confirmed cancellation/);
 assert.equal(stripe.ops.includes('cancel'),false);assert.equal(db.calls.length,0);
});

test('a payment completed between the check and the cancel is recorded as paid',async()=>{
 const db=reversalDb(),stripe=fakeStripe({payment:open,fail:op=>{if(op!=='cancel')return null;stripe.state.payment=paid;return {code:'payment_intent_unexpected_state'};}});
 await assert.rejects(flow.cancelOrder(db,reversalOrder,attempt,{...cancelOptions,fetchImpl:stripe}),/paid order requires a refund/);
 assert.equal(db.calls.filter(c=>c.name==='commerce_finish_gateway_attempt')[0].args.p_outcome,'approved');
});

test('retry after a lost cancellation response records terminal proof without canceling Stripe twice',async()=>{
 const db=reversalDb({attempts:[{...attempt,state:'unknown'}]}),stripe=fakeStripe({payment:reversalCanceled});
 const result=await flow.cancelOrder(db,reversalOrder,{...attempt,state:'unknown'},{...cancelOptions,fetchImpl:stripe});
 assert.equal(result.status,'void');assert.deepEqual(stripe.ops,['status']);
 assert.equal(db.calls.length,1);
});

test('an unbound uncertain attempt is found by read-only lookup and canceled in one action without opening another payment',async()=>{
 const stuck={...attempt,state:'unknown',provider_session_id:null,redirect_url:null},db=reversalDb({attempts:[stuck]}),stripe=fakeStripe({payment:open});
 const out=await flow.cancelOrder(db,reversalOrder,stuck,{...cancelOptions,actor:'admin:unpaid-cancellation',fetchImpl:stripe});
 assert.equal(out.status,'void');
 assert.equal(stripe.requests[0].params['created[gte]'],String(Date.parse(invoice.created_at)/1000-300));
 assert.equal(stripe.ops[0],'lookup');assert.equal(stripe.ops.at(-1),'cancel');assert.equal(stripe.ops.includes('create'),false);
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_bind_pure_gateway_session','commerce_apply_pure_gateway_cancellation']);
 assert.equal(db.calls[0].args.p_redirect,payUrl('pi_fixture123456'));
});

test('read-only recovery refuses mismatched payments and never turns absence into unpaid proof',async()=>{
 const stuck={...attempt,state:'unknown',provider_session_id:null,redirect_url:null};
 for(const change of [{livemode:false},{amount:1,amountReceived:1},{currency:'cad'}]){
  const db=reversalDb({attempts:[stuck]});
  await assert.rejects(flow.reconcileOrder(db,reversalOrder,{env:reversalsEnv,fetchImpl:fakeStripe({payment:{...paid,...change}})}),e=>e.status===409);
  assert.equal(db.calls.length,0);
 }
 for(const payment of [null,{...paid,metadata:{orderId:attempt.id,attemptId:attempt.id}},{...paid,metadata:{orderId:attempt.invoice_id,attemptId:invoice.id}}]){
  const missing=reversalDb({attempts:[stuck]});
  const result=await flow.reconcileOrder(missing,reversalOrder,{env:reversalsEnv,fetchImpl:fakeStripe({payment})});
  assert.equal(result.status,'accepted');assert.equal(result.payment_state,'payment_not_found');assert.equal(missing.calls.length,0);
 }
});

test('a stored verified test payment closes through the admin-only proof-checking RPC without requiring a deleted sandbox',async()=>{
 const testAttempt={...attempt,state:'review',error_code:'pure_gateway_test_payment'},db=reversalDb({attempts:[testAttempt]});
 const result=await require('../lib/unified-admin-actions').execute(db,{action:'cancel_order',id:reversalOrder.id,confirm_unpaid:true},
  {env:reversalsEnv,fetchImpl:never,notificationsDispatch:async()=>({accepted:0})});
 assert.equal(result.status,200);assert.equal(result.data.payment_state,'test_canceled');
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_cancel_verified_test_order']);
 assert.equal(db.calls[0].args.p_actor,'admin:unpaid-cancellation');
 const sync=await flow.reconcileOrder(db,reversalOrder,{env:reversalsEnv,fetchImpl:never});
 assert.equal(sync.payment_state,'test_payment');
 await assert.rejects(flow.cancelOrder(reversalDb(),reversalOrder,testAttempt,{customerId:reversalOrder.customer_id,env:reversalsEnv,fetchImpl:never}),/order management dashboard/);
});

test('a newly verified paid state blocks unpaid cancellation and updates the order instead of canceling or refunding money',async()=>{
 const db=reversalDb(),stripe=fakeStripe({payment:paid});
 await assert.rejects(flow.cancelOrder(db,reversalOrder,attempt,{...cancelOptions,fetchImpl:stripe}),/paid order requires a refund/);
 assert.deepEqual(stripe.ops,['status']);
 assert.equal(db.calls.filter(c=>c.name==='commerce_finish_gateway_attempt').length,1);
 assert.equal(db.calls.some(c=>c.name==='commerce_apply_pure_gateway_cancellation'),false);
});

test('admin cancellation reconciles an already completed full refund without issuing another refund',async()=>{
 const stale={...attempt,state:'review'},db=reversalDb({attempts:[stale]}),stripe=fakeStripe({payment:reversalRefund()});
 const admin={...cancelOptions,actor:'admin:unpaid-cancellation'};
 const result=await flow.cancelOrder(db,reversalOrder,stale,{...admin,fetchImpl:stripe});
 assert.equal(result.status,'refunded');assert.equal(result.payment_state,'refunded');
 assert.deepEqual(stripe.ops,['status']);
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_apply_pure_gateway_refund']);
 assert.equal(db.calls[0].args.p_actor,'admin:card-reconciliation');
 const pending=reversalDb();
 const waiting=await flow.cancelOrder(pending,reversalOrder,attempt,{...admin,fetchImpl:fakeStripe({payment:reversalRefund('pending')})});
 assert.equal(waiting.status,'accepted');assert.equal(waiting.payment_state,'refund_pending');assert.equal(pending.calls.length,0);
 const partial=reversalDb();
 await assert.rejects(flow.cancelOrder(partial,reversalOrder,attempt,{...admin,fetchImpl:fakeStripe({payment:reversalRefund('succeeded',40)})}),/No cancellation was recorded/);
 assert.equal(partial.calls.length,0);
});

test('admin refund requires explicit confirmation, refuses new refunds after partial/pending, and records a full provider refund',async()=>{
 const execute=require('../lib/unified-admin-actions').execute;
 const order={...reversalOrder,status:'paid'},sale={...attempt,state:'paid',provider_transaction_id:paid.chargeId};
 const body={action:'refund_card_order',id:order.id,version:order.version,confirm_full_refund:true};
 const options={env:reversalsEnv,notificationsDispatch:async()=>({accepted:0})};
 const db=reversalDb({attempts:[sale],order});
 const disallowed=await execute(db,{...body,confirm_full_refund:false},{...options,fetchImpl:never});
 assert.equal(disallowed.status,400);
 assert.equal(db.calls.length,0);
 for(const [facts,expected] of [[reversalRefund('pending'),'refund_pending'],[reversalRefund('succeeded',40),'refund_review'],
  [{...paid,amountRefunded:paid.amount},'refund_review'],[reversalRefund('failed'),'refund_review']]){
  const stripe=fakeStripe({payment:facts}),response=await execute(db,body,{...options,fetchImpl:stripe});
  assert.deepEqual([response.status,response.data.status,response.data.payment_state],[200,'paid',expected]);
  assert.equal(stripe.ops.includes('refund'),false);assert.equal(db.calls.length,0);
 }
 const stripe=fakeStripe({payment:paid}),result=await execute(db,body,{...options,fetchImpl:stripe});
 const sent=stripe.requests.filter(r=>r.op==='refund');
 assert.equal(sent.length,1);assert.deepEqual(sent[0].params,{payment_intent:'pi_fixture123456',amount:'12995'});assert.equal(sent[0].idempotencyKey,'store-refund-pi_fixture123456');
 assert.equal(result.data.status,'refunded');
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_apply_pure_gateway_refund']);
 assert.equal(db.calls[0].args.p_actor,'admin:card-refund');
 assert.equal(db.calls[0].args.p_evidence.refund.id,'re_fixture000001');
});

test('an order paid through an earlier Stripe connection says where to refund it',async()=>{
 const order={...reversalOrder,status:'paid'},sale={...attempt,state:'paid',account_tag:'f'.repeat(64)};
 await assert.rejects(flow.refundOrder(reversalDb({attempts:[sale],order}),order,{env:reversalsEnv,fetchImpl:never}),/earlier Stripe connection/);
});

test('refunds and cancellations made in Stripe sync from signed events without asking Stripe to change anything',async()=>{
 const paidOrder={...reversalOrder,status:'paid'},sale={...attempt,state:'paid',provider_transaction_id:paid.chargeId};
 const trigger=async(db,type,payment)=>{
  const stripe=fakeStripe({payment}),out=await deliver(db,type,stripe,{environment:reversalsEnv});
  assert.deepEqual(stripe.ops,['status']);return out;
 };
 const refundDb=reversalDb({attempts:[sale],order:paidOrder});
 assert.equal((await trigger(refundDb,'refund.created',reversalRefund('pending'))).payment_state,'refund_pending');
 assert.equal((await trigger(refundDb,'charge.refunded',reversalRefund('succeeded',40))).review,true,'a partial refund never changes the order');
 assert.equal(refundDb.calls.length,0);
 assert.equal((await trigger(refundDb,'refund.updated',reversalRefund())).refunded,true);
 assert.equal(refundDb.calls[0].args.p_actor,'verified-gateway:pure_gateway');
 const cancelDb=reversalDb();
 assert.equal((await trigger(cancelDb,'payment_intent.canceled',reversalCanceled)).canceled,true);
 assert.equal(cancelDb.calls[0].args.p_customer,reversalOrder.customer_id);
 const newer={...attempt,id:'94000000-0000-4000-8000-000000000004',provider_session_id:'pi_newer000000'};
 const stale=reversalDb({attempts:[newer,{...attempt,state:'declined'}]});
 assert.equal((await trigger(stale,'payment_intent.canceled',reversalCanceled)).ignored,true);
 assert.equal(stale.calls.length,0);
});
const account={provider:'pure_gateway',mode:'live',account_tag:config.account_tag,countries:['US'],method:{active:true}};
const body={attempt_id:attempt.id,confirm_amount_cents:12995,confirm_currency:'USD',consent:true};
test('a payment opens only when its mode matches the configured Stripe keys',async()=>{
 for(const testMode of [true,false]){
  const environment={...env,...(testMode?testKeys:{}),VERCEL_ENV:testMode?'preview':'production'};
  for(const livemode of [true,false]){
   const out=await flow.start(dbMock(),invoice,account,gw.configuration(environment),body,{id:'u1'},environment,fakeStripe({after:{create:{...open,livemode}}}),async()=>{});
   const modeMatches=livemode!==testMode;
   assert.equal(out.state,modeMatches?'redirected':'unknown');
   assert.equal(out.redirect_url,modeMatches?attempt.redirect_url:null);
  }
 }
});
test('starting a payment opens one PaymentIntent and binds it before the card form is shown',async()=>{
 const db=dbMock(),limited=[];
 await assert.rejects(flow.start(db,{...invoice,kind:'membership'},account,config,body,{id:'u1'},env,never,async()=>{}),e=>e.status===409);
 await assert.rejects(flow.start(db,invoice,account,{...config,ready:false},body,{id:'u1'},env,never,async()=>{}),e=>e.status===503);
 await assert.rejects(flow.start(db,invoice,account,config,{...body,attempt_id:'x'},{id:'u1'},env,never,async()=>{}),e=>e.status===400);
 assert.equal(db.calls.length,0,'nothing is recorded before the checks pass');
 const out=await flow.start(db,invoice,account,config,body,{id:'u1'},env,fakeStripe(),async(_d,key)=>limited.push(key));
 assert.equal(out.redirect_url,payUrl('pi_fixture123456'));assert.equal(out.state,'redirected');
 assert.deepEqual(db.calls.map(c=>c.name),['commerce_begin_gateway_attempt','commerce_bind_pure_gateway_session']);
 assert.equal(db.calls[1].args.p_session,'pi_fixture123456');assert.equal(db.calls[1].args.p_account_tag,config.account_tag);assert.deepEqual(limited,['native-payment:u1']);
});
test('a repeated submission never opens a second payment and an uncertain result is kept, not retried',async()=>{
 const again=dbMock({begin:()=>({data:{...attempt,claimed:false}})});
 const out=await flow.start(again,invoice,account,config,body,{id:'u1'},env,never,async()=>{});
 assert.equal(out.already_started,true);assert.equal(out.redirect_url,attempt.redirect_url);
 const down=dbMock();
 const lost=await flow.start(down,invoice,account,config,body,{id:'u1'},env,fakeStripe({fail:()=>{throw Error('timeout');}}),async()=>{});
 assert.equal(lost.state,'unknown');assert.equal(lost.redirect_url,null);
 assert.equal(down.calls.at(-1).args.p_outcome,'unknown');assert.equal(down.calls.at(-1).args.p_error,'pure_gateway_session_uncertain');
 const unbound=dbMock({bind:()=>({error:{code:'XX000'}})});
 assert.equal((await flow.start(unbound,invoice,account,config,body,{id:'u1'},env,fakeStripe(),async()=>{})).state,'unknown');
});
test('a request Stripe itself refuses is declined, while server faults and conflicts stay unresolved',async()=>{
 for(const [failure,expected] of [[{status:400,type:'invalid_request_error'},'declined'],[{status:401,type:'authentication_error'},'declined'],[{status:403},'declined'],
  [{status:500,type:'api_error'},'unknown'],[{status:409,type:'idempotency_error'},'unknown'],[{status:429,type:'rate_limit_error'},'unknown']]){
  const db=dbMock();
  const out=await flow.start(db,invoice,account,config,body,{id:'u1'},env,fakeStripe({fail:()=>failure}),async()=>{});
  assert.equal(out.state,expected,JSON.stringify(failure));assert.equal(out.redirect_url,null);
  assert.equal(db.calls.at(-1).args.p_outcome,expected);
  if(expected==='declined'){
   assert.ok(db.calls.at(-1).args.p_event.endsWith('create-rejected:'+attempt.id+':'+ACCOUNT));
   assert.equal(db.calls.at(-1).args.p_error,'pure_gateway_not_created');
  }
 }
});
test('reconciling an unbound attempt reads the original payment instead of reusing an expired create idempotency key',async()=>{
 const stuck={...attempt,state:'unknown',provider_session_id:null,redirect_url:null},db=dbMock({attempts:[stuck]}),stripe=fakeStripe({payment:paid});
 const out=await flow.settle(db,stuck,env,stripe,{finish:finisher([]),invoice,recover:true});
 assert.equal(stripe.ops[0],'lookup');assert.equal(stripe.ops.includes('create'),false);
 assert.equal(out.confirmed,true);assert.equal(db.calls[0].name,'commerce_bind_pure_gateway_session');
 const idle=await flow.settle(dbMock(),stuck,env,never,{finish:finisher([])});
 assert.equal(idle.pending,true);
});
test('the customer’s return only asks the server to re-check; the answer comes from the provider',async()=>{
 const db=dbMock({invoices:[invoice],accounts:[{...account,method_id:'m1'}],methods:[{id:'m1',active:true}]});
 const req=extra=>({method:'POST',headers:{authorization:'Bearer '+'t'.repeat(40),origin:'https://www.moleculedept.com','content-type':'application/json'},body:Buffer.from(JSON.stringify({action:'confirm_card',invoice_id:invoice.id,...extra}))});
 const run=async(r,data,deps={})=>{const res={code:null,out:null,setHeader(){},status(c){this.code=c;return this;},json(o){this.out=o;return this;}};
  await g.handle(r,res,new URLSearchParams('native=customer&invoice='+invoice.id),{env,db,fetchImpl:fakeStripe({payment:data}),rateLimit:async()=>{},...deps});return res;};
 let res=await run(req(),paid);
 assert.equal(res.code,200);assert.deepEqual(res.out,{state:'paid',confirmed:true,pending:false,provider_status:'succeeded'});
 assert.equal(db.calls.at(-1).args.p_outcome,'approved');
 const before=db.calls.length;
 res=await run(req(),open);
 assert.equal(res.code,200);assert.equal(res.out.pending,true);assert.equal(res.out.provider_status,'requires_payment_method');assert.equal(res.out.confirmed,false);assert.equal(db.calls.length,before,'a pending payment writes nothing');
 res=await run(req({redirect_status:'succeeded',payment_intent:'pi_fixture123456'}),{...paid,amount:1,amountReceived:1});
 assert.equal(res.out.state,'review','a query string claiming success cannot override the provider');
 const other=dbMock({invoices:[invoice],accounts:[{provider:'nmi',mode:'live',account_tag:'z',countries:['US'],method_id:'m1'}],methods:[{id:'m1',active:true}]});
 res=await run(req(),paid,{db:other});assert.equal(res.code,400);
});
test('Card checkout recognises the route without changing the other routes',()=>{
 const route={id:'m1',native_provider:'pure_gateway',kind:'hosted_link',provider_key:'custom',currency:'USD',countries:['US'],active:true,gateway_origin:ORIGIN};
 assert.equal(policy.kind(route),'card');
 const shown=policy.publicMethod(route);
 assert.equal(shown.label,'Credit/Debit card');assert.equal(shown.gateway,'pure_gateway');assert.equal(shown.gateway_origin,ORIGIN);assert.equal('rampex_provider' in shown,false);
 const choice=policy.choices([route]).find(x=>x.key==='card');
 assert.equal(choice.status,'available');assert.equal(choice.name,'Credit/Debit card');assert.equal(choice.description,'Pay by card on this site. Stripe processes the payment. Your order is confirmed once the payment clears.');
 assert.equal(policy.kind({native_provider:'rampex',rampex_provider:'hosted'}),'card');
 assert.equal(policy.choices([{id:'m3',native_provider:'rampex',rampex_provider:'hosted',kind:'hosted_link',currency:'USD',countries:['US'],active:true}]).find(x=>x.key==='card').name,'Card','the existing Card route keeps its title');
 assert.equal(policy.publicMethod({id:'m2',native_provider:'rampex',rampex_provider:'hosted',kind:'hosted_link',currency:'USD',countries:['US']}).rampex_provider,'hosted');
 assert.equal(policy.kind({native_provider:'pure_gateway',kind:'interac'}),null);
});

// ---- coexistence with the existing Card route (checkout method list)
const direct=require('../lib/direct-checkout'),rampex=require('../lib/rampex');
const bothEnv={...env,RAMPEX_API_KEY:'isolated-rampex-fixture',RAMPEX_WEBHOOK_SECRET:'isolated-rampex-webhook-secret',RAMPEX_ENABLED:'true',RAMPEX_MODE:'live'};
function listDb(methods,accounts){return{from:name=>{const rows=name==='commerce_payment_methods'?methods:accounts;const t={select:()=>t,order:()=>t,then:(ok,no)=>Promise.resolve({data:rows}).then(ok,no)};return t;}};}
const methodRow=(id,provider,scope,order)=>({id,kind:'hosted_link',provider_key:'custom',currency:'USD',active:true,native_provider:provider,sale_scope:scope,display_order:order,label:id});
test('the payment-page Card route takes goods and the existing Card route keeps memberships',async()=>{
 const stripeTag=gw.configuration(bothEnv).account_tag,rampexTag=rampex.configuration(bothEnv).account_tag;
 const methods=[methodRow('page','pure_gateway','goods',1),methodRow('rampex','rampex','both',1)];
 const accounts=[{method_id:'page',provider:'pure_gateway',mode:'live',account_tag:stripeTag,countries:['US','CA']},{method_id:'rampex',provider:'rampex',mode:'live',account_tag:rampexTag,countries:['US','CA'],rampex_provider:'hosted'}];
 const list=await direct.methods(listDb(methods,accounts),bothEnv);
 assert.deepEqual(list.map(m=>[m.id,m.sale_scope]),[['page','goods'],['rampex','membership']],'goods checkout sees one Card, membership checkout sees the other');
 assert.equal(list[0].gateway_origin,ORIGIN);
 const goods=list.filter(m=>['both','goods'].includes(m.sale_scope)),membership=list.filter(m=>['both','membership'].includes(m.sale_scope));
 assert.deepEqual([goods.map(m=>m.id),membership.map(m=>m.id)],[['page'],['rampex']]);
 // the order of the rows must not matter
 assert.deepEqual((await direct.methods(listDb([...methods].reverse(),accounts),bothEnv)).map(m=>m.id),['page','rampex']);
});
test('where the payment page does not serve a destination, the existing Card route stays the Card route',async()=>{
 const stripeTag=gw.configuration(bothEnv).account_tag,rampexTag=rampex.configuration(bothEnv).account_tag;
 const methods=[methodRow('page','pure_gateway','goods',1),methodRow('rampex','rampex','both',2)];
 const accounts=[{method_id:'page',provider:'pure_gateway',mode:'live',account_tag:stripeTag,countries:['US']},{method_id:'rampex',provider:'rampex',mode:'live',account_tag:rampexTag,countries:['US','CA'],rampex_provider:'hosted'}];
 const ca=await direct.methods(listDb(methods,accounts),bothEnv,'CA');
 assert.deepEqual(ca.map(m=>[m.id,m.sale_scope]),[['rampex','both']],'a Canadian customer still gets the Card route they have today');
 const us=await direct.methods(listDb(methods,accounts),bothEnv,'US');
 assert.deepEqual(us.map(m=>m.id),['page','rampex']);
 assert.equal(us[1].sale_scope,'both','the payment page covers fewer destinations than the other route, so nothing is hidden');
});
test('an inactive, unconfigured or unverified payment-page route changes nothing about the existing Card route',async()=>{
 const rampexTag=rampex.configuration(bothEnv).account_tag;
 const rampexOnly=[methodRow('rampex','rampex','both',1)],acc=[{method_id:'rampex',provider:'rampex',mode:'live',account_tag:rampexTag,countries:['US','CA'],rampex_provider:'hosted'}];
 const before=await direct.methods(listDb(rampexOnly,acc),bothEnv);
 assert.deepEqual(before.map(m=>[m.id,m.sale_scope]),[['rampex','both']]);
 const page={...methodRow('page','pure_gateway','goods',1)};
 const accounts=[...acc,{method_id:'page',provider:'pure_gateway',mode:'live',account_tag:gw.configuration(bothEnv).account_tag,countries:['US','CA']}];
 for(const [name,rows,e]of [['inactive',[{...page,active:false},...rampexOnly],bothEnv],['gateway switched off',[page,...rampexOnly],{...bothEnv,STRIPE_PAYMENTS_ENABLED:'false'}],
  ['other Stripe account',[page,...rampexOnly],{...bothEnv,STRIPE_ACCOUNT_ID:'acct_another00001'}],['secret missing',[page,...rampexOnly],{...bothEnv,STRIPE_SECRET_KEY:''}]])
  assert.deepEqual((await direct.methods(listDb(rows,accounts),e)).map(m=>[m.id,m.sale_scope]),[['rampex','both']],name);
});

// Both supported card currencies retain their exact server-priced minor-unit amount.
test('CAD card payments preserve currency across creation, settlement, recovery and reversals',async()=>{
 const cadEnv={...reversalsEnv,STRIPE_CURRENCIES:'CAD,USD'};
 const cadAttempt={...attempt,currency:'CAD'};
 const cadOrder={...reversalOrder,currency:'CAD',created_at:'2026-12-09T15:00:00.000Z'};
 const cadPaid={...paid,currency:'cad'};
 assert.deepEqual(gw.configuration(cadEnv).currencies,['CAD','USD']);
 const opened=fakeStripe();await gw.create(cadAttempt,cadOrder,cadEnv,opened);
 assert.equal(opened.requests[0].params.currency,'cad');assert.equal(opened.requests[0].params.amount,String(cadOrder.total_cents));
 assert.deepEqual(gw.result(cadPaid,cadAttempt,cadEnv),{outcome:'approved',transaction:paid.chargeId,amount:attempt.amount_cents,currency:'CAD'});
 assert.equal(gw.result({...cadPaid,currency:'usd'},cadAttempt,cadEnv).outcome,'review');
 assert.equal(gw.paymentState(cadPaid,cadAttempt,cadEnv),'paid');
 assert.throws(()=>gw.paymentState({...cadPaid,currency:'usd'},cadAttempt,cadEnv),/match the original order/);
 const recovered=await gw.lookup({...cadAttempt,provider_session_id:null},cadOrder,cadEnv,fakeStripe({payment:cadPaid}));
 assert.equal(recovered.id,attempt.provider_session_id);
 for(const action of ['cancel','refund']){
  const out=await gw.operate(action,cadAttempt,cadEnv,fakeStripe({payment:action==='cancel'?{...open,currency:'cad'}:cadPaid}));
  assert.equal(out.paymentState,action==='cancel'?'canceled':'refunded');
 }
 assert.equal(require('../lib/guest-checkout').methodAllowed({sale_scope:'goods',native_provider:'pure_gateway',currency:'CAD'}),true);
 assert.equal(require('../lib/guest-checkout').methodAllowed({sale_scope:'goods',native_provider:'polygon_usdc',currency:'CAD'}),false);
});

test('account and admin cancellation recover an unbound order using its saved timestamp and verified owner',async()=>{
 for(const actor of ['customer','admin'])for(const currency of ['USD','CAD'])for(const found of [true,false]){
  const order={...reversalOrder,currency};
  const stuck={...attempt,currency,state:'unknown',provider_session_id:null,redirect_url:null};
  const db=reversalDb({order,attempts:[stuck]}),from=db.from;
  // Model the database projection. A mock that always returns every column
  // would miss a missing created_at in the authenticated customer path.
  const filters={};
  db.from=name=>name!=='commerce_invoices'?from(name):{
   select(cols){this.cols=cols;return this;},
   eq(name,value){filters[name]=value;return this;},
   async maybeSingle(){return{data:this.cols==='*'?order:Object.fromEntries(this.cols.split(',').map(k=>[k,order[k]]))};}
  };
  const stripe=fakeStripe({payment:found?{...open,currency:currency.toLowerCase()}:null});
  const deps={db,env:{...reversalsEnv,STRIPE_CURRENCIES:'CAD,USD'},notificationsDispatch:async()=>({accepted:0}),fetchImpl:stripe};
  let result;
  if(actor==='admin'){
   result=await require('../lib/unified-admin-actions').execute(db,{action:'cancel_order',id:order.id,confirm_unpaid:true},deps);
  }else{
   const req={method:'POST',headers:{origin:env.SITE_URL,'content-type':'application/json',authorization:'Bearer fixture-auth-token-long-enough'},
    body:{action:'cancel',id:order.id,no_payment_sent:true,created_at:'2000-01-01T00:00:00Z',customer_id:attempt.id}};
   const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
   await require('../lib/direct-checkout').handle(req,res,new URLSearchParams('checkout=customer'),deps);
   result={status:res.code,data:res.data};
   assert.equal(filters.customer_id,order.customer_id);
  }
  assert.equal(filters.id,order.id);
  assert.equal(stripe.ops[0],'lookup');assert.equal(stripe.ops.includes('cancel'),found);
  assert.equal(stripe.requests[0].params['created[gte]'],String(Date.parse(order.created_at)/1000-300));
  assert.equal(result.status,found?200:409);
  assert.deepEqual(db.calls.map(c=>c.name),found?['commerce_bind_pure_gateway_session','commerce_apply_pure_gateway_cancellation']:[]);
  if(found){
   assert.equal(result.data.status,'void');
   assert.equal(db.calls[1].args.p_customer,order.customer_id);
   assert.equal(db.calls[1].args.p_actor,actor==='admin'?'admin:unpaid-cancellation':'customer:'+order.customer_id);
  }
 }
});

test('an absent card lookup or an inconclusive response saves only a hold for the unbound attempt',async()=>{
 const cancel=require('../lib/commerce-cancellation').cancelCheckout;
 const card={...attempt,state:'unknown',provider_session_id:null,redirect_url:null,error_code:'pure_gateway_session_uncertain'};
 for(const actor of [undefined,'admin:unpaid-cancellation'])for(const missing of [true,false]){
  const db=reversalDb({attempts:[card]}),calls=[];
  db.rpc=async(name,params)=>{
   assert.equal(name,'commerce_request_unbound_card_cancellation');
   calls.push(params);
   return {data:{id:reversalOrder.id,status:'accepted',cancellation_status:'pending'}};
  };
  const out=await cancel(db,reversalOrder,{customerId:reversalOrder.customer_id,actor,env:reversalsEnv,
   fetchImpl:fakeStripe({fail:op=>{assert.equal(op,'lookup');return missing?{status:404,code:'resource_missing'}:null;}})});
  assert.deepEqual(calls,[{p_id:reversalOrder.id,p_customer:reversalOrder.customer_id,p_attempt:card.id,p_actor:actor||'customer:'+reversalOrder.customer_id}]);
  assert.equal(out.status,'accepted');
  assert.equal(out.payment_state,'cancellation_pending');
  assert.equal(out.cancellation_status,'pending');
  assert.equal(out.confirmed_unpaid,undefined);
 }
});
test('a failed hold never indicates that the order was canceled or that a request was recorded',async()=>{
 const cancel=require('../lib/commerce-cancellation').cancelCheckout;
 const card={...attempt,state:'unknown',provider_session_id:null,redirect_url:null,error_code:'pure_gateway_session_uncertain'};
 for(const result of [{error:{code:'P0001'}},{data:null},{data:{id:attempt.id,status:'void'}}]){
  const db=reversalDb({attempts:[card]});
  db.rpc=async name=>{assert.equal(name,'commerce_request_unbound_card_cancellation');return result;};
  await assert.rejects(cancel(db,reversalOrder,{customerId:reversalOrder.customer_id,env:reversalsEnv,fetchImpl:fakeStripe()}),/could not be confirmed/);
 }
});

test('missing lookup reports an unavailable service to the owner without recording an outcome',async()=>{
 const db=reversalDb({attempts:[{...attempt,provider_session_id:null,redirect_url:null,state:'unknown',error_code:'pure_gateway_session_uncertain'}]});
 const stripe=fakeStripe({fail:()=>({status:503,type:'api_error'})});
 const outcome=await require('../lib/unified-admin-actions').execute(db,{action:'reconcile_card_order',version:reversalOrder.version,id:invoice.id},{env:reversalsEnv,fetchImpl:stripe});
 assert.ok(stripe.ops.every(op=>op==='lookup'));assert.equal(outcome.status,503);
 assert.match(outcome.error,/could not confirm this payment/);
 assert.deepEqual(db.calls,[]);
});
