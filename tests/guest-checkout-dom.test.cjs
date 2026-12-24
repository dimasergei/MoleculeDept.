'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {test}=require('node:test');
const {JSDOM}=require('jsdom');
const config=require('../config/checkout.json');
const delivery_options=require('../config/delivery-options.json');
const shipping_zones=require('../config/shipping-zones.json');
const card={id:'card-1',native_provider:'pure_gateway',currency:'CAD',gateway_origin:'https://payments.example.test',countries:['US','CA']};
const preview={currency:'CAD',total_cents:10080,total_cad_cents:10080,estimated_cad:false,fx_quote:'signed-cad-rate',pricing:{subtotal_cents:8820,fx_ppm:1400000,delivery:{shipping_cents:1260},shipping_policy:{version:'flat-shipping-2026-12-v2',currency:'CAD',threshold_cents:15000,merchandise_cents:8820,fx:{fx_ppm:1400000}}}};
const usdPreview={currency:'USD',total_cents:7200,total_cad_cents:10080,estimated_cad:true,shipping_fx_quote:'signed-shipping-rate',pricing:{subtotal_cents:6300,delivery:{shipping_cents:900},shipping_policy:{...preview.pricing.shipping_policy,currency:'USD',threshold_cents:10000,merchandise_cents:6300}}};
const read=file=>fs.readFileSync(file,'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});

function fixture(t,pathname,html='<main></main>'){
 const dom=new JSDOM(html,{url:'https://getpurelabs.com'+pathname,runScripts:'outside-only'}),w=dom.window;
 t.after(()=>w.close());
 w.eval(read('direct-checkout-client.js'));
 return w;
}

test('guest checkout takes an email, reprices and saves before an exact-origin card handoff',async t=>{
 const w=fixture(t,'/checkout?wallet=apple'),root=w.document.querySelector('main'),requests=[];
 const item={id:'fixture',size:'5mg',key:'fixture:5mg',name:'Catalog item',price:63,qty:1};
 w.AltaStore={cart:[item],catalog:[],product:()=>item,image:()=>'/fixture.svg'};
 w.sessionStorage.setItem('pure-checkout-membership-item-v1','{"plan":"vip","period":"monthly"}');
 w.PureMembershipCheckout={offer(){assert.fail('Guest checkout displayed a membership offer');}};
 w.fetch=async(url,init)=>{
  const body=init.body?JSON.parse(init.body):null;
  requests.push({url,init,body});
  assert.equal(init.credentials,'same-origin');
  assert.equal(init.headers.Authorization,undefined);
  if(url.endsWith('checkout=public'))return response({config:{...config,currency:'CAD'},delivery_options,shipping_zones,methods:[card,{id:'crypto-1',native_provider:'polygon_usdc',currency:'USD',countries:['CA']}],guest_methods:[card.id],balances:{points:100},membership:{}});
  if(url.endsWith('checkout=cart'))return body.coupon?response({error:'Sign in to use this code.'},403):response(preview);
  if(body.action==='quote')return response({...preview,quote:'verified'});
  if(body.action==='place')return response({id:body.id,status:'accepted'});
  assert.equal(body.action,'pay');
  return response({state:'redirected',redirect_url:'https://wrong.example.test/pay?pi=pi_fixture1234'});
 };
 w.localStorage.setItem('ap-shipping-country','CA');
 w.localStorage.setItem('ap-checkout-coupon','CARDTEST');
 w.eval(read('checkout-reference.js'));
 await w.DirectCheckout.checkout(root,null,null);await settle();
 assert.equal(root.querySelector('h1').textContent,'Guest checkout');
 assert.equal(root.querySelector('.nlx-heading a').pathname,'/account/login');
 assert.equal(root.querySelector('[name=country]').value,'CA');
 assert.equal(root.querySelector('[data-nlx-cad-estimate]'),null);
 assert.match(root.querySelector('[data-nlx-totals]').textContent,/Subtotal\$88\.20.*Total \(CAD\)\$100\.80/);
 assert.doesNotMatch(root.querySelector('[data-nlx-totals]').textContent,/USD|CA\$|Estimated/);
 assert.equal(root.querySelector('[data-nlx-quote-note]').textContent,'');
 assert.equal(root.querySelector('[data-nlx-points]').hidden,true);
 assert.equal(w.localStorage.getItem('ap-checkout-coupon'),null);
 assert.match(root.querySelector('[data-nlx-coupon-status]').textContent,/Sign in to use this code/);
 const form=root.querySelector('form');
 for(const [field,value] of Object.entries({first_name:'Fixture',last_name:'Guest',phone:'4165550100',line1:'100 Main St',city:'Waterloo',region:'ON',postal_code:'N2L 3G1'}))form.elements[field].value=value;
 assert.equal(form.elements.email.required,true);
 assert.equal(form.elements.email.readOnly,false);
 root.querySelector('[data-nlx-next]').click();assert.ok(root.querySelector('.nlx-step-shipping'));
 form.elements.email.value='guest@example.test';
 root.querySelector('[data-nlx-next]').click();assert.match(root.querySelector('.nlx-address-confirm').textContent,/guest@example.test/);
 root.querySelector('[data-nlx-back-edit]').click();
 assert.equal(form.elements.email.value,'guest@example.test');assert.equal(form.elements.first_name.value,'Fixture');
 root.querySelector('[data-nlx-next]').click();root.querySelector('[data-nlx-next]').click();
 assert.deepEqual([...root.querySelectorAll('[name=payment_choice]')].map(option=>option.value),['card']);
 const submit=root.querySelector('[data-nlx-place]');assert.equal(submit.disabled,true);
 for(const name of ['ruo','responsibility']){form.elements[name].checked=true;form.elements[name].dispatchEvent(new w.Event('change'));}
 submit.click();await settle();
 const [cart,quote,placed,pay]=requests.slice(-4);
 assert.equal(cart.body.guest,true);assert.equal(cart.body.method_id,card.id);assert.equal(cart.body.country,'CA');
 assert.equal(quote.body.guest,true);assert.equal(placed.body.guest,true);assert.equal(placed.body.email,'guest@example.test');
 assert.equal(quote.body.fx_quote,'signed-cad-rate');assert.equal(placed.body.fx_quote,'signed-cad-rate');
 assert.equal(quote.body.shipping_fx_quote,undefined);assert.equal(placed.body.shipping_fx_quote,undefined);
 assert.equal(quote.body.id,placed.body.id);assert.equal(placed.body.quote,'verified');assert.equal(placed.body.membership_addon,undefined);
 assert.equal(pay.body.invoice_id,placed.body.id);assert.equal(pay.body.confirm_amount_cents,preview.total_cents);
 assert.equal(pay.body.confirm_currency,'CAD');
 assert.match(root.querySelector('[data-nlx-status]').textContent,/unexpected payment destination/);
 assert.equal(root.querySelector('.nlx-view-order').getAttribute('href'),'/pay.html?invoice='+placed.body.id+'&guest=1');
 assert.equal(submit.disabled,true);
});

test('guest payments retain configured USD USDC in Canada alongside CAD Interac',async t=>{
 for(const country of ['US','CA']){
  const w=fixture(t,'/checkout'),root=w.document.querySelector('main');
  w.AltaLocale={country,countryReady:Promise.resolve()};
  const currency=country==='US'?'USD':'CAD';
  const item={id:'fixture',size:'Single',key:'fixture:Single',name:'Catalog item',price:63,qty:1};
  const crypto={id:'crypto-1',native_provider:'polygon_usdc',currency:'USD',countries:['US','CA']};
  const interac={id:'interac-1',kind:'interac',provider_key:'interac',currency:'CAD',countries:['CA']};
  w.AltaStore={cart:[item],catalog:[],product:()=>item,image:()=>'/fixture.svg'};
  w.localStorage.setItem('ap-shipping-country',country);
  w.fetch=async(url,init)=>{
   assert.equal(init.headers.Authorization,undefined);
   if(url.endsWith('checkout=public'))return response({config:{...config,currency},delivery_options,shipping_zones,methods:[{...card,currency},crypto,interac],guest_methods:[card.id,crypto.id,interac.id]});
   assert.ok(url.endsWith('checkout=cart'));
   const body=JSON.parse(init.body);
   assert.equal(body.guest,true);
   return response(body.method_id===interac.id?{...preview,total_cents:9700,total_cad_cents:9700,fx_quote:'fixture-rate',pricing:{...preview.pricing,fx_ppm:1347222}}:body.method_id===crypto.id||currency==='USD'?usdPreview:preview);
  };
  w.eval(read('checkout-reference.js'));
  await w.DirectCheckout.checkout(root,null,null);await settle();
  const form=root.querySelector('form');
  for(const [field,value] of Object.entries({first_name:'Fixture',last_name:'Guest',email:'guest@example.test',phone:'4165550100',line1:'100 Main St',city:'Test City',region:'ON',postal_code:'N2L 3G1'}))form.elements[field].value=value;
  root.querySelector('[data-nlx-next]').click();root.querySelector('[data-nlx-next]').click();
  assert.deepEqual([...root.querySelectorAll('[name=payment_choice]')].map(option=>option.value),country==='CA'?['card','crypto','interac']:['card','crypto']);
  if(country==='CA'){
   form.querySelector('[value=crypto]').click();await settle();
   assert.match(root.querySelector('[data-nlx-totals]').textContent,/Total \(USD\)\$72\.00/);
   assert.match(root.querySelector('[data-nlx-quote-note]').textContent,/72\.00 USDC on Polygon/);
   form.querySelector('[value=interac]').click();await settle();
   assert.match(root.querySelector('[data-nlx-place]').textContent,/\$97\.00/);
  }
 }
});

test('guest card return confirms and displays the scoped order without starting an account session',async t=>{
 const id='80000000-0000-4000-8000-000000000002',w=fixture(t,'/pay.html?invoice='+id+'&payment_intent=pi_untrusted',read('pay.html'));
 const requests=[];
 w.fetch=async(url,init)=>{
  requests.push({url,init});
  assert.equal(url,'/api/checkout?native=customer&invoice='+id);
  assert.equal(init.headers.Authorization,undefined);
  assert.equal(init.credentials,'same-origin');
  if(init.method==='POST'){assert.deepEqual(JSON.parse(init.body),{action:'confirm_card',invoice_id:id});return response({});}
  return response({invoice:{guest:true,id,order_number:'P00001042',status:requests.length===1?'accepted':'paid',amount_cents:7200,currency:'USD'},gateway:{provider:'pure_gateway',origin:card.gateway_origin},attempts:[{state:'redirected',operation:'sale'}]});
 };
 w.eval(read('native-pay.js'));await settle();
 assert.deepEqual(requests.map(row=>row.init.method),['GET','POST','GET']);
 assert.equal(w.document.getElementById('native-title').textContent,'Payment confirmed');
 assert.match(w.document.getElementById('native-reference').textContent,/P00001042 · Paid/);
 assert.equal(w.document.getElementById('native-back').getAttribute('href'),'/shop');
 w.document.getElementById('native-refresh').click();await settle();
 assert.equal(requests.at(-1).init.method,'GET');
});

test('guest status without its checkout cookie does not open a payment or redirect to sign-in',async t=>{
 const id='80000000-0000-4000-8000-000000000003',w=fixture(t,'/pay.html?invoice='+id+'&guest=1',read('pay.html'));
 const methods=[];
 w.fetch=async(url,init)=>{assert.equal(url,'/api/checkout?native=customer&invoice='+id);methods.push(init.method);return response({error:'Order not found.'},404);};
 w.eval(read('native-pay.js'));await settle();
 assert.deepEqual(methods,['GET']);
 assert.match(w.document.getElementById('native-status').textContent,/browser used at checkout/);
 assert.equal(w.document.getElementById('native-refresh').hidden,true);
 assert.equal(w.document.getElementById('native-form').hidden,true);
});

test('guest pay page opens the exact saved Base or Ethereum route without requesting a transfer',async t=>{
 for(const [provider,label] of [['base_usdc','Base'],['ethereum_usdc','Ethereum']]){
  const id='80000000-0000-4000-8000-000000000004',w=fixture(t,'/pay.html?invoice='+id+'&guest=1',read('pay.html'));
  const requests=[];
  w.fetch=async(url,init)=>{
   requests.push(init.method);
   assert.equal(url,'/api/checkout?native=customer&invoice='+id);
   assert.equal(init.headers.Authorization,undefined);
   return response({invoice:{guest:true,id,status:'accepted',amount_cents:7200,currency:'USD',expires_at:'2099-01-01'},gateway:{provider,ready:true},crypto:{state:'not_started'}});
  };
  w.eval(read('polygon-usdc-pay.js'));w.eval(read('native-pay.js'));await settle();
  assert.equal(w.document.querySelector('.pure-usdc-payment h2').textContent,'Pay with native USDC on '+label);
  assert.match(w.document.getElementById('native-status').textContent,/ETH for gas/);
  assert.deepEqual(requests,['GET']);
 }
});

test('Canadian guests place a network-specific USD order without card collection or account credentials',async t=>{
 const w=fixture(t,'/checkout'),root=w.document.querySelector('main'),requests=[];
 w.AltaLocale={country:'CA',countryReady:Promise.resolve()};
 const item={id:'fixture',size:'Single',key:'fixture:Single',name:'Catalog item',price:63,qty:1};
 w.AltaStore={cart:[item],catalog:[],product:()=>item,image:()=>'/fixture.svg'};
 const networks=['polygon','base','ethereum'].map(id=>({id,native_provider:id+'_usdc',currency:'USD',countries:['CA']}));
 const cryptoPreview={...usdPreview,total_cents:6885,total_cad_cents:9639,method_id:'base',pricing:{...usdPreview.pricing,crypto_discount_cents:315}};
 w.fetch=async(url,init)=>{
  const body=init.body&&JSON.parse(init.body);
  requests.push({url,init,body});
  if(url.endsWith('checkout=public'))return response({config:{...config,currency:'CAD'},delivery_options,shipping_zones,methods:[card,...networks],guest_methods:[card.id,'polygon','base']});
  if(body.action==='place')return response({id:body.id,status:'accepted',currency:'USD',total_cents:6885});
  return response(body.method_id==='base'?{...cryptoPreview,...(body.action==='quote'?{quote:'signed-wallet-quote'}:{})}:preview);
 };
 w.eval(read('checkout-reference.js'));
 let handoff;
 w.DirectCheckout.openHostedPayment=async(...args)=>{handoff=args;return {url:'#review-wallet'};};
 await w.DirectCheckout.checkout(root,null,null);await settle();
 const form=root.querySelector('form');
 for(const [field,value] of Object.entries({first_name:'Fixture',last_name:'Guest',email:'guest@example.test',phone:'4165550100',line1:'100 Main St',city:'Test City',region:'ON',postal_code:'N2L 3G1'}))form.elements[field].value=value;
 root.querySelector('[data-nlx-next]').click();root.querySelector('[data-nlx-next]').click();
 form.querySelector('[value=crypto]').click();await settle();
 const select=form.querySelector('[data-nlx-crypto-network]');
 assert.deepEqual([...select.options].map(x=>x.value),['','polygon','base']);
 select.value='base';select.dispatchEvent(new w.Event('change'));await settle();
 assert.match(root.querySelector('[data-nlx-quote-note]').textContent,/68\.85 USDC on Base/);
 assert.match(root.querySelector('[data-nlx-totals]').textContent,/Crypto discount \(5%\).*3\.15.*Total \(USD\)\$68\.85/);
 for(const key of ['ruo','responsibility'])form.elements[key].click();
 form.querySelector('[data-nlx-place]').click();await settle();
 assert.deepEqual(requests.filter(r=>r.body?.action).map(r=>r.body.action),['quote','place']);
 for(const {body,init} of requests.slice(-2)){
  assert.equal(body.guest,true);assert.equal(body.method_id,'base');assert.equal(body.shipping_fx_quote,usdPreview.shipping_fx_quote);
  assert.equal(body.fx_quote,undefined);assert.equal(init.headers.Authorization,undefined);
 }
 assert.equal(requests.at(-1).body.quote,'signed-wallet-quote');
 assert.equal(handoff[2],6885);assert.equal(handoff[3],'USD');assert.equal(handoff[4].id,'base');assert.equal(handoff[6],true);
});

async function guestCardPage(t,{invoice={},attempts,post,refresh,search='',timers}={}){
 const id='80000000-0000-4000-8000-000000000005',w=fixture(t,'/pay.html?invoice='+id+'&guest=1'+search,read('pay.html'));
 const data={
  invoice:{id,order_number:'P00001043',kind:'goods',guest:true,status:'accepted',currency:'CAD',amount_cents:10080,expires_at:'2099-01-01',can_request_card_hold:true,...invoice},
  gateway:{provider:'pure_gateway',origin:card.gateway_origin,ready:true,countries:['CA']},
  customer:{name:'Test Guest',address:{country:'CA'}},
  attempts:attempts||[{operation:'sale',state:'unknown',redirect_url:null,error_code:'pure_gateway_session_uncertain'}]
 };
 const requests=[],find=id=>w.document.getElementById(id);
 if(timers){
  w.setInterval=callback=>{timers.add(callback);return callback;};
  w.clearInterval=callback=>timers.delete(callback);
 }
 w.fetch=async(url,init)=>{
  const body=init.body&&JSON.parse(init.body);
  requests.push({url,init,body});
  if(body)return post?post(id):response({id,status:'accepted',cancellation_status:'pending'});
  if(requests.length>1&&refresh)return refresh(data);
  return response(data);
 };
 w.eval(read('native-pay.js'));await settle();
 return {id,w,requests,status:find('native-status'),button:()=>find('native-request-cancellation'),refresh:find('native-refresh'),form:find('native-form'),pay:find('native-crypto'),reference:find('native-reference')};
}

test('an ambiguous saved card request stays locked through stale and failed reads, then offers the eligible hold',async t=>{
 for(const post of [
  ()=>{throw Error('connection lost');},
  ()=>response({error:'provider error'},503),
  ()=>response(null),
  ()=>response({state:'redirected',redirect_url:'https://wrong.example.test/pay?pi=pi_fixture1234'}),
  ()=>response({state:'unknown'})
 ]){
  const timers=new Set();
  let state='stale';
  const f=await guestCardPage(t,{
   invoice:{can_request_card_hold:false},attempts:[],timers,post,
   refresh:data=>state==='outage'?response({error:'status unavailable'},503):state==='stale'?response(data):response({
    ...data,invoice:{...data.invoice,can_request_card_hold:true},
    attempts:[{operation:'sale',state:'unknown',redirect_url:null,error_code:'pure_gateway_session_uncertain'}]
   })
  });
  assert.equal(f.form.hidden,false);
  assert.match(f.status.textContent,/PURE is the seller and Stripe processes your card/);
  f.pay.click();f.pay.click();await settle();
  assert.equal(f.requests[1].body.crypto_conversion_consent,false);
  assert.equal(f.form.hidden,true);assert.match(f.status.textContent,/Do not pay again/);
  assert.equal(f.button(),null);assert.equal(timers.size,1);
  f.pay.click();f.refresh.click();await settle();
  assert.equal(f.form.hidden,true);assert.match(f.status.textContent,/Do not pay again/);
  state='outage';f.refresh.click();await settle();
  assert.equal(f.form.hidden,true);assert.match(f.status.textContent,/Do not pay again/);
  state='eligible';await [...timers][0]();await settle();
  assert.equal(f.button().textContent,'Request cancellation');assert.equal(timers.size,0);
  assert.equal(f.form.hidden,true);f.pay.click();await settle();
  assert.equal(f.requests.filter(r=>r.init.method==='POST').length,1);
 }
});

test('a definitive card decline leaves an explicit retry available and starts no polling',async t=>{
 const timers=new Set();
 const f=await guestCardPage(t,{invoice:{can_request_card_hold:false},attempts:[],timers,post:()=>response({state:'declined'})});
 f.pay.click();await settle();
 assert.equal(f.form.hidden,false);assert.match(f.status.textContent,/card was declined/);
 assert.equal(timers.size,0);assert.equal(f.requests.filter(r=>r.init.method==='POST').length,1);
});

test('guest review and timestamp-only holds block both a stale payment link and return confirmation',async t=>{
 for(const hold of [{cancellation_status:'review'},{cancellation_requested_at:'2026-12-10T09:00:00Z'}]){
  const f=await guestCardPage(t,{
   invoice:hold,search:'&payment_intent=untrusted',
   attempts:[{state:'redirected',operation:'sale',redirect_url:card.gateway_origin+'/pay?pi=pi_fixture1234'}],
   refresh:data=>response({...data,invoice:{...data.invoice,...Object.fromEntries(Object.keys(hold).map(k=>[k,null]))}})
  });
  assert.equal(f.form.hidden,true);assert.equal(f.status.querySelector('a'),null);
  assert.match(f.status.textContent,/on hold.*Do not send payment/);
  if(hold.cancellation_status==='review')assert.match(f.status.textContent,/payment review/);
  f.refresh.click();await settle();f.pay.click();await settle();
  assert.equal(f.form.hidden,true);assert.equal(f.status.querySelector('a'),null);
  assert.deepEqual(f.requests.map(r=>r.init.method),['GET','GET']);
 }
});

test('signed-in saved card page blocks a reviewed order even when the gateway reports ready',async t=>{
 const id='80000000-0000-4000-8000-000000000006',w=fixture(t,'/pay.html?invoice='+id,read('pay.html'));
 const requests=[];
 w.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})}})};
 w.fetch=async(url,init)=>{
  requests.push(init.method||'GET');
  if(url==='/api/customer-config')return response({supabaseUrl:'fixture',anonKey:'fixture'});
  return response({
   invoice:{id,status:'accepted',kind:'goods',currency:'CAD',amount_cents:10080,cancellation_status:'review',expires_at:'2099-01-01'},
   gateway:{provider:'pure_gateway',origin:card.gateway_origin,ready:true,countries:['CA']},attempts:[],
   customer:{name:'Test Customer',address:{country:'CA'}}
  });
 };
 w.eval(read('native-pay.js'));await settle();
 assert.match(w.document.getElementById('native-status').textContent,/on hold for payment review.*Do not send payment/);
 assert.equal(w.document.getElementById('native-form').hidden,true);
 w.document.getElementById('native-crypto').click();await settle();
 assert.deepEqual(requests,['GET','GET']);
});

