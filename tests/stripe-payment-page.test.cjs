'use strict';
// The payment page of this site and the address Stripe sends events to. Stripe and the store API are local stand-ins.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{Readable}=require('node:stream');
const esbuild=require('esbuild'),{JSDOM}=require('jsdom');
const {payPage}=require('../scripts/lab-store/pages.cjs');
const {stripeEnv,testKeys,payUrl,fakeStripe,signedEvent}=require('./helpers/fake-stripe.cjs');
const invoiceId='91000000-0000-4000-8000-000000000002',payment='pi_fixture123456';

const stub={name:'fixtures',setup(build){
 build.onResolve({filter:/^@stripe\/stripe-js\/pure$|nextzy-app\/lib\/checkout$|^\.\/products$/},args=>({path:args.path,namespace:'fixture'}));
 build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.startsWith('@stripe')?'export const loadStripe=key=>window.fixture.loadStripe(key);':
  args.path==='./products'?"export const products=[{id:'bpc-157',variants:[{size:'10mg',sizeLabel:'10 mg',image:'/bpc.webp'}]}];":'export const creditHeaders=()=>window.fixture.headers();'}));
}};
const script=esbuild.build({entryPoints:[path.join(__dirname,'../scripts/lab-store/client/pay.js')],bundle:true,write:false,format:'iife',define:{SUPPORT:'"support@moleculedept.com"',FONT:'"/font.woff2"'},plugins:[stub]}).then(out=>out.outputFiles[0].text);
const until=async check=>{for(let i=0;i<100;i++){if(check())return;await new Promise(done=>setTimeout(done,10));}assert.fail('The page did not reach the expected state');};

