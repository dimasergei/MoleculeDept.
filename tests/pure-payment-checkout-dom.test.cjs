'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{webcrypto}=require('node:crypto');
const {JSDOM,VirtualConsole}=require('jsdom');
const checkout=require('../lib/direct-checkout'),config=require('../config/checkout.json'),delivery=require('../config/delivery-options.json'),zones=require('../config/shipping-zones.json');
const tick=()=>new Promise(resolve=>setTimeout(resolve,45));
const card={id:'11111111-1111-4111-8111-111111111111',kind:'hosted_link',native_provider:'rampex',rampex_provider:'hosted',countries:['US','CA'],currency:'USD',version:2,sale_scope:'goods',label:'Card'};
const cryptoMethod={...card,id:'22222222-2222-4222-8222-222222222222',native_provider:'polygon_usdc',rampex_provider:null,label:'Crypto'};
const baseMethod={...cryptoMethod,id:'44444444-4444-4444-8444-444444444444',native_provider:'base_usdc',network_label:'Base'};
const ethereumMethod={...cryptoMethod,id:'55555555-5555-4555-8555-555555555555',native_provider:'ethereum_usdc',network_label:'Ethereum',countries:['US']};
const interacMethod={id:'33333333-3333-4333-8333-333333333333',kind:'interac',provider_key:'interac',payment_kind:'interac',currency:'CAD',countries:['CA'],version:3,sale_scope:'goods',label:'Interac e-Transfer'};
function fixture({cryptoReady=false,otherMethods=[],interacReady=false,payment={state:'unknown'},country='US',displayCountry='US',ingressCountry=displayCountry,displayCurrency=displayCountry==='US'?'USD':'CAD',mobile=false,wallet=null,query='',balances={points:0,credit_cents:0},placeResult=null,finalQuotePatch=null,fxPpm=1400000,cadPreviewDelay=0,nativeCard=false}={}){
 const dom=new JSDOM('<main id="root"></main>',{url:'https://getpurelabs.test/checkout'+(query|| (wallet?'?wallet='+wallet:'')),runScripts:'outside-only',virtualConsole:new VirtualConsole()}),w=dom.window;
 const currency=checkout.settlementCurrency({headers:{'x-vercel-ip-country':ingressCountry}});
 if(displayCountry!==null)w.AltaLocale={country:displayCountry,effectiveCurrency:displayCurrency,countryReady:Promise.resolve()};
 const media={matches:mobile,listeners:new Set(),addEventListener(_event,callback){this.listeners.add(callback);},removeEventListener(_event,callback){this.listeners.delete(callback);}};w.matchMedia=()=>media;
 Object.defineProperty(w,'crypto',{value:webcrypto});w.TextEncoder=TextEncoder;w.HTMLElement.prototype.scrollIntoView=()=>{};
 const activeCard=nativeCard?{...card,native_provider:'pure_gateway',rampex_provider:null,currency,gateway_origin:'https://payments.example.test'}:card;
 const cart=[{id:'compound',key:'compound:10mg',name:'Compound',size:'10mg',qty:2,price:100}],methods=[activeCard,...(cryptoReady?[cryptoMethod]:[]),...otherMethods,...(interacReady?[interacMethod]:[])];
 w.localStorage.setItem('pp-cart',JSON.stringify(cart));
 w.localStorage.setItem('ap-bulk-draft-v2',JSON.stringify(cart.map(item=>({...item,qty:10}))));
 w.AltaStore={cart,catalog:[],product:()=>({}),image:()=>'/fixture.webp',normalizeLines:items=>items,read:(key,fallback)=>JSON.parse(w.localStorage.getItem(key)||JSON.stringify(fallback))};
 const data={config:{...config,currency},delivery_options:delivery,shipping_zones:zones,methods,balances,events:[]};
 const fx={fx_ppm:fxPpm,source:'Bank of Canada',series:'FXUSDCAD',rate_date:'2026-11-18',quoted_at:'2026-11-18T12:00:00Z',expires_at:'2026-11-18T12:30:00Z',token:'fixture-fx-'+fxPpm};
 const requests=[];
 const quote=(body,rate=fx)=>{
  const method=methods.find(m=>m.id===body.method_id)||{kind:'hosted_link',sale_scope:'goods'};
  const affiliate = body.coupon === 'AP-ABCDEFGH2345' ? {code: body.coupon, first_order: true, customer_id: 'fixture-partner'} : null;
  const record={kind:'goods',request:{bulk_order:body.bulk_order===true,items:body.items.map(item=>({...item,name:'Compound',unit_price_usd_cents:10000})),address:{country:body.country||body.address?.country||country},checkout:{coupon:affiliate?'':body.coupon||'',affiliate_code:affiliate?.code,points:body.points||0,credit_cents:body.credit_cents||0,delivery:body.delivery}}};
  const priced=checkout.price(record,method,null,balances,affiliate,delivery,method.currency==='CAD'?rate:null,null,false,null,rate);
  return {...priced,quote:'fixture-verified-quote'};
 };
 w.fetch=async(url,options={})=>{
  const body=options.body?JSON.parse(options.body):null;if(body)requests.push({url:String(url),body});
  if(String(url).includes('native=customer'))return{ok:true,json:async()=>payment};
  if(body?.action==='place'){const result=body.method_id===interacMethod.id?{id:body.id,status:'accepted',manual_transfer:true,currency:'CAD',total_cents:quote(body).total_cents}:{id:body.id,status:'accepted'};return{ok:true,json:async()=>placeResult?placeResult(body,w,result):result};}
  if(body)return{ok:true,json:async()=>{if(cadPreviewDelay&&body.method_id===interacMethod.id&&!body.action)await new Promise(resolve=>setTimeout(resolve,cadPreviewDelay));const current=quote(body),patch=body.action==='quote'?(typeof finalQuotePatch==='function'?finalQuotePatch(body,requests.filter(r=>r.body.action==='quote').length,current,quote):finalQuotePatch):null;return{...current,...patch};}};
  return{ok:true,json:async()=>data};
 };
 const auth={auth:{getSession:async()=>({data:{session:{access_token:'isolated-dom-checkout-token'}}})}};
 const user={email:'fixture@example.test',user_metadata:{full_name:'Fixture Researcher',alta_profile:{shipping:{name:'Fixture Researcher',line1:'123 Test Street',city:'Test City',region:'ON',postal_code:'N2L 1A1',country,phone:'3055550157'}}}};
 for(const file of ['display-pricing.js','readiness-ui.js','direct-checkout-client.js','checkout-reference.js'])w.eval(fs.readFileSync(file,'utf8'));
 const root=w.document.getElementById('root');
 return{dom,w,root,requests,auth,fx,quote,setMobile(value){media.matches=value;for(const callback of media.listeners)callback(media);},async open(){await w.DirectCheckout.checkout(root,auth,user);await tick();},async paymentStep(){root.querySelector('[data-nlx-next]').click();await tick();if(!media.matches){root.querySelector('[data-nlx-next]').click();await tick();}}};
}
function change(f,control,value){if(control.type==='checkbox'||control.type==='radio')control.checked=value;else control.value=value;control.dispatchEvent(new f.w.Event('change',{bubbles:true}));}
function consent(f){for(const name of ['ruo','responsibility'])change(f,f.root.querySelector('[name='+name+']'),true);}