test('eligible guest can confirm an unpaid order hold once, refresh safely and see final cancellation',async t=>{
 let done,stage='stale';
 const f=await guestCardPage(t,{
  search:'&payment_intent=untrusted',
  post:id=>new Promise(resolve=>{done=()=>resolve(response({id,status:'accepted',cancellation_status:'pending'}));}),
  refresh:data=>response(stage==='stale'?data:{...data,invoice:{...data.invoice,status:'void',can_request_card_hold:false,cancellation_status:'pending'}})
 });
 const initial=f.w.location.href,button=f.button();
 assert.equal(button.textContent,'Request cancellation');
 assert.equal(f.form.hidden,true);assert.equal(f.status.querySelector('a'),null);
 let prompt;
 f.w.confirm=message=>{prompt=message;return false;};
 button.click();await settle();
 assert.match(prompt,/P00001043.*not sent any payment.*on hold.*not final/);
 assert.equal(f.requests.length,1);
 f.w.confirm=()=>true;
 button.click();button.click();f.refresh.click();f.pay.click();
 assert.equal(button.disabled,true);assert.equal(f.refresh.disabled,true);
 assert.equal(f.requests.length,2);
 assert.deepEqual(f.requests[1].body,{action:'guest_card_hold',invoice_id:f.id,no_payment_sent:true});
 done();await settle();
 assert.equal(f.button(),null);
 assert.match(f.status.textContent,/Cancellation requested.*on hold.*not final.*Do not send payment/);
 assert.match(f.reference.textContent,/Cancellation pending/);
 assert.equal(f.refresh.disabled,false);
 assert.equal(f.form.hidden,true);assert.equal(f.status.querySelector('a'),null);
 stage='final';f.refresh.click();f.refresh.click();await settle();
 assert.match(f.status.textContent,/Order status: Canceled/);
 assert.equal(f.button(),null);assert.equal(f.form.hidden,true);
 assert.equal(f.w.location.href,initial);
 assert.deepEqual(f.requests.map(x=>x.init.method),['GET','POST','GET','GET']);
 for(const {url,init} of f.requests){
  assert.equal(url,'/api/checkout?native=customer&invoice='+f.id);
  assert.equal(init.credentials,'same-origin');assert.equal(init.headers.Authorization,undefined);
 }
});