async function open(t,{address='?pi='+payment,invoice={},attempts=[{operation:'sale',state:'redirected'}],ready=true,signedIn=true,session={},result={paymentIntent:{status:'succeeded'}},methods,confirm}={}){
 const dom=new JSDOM('<title>Payment | Molecule Dept.</title><main>'+payPage()+'</main>',{url:'https://www.moleculedept.com/pay'+address,runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const calls=[],order={id:invoiceId,status:'accepted',kind:'goods',amount_cents:9550,currency:'USD',order_number:'P00000123',expires_at:'2099-01-01T00:00:00Z',...invoice};
 const answer=(data,status=200)=>({ok:status===200,status,json:async()=>data});
 dom.window.fetch=async(url,options)=>{
  const body=options.body?JSON.parse(options.body):null;
  calls.push(body?body.action:'read');
  if(!signedIn)return answer({error:'Sign in.'},401);
  if(!body)return answer({invoice:order,gateway:{provider:'pure_gateway',ready},attempts,customer:{name:'Dana Lee',email:'lab@example.edu',address:{line1:'1 Main St',city:'Boston',region:'MA',postal_code:'02110',country:'US'}},
   summary:{lines:[{id:'bpc-157',name:'BPC-157',size:'10mg',qty:2,total_cents:9800}],subtotal_cents:9800,discount_cents:980,shipping_cents:730,tax_cents:0,credit_cents:0}});
  if(body.action==='pay'){assert.equal(body.confirm_amount_cents,9550);assert.equal(body.confirm_currency,'USD');return answer({state:'redirected'});}
  if(body.action==='card_session')return answer({payable:true,clientSecret:payment+'_secret_fixture1',publishableKey:stripeEnv.STRIPE_PUBLISHABLE_KEY,...session});
  const next=confirm?confirm():{state:'paid',pending:false};
  if(next.state==='paid')order.status='paid';
  return answer(next);
 };
 const seen={};
 dom.window.fixture={headers:async()=>({Authorization:'Bearer fixture'}),loadStripe:async key=>{
  seen.key=key;
  return {elements(options){seen.elements=options;return {create(type,choice){const on={};seen[type==='payment'?'field':'express']=choice;if(type==='expressCheckout')seen.wallet=on;return {on(name,run){on[name]=run;},mount(){queueMicrotask(()=>on.ready({availablePaymentMethods:type==='payment'?undefined:methods}));}};}};},
   async confirmPayment(options){seen.paid=(seen.paid||0)+1;seen.confirm=options;return result;}};
 }};
 dom.window.eval(await script);
 const one=selector=>dom.window.document.querySelector(selector);
 return {dom,calls,seen,one,heading:()=>one('h1').textContent,status:()=>one('[data-pay-status]').textContent,form:one('[data-pay-form]'),button:one('[data-pay-form] button')};
}

test('an open order shows its lines and total, takes one card payment and is confirmed by the server',async t=>{
 const f=await open(t);
 await until(()=>!f.form.hidden&&!f.button.disabled);
 assert.deepEqual(f.calls,['read','card_session']);
 assert.equal(f.button.textContent,'Pay $95.50');
 assert.match(f.one('[data-pay-order]').textContent,/P00000123.*BPC-15710 mg, quantity 2\$98\.00.*Discount−\$9\.80.*Shipping\$7\.30.*Total\$95\.50/);
 assert.equal(f.seen.field.wallets.link,'never');assert.equal(f.seen.elements.clientSecret,payment+'_secret_fixture1');
 const submit=()=>f.form.dispatchEvent(new f.dom.window.Event('submit',{cancelable:true}));
 submit();submit();
 await until(()=>f.heading()==='Payment received');
 assert.equal(f.seen.paid,1);assert.equal(f.seen.confirm.redirect,'if_required');
 assert.equal(f.seen.confirm.confirmParams.return_url,'https://www.moleculedept.com/pay?invoice='+invoiceId);
 assert.deepEqual(f.calls.slice(2),['confirm_card','read']);assert.equal(f.form.hidden,true);
});
test('Apple Pay and Google Pay appear only when the device offers one, and pay the same order once',async t=>{
 const plain=await open(t);
 await until(()=>!plain.button.disabled&&!plain.form.hidden);
 assert.equal(plain.one('[data-pay-wallets]').hasAttribute('data-ready'),false);
 const f=await open(t,{methods:{applePay:true,googlePay:false}});
 await until(()=>!f.button.disabled&&f.one('[data-pay-wallets]').hasAttribute('data-ready'));
 assert.equal(f.seen.field.wallets.applePay,'never');assert.equal(f.seen.field.wallets.googlePay,'never');
 assert.equal(f.seen.express.paymentMethods.applePay,'auto');assert.equal(f.seen.express.paymentMethods.googlePay,'auto');
 for(const other of ['link','amazonPay','paypal','klarna'])assert.equal(f.seen.express.paymentMethods[other],'never');
 const said=[],press=()=>f.seen.wallet.click({resolve:()=>said.push('open'),reject:()=>said.push('blocked')});
 press();f.seen.wallet.confirm({paymentFailed:()=>said.push('failed')});press();
 await until(()=>f.heading()==='Payment received');
 assert.deepEqual(said,['open','blocked']);assert.equal(f.seen.paid,1);
 assert.equal(f.seen.confirm.confirmParams.payment_method_data,undefined,'the wallet sends its own billing details');
 const refused=await open(t,{methods:{applePay:false,googlePay:true},result:{error:{type:'card_error',message:'Your card was declined.'}}});
 await until(()=>!refused.button.disabled&&!refused.form.hidden);
 let failed=0;refused.seen.wallet.confirm({paymentFailed:()=>failed++});
 await until(()=>failed);assert.equal(refused.one('[data-pay-error]').textContent,'Your card was declined.');assert.equal(refused.button.disabled,false);
});
test('a refused card keeps the same form open and never asks the server to confirm',async t=>{
 const f=await open(t,{result:{error:{type:'card_error',message:'Your card was declined.'}}});
 await until(()=>!f.button.disabled&&!f.form.hidden);
 f.form.dispatchEvent(new f.dom.window.Event('submit',{cancelable:true}));
 await until(()=>f.one('[data-pay-error]').textContent);
 assert.equal(f.one('[data-pay-error]').textContent,'Your card was declined.');
 assert.equal(f.button.disabled,false);assert.equal(f.calls.includes('confirm_card'),false);
});
test('an order without a payment starts one; a return from the bank confirms and drops the client secret from the address',async t=>{
 const fresh=await open(t,{address:'?invoice='+invoiceId,attempts:[{operation:'sale',state:'declined'}]});
 await until(()=>!fresh.form.hidden&&!fresh.button.disabled);
 assert.deepEqual(fresh.calls,['read','pay','card_session']);
 const back=await open(t,{address:'?invoice='+invoiceId+'&payment_intent='+payment+'&payment_intent_client_secret=secret&redirect_status=succeeded'});
 await until(()=>back.heading()==='Payment received');
 assert.equal(back.dom.window.location.search,'?invoice='+invoiceId);assert.equal(back.calls.includes('card_session'),false);
 const unfinished=await open(t,{address:'?invoice='+invoiceId+'&payment_intent='+payment+'&redirect_status=succeeded',confirm:()=>({state:'redirected',pending:true,provider_status:'requires_payment_method'})});
 await until(()=>!unfinished.form.hidden&&!unfinished.button.disabled);
 assert.match(unfinished.one('[data-pay-error]').textContent,/not completed and your card was not charged/,'the address bar cannot claim success');
});
test('orders that are not payable never show the card form or contact Stripe',async t=>{
 for(const [options,heading] of [[{signedIn:false},'Sign in to pay'],[{address:''},'Payment'],[{invoice:{status:'paid'}},'Payment received'],[{invoice:{status:'refunded'}},'Order refunded'],[{invoice:{status:'void'}},'Order canceled'],
  [{invoice:{cancellation_status:'pending'}},'Cancellation requested'],[{attempts:[{operation:'sale',state:'review'}]},'Payment being checked'],[{attempts:[{operation:'sale',state:'unknown'}]},'Payment not confirmed'],
  [{ready:false},'Payment closed'],[{invoice:{expires_at:'2020-01-01T00:00:00Z'}},'Payment closed']]){
  const f=await open(t,options);
  await until(()=>f.status()!=='Opening your order…');
  assert.equal(f.heading(),heading);assert.equal(f.form.hidden,true);assert.equal(f.seen.key,undefined);
  assert.equal(f.calls.some(call=>call!=='read'),false,heading);assert.ok(f.one('[data-pay-next]').children.length);
 }
});

async function webhook(event,{payment:held,attempts=[],rpc}={}){
 const database=require('../lib/inventory-db'),saved={env:{...process.env},fetch:globalThis.fetch,db:database.inventoryDb,error:console.error},writes=[];
 const stripe=fakeStripe({payment:held}),logs=[];
 const table={select:()=>table,eq:()=>table,order:()=>table,limit:async()=>({data:attempts})};
 Object.assign(process.env,stripeEnv,{RESEND_API_KEY:''});globalThis.fetch=stripe;console.error=(...line)=>logs.push(line.join(' '));
 database.inventoryDb=()=>({from:()=>table,rpc:async(name,args)=>{writes.push({name,args});return rpc?rpc(name,args):{data:{state:'paid',invoice_status:'paid'}};}});
 const res={headers:{},setHeader(key,value){this.headers[key]=value;},status(code){this.code=code;return this;},json(body){this.body=body;return this;},send(body){this.body=body;return this;},end(){return this;}};
 try{await require('../api/stripe-webhook')(Object.assign(Readable.from([event.raw]),{method:'POST',headers:event.req.headers}),res);}
 finally{globalThis.fetch=saved.fetch;database.inventoryDb=saved.db;console.error=saved.error;for(const key of Object.keys(process.env))if(!(key in saved.env))delete process.env[key];Object.assign(process.env,saved.env);}
 return {res,writes,stripe,logs};
}
const account_tag=require('../lib/pure-gateway').configuration(stripeEnv).account_tag;
const attempt={id:'91000000-0000-4000-8000-000000000001',invoice_id:invoiceId,provider:'pure_gateway',operation:'sale',mode:'live',account_tag,amount_cents:9550,currency:'USD',state:'redirected',provider_session_id:payment,redirect_url:payUrl(payment)};
const paid={paymentIntentId:payment,status:'succeeded',amount:9550,currency:'usd',livemode:true,chargeId:'ch_3FixtureCharge01',paidAt:'2026-12-24T01:00:00.000Z',amountRefunded:0,metadata:{orderId:invoiceId,attemptId:attempt.id}};
test('the webhook address records a signed card payment once Stripe confirms it, and refuses a forged one',async()=>{
 const good=await webhook(signedEvent('payment_intent.succeeded'),{payment:paid,attempts:[attempt]});
 assert.equal(good.res.code,200,JSON.stringify(good.res.body)+good.logs);assert.equal(good.res.body.live_payment_applied,true);
 assert.equal(good.writes[0].name,'commerce_finish_gateway_attempt');assert.equal(good.writes[0].args.p_transaction,'ch_3FixtureCharge01');
 assert.equal(good.res.headers['Cache-Control'],'no-store');
 const forged=await webhook(signedEvent('payment_intent.succeeded',{secret:'whsec_'+'c'.repeat(32)}),{payment:paid,attempts:[attempt]});
 assert.equal(forged.res.code,400);assert.equal(forged.writes.length,0);assert.equal(forged.stripe.requests.length,0);
 const early=await webhook(signedEvent('payment_intent.succeeded'),{payment:{...paid,status:'processing',chargeId:null,paidAt:null},attempts:[attempt]});
 assert.equal(early.res.code,503,'Stripe sends the event again');assert.equal(early.writes.length,0);
 assert.doesNotMatch(early.logs.join()+JSON.stringify(early.res.body),/rk_live|whsec/);
});
test('test keys never work in production and the account check compares the exact Stripe account',async()=>{
 const stripe=require('../lib/stripe-payments'),gateway=require('../lib/pure-gateway');
 assert.equal(gateway.configuration({...stripeEnv,...testKeys,VERCEL_ENV:'production'}).ready,false);
 assert.deepEqual(await stripe.account(stripeEnv,fakeStripe()),{id:stripeEnv.STRIPE_ACCOUNT_ID,charges_enabled:true});
 assert.equal(fakeStripe().requests.length,0);
 const asked=fakeStripe();await stripe.account(stripeEnv,asked);
 assert.equal(asked.requests[0].version,'2026-10-28.endive');
 await assert.rejects(stripe.account(stripeEnv,fakeStripe({fail:()=>({status:401,type:'authentication_error'})})),/did not accept the secret key/);
});