test('regular checkout shows only the ready choice and one saved-order handoff; unknown result cannot duplicate payment',async()=>{
 const f=fixture();
 try{
  await f.open();await f.paymentStep();
  assert.deepEqual([...f.root.querySelectorAll('[name=payment_choice]')].map(control=>control.value),['card']);
  assert.doesNotMatch(f.root.textContent,/ByteNFT|bank transfer|No Fees!|Awaiting activation/);
  assert.equal(f.root.querySelectorAll('[data-nlx-wallet]').length,2);
  consent(f);const place=f.root.querySelector('[data-nlx-place]');assert.equal(place.disabled,false);
  place.click();place.click();await tick();await tick();
  assert.equal(f.requests.filter(r=>r.body.action==='quote').length,1);
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,1);
  const pay=f.requests.find(r=>r.body.action==='pay').body;
  assert.equal(pay.confirm_amount_cents,20500);assert.equal(pay.crypto_conversion_consent,true);
  assert.equal(place.disabled,true);assert.equal(f.root.querySelector('[data-nlx-extra=protection]').disabled,true);
  assert.ok([...f.root.querySelectorAll('[data-nlx-qty]')].every(control=>control.disabled));
  assert.ok(f.root.querySelector('a[href^="/account/purchases?id="]'));
  assert.notEqual(f.w.localStorage.getItem('pp-cart'),null,'Uncertain payment retains the cart');
  place.click();await tick();assert.equal(f.requests.filter(r=>r.body.action==='pay').length,1);
 }finally{f.dom.window.close();}
});
test('method and coupon changes requote correctly and preserve explicit shipping-protection opt-out',async()=>{
 const f=fixture({cryptoReady:true});
 try{
  await f.open();change(f,f.root.querySelector('[data-nlx-extra=protection]'),false);await tick();await tick();
  await f.paymentStep();change(f,f.root.querySelector('[name=payment_choice][value=crypto]'),true);await tick();
  assert.equal(f.root.querySelector('[data-nlx-extra=protection]').checked,false);
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount \(5%\).*\$10\.00.*Shipping\$0\.00.*\$190\.00/);
  assert.deepEqual(f.requests.at(-1).body.delivery.extras,[]);
  f.root.querySelector('[name=sidebar_coupon]').value='AP-ABCDEFGH2345';f.root.querySelector('[data-nlx-coupon]').click();await tick();
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Partner savings.*\$40\.00.*Crypto discount \(5%\).*\$8\.00.*\$152\.00/);
  assert.equal(f.requests.at(-1).body.coupon,'AP-ABCDEFGH2345');
  change(f,f.root.querySelector('[name=payment_choice][value=card]'),true);await tick();
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Partner savings.*\$40\.00.*\$160\.00/);
  assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount/);
  change(f,f.root.querySelector('[name=payment_choice][value=crypto]'),true);await tick();
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount \(5%\).*\$8\.00.*\$152\.00/);
  f.root.querySelector('[data-nlx-remove-coupon]').click();await tick();
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount \(5%\)/);
  change(f,f.root.querySelector('[name=payment_choice][value=card]'),true);await tick();
  assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount/);
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Subtotal\$200\.00.*Shipping\$0\.00.*\$200\.00/);
  assert.equal(f.root.querySelector('[data-nlx-extra=protection]').checked,false);
 }finally{f.dom.window.close();}
});
test('Canada Card checkout is available while an unsupported payment destination cannot place an order',async()=>{
 for(const country of ['CA','GB']){
  const f=fixture({country});
  try{
   await f.open();await f.paymentStep();consent(f);
   assert.equal(f.root.querySelector('[name=payment_choice][value=card]').disabled,country==='GB');
   assert.equal(f.root.querySelector('[data-nlx-place]').disabled,country==='GB');
   assert.ok([...f.root.querySelectorAll('[data-nlx-wallet]')].every(control=>control.disabled===(country==='GB')));
   if(country==='GB'){f.root.querySelector('[data-nlx-place]').click();await tick();assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);}
  }finally{f.dom.window.close();}
 }
});
test('Crypto checkout preserves its discounted order and opens the wallet screen without requesting a transfer',async()=>{
 const f=fixture({cryptoReady:true});
 try{
  await f.open();await f.paymentStep();change(f,f.root.querySelector('[name=payment_choice][value=crypto]'),true);await tick();consent(f);
  assert.equal(f.root.querySelector('[data-nlx-crypto-network]'),null);
  assert.match(f.root.querySelector('[value=crypto]').closest('.nlx-payment-choice').textContent,/Polygon.*POL for gas/);
  f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
  const placed=f.requests.find(r=>r.body.action==='place').body;
  assert.equal(placed.method_id,cryptoMethod.id);assert.equal(placed.delivery.extras[0],'protection');
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0,'Only the wallet page can request an explicit transfer');
  const route=await f.w.DirectCheckout.openHostedPayment(f.auth,placed.id,19500,'USD',cryptoMethod);
  assert.equal(route.url,'/pay.html?invoice='+placed.id);
 }finally{f.dom.window.close();}
});
test('mobile Crypto checkout requires an exact eligible network and uses it through order placement',async()=>{
 const f=fixture({mobile:true,cryptoReady:true,otherMethods:[baseMethod,ethereumMethod]});
 try{
  await f.open();await f.paymentStep();
  const network=f.root.querySelector('[data-nlx-crypto-network]'),place=f.root.querySelector('[data-nlx-place]');
  assert.equal(network.disabled,true);
  f.root.querySelector('[name=payment_choice][value=crypto]').click();await tick();consent(f);
  assert.deepEqual([...network.options].map(option=>option.textContent),['Select a network','Polygon','Base','Ethereum']);
  assert.equal(place.textContent,'SELECT A CRYPTO NETWORK');
  assert.equal(place.disabled,true);
  change(f,network,ethereumMethod.id);await tick();
  assert.equal(f.requests.at(-1).body.method_id,ethereumMethod.id);
  change(f,network,baseMethod.id);await tick();
  assert.equal(f.requests.at(-1).body.method_id,baseMethod.id);
  assert.equal(place.disabled,false);
  place.click();await tick();
  assert.deepEqual(f.requests.filter(r=>r.body.action).map(r=>[r.body.action,r.body.method_id]),[['quote',baseMethod.id],['place',baseMethod.id]]);
  const saved=f.requests.at(-1).body.id;
  assert.equal((await f.w.DirectCheckout.openHostedPayment(f.auth,saved,950,'USD',baseMethod)).url,'/pay.html?invoice='+saved);
 }finally{f.dom.window.close();}
});
test('balance checkout submits the selected USDC route only after a network is chosen',async()=>{
 const f=fixture({query:'?balance=1',country:'CA',otherMethods:[cryptoMethod,baseMethod,ethereumMethod]});
 try{
  await f.open();
  const form=f.root.querySelector('form'),network=form.querySelector('[data-dc-crypto-network]');
  form.querySelector('[data-step-next="0"]').click();form.querySelector('[data-step-next="1"]').click();
  assert.equal(network.parentElement.hidden,true);
  form.querySelector('[data-payment-kind=crypto]').click();await tick();
  assert.equal(network.parentElement.hidden,false);
  assert.deepEqual([...network.options].map(option=>option.textContent),['Select a network','Polygon','Base']);
  form.elements.research_use.checked=true;form.elements.consent.checked=true;
  await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.some(r=>r.body.action==='quote'),false);
  change(f,network,baseMethod.id);await new Promise(resolve=>setTimeout(resolve,250));
  await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.find(r=>r.body.action==='quote').body.method_id,baseMethod.id);
  await f.root.querySelector('.dc-summary button').onclick();
  assert.equal(f.requests.find(r=>r.body.action==='place').body.method_id,baseMethod.id);
  assert.equal(f.requests.some(r=>r.body.action==='pay'),false);
 }finally{f.dom.window.close();}
});
test('a provider return URL alone never confirms payment or permits an unrelated redirect',async()=>{
 for(const payment of [{state:'unknown',redirect_url:'https://checkout.rampex.io/pay/fixture'},{state:'redirected',redirect_url:'https://untrusted.example/pay'},{state:'redirected',redirect_url:'https://checkout.rampex.io/pay/fixture?provider=stripe'}]){
  const f=fixture({payment});
  try{await assert.rejects(f.w.DirectCheckout.openHostedPayment(f.auth,webcrypto.randomUUID(),10000,'USD',card));}
  finally{f.dom.window.close();}
 }
});