test('guest holds require exact eligibility, and pending holds never reopen a payment session',async t=>{
 for(const options of [
  {invoice:{can_request_card_hold:false}},
  {invoice:{can_request_card_hold:'true'}},
  {invoice:{kind:'membership'}},
  {invoice:{status:'paid'}},
  {invoice:{cancellation_status:'pending'},search:'&payment_intent=untrusted',attempts:[{state:'redirected',operation:'sale',redirect_url:card.gateway_origin+'/pay?pi=pi_fixture1234'}]},
  {invoice:{can_request_card_hold:false},attempts:[]}
 ]){
  const f=await guestCardPage(t,options);
  assert.equal(f.button(),null);assert.equal(f.status.querySelector('a'),null);
  if(options.attempts?.length===0){
   assert.equal(f.form.hidden,false);assert.match(f.status.textContent,/Pay securely by card/);
  }else assert.equal(f.form.hidden,true);
  if(options.invoice.cancellation_status)assert.match(f.status.textContent,/on hold/);
  assert.deepEqual(f.requests.map(r=>r.init.method),['GET']);
 }
});

test('guest hold request fails closed for a rejected or mismatched response',async t=>{
 for(const post of [()=>response({error:'Not authorized'},403),()=>response({id:'different',status:'accepted',cancellation_status:'pending'}),id=>response({id,status:'void'})]){
  const f=await guestCardPage(t,{post});
  f.w.confirm=()=>true;
  f.button().click();await settle();f.pay.click();
  assert.match(f.status.textContent,/could not verify.*Do not send payment/);
  assert.equal(f.form.hidden,true);assert.equal(f.button(),null);assert.equal(f.refresh.disabled,false);
  assert.deepEqual(f.requests.map(r=>r.init.method),['GET','POST']);
 }
});

