'use strict';
require('./helpers/earlier-payment-routes.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const config=require('../lib/gateway-config'),p=require('../lib/gateway-providers'),g=require('../lib/native-gateway');
const id='80000000-0000-4000-8000-000000000001',invoice='80000000-0000-4000-8000-000000000002',uid='80000000-0000-4000-8000-000000000003';
const env={NMI_ENABLED:'true',NMI_MODE:'live',NMI_API_KEY:'fixture-api-secret',NMI_TOKENIZATION_KEY:'fixture-public-token',NMI_WEBHOOK_KEY:'fixture-signature-secret',NMI_MERCHANT_ID:'1234',NMI_CURRENCIES:'USD',VERCEL_ENV:'production',SITE_URL:'https://www.moleculedept.com',CHECKOUT_RATE_LIMIT_SECRET:'fixture-rate-key',PAYERURL_ENABLED:'true',PAYERURL_MODE:'live',PAYERURL_PUBLIC_KEY:'fixture-payer-public',PAYERURL_SECRET_KEY:'fixture-payer-secret',PAYERURL_PROTOCOL:'node-form-v1',PAYERURL_CALLBACK_UNIT:'major',PAYERURL_CHECKOUT_HOST:'pay.payerurl.com',PAYERURL_CURRENCIES:'USD'};
const attempt={id,invoice_id:invoice,amount_cents:4900,currency:'USD',provider:'nmi',operation:'sale'};
const transaction={id:'tx12345',amount:'49.00',currency:'USD',response:'1',status:'pendingsettlement',order_details:{order_id:id},actions:[{id:'ac1',type:'sale',amount:'49.00',success:true,response:'1'}]};
const bill={first_name:'Fixture',last_name:'Researcher',address1:'1 Test Street',city:'Test City',state:'NY',zip:'10001',country:'US'};
test('NMI refunds must match the original sale order and transaction, not just its amount',()=>{
 const refund={...attempt,id:invoice,operation:'refund'},sale={...attempt,provider_transaction_id:transaction.id};
 const full={...transaction,actions:[{id:'refund-1',type:'refund',success:true,response:'1',amount:'49.00'}]};
 assert.equal(p.nmiResult(full,refund,'refund',sale).outcome,'refunded');
 assert.equal(p.nmiResult(full,refund,'refund').outcome,'review');
 assert.equal(p.nmiResult({...full,id:'another-payment'},refund,'refund',sale).error,'transaction_reference_mismatch');
 assert.equal(p.nmiResult({...full,order_details:{order_id:'another-order'}},refund,'refund',sale).error,'order_reference_mismatch');
 assert.equal(p.nmiResult({...transaction,id:'another-payment'},sale).error,'transaction_reference_mismatch');
});
test('malformed multibyte crypto identity returns authentication failure, not a buffer exception',()=>{
 const authorization='Bearer '+Buffer.from('é'.repeat(env.PAYERURL_PUBLIC_KEY.length)+':'+ '0'.repeat(64)).toString('base64');
 assert.throws(()=>p.verifyPayer({},authorization,env),e=>e.status===401);
});
test('native migration and disposable fixture use the already-applied production version',()=>{
 const name='20261110164316_native_gateway_checkout.sql';
 assert.ok(fs.existsSync('supabase/migrations/'+name));
 assert.equal(fs.existsSync('supabase/migrations/20261110160106_native_gateway_checkout.sql'),false);
 assert.ok(fs.readFileSync('tests/fixtures/native-gateway-checks.sql','utf8').includes(name));
});
function response(){return{code:200,body:null,setHeader(){},status(n){this.code=n;return this;},json(b){this.body=b;return this;}};}

test('payment receipt conflicts return safe HTTP 409 with one storage attempt',async()=>{
 for(const code of ['40001','PT409']){
  let writes=0;const db={rpc:async()=>{writes++;return{error:{code,message:'Private payment details'}};}};
  await assert.rejects(g.finish(db,attempt,{}, {outcome:'approved'},env),error=>error.status===409&&!error.message.includes('Private payment'));
  assert.equal(writes,1);
 }
});
test('signed refund callbacks reconcile against the original sale identity',async()=>{
 const c=config.configuration('nmi',env),sale={...attempt,state:'paid',account_tag:c.account_tag,mode:'live',provider_transaction_id:transaction.id};
 const refund={...sale,id:uid,operation:'refund',state:'started',provider_transaction_id:null};
 for(const wrongOrder of [false,true]){
  let recorded;
  const db={from(){const filters={};return{select(){return this;},eq(k,v){filters[k]=v;return this;},async maybeSingle(){return{data:filters.operation==='refund'?refund:sale};}};},rpc:async(name,args)=>{recorded=args;return{data:{state:'review'}};}};
  const event={event_id:'refund-event-'+wrongOrder,event_type:'transaction.refund.success',event_body:{merchant:{id:'1234'},features:{is_test_mode:false},order_id:id,transaction_id:transaction.id}};
  const raw=Buffer.from(JSON.stringify(event)),nonce='fixture-refund';
  const signature='t='+nonce+',s='+crypto.createHmac('sha256',env.NMI_WEBHOOK_KEY).update(nonce+'.').update(raw).digest('hex');
  await g.webhook(db,'nmi-webhook',raw,{headers:{'webhook-signature':signature}},env,async()=>({ok:true,json:async()=>({...transaction,order_details:{order_id:wrongOrder?'unrelated-sale':id},actions:[{type:'refund',success:true,response:'1',amount:'49.00'}]})}));
  assert.equal(recorded.p_id,refund.id);
  assert.equal(recorded.p_outcome,wrongOrder?'review':'refunded');
 }
});
test('native sources parse and legacy default stays retired',async()=>{for(const f of ['native-pay.js','admin-gateways.js','admin-simple.js','native-gateway-build.cjs'])assert.doesNotThrow(()=>new vm.Script(fs.readFileSync(f,'utf8')));const r=response();await require('../api/checkout')({method:'POST',url:'/api/checkout',headers:{},body:{}},r);assert.equal(r.code,503);assert.equal(require('../api/checkout').config.api.bodyParser,false);});
test('credentials do not imply activation; sandbox cannot activate on production',()=>{assert.equal(config.configuration('nmi',{}).ready,false);assert.equal(config.configuration('nmi',env).ready,true);assert.equal(config.configuration('nmi',{...env,NMI_ENABLED:'false'}).ready,false);assert.equal(config.configuration('nmi',{...env,NMI_MODE:'sandbox'}).ready,false);assert.equal(config.configuration('nmi',{...env,NMI_MODE:'sandbox',VERCEL_ENV:'preview'}).ready,true);assert.equal(JSON.stringify(config.publicStatus(env)).includes('fixture-api-secret'),false);});
test('crypto requires the specifically confirmed protocol and callback units',()=>{assert.equal(config.configuration('payerurl',env).ready,true);assert.equal(config.configuration('payerurl',{...env,PAYERURL_PROTOCOL:'guess'}).ready,false);assert.equal(config.configuration('payerurl',{...env,PAYERURL_CALLBACK_UNIT:''}).ready,false);assert.equal(config.configuration('payerurl',{...env,PAYERURL_CHECKOUT_HOST:'evil.example'}).ready,false);});
test('NMI sale sends authoritative amount and token only',()=>{const body=p.nmiSaleBody(attempt,'token_fixture_12345',bill);assert.equal(body.amount,49);assert.equal(body.currency,'USD');assert.deepEqual(body.payment_details,{payment_token:'token_fixture_12345'});assert.equal(body.order_details.id,id);assert.equal(body.customer_vault,undefined);assert.throws(()=>p.nmiSaleBody(attempt,'4111111111111111',bill));});
test('NMI transport uses official host and raw merchant Authorization with no retries',async()=>{let calls=0;await p.nmiRequest('/sale','POST',{amount:49},env,async(url,opts)=>{calls++;assert.equal(url,'https://secure.nmi.com/api/v5/payments/sale');assert.equal(opts.headers.Authorization,'fixture-api-secret');assert.equal(opts.redirect,'error');return{ok:true,json:async()=>transaction};});assert.equal(calls,1);await assert.rejects(p.nmiRequest('/sale','POST',{},env,async()=>{calls++;throw Error('timeout');}));assert.equal(calls,2);});
test('NMI approved amount, currency and order must all match',()=>{assert.equal(p.nmiResult(transaction,attempt).outcome,'approved');assert.equal(p.nmiResult({...transaction,amount:'48.99'},attempt).outcome,'review');assert.equal(p.nmiResult({...transaction,currency:'CAD'},attempt).outcome,'review');assert.equal(p.nmiResult({...transaction,order_details:{order_id:'other'}},attempt).outcome,'review');assert.equal(p.nmiResult({...transaction,response:'2'},attempt).outcome,'declined');assert.equal(p.nmiResult({...transaction,response:'2',order_details:{order_id:'other'}},attempt).outcome,'review');});
test('unknown processor states are not promoted to paid',()=>{for(const status of ['pending','failed','unknown','inFlight'])assert.notEqual(p.nmiResult({...transaction,status},attempt).outcome,'approved');assert.equal(p.nmiResult({},attempt).outcome,'unknown');assert.throws(()=>p.cents('49.0001'));assert.throws(()=>p.cents('1e2'));});
test('refund reconciliation requires confirmed full refund actions',()=>{const partial={...transaction,actions:[{type:'refund',success:true,response:'1',amount:'10.00'}]};assert.equal(p.nmiResult(partial,{...attempt,id:invoice},'refund',{...attempt,provider_transaction_id:transaction.id}).outcome,'review');const full={...transaction,actions:[{type:'refund',success:true,response:'1',amount:'49.00'}]};assert.equal(p.nmiResult(full,{...attempt,id:invoice},'refund',{...attempt,provider_transaction_id:transaction.id}).outcome,'refunded');});
test('REST v5 separate refund uses its own ID and negative amount while retaining sale order binding',()=>{
 const sale={...attempt,provider_transaction_id:transaction.id},ref={...attempt,id:invoice,provider_transaction_id:'refundtx123'},data={...transaction,id:'refundtx123',amount:'-49.00',actions:[{type:'refund',amount:'-49.00',success:true,response:'1'}]};
 assert.equal(p.nmiResult(data,ref,'refund',sale).outcome,'refunded');
 for(const bad of [{...data,id:'wrong-refund'},{...data,order_details:{order_id:'wrong-order'}},{...data,amount:'-10.00'},{...data,amount:'49.00'},{...data,currency:'CAD'},{...data,response:'2'},{...data,actions:[{type:'refund',amount:'-10.00',success:true,response:'1'}]}])assert.equal(p.nmiResult(bad,ref,'refund',sale).outcome,'review');
 assert.equal(p.nmiResult(data,{...ref,provider_transaction_id:null},'refund',sale).outcome,'review');
});
test('admin refund durably stores the separate refund ID before querying and never repeats a claimed refund',async()=>{
 const e={...env,ADMIN_ORDERS_PASSWORD:'x'.repeat(40)},c=config.configuration('nmi',e),sale={...attempt,state:'paid',provider_transaction_id:transaction.id},ref={...attempt,id:uid,operation:'refund',state:'started',claimed:true};
 const inv={id:invoice,customer_id:uid,method_id:id,total_cents:4900,currency:'USD',status:'paid'},calls=[],writes=[];let claimed=true;
 const db={from(table){return{select(){return this;},eq(){return this;},async single(){return{data:table==='commerce_invoices'?inv:{active:true}};},async maybeSingle(){return{data:table==='commerce_gateway_accounts'?{provider:'nmi',account_tag:c.account_tag,mode:'live'}:sale};}};},rpc:async(name,args)=>{writes.push({name,args});return{data:name==='commerce_begin_gateway_attempt'?{...ref,claimed}:{state:args.p_outcome==='refunded'?'refunded':'unknown'}};}};
 const fetchImpl=async(url,options)=>{calls.push({url,method:options.method});if(url.endsWith('/refund'))return{ok:true,json:async()=>({id:'refundtx123',response:'1'})};if(url.endsWith('/refundtx123')){assert.ok(writes.some(x=>x.args.p_transaction==='refundtx123'&&x.args.p_outcome==='unknown'));return{ok:true,json:async()=>({...transaction,id:'refundtx123',amount:'-49.00',actions:[{type:'refund',amount:'-49.00',success:true,response:'1'}]})};}return{ok:true,json:async()=>({...transaction,status:'settled'})};};
 const req={method:'POST',headers:{'x-admin-password':e.ADMIN_ORDERS_PASSWORD,origin:e.SITE_URL,'content-type':'application/json'},body:JSON.stringify({action:'refund',invoice_id:invoice,attempt_id:uid,confirm_refund:true,confirm_amount_cents:4900})};
 let r=response();await g.handle(req,r,new URLSearchParams({native:'admin'}),{env:e,db,fetchImpl});assert.equal(r.code,200);assert.equal(r.body.state,'refunded');assert.equal(calls.filter(x=>x.method==='POST').length,1);assert.equal(writes.at(-1).args.p_transaction,'refundtx123');
 claimed=false;r=response();await g.handle(req,r,new URLSearchParams({native:'admin'}),{env:e,db,fetchImpl});assert.equal(r.body.already_started,true);assert.equal(calls.filter(x=>x.method==='POST').length,1);
 calls.length=0;writes.length=0;r=response();await g.handle(req,r,new URLSearchParams({native:'admin'}),{env:e,db,fetchImpl:async()=>({ok:true,json:async()=>transaction})});assert.equal(r.code,409);assert.equal(writes.length,0);
});
test('NMI callback uses exact raw bytes and checks merchant/environment',()=>{const event={event_id:'fixture-event',event_type:'transaction.sale.success',event_body:{merchant:{id:'1234'},features:{is_test_mode:false},order_id:id}};const raw=Buffer.from(JSON.stringify(event,null,2)),nonce='nonce_fixture';const signature='t='+nonce+',s='+crypto.createHmac('sha256',env.NMI_WEBHOOK_KEY).update(nonce+'.').update(raw).digest('hex');assert.equal(p.verifyNmi(raw,signature,env).event_id,'fixture-event');assert.throws(()=>p.verifyNmi(Buffer.from(JSON.stringify(event)),signature,env));assert.throws(()=>p.verifyNmi(raw,signature,{...env,NMI_MERCHANT_ID:'different'}));assert.throws(()=>p.verifyNmi(raw,signature,{...env,NMI_MODE:'sandbox'}));});
test('raw callbacks reject oversized buffers and parsed objects',async()=>{await assert.rejects(g.rawBody({body:Buffer.alloc(65537)}),e=>e.status===413);await assert.rejects(g.rawBody({body:{event_id:'forged'}}),e=>e.status===400);});
test('PayerURL PHP-compatible signature preserves raw scalar values',()=>{assert.equal(p.signedQuery({z:'a b~!*',amount:4900,currency:'usd'}),'amount=4900&currency=usd&z=a+b%7E%21%2A');assert.throws(()=>p.signedQuery({x:{nested:'bad'}}));});
test('PayerURL create uses minor units, a merchant-signed request and verified return host',async()=>{let sent;const url=await p.payerCreate(attempt,{customer_name:'Test Researcher',customer_email:'test@example.test'},env,async(u,opts)=>{sent={u,opts};return{ok:true,json:async()=>({redirectTO:'https://pay.payerurl.com/p/fixture'})};});assert.equal(url,'https://pay.payerurl.com/p/fixture');assert.equal(sent.u,'https://api-v2.payerurl.com/api/payment');const body=new URLSearchParams(sent.opts.body);assert.equal(body.get('amount'),'4900');assert.equal(body.get('order_id'),id);assert.equal(body.get('notify_url'),'https://www.moleculedept.com/api/checkout?native=payerurl-webhook');await assert.rejects(p.payerCreate(attempt,{customer_name:'Test Person',customer_email:'test@example.test'},env,async()=>({ok:true,json:async()=>({redirectTO:'https://evil.example/pay'})})));});
test('PayerURL callback verifies HMAC before trusting paid status and currency',()=>{const body={order_id:id,transaction_id:'crypto_tx1',status_code:'200',confirm_rcv_amnt:'49.00',confirm_rcv_amnt_curr:'USD',txn_time:'1794327000'};const auth=p.payerAuth(body,env);assert.equal(p.verifyPayer(body,auth,env).amount,4900);assert.throws(()=>p.verifyPayer({...body,confirm_rcv_amnt:'100.00'},auth,env));assert.throws(()=>p.verifyPayer(body,auth,{...env,PAYERURL_PUBLIC_KEY:'other'}));const cancel={...body,status_code:'20000'};assert.equal(p.verifyPayer(cancel,p.payerAuth(cancel,env),env).outcome,'review');});
test('billing fields are allowlisted and country is constrained',()=>{const out=g.billing({...bill,card_number:'ignored',email:'forged'},'owner@example.test',['US']);assert.equal(out.email,'owner@example.test');assert.equal(out.card_number,undefined);assert.throws(()=>g.billing({...bill,country:'CA'},'owner@example.test',['US']));assert.throws(()=>g.threeDS(null,true));});
test('anonymous native admin/customer cannot access payment data',async()=>{let queried=0;const db={from(){queried++;throw Error('No access');}};for(const kind of ['admin','customer']){const r=response();await g.handle({method:'GET',headers:{}},r,new URLSearchParams({native:kind,invoice}),{env:{...env,ADMIN_ORDERS_PASSWORD:'x'.repeat(40)},db});assert.equal(r.code,401);}assert.equal(queried,0);});
test('one claimed request makes one provider call; a replay does not charge',async()=>{let providerCalls=0,claimed=true;const calls=[];const db={rpc:async(name,args)=>{calls.push({name,args});if(name==='commerce_begin_gateway_attempt')return{data:{...attempt,claimed,state:'started'}};return{data:{state:'unknown',invoice_id:invoice}};}};const i={id:invoice,kind:'goods',status:'accepted',expires_at:new Date(Date.now()+60000).toISOString(),currency:'USD',total_cents:4900},c=config.configuration('nmi',env),a={provider:'nmi',mode:'live',account_tag:c.account_tag,countries:['US'],method:{active:true}},body={attempt_id:id,payment_token:'token_fixture_123',billing:bill,confirm_amount_cents:4900,confirm_currency:'USD',consent:true};const fetchImpl=async()=>{providerCalls++;throw Error('uncertain transport');};await g.startPayment(db,i,a,c,body,{id:uid,email:'owner@example.test'},env,fetchImpl,async()=>{});claimed=false;await g.startPayment(db,i,a,c,body,{id:uid,email:'owner@example.test'},env,fetchImpl,async()=>{});assert.equal(providerCalls,1);assert.equal(calls.some(x=>JSON.stringify(x.args).includes('token_fixture')),false);assert.equal(calls.find(x=>x.name==='commerce_finish_gateway_attempt').args.p_outcome,'unknown');});
test('tampered confirmation amount never reaches gateway or payment RPC',async()=>{let calls=0;const i={kind:'goods',status:'accepted',expires_at:new Date(Date.now()+60000).toISOString(),currency:'USD',total_cents:4900},c=config.configuration('nmi',env),a={mode:'live',account_tag:c.account_tag,method:{active:true}};await assert.rejects(g.startPayment({rpc:async()=>{calls++;}},i,a,c,{confirm_amount_cents:1,confirm_currency:'USD'},{id:uid},env,async()=>{calls++;},async()=>{}),e=>e.status===409);assert.equal(calls,0);});

test('old unpaid membership invoices cannot start a new provider payment',async()=>{
 let calls=0;const i={kind:'membership',status:'accepted',expires_at:'2099-01-01',currency:'USD',total_cents:4900};
 await assert.rejects(g.startPayment({rpc:async()=>{calls++;}},i,{provider:'nmi'}, {},{}, {id:uid},env,async()=>{calls++;},async()=>{calls++;}),e=>e.status===409&&/unavailable/.test(e.message));
 assert.equal(calls,0);
});