test('mobile Contact & delivery and Payment actions follow the order summary; desktop positions restore',async()=>{
 const f=fixture({mobile:true});
 const verifyOrder=()=>{
  const action=f.root.querySelector('[data-nlx-next],[data-nlx-place]'),summary=f.root.querySelector('.nlx-right');
  assert.ok(summary.compareDocumentPosition(action)&f.w.Node.DOCUMENT_POSITION_FOLLOWING,'Summary must precede the action in reading and keyboard order');
  assert.ok(f.root.querySelector('.nlx-trust').compareDocumentPosition(action)&f.w.Node.DOCUMENT_POSITION_FOLLOWING,'Trust information precedes the action');
  assert.equal(action.form,f.root.querySelector('#nlx-form'),'Moved action remains associated with the original form');
  assert.equal(f.root.querySelectorAll('[data-nlx-next],[data-nlx-place]').length,1,'Only one action is present');
  f.setMobile(false);
  assert.ok(f.root.querySelector('#nlx-form').contains(action),'Desktop action returns to its original form position');
  assert.ok(action.compareDocumentPosition(summary)&f.w.Node.DOCUMENT_POSITION_FOLLOWING,'Desktop summary stays in the second column after the form');
  f.setMobile(true);
  assert.ok(summary.compareDocumentPosition(action)&f.w.Node.DOCUMENT_POSITION_FOLLOWING);
 };
 try{
  await f.open();verifyOrder();
  assert.ok(f.root.querySelector('[data-nlx-inline-delivery] [name=delivery_speed]'));
  f.root.querySelector('[data-nlx-next]').click();await tick();verifyOrder();
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);
  consent(f);assert.equal(f.root.querySelector('[data-nlx-place]').disabled,false);
  f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,1,'The relocated payment button still saves one verified order');
 }finally{f.dom.window.close();}
});
test('wallet preference uses hosted Card, removes crypto discount and never bypasses review or consent',async()=>{
 const f=fixture({cryptoReady:true,wallet:'google',mobile:true});
 try{
  await f.open();await f.paymentStep();
  assert.equal(f.root.querySelector('[data-nlx-wallet=google]').getAttribute('aria-pressed'),'true');
  assert.match(f.root.querySelector('[data-nlx-place]').textContent,/CONTINUE TO GOOGLE PAY/);
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);
  change(f,f.root.querySelector('[name=payment_choice][value=crypto]'),true);await tick();
  f.root.querySelector('[name=sidebar_coupon]').value='AP-ABCDEFGH2345';f.root.querySelector('[data-nlx-coupon]').click();await tick();
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount/);
  f.root.querySelector('[data-nlx-wallet=apple]').click();await tick();
  assert.equal(f.root.querySelector('[name=payment_choice][value=card]').checked,true);
  assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount/);
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Partner savings.*\$40\.00.*\$165\.00/);
  assert.equal(f.requests.at(-1).body.method_id,card.id);
  assert.match(f.root.querySelector('[data-nlx-place]').textContent,/CONTINUE TO APPLE PAY/);
  assert.match(f.root.querySelector('[name=payment_choice][value=card]').closest('.nlx-payment-choice').textContent,/digital wallets depend on your country, device and provider eligibility/);
  assert.equal(f.requests.filter(r=>['quote','place','pay'].includes(r.body.action)).length,0,'Choosing a wallet neither saves an order nor requests payment');
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);
  consent(f);f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
  assert.equal(f.requests.find(r=>r.body.action==='place').body.method_id,card.id);
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,1);
  assert.equal('wallet' in f.requests.find(r=>r.body.action==='pay').body,false,'No undocumented wallet flag is sent to the provider');
 }finally{f.dom.window.close();}
});