test('a confirmed guest hold remains visible if the status check is unavailable',async t=>{
 const f=await guestCardPage(t,{refresh:()=>response({error:'Unavailable'},503)});
 f.w.confirm=()=>true;
 f.button().click();await settle();
 assert.match(f.status.textContent,/Cancellation requested.*on hold/);
 assert.equal(f.button(),null);assert.equal(f.form.hidden,true);assert.equal(f.refresh.disabled,false);
 f.refresh.click();await settle();
 assert.match(f.status.textContent,/Cancellation requested.*Do not send payment/);
 assert.deepEqual(f.requests.map(r=>r.init.method),['GET','POST','GET','GET']);
});

test('empty checkout gives guests and signed-in visitors a catalogue and order tracking link without starting a payment',async t=>{
 for(const user of [null,{id:'example'}]){
  const w=fixture(t,'/checkout'),root=w.document.querySelector('main');
  w.AltaStore={cart:[]};
  w.fetch=()=>assert.fail('Empty cart called the checkout API');
  w.eval(read('checkout-reference.js'));
  await w.DirectCheckout.checkout(root,null,user);
  assert.equal(root.querySelector('h1').textContent,'Your cart is empty.');
  assert.deepEqual(Array.from(root.querySelectorAll('a'),link=>link.pathname),['/shop','/track-order']);
  assert.equal(root.querySelectorAll('form,button').length,0);
 }
});