test('Canadian Interac checkout shows actual CAD totals, preserves coupons, and places an unpaid order without a native payment',async()=>{
 const f=fixture({country:'CA',interacReady:true,cryptoReady:true,balances:{points:500,credit_cents:1000}});
 try{
  await f.open();await f.paymentStep();
  assert.deepEqual([...f.root.querySelectorAll('[name=payment_choice]')].map(input=>input.value),['card','crypto','interac']);
  change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);await tick();
  f.root.querySelector('[name=sidebar_coupon]').value='AP-ABCDEFGH2345';f.root.querySelector('[data-nlx-coupon]').click();await tick();
  assert.equal(f.root.querySelector('.nlx-summary-head h2').textContent,'Order Summary');
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Partner savings.*\$56\.00.*Total/);
  assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount|USD/);
  assert.equal(f.root.querySelector('.nlx-product-price').textContent,'$280.00');assert.equal(f.root.querySelector('.nlx-protection-price').textContent,'$7.00');
  assert.equal(f.root.querySelector('[data-nlx-confirm-shipping-price]').textContent,'$0.00');
  assert.match(f.root.querySelector('[data-nlx-points]').textContent,/Points and store credit are unavailable for this payment/);
  assert.equal(f.root.querySelector('[data-nlx-points] a'),null);
  assert.match(f.root.querySelector('[name=payment_choice][value=interac]').closest('.nlx-payment-choice').textContent,/final total is shown before you place the order/);
  assert.doesNotMatch(f.root.textContent,/invoice|request a|USD estimate/i);
  const place=f.root.querySelector('[data-nlx-place]');assert.equal(place.textContent,'PLACE ORDER · $231.00');assert.equal(place.disabled,true);
  consent(f);place.click();place.click();await tick();await tick();
  const placed=f.requests.find(r=>r.body.action==='place').body;
  assert.equal(placed.method_id,interacMethod.id);assert.equal(placed.points,0);assert.equal(placed.credit_cents,0);assert.equal(placed.coupon,'AP-ABCDEFGH2345');
  assert.equal(placed.fx_quote,f.fx.token);assert.equal(f.requests.find(r=>r.body.action==='quote').body.fx_quote,f.fx.token);
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);
  assert.equal(f.requests.filter(r=>r.url.includes('native=customer')||r.body.action==='pay').length,0);
  assert.match(f.root.textContent,/order is saved.*Interac payment details/);
  assert.equal(f.w.localStorage.getItem('pp-cart'),null);
  await assert.rejects(f.w.DirectCheckout.openHostedPayment(f.auth,placed.id,23100,'CAD',interacMethod),/Interac receiving details in My Orders/);
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
 }finally{f.dom.window.close();}
});

test('Interac waits for CAD pricing instead of relabeling USD and leaves the cart and protection choice unchanged',async()=>{
 const f=fixture({country:'CA',interacReady:true,cadPreviewDelay:140,fxPpm:1376543});
 try{
  await f.open();await f.paymentStep();const before=f.w.localStorage.getItem('pp-cart'),protection=f.w.sessionStorage.getItem('ap-checkout-protection');
  change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);
  assert.equal(f.root.querySelector('.nlx-product-price').textContent,'Calculating…');assert.equal(f.root.querySelector('.nlx-protection-price').textContent,'Calculating…');
  assert.equal(f.root.querySelector('[data-nlx-confirm-shipping-price]').textContent,'Calculating…');assert.match(f.root.querySelector('[data-nlx-place]').textContent,/Calculating/);
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/\$200/);
  await new Promise(resolve=>setTimeout(resolve,180));
  assert.equal(f.root.querySelector('.nlx-product-price').textContent,'$275.30','The product total uses per-unit CAD rounding from the server');
  assert.equal(f.w.localStorage.getItem('pp-cart'),before);assert.equal(f.w.AltaStore.cart[0].price,100);assert.equal(f.w.sessionStorage.getItem('ap-checkout-protection'),protection);
  change(f,f.root.querySelector('[name=payment_choice][value=card]'),true);await tick();
  assert.equal(f.root.querySelector('.nlx-product-price').textContent,'$200.00');assert.equal(f.root.querySelector('.nlx-protection-price').textContent,'$5.00');
  assert.equal(f.w.localStorage.getItem('pp-cart'),before);
 }finally{f.dom.window.close();}
});

test('a preferred Interac route applies flat free shipping while converting cross-sells, premium delivery, priority, and protection',async()=>{
 const f=fixture({country:'CA',interacReady:true,query:'?method='+interacMethod.id});
 try{
  f.w.AltaStore.catalog.push({id:'extra',name:'Extra compound',variants:[{size:'5mg',price:30}]});await f.open();
  assert.equal(f.root.querySelector('[data-nlx-cross-sell-price]').textContent,'$42.00');
  f.root.querySelector('[data-nlx-next]').click();await tick();
  const prices=[...f.root.querySelectorAll('.nlx-delivery-price')].map(target=>target.textContent);
  assert.deepEqual(prices,['FREE','FREE','$69.93','$90.93']);assert.equal(f.root.querySelector('[data-nlx-extra-price=priority]').textContent,'$13.99');
  assert.equal(f.root.querySelector('.nlx-protection-price').textContent,'$7.00');
  change(f,f.root.querySelector('[data-nlx-extra=priority]'),true);await new Promise(resolve=>setTimeout(resolve,230));
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Priority Processing\$13\.99/);
  assert.equal(f.requests.at(-1).body.fx_quote,f.fx.token);
 }finally{f.dom.window.close();}
});

test('a preferred Interac route cannot strand a non-Canadian checkout before payment selection',async()=>{
 const f=fixture({country:'US',interacReady:true,query:'?method='+interacMethod.id});
 try{await f.open();await f.paymentStep();assert.equal(f.root.querySelector('[name=payment_choice][value=card]').checked,true);assert.equal(f.root.querySelector('[name=payment_choice][value=interac]').disabled,true);}
 finally{f.dom.window.close();}
});

test('replayed paid or canceled Interac orders open the existing order without another transfer',async()=>{
 for(const status of ['paid','void']){
  const f=fixture({country:'CA',interacReady:true,placeResult:(_body,_w,result)=>({...result,status,replayed:true})});
  try{
   await f.open();await f.paymentStep();change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);await tick();consent(f);f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
   assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);assert.match(f.root.textContent,/order is saved/);
   assert.equal(f.w.localStorage.getItem('pp-cart')===null,status==='paid');
  }finally{f.dom.window.close();}
 }
});

test('Interac is destination-restricted and switching back restores Card or Crypto totals and actions',async()=>{
 for(const country of ['US','CA']){
  const f=fixture({country,interacReady:true,cryptoReady:true});
  try{
   await f.open();await f.paymentStep();
   const input=f.root.querySelector('[name=payment_choice][value=interac]');assert.equal(input.disabled,country!=='CA');
   if(country==='CA'){
    change(f,input,true);await tick();assert.equal(f.root.querySelector('[data-nlx-place]').textContent,'PLACE ORDER · $287.00');
    change(f,f.root.querySelector('[name=payment_choice][value=crypto]'),true);await tick();
    assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount \(5%\)/);
    assert.match(f.root.querySelector('[data-nlx-place]').textContent,/CONTINUE TO CRYPTO PAYMENT/);
    assert.equal(f.root.querySelector('.nlx-summary-head h2').textContent,'Order Summary · USD');
    change(f,f.root.querySelector('[name=payment_choice][value=card]'),true);await tick();
    assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/Crypto discount|Estimated total \(USD\)/);
    assert.match(f.root.querySelector('[data-nlx-place]').textContent,/CONTINUE TO CARD PAYMENT/);
   }
   assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);
  }finally{f.dom.window.close();}
 }
});

test('Interac does not clear the cart or request payment after an unverified quote or order response',async()=>{
 for(const options of [{finalQuotePatch:{currency:'USD'}},{finalQuotePatch:{total_cents:99999}},{placeResult:body=>({id:body.id,status:'requested',request_only:true})},{placeResult:()=>({id:'wrong-order',status:'accepted',currency:'CAD',manual_transfer:true})}]){
  const f=fixture({country:'CA',interacReady:true,...options});
  try{
   await f.open();await f.paymentStep();change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);await tick();consent(f);
   f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
   assert.notEqual(f.w.localStorage.getItem('pp-cart'),null);
   assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
   if(options.finalQuotePatch)assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);
   else assert.ok(f.root.querySelector('a[href^="/account/purchases?id="]'));
  }finally{f.dom.window.close();}
 }
});

test('successful Interac placement preserves a cart that changed while the order was saving',async()=>{
 const f=fixture({country:'CA',interacReady:true,placeResult:(body,w,result)=>{w.AltaStore.cart[0].qty=3;w.localStorage.setItem('pp-cart',JSON.stringify(w.AltaStore.cart));return result;}});
 try{
  await f.open();await f.paymentStep();change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);await tick();consent(f);
  f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
  assert.equal(JSON.parse(f.w.localStorage.getItem('pp-cart'))[0].qty,3);
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
 }finally{f.dom.window.close();}
});

test('balance and bulk checkout disable USD redemptions and show every amount in CAD before Interac placement',async()=>{
 for(const mode of ['balance','bulk']){
  const f=fixture({country:'CA',interacReady:true,query:'?'+mode+'=1',balances:{points:500,credit_cents:1000}});
  try{
   await f.open();const form=f.root.querySelector('form');form.querySelector('[data-step-next="0"]')?.click();form.querySelector('[data-step-next="1"]')?.click();
   form.elements.points.value='200';form.elements.credit.value='5';
   change(f,form.querySelector('[data-payment-kind=interac]'),true);
   assert.equal(form.elements.points.value,'0');assert.equal(form.elements.credit.value,'0');assert.equal(form.elements.points.disabled,true);assert.equal(form.elements.credit.disabled,true);
   assert.match(form.querySelector('[data-dc-balance-note]').textContent,/Points and store credit are unavailable/);
   await new Promise(resolve=>setTimeout(resolve,230));
   const expected=mode==='bulk'?'$707.00':'$287.00';
   assert.ok(f.root.querySelector('.dc-totals').textContent.includes('Total (CAD)'+expected));
   assert.equal(f.root.querySelector('[data-dc-line-price]').textContent,mode==='bulk'?'$1,400.00 $700.00':'$280.00');
   assert.equal(form.querySelector('[data-rd-shipping-price=standard]').textContent,'FREE');
   assert.equal(form.querySelector('[data-rd-extra-price=protection]').textContent,'$7.00');
   assert.match(f.root.querySelector('.dc-totals').textContent,/Points and store credit are unavailable for this payment/);
   form.elements.research_use.checked=true;form.elements.consent.checked=true;await form.onsubmit({preventDefault(){}});
   assert.match(f.root.querySelector('.dc-review-summary').textContent,/ORDER TOTAL/);
   assert.doesNotMatch(f.root.textContent,/invoice|USD estimate/i);
   assert.equal(form.elements.points.disabled,true);
   const request=f.requests.find(r=>r.body.action==='quote').body;assert.equal(request.points,0);assert.equal(request.credit_cents,0);assert.equal(request.bulk_order,mode==='bulk');
   assert.ok(f.requests.filter(r=>r.url.includes('checkout=cart')).every(r=>r.body.bulk_order===(mode==='bulk')));
   const place=f.root.querySelector('.dc-summary button');assert.equal(place.textContent,mode==='bulk'?'Place order':'Place order · '+expected);if(mode==='balance')await place.onclick();
   assert.equal(request.fx_quote,f.fx.token);assert.equal(f.requests.find(r=>r.body.action==='place').body.fx_quote,f.fx.token);
   assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);assert.equal(f.requests.find(r=>r.body.action==='place').body.bulk_order,mode==='bulk');assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
   assert.equal(f.w.localStorage.getItem(mode==='bulk'?'ap-bulk-draft-v2':'pp-cart'),null);
  }finally{f.dom.window.close();}
 }
});

test('bulk placement uses a refreshed rate token when the displayed CAD total is unchanged',async()=>{
 const f=fixture({country:'CA',interacReady:true,query:'?bulk=1&method='+interacMethod.id,finalQuotePatch:{fx_quote:'renewed-fx-token',quote:'renewed-quote-hash'}});
 try{
  await f.open();const form=f.root.querySelector('form');form.elements.research_use.checked=true;form.elements.consent.checked=true;
  await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.filter(r=>r.body.action==='quote').length,1);
  const placed=f.requests.find(r=>r.body.action==='place').body;assert.equal(placed.fx_quote,'renewed-fx-token');assert.equal(placed.quote,'renewed-quote-hash');
  assert.equal(f.w.localStorage.getItem('ap-bulk-draft-v2'),null);assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
 }finally{f.dom.window.close();}
});

test('bulk checkout expands only the selected method and places the selected USDC network',async()=>{
 const f=fixture({country:'CA',query:'?bulk=1',interacReady:true,otherMethods:[cryptoMethod,baseMethod]});
 try{
  await f.open();
  const form=f.root.querySelector('form'),method=kind=>form.querySelector('[data-payment-kind='+kind+']');
  const description=kind=>method(kind).closest('.dc-method').querySelector('[data-dc-method-description]');
  const network=form.querySelector('[data-dc-crypto-network]'),place=form.querySelector('button[type=submit]');
  assert.deepEqual(['card','crypto','interac'].map(kind=>description(kind).hidden),[false,true,true]);
  assert.equal(network.closest('label').hidden,true);
  change(f,method('crypto'),true);
  assert.deepEqual(['card','crypto','interac'].map(kind=>description(kind).hidden),[true,false,true]);
  assert.equal(network.closest('label').hidden,false);
  assert.equal(place.disabled,true);
  change(f,network,baseMethod.id);
  await new Promise(resolve=>setTimeout(resolve,230));
  form.elements.research_use.checked=true;form.elements.consent.checked=true;
  await form.onsubmit({preventDefault(){}});
  const placed=f.requests.find(r=>r.body.action==='place').body;
  assert.equal(placed.method_id,baseMethod.id);
  assert.equal(placed.quote,'fixture-verified-quote');
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
 }finally{f.dom.window.close();}
});

test('bulk placement with an expired changed rate shows the new CAD price and requires another explicit click',async()=>{
 const f=fixture({country:'CA',interacReady:true,query:'?bulk=1&method='+interacMethod.id,
  finalQuotePatch:(body,_n,q,quote)=>({...quote(body,{...q.pricing.fx,fx_ppm:1500000,token:'new-rate-token'}),quote:'new-rate-hash'}),
  placeResult:(_body,_w,result)=>({...result,total_cents:75750})});
 try{
  await f.open();const form=f.root.querySelector('form');form.elements.research_use.checked=true;form.elements.consent.checked=true;
  const place=f.root.querySelector('.dc-summary button[type=submit]');await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);assert.match(f.root.textContent,/price has updated/);
  assert.equal(place.textContent,'Place order · $757.50');assert.equal(place.disabled,false);assert.equal(f.root.querySelector('[data-dc-line-price]').textContent,'$1,500.00 $750.00');
  assert.equal(f.root.querySelector('a[href^="/account/purchases?id="]'),null);assert.notEqual(f.w.localStorage.getItem('ap-bulk-draft-v2'),null);
  await form.onsubmit({preventDefault(){}});assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);assert.equal(f.requests.find(r=>r.body.action==='place').body.fx_quote,'new-rate-token');assert.equal(f.requests.find(r=>r.body.action==='place').body.quote,'new-rate-hash');assert.equal(f.w.localStorage.getItem('ap-bulk-draft-v2'),null);
 }finally{f.dom.window.close();}
});

test('a failed final CAD quote keeps bulk checkout editable without a nonexistent saved-order link',async()=>{
 const f=fixture({country:'CA',interacReady:true,query:'?bulk=1&method='+interacMethod.id,finalQuotePatch:(_body,n)=>{if(n===1)throw Error('CAD exchange rate temporarily unavailable.');return{};}});
 try{
  await f.open();const form=f.root.querySelector('form');form.elements.research_use.checked=true;form.elements.consent.checked=true;
  const place=f.root.querySelector('.dc-summary button[type=submit]');await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);assert.equal(place.disabled,false);assert.match(f.root.textContent,/exchange rate temporarily unavailable/);
  assert.equal(f.root.querySelector('a[href^="/account/purchases?id="]'),null);assert.notEqual(f.w.localStorage.getItem('ap-bulk-draft-v2'),null);
  await form.onsubmit({preventDefault(){}});assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);
 }finally{f.dom.window.close();}
});


test('only accepted, payable card orders matching the reviewed quote pass the shared check',()=>{
 const f=fixture({nativeCard:true});
 try{
  const {verifyCardOrder}=f.w.DirectCheckout;
  const method={...card,native_provider:'pure_gateway'},q={currency:'CAD',total_cents:10500,method_id:method.id};
  const order={status:'accepted',...q},message=/Check your saved order before paying. No new card payment was requested/;
  assert.doesNotThrow(()=>verifyCardOrder({status:'accepted'},q,method));
  assert.doesNotThrow(()=>verifyCardOrder({...order,cancellation_status:null,cancellation_requested_at:null},q,method));
  for(const changes of [
   ...[undefined,'paid','processing','shipped','delivered','void','refunded','issued'].map(status=>({status})),
   {replayed:true},{cancellation_status:'pending'},{cancellation_status:'review'},{cancellation_requested_at:'2026-12-10'},
   {card_payment_unconfirmed:true},{manual_transfer:true},{request_only:true},{currency:'USD'},
   {total_cents:10501},{total_cents:null},{method_id:'another-method'}
  ])assert.throws(()=>verifyCardOrder({...order,...changes},q,method),message);
  assert.throws(()=>verifyCardOrder(order,{...q,method_id:'another-method'},method),message);
 }finally{f.dom.window.close();}
});

test('bulk and balance retain a held or completed saved order without trying a new card payment',async()=>{
 for(const query of ['?bulk=1','?balance=1']){
  const f=fixture({nativeCard:true,query,placeResult:(_body,_w,result)=>({...result,replayed:true,
   ...(query==='?bulk=1'?{cancellation_status:'pending'}:{status:'paid'})})});
  try{
   await f.open();
   const form=f.root.querySelector('form');
   if(query==='?balance=1'){
    form.querySelector('[data-step-next="0"]').click();form.querySelector('[data-step-next="1"]').click();
   }
   form.elements.research_use.checked=true;form.elements.consent.checked=true;
   await form.onsubmit({preventDefault(){}});
   if(query==='?balance=1')await f.root.querySelector('.dc-summary button').onclick();
   assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);
   assert.equal(f.requests.some(r=>r.body.action==='pay'),false);
   assert.match(f.root.querySelector('.dc-confirm-status').textContent,/No new card payment was requested/);
   assert.ok(f.root.querySelector('.dc-confirm-status a[href^="/account/purchases?id="]'));
   assert.ok(f.w.localStorage.getItem(query==='?bulk=1'?'ap-bulk-draft-v2':'pp-cart'));
  }finally{f.dom.window.close();}
 }
});

test('bulk and balance describe the selected card provider and disclose the PURE payment handoff before placement',async()=>{
 for(const nativeCard of [true,false])for(const query of ['?bulk=1','?balance=1']){
  const f=fixture({nativeCard,query});
  try{
   await f.open();
   const form=f.root.querySelector('form');
   const row=form.querySelector('[data-payment-kind=card]').closest('.dc-method').querySelector('[data-dc-method-description]');
   function checkCopy(node){
    if(nativeCard){
     assert.match(node.textContent,/Get Pure Skin/);
     assert.match(node.textContent,/PURE is the seller/);
     assert.doesNotMatch(node.textContent,/card-to-crypto|conversion rate/i);
    }else{
     assert.match(node.textContent,/conversion rate/);
     assert.doesNotMatch(node.textContent,/Get Pure Skin/);
    }
   }
   checkCopy(row);
   if(query==='?balance=1'){
    form.querySelector('[data-step-next="0"]').click();form.querySelector('[data-step-next="1"]').click();
    form.elements.research_use.checked=true;form.elements.consent.checked=true;
    await form.onsubmit({preventDefault(){}});
    checkCopy(f.root.querySelector('.dc-summary .dc-review-summary ~ .dc-note'));
   }
   assert.equal(f.requests.some(r=>r.body.action==='place'||r.body.action==='pay'),false);
  }finally{f.dom.window.close();}
 }
});

test('Canadian bulk card totals are charged in CAD and retain the verified rate through placement',async()=>{
 const f=fixture({nativeCard:true,country:'CA',displayCountry:'CA',query:'?bulk=1'});
 try{
  await f.open();const form=f.root.querySelector('form');
  const initial=f.quote(f.requests.at(-1).body),total='$'+(initial.total_cents/100).toFixed(2);
  assert.equal(f.root.querySelector('.dc-summary h2').textContent,'Bulk order summary');
  assert.ok(f.root.querySelector('.dc-totals').textContent.includes('Total (CAD)'+total));
  assert.doesNotMatch(f.root.textContent,/\bUSD\b|CA\$|Canadian total is an estimate/);
  form.elements.research_use.checked=true;form.elements.consent.checked=true;
  await form.onsubmit({preventDefault(){}});await tick();
  const placed=f.requests.find(r=>r.body.action==='place').body,pay=f.requests.find(r=>r.body.action==='pay').body;
  assert.equal(placed.fx_quote,f.fx.token);assert.equal(pay.confirm_currency,'CAD');assert.equal(pay.confirm_amount_cents,initial.total_cents);
  assert.equal(pay.crypto_conversion_consent,false);assert.equal(pay.redirect_notice_ack,true);
 }finally{f.dom.window.close();}
});

test('a changed Canadian bulk total requires renewed review before any order is placed',async()=>{
 const f=fixture({nativeCard:true,country:'CA',displayCountry:'CA',query:'?bulk=1',finalQuotePatch:(_body,_n,q)=>({
  total_cents:q.total_cents+100,fx_quote:'changed-cad-token',pricing:{...q.pricing,fx_ppm:1500000}
 })});
 try{
  await f.open();const form=f.root.querySelector('form');form.elements.research_use.checked=true;form.elements.consent.checked=true;
  await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);
  assert.match(f.root.querySelector('.dc-confirm-status').textContent,/has updated/);
  await form.onsubmit({preventDefault(){}});
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,1);
  assert.equal(f.requests.find(r=>r.body.action==='place').body.fx_quote,'changed-cad-token');
 }finally{f.dom.window.close();}
});

test('non-US card checkout uses actual CAD through the payment confirmation regardless of shipping country',async()=>{
 for(const displayCountry of [null,'CA','GB']){
  const f=fixture({nativeCard:true,displayCountry,country:'US'});
  try{
   await f.open();await f.paymentStep();
   const q=f.quote(f.requests.at(-1).body),amount='$'+(q.total_cents/100).toFixed(2);
   assert.equal(q.currency,'CAD');assert.equal(f.root.querySelector('.nlx-summary-head h2').textContent,'Order Summary');
   assert.equal(f.root.querySelector('.nlx-product-price').textContent,'$280.00');
   assert.ok(f.root.querySelector('[data-nlx-totals]').textContent.endsWith('Total (CAD)'+amount));
   assert.equal(f.root.querySelector('[data-nlx-cad-estimate]'),null);
   assert.doesNotMatch(f.root.textContent,/\bUSD\b|CA\$|Canadian total is an estimate/);
   assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'');
   assert.ok(f.root.querySelector('[data-nlx-place]').textContent.endsWith(amount));
   consent(f);f.root.querySelector('[data-nlx-place]').click();await tick();await tick();
   const pay=f.requests.find(r=>r.body.action==='pay').body;
   assert.equal(pay.confirm_amount_cents,q.total_cents);assert.equal(pay.confirm_currency,'CAD');
   assert.equal(f.requests.find(r=>r.body.action==='place').body.fx_quote,f.fx.token);
  }finally{f.dom.window.close();}
 }
});

test('Canadian card checkout also offers verified native USDC while preserving CAD account balance restrictions',async()=>{
 const f=fixture({nativeCard:true,displayCountry:'CA',country:'CA',interacReady:true,cryptoReady:true,balances:{points:500,credit_cents:2000}});
 try{
  await f.open();await f.paymentStep();
  assert.deepEqual([...f.root.querySelectorAll('[name=payment_choice]')].map(row=>row.value),['card','crypto','interac']);
  assert.match(f.root.querySelector('[data-nlx-points]').textContent,/unavailable for this payment/);
  assert.equal(f.root.querySelector('[data-nlx-points] a'),null);
  assert.doesNotMatch(f.root.textContent,/\bUSD\b|CA\$/);
 }finally{f.dom.window.close();}
});

test('a stale USD quote cannot be relabeled or sent to payment for a Canadian visit',async()=>{
 const f=fixture({nativeCard:true,displayCountry:'CA',country:'CA',finalQuotePatch:{currency:'USD'}});
 try{
  await f.open();await f.paymentStep();consent(f);f.root.querySelector('[data-nlx-place]').click();await tick();
  assert.equal(f.requests.filter(r=>r.body.action==='place').length,0);
  assert.equal(f.requests.filter(r=>r.body.action==='pay').length,0);
  const old={currency:'USD',total_cents:10000,total_cad_cents:14000,pricing:{shipping_policy:{fx:{fx_ppm:1400000}}}};
  assert.equal(f.w.DirectCheckout.displayMoney(old.total_cents,old,{total:true}),'Calculating…');
  assert.match(f.w.DirectCheckout.paymentDisclosure(old),/could not be verified/);
 }finally{f.dom.window.close();}
});
test('server config binds the quoted currency across conflicting display choices, address edits and payment changes',async()=>{
 for(const [ingressCountry,displayCountry,displayCurrency,expected] of [
  ['US','CA','CAD','USD'],['US',null,null,'USD'],['CA','US','USD','CAD'],[null,'US','USD','CAD']
 ]){
  const f=fixture({nativeCard:true,ingressCountry,displayCountry,displayCurrency,country:'US',interacReady:true});
  try{
   await f.open();
   assert.equal(f.w.DirectCheckout.visitorCurrency(),expected);
   const totals=()=>f.root.querySelector('[data-nlx-totals]').textContent;
   const amount=q=>'$'+(q.total_cents/100).toFixed(2);
   let preview=f.requests.at(-1).body;
   assert.equal(preview.country,'US');
   assert.ok(totals().endsWith('Total ('+expected+')'+amount(f.quote(preview))));
   change(f,f.root.querySelector('[name=country]'),'CA');
   await new Promise(resolve=>setTimeout(resolve,300));
   preview=f.requests.at(-1).body;
   assert.equal(preview.country,'CA');
   assert.ok(totals().endsWith('Total ('+expected+')'+amount(f.quote(preview))));
   await f.paymentStep();
   change(f,f.root.querySelector('[name=payment_choice][value=interac]'),true);
   await tick();
   preview=f.requests.at(-1).body;
   assert.equal(preview.method_id,interacMethod.id);
   assert.ok(totals().endsWith('Total (CAD)'+amount(f.quote(preview))));
   assert.equal(f.requests.some(r=>r.body.action==='place'||r.body.action==='pay'),false);
  }finally{f.dom.window.close();}
 }
});

test('detected US visitors retain USD display when the shipping country is Canada',async()=>{
 const f=fixture({displayCountry:'US',country:'CA'});
 try{
  await f.open();
  assert.equal(f.root.querySelector('.nlx-summary-head h2').textContent,'Order Summary · USD');
  assert.equal(f.root.querySelector('.nlx-product-price').textContent,'$200.00');
  assert.equal(f.root.querySelector('[data-nlx-cad-estimate]'),null);
  assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'');
 }finally{f.dom.window.close();}
});

test('Canadian mobile checkout quotes each active USDC network in USD and restores CAD for card and Interac',async()=>{
 const eth={...ethereumMethod,countries:['CA']};
 const f=fixture({country:'CA',displayCountry:'CA',nativeCard:true,interacReady:true,cryptoReady:true,mobile:true,
  otherMethods:[baseMethod,eth,{...eth,id:'cad-crypto',currency:'CAD'},{...baseMethod,id:'inactive',active:false}]});
 try{
  await f.open();await f.paymentStep();consent(f);
  const find=selector=>f.root.querySelector(selector),choose=kind=>find('[name=payment_choice][value='+kind+']').click();
  const amount=()=>find('[data-nlx-action-amount]').textContent;
  const cardAmount=amount();
  choose('crypto');await tick();
  const picker=find('[data-nlx-crypto-network]');
  assert.deepEqual([...picker.options].map(x=>x.textContent),['Select a network','Polygon','Base','Ethereum']);
  assert.equal(find('[data-nlx-place]').disabled,true);
  assert.match(find('[data-nlx-totals]').textContent,/Select a USDC network/);
  assert.doesNotMatch(find('[data-nlx-totals]').textContent,/\$/);
  for(const method of [cryptoMethod,baseMethod,eth]){
   change(f,picker,method.id);await tick();
   const preview=f.requests.at(-1).body,q=f.quote(preview);
   assert.equal(preview.method_id,method.id);
   assert.equal(preview.fx_quote,undefined);
   assert.equal(q.currency,'USD');
   assert.equal(find('[data-nlx-action-currency]').textContent,'on '+(method.network_label||'Polygon')+' · USD');
   assert.equal(amount(),(q.total_cents/100).toFixed(2)+' USDC');
   assert.equal(find('.nlx-product-price').textContent,'$200.00');
   assert.match(find('[data-nlx-totals]').textContent,/Crypto discount \(5%\).*\$10\.00.*Total \(USD\)/);
   assert.ok(find('[data-nlx-quote-note]').textContent.includes((q.total_cents/100).toFixed(2)+' USDC on '+(method.network_label||'Polygon')));
   assert.equal(find('[data-nlx-place]').disabled,false);
  }
  for(const kind of ['interac','card']){
   choose(kind);await tick();
   assert.equal(find('[data-nlx-action-currency]').textContent,'CAD');
   assert.equal(find('.nlx-product-price').textContent,'$280.00');
   assert.doesNotMatch(find('[data-nlx-totals]').textContent,/USD|Crypto/);
   assert.equal(find('[data-nlx-quote-note]').textContent,'');
   assert.equal(f.requests.at(-1).body.shipping_fx_quote,undefined);
  }
  assert.equal(amount(),cardAmount);
  choose('crypto');await tick();
  find('[data-nlx-place]').click();await tick();
  const final=f.requests.filter(x=>x.body.action).map(x=>x.body);
  assert.deepEqual(final.map(b=>b.action),['quote','place']);
  for(const b of final){
   assert.equal(b.method_id,eth.id);assert.equal(b.shipping_fx_quote,f.fx.token);
   assert.equal(b.fx_quote,undefined);
  }
 }finally{f.dom.window.close();}
});

test('a stale CAD quote or wrong USDC network cannot save a Canadian wallet order',async()=>{
 for(const finalQuotePatch of [{currency:'CAD'},{method_id:baseMethod.id}]){
  const f=fixture({country:'CA',displayCountry:'CA',nativeCard:true,cryptoReady:true,finalQuotePatch});
  try{
   await f.open();await f.paymentStep();consent(f);
   f.root.querySelector('[value=crypto]').click();await tick();
   assert.match(f.root.querySelector('[data-nlx-place]').textContent,/USDC/);
   f.root.querySelector('[data-nlx-place]').click();await tick();
   assert.equal(f.requests.some(r=>r.body.action==='place'),false);
   assert.equal(f.requests.some(r=>r.body.action==='pay'),false);
  }finally{f.dom.window.close();}
 }
});

test('Canadian balance and bulk checkouts use USD only after selection of USDC and restore CAD',async()=>{
 for(const mode of ['balance','bulk']){
  const f=fixture({country:'CA',displayCountry:'CA',nativeCard:true,interacReady:true,cryptoReady:true,query:'?'+mode+'=1'});
  try{
   await f.open();
   const form=f.root.querySelector('form'),summary=f.root.querySelector('.dc-summary');
   form.querySelector('[data-payment-kind=crypto]').click();await new Promise(resolve=>setTimeout(resolve,300));
   assert.match(summary.textContent,/Total \(USD\).*USDC on Polygon/);
   if(mode==='bulk')assert.doesNotMatch(summary.textContent,/Crypto discount/);
   else assert.match(summary.textContent,/Crypto discount/);
   form.querySelector('[data-payment-kind=interac]').click();await new Promise(resolve=>setTimeout(resolve,300));
   assert.doesNotMatch(summary.querySelector('.dc-totals').textContent,/USDC|Total \(USD\)|Calculating/);
   assert.equal(f.requests.at(-1).body.shipping_fx_quote,undefined);
  }finally{f.dom.window.close();}
 }
});
