'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM,VirtualConsole}=require('jsdom');
const {price}=require('../lib/direct-checkout');
const config=require('../config/checkout.json'),delivery=require('../config/delivery-options.json'),zones=require('../config/shipping-zones.json');
const conversion=require('../config/conversion.json');
const displayLocaleResponse=require('./display-locale-fixture.cjs');
const bank={id:'22222222-2222-4222-8222-222222222222',kind:'bank_transfer',sale_scope:'goods',currency:'USD',label:'Same-Day Bank Payment',active:true};
const card={id:'11111111-1111-4111-8111-111111111111',kind:'hosted_link',sale_scope:'goods',currency:'USD',label:'Card',native_provider:'rampex',rampex_provider:'hosted',countries:['US','CA']};
const user={email:'researcher@example.test',user_metadata:{full_name:'Fixture Researcher',alta_profile:{shipping:{name:'Fixture Researcher',line1:'123 Research Lane',city:'Miami',region:'FL',postal_code:'33101',country:'US',phone:'3055550157'}}}};
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
function fixture(surface,{legacyCoupon=false,balances={points:0,credit_cents:0},campaign,membershipOffer,displayCountry='US',initializeLocale=true,nativeCad=false}={}){
 const dom=new JSDOM('<main id="root"></main>',{url:'https://pure-labs.live/'+(surface==='cart'?'shop':'checkout'),runScripts:'outside-only',virtualConsole:new VirtualConsole()}),w=dom.window,requests=[],orderRequests=[],payments=[];
 let cart=[{id:'fixture',key:'fixture:5mg',name:'Fixture compound',size:'5mg',qty:2,price:80}];
 const products=[{id:'fixture',name:'Fixture compound',variants:[{size:'5mg',price:80}]},{id:'addon',name:'Research add-on',variants:[{size:'10mg',price:30}]}];
 const activeCard=nativeCad?{...card,currency:'CAD',native_provider:'pure_gateway',gateway_origin:'https://payments.example.test'}:card;
 const fx={fx_ppm:1423800,source:'Bank of Canada',series:'FXUSDCAD',rate_date:'2026-12-09',quoted_at:'2026-12-09T20:00:00Z',expires_at:'2026-12-10T20:00:00Z',token:'fixture-cad-quote'};
 const data={config:{...config,currency:activeCard.currency},delivery_options:delivery,shipping_zones:zones,methods:[activeCard,bank],nmi:null,balances,events:[],terms:{conversion}};
 // Existing USD server-total cases explicitly represent detected US visitors.
 // Location cases independently control detection and clear the saved destination.
 w.localStorage.setItem('ap-shipping-country','US');
 w.AltaStore={get cart(){return cart;},catalog:products,product:id=>products.find(p=>p.id===id),image:()=>'/fixture.svg',adjustQuantity(key,delta){cart=cart.map(item=>item.key===key?{...item,qty:item.qty+delta}:item).filter(item=>item.qty>0);}};
 function quote(body){
  const affiliate = body.coupon === 'AP-ABCDEFGH2345' ? {code: body.coupon, first_order: true, customer_id: user.email} : null;
  const q=price({kind:'goods',request:{items:body.items.map(item=>({...item,name:'Fixture compound',unit_price_usd_cents:8000})),...(body.membership_addon?{membership_addon:body.membership_addon}:{}),address:{country:body.country||body.address?.country||'US'},checkout:{coupon:affiliate?'':body.coupon||'',affiliate_code:affiliate?.code,points:body.points||0,credit_cents:body.credit_cents||0,delivery:body.delivery}}},nativeCad?activeCard:bank,null,balances,affiliate,delivery,nativeCad?fx:null,campaign,false,null,fx);
  return {...q,membership_offer:body.membership_addon?null:membershipOffer};
 }
 w.fetch=async(url,options={})=>{
  if(String(url).includes('display_locale=country'))return {ok:true,json:async()=>({version:'display-locale-v1',base:'USD',country:displayCountry,suggested_currency:require('../display-pricing').currencyForCountry(displayCountry),supported_currencies:['USD','CAD','EUR','GBP','AUD']})};
  const localeResponse=displayLocaleResponse(url);if(localeResponse)return localeResponse;
  if(String(url).includes('checkout=public'))return {ok:true,json:async()=>data};
  const body=JSON.parse(options.body);requests.push(body);
  try{const result=quote(body);return {ok:true,status:200,json:async()=>result};}
  catch(error){return {ok:false,status:error.status||500,json:async()=>({error:error.message})};}
 };
 const auth={auth:{getSession:async()=>({data:{session:{access_token:'isolated-fixture-token'}}})}};
 w.eval(fs.readFileSync('display-pricing.js','utf8'));
 if(initializeLocale){if(displayCountry)w.document.documentElement.dataset.pureDisplayCountry=displayCountry;w.eval(fs.readFileSync('locale.js','utf8'));}
 w.eval(fs.readFileSync('direct-checkout-client.js','utf8'));
 w.eval(fs.readFileSync('membership-checkout.js','utf8'));
 w.DirectCheckout={...w.DirectCheckout,checkout:async()=>{},openHostedPayment:async(...args)=>{payments.push(args);return {paid:true};},api:async(_auth,body)=>{if(!body)return data;orderRequests.push(body);if(body.action==='quote')return {...quote(body),quote:'fixture-signed-quote'};if(body.action==='place')return {id:body.id,status:'accepted',currency:quote(body).currency,total_cents:quote(body).total_cents,manual_transfer:false};throw Error('Unexpected checkout action');}};
 if(legacyCoupon){w.localStorage.setItem('ap-checkout-coupon','BLACKFRIDAY10');w.localStorage.setItem('ap-cart-coupon','BOGO');}
 w.eval(fs.readFileSync(surface==='cart'?'cart-reference.js':'checkout-reference.js','utf8'));
 return {dom,w,root:w.document.querySelector('main'),requests,orderRequests,payments,auth,user,quote};
}
for(const surface of ['cart','checkout'])test(surface+': regular purchased quantity, explicit partner discount, invalid-code recovery and removal use server totals',async()=>{
 const f=fixture(surface,{legacyCoupon:true});
 try{
  if(surface==='cart')await f.w.AltaCartNmi.offer(f.root);else await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);
  await tick();
  assert.equal(f.requests[0].items[0].qty,2);
  assert.equal(f.requests[0].coupon,'');
  assert.equal(f.w.localStorage.getItem('ap-checkout-coupon'),null);
  assert.match(f.root.textContent,/\$160\.00/);
  assert.match(f.root.textContent,/\$165\.00/);
  assert.doesNotMatch(f.root.textContent,/BOGO|\+\d+ FREE|member(ship)?/i);
  const cryptoOffer='Pay with Crypto at checkout for an extra 5% off the remaining merchandise.';
  if(surface==='cart'){
   const coupon=f.root.querySelector('.nlc-coupon');
   assert.equal(coupon.open,false);
   assert.equal(coupon.querySelector('summary').textContent,'Add coupon code');
   assert.doesNotMatch(f.root.textContent,/Converted prices are estimates|Choose Card or Crypto at checkout|Pay with Crypto at checkout/);
   assert.equal(f.root.querySelector('[data-pure-campaign-countdown]'),null);
   coupon.querySelector('summary').click();
   assert.equal(coupon.open,true);
  }
  assert.doesNotMatch(f.root.textContent.replace(cryptoOffer,''),/\b5% off/i,'No unrelated automatic discount is advertised');
  assert.equal(f.root.querySelector('s,del'),null);
  const input=f.root.querySelector(surface==='cart'?'[name=nlc_coupon]':'[name=sidebar_coupon]');
  const apply=f.root.querySelector(surface==='cart'?'[data-nlc-apply]':'[data-nlx-coupon]');
  const remove=f.root.querySelector(surface==='cart'?'[data-nlc-remove-coupon]':'[data-nlx-remove-coupon]');
  input.value=' ap-abcdefgh2345 ';apply.click();await tick();
  assert.equal(f.requests.at(-1).coupon,'AP-ABCDEFGH2345');
  assert.equal(f.requests.at(-1).items[0].qty,2);
  assert.equal(f.w.localStorage.getItem('ap-checkout-coupon'),'AP-ABCDEFGH2345');
  assert.equal(f.w.localStorage.getItem('ap-cart-coupon'),'AP-ABCDEFGH2345');
  assert.equal(remove.hidden,false);
  assert.match(f.root.textContent,/AP-ABCDEFGH2345 applied/);
  if(surface==='cart')assert.match(f.root.querySelector('.nlc-coupon summary').textContent,/AP-ABCDEFGH2345/);
  assert.match(f.root.textContent,/\$32\.00/);
  assert.match(f.root.textContent,/\$133\.00/);
  if(surface==='cart')assert.match(f.root.querySelector('[data-nlc-unlock-copy]').textContent,/Free priority shipping unlocked/);
  input.value='BLACKFRIDAY10';apply.click();await tick();await tick();
  assert.equal(f.w.localStorage.getItem('ap-checkout-coupon'),'AP-ABCDEFGH2345','Rejected code cannot replace the applied coupon');
  assert.match(f.root.textContent,/\$133\.00/);
  assert.doesNotMatch(f.root.textContent,/BLACKFRIDAY10 applied/);
  remove.click();await tick();
  assert.equal(f.requests.at(-1).coupon,'');
  assert.equal(f.w.localStorage.getItem('ap-checkout-coupon'),null);
  assert.equal(f.w.localStorage.getItem('ap-cart-coupon'),null);
  assert.equal(remove.hidden,true);
  assert.match(f.root.textContent,/Coupon removed/);
  assert.match(f.root.textContent,/\$165\.00/);
  if(surface==='cart')assert.match(f.root.querySelector('[data-nlc-unlock-copy]').textContent,/Free priority shipping unlocked/);
 }finally{f.dom.window.close();}
});
test('checkout Card order quotes and places the same purchased quantity and confirmed coupon',async()=>{
 const f=fixture('checkout');
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  f.root.querySelector('[name=sidebar_coupon]').value='AP-ABCDEFGH2345';f.root.querySelector('[data-nlx-coupon]').click();await tick();
  f.root.querySelector('[data-nlx-next]').click();f.root.querySelector('[data-nlx-next]').click();await tick();
  const cardChoice=f.root.querySelector('[name=payment_choice][value=card]');cardChoice.checked=true;cardChoice.dispatchEvent(new f.w.Event('change',{bubbles:true}));await tick();
  for(const name of ['ruo','responsibility']){const input=f.root.querySelector('[name='+name+']');input.checked=true;input.dispatchEvent(new f.w.Event('change',{bubbles:true}));}
  const place=f.root.querySelector('[data-nlx-place]');assert.equal(place.disabled,false);place.click();await tick();
  assert.equal(f.orderRequests.length,2);
  assert.equal(f.orderRequests[0].action,'quote');assert.equal(f.orderRequests[1].action,'place');
  for(const body of f.orderRequests){assert.equal(body.items[0].qty,2);assert.equal(body.coupon,'AP-ABCDEFGH2345');assert.equal(body.kind,'goods');assert.equal(body.method_id,card.id);assert.equal(body.checkout_version,config.version);assert.equal(body.plan,undefined);assert.equal(body.research_builder,undefined);}
  assert.equal(f.orderRequests[1].quote,'fixture-signed-quote');
  assert.equal(f.payments[0][2],13300);assert.equal(f.payments[0][3],'USD');
 }finally{f.dom.window.close();}
});
test('checkout exposes existing balances without promising new rewards',async()=>{
 const f=fixture('checkout',{balances:{points:200,credit_cents:500}});
 try{await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();assert.ok(f.root.querySelector('a[href="/checkout?balance=1"]'));assert.match(f.root.textContent,/200 points/);assert.doesNotMatch(f.root.textContent,/Earn .*points|membership/i);}finally{f.dom.window.close();}
});


test('the PURE WHITE offer updates the checkout quote and returns when removed',async()=>{
 const f=fixture('checkout',{membershipOffer:{plans:{vip:{total_savings_cents:1850}}}});
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  const offer=f.root.querySelector('[data-pure-membership-offer]');
  const button=offer.querySelector('[data-pm-add]');
  assert.equal(button.textContent,'Add PURE WHITE · $19.99');
  button.click();await tick();
  assert.deepEqual(f.requests.at(-1).membership_addon,{plan:'vip',period:'monthly'});
  assert.equal(offer.hidden,true);
  const line=f.root.querySelector('.nlx-membership-line');
  assert.equal(line.querySelector('strong').textContent,'PURE WHITE');
  assert.equal(line.querySelector('.nlx-product-price').textContent,'$19.99');
  line.querySelector('[data-nlx-remove-membership]').click();await tick();
  assert.equal(f.requests.at(-1).membership_addon,undefined);
  assert.equal(f.root.querySelector('.nlx-membership-line'),null);
  assert.equal(offer.hidden,false);
  assert.equal(f.orderRequests.length,0,'adding or removing the offer does not place an order');
 }finally{f.dom.window.close();}
});

test('checkout membership item lines up with product prices and no redundant payment or delivery copy appears',async()=>{
 const f=fixture('checkout');
 f.w.sessionStorage.setItem('pure-checkout-membership-item-v1',JSON.stringify({plan:'vip',period:'monthly'}));
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  assert.equal(f.requests[0].membership_addon.plan,'vip');
  assert.equal(f.requests[0].membership_addon.period,'monthly');
  const member=f.root.querySelector('.nlx-membership-line');
  assert.ok(member,'The purchased membership remains an ordinary order-summary line');
  assert.equal(member.querySelector('.nlx-product-name strong').textContent,'PURE WHITE');
  assert.equal(member.querySelector('.nlx-membership-period').textContent,'First month');
  assert.equal(member.querySelector('.nlx-product-price').textContent,'$19.99');
  assert.equal(member.querySelectorAll('.nlx-product-price').length,1);
  assert.equal(member.querySelectorAll('small').length,0,'No second-line membership sublabel');
  const css=fs.readFileSync('checkout-reference.css','utf8');
  assert.match(css,/\.nlx-checkout-root \.nlx-membership-line\{[^}]*grid-template-columns:18px minmax\(0,1fr\) auto;[^}]*border-top:0/);
  assert.match(css,/\.nlx-checkout-root \.nlx-membership-line \.nlx-product-name\{[^}]*flex-direction:row!important/);
  assert.match(css,/\.nlx-checkout-root \.nlx-membership-line \.nlx-product-price\{[^}]*grid-column:3;justify-self:end/);
  assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'','No summary shipping explanation below totals');
  f.root.querySelector('[data-nlx-next]').click();await tick();
  assert.doesNotMatch(f.root.textContent,/Next-day service is available for US and Canadian|Carrier eligibility and customs\/import requirements depend/);
  f.root.querySelector('[data-nlx-next]').click();await tick();
  assert.equal(f.root.querySelector('[data-nlx-wallet-note]'),null);
  assert.equal(f.root.querySelector('[data-nlx-payment-currency]'),null);
  assert.doesNotMatch(f.root.textContent,/Choose a wallet, review your order|Your order is priced in USD|Shipping rates are displayed by destination/);
  assert.ok(f.root.querySelector('[name=payment_choice][value=card]'),'Card payment remains available');
  assert.ok(f.root.querySelector('[name=ruo]'),'Required RUO checkbox remains');
  assert.ok(f.root.querySelector('[name=responsibility]'),'Required responsibility checkbox remains');
 }finally{f.dom.window.close();}
});


test('a rejected saved coupon and retired delivery extra cannot block cart totals',async()=>{
 const f=fixture('cart');
 try{
  for(const key of ['ap-checkout-coupon','ap-cart-coupon'])f.w.localStorage.setItem(key,'BLACKFRIDAY15');
  const items=f.w.AltaStore.cart.map(({id,size,qty})=>({id,size,qty}));
  f.w.sessionStorage.setItem('ap-v2-cart-extras:'+JSON.stringify(items),JSON.stringify(['cold_chain','protection']));
  await f.w.AltaCartNmi.offer(f.root);
  assert.deepEqual(f.requests.map(body=>body.coupon),['BLACKFRIDAY15','']);
  assert.deepEqual(f.requests[1].delivery.extras,['protection']);
  assert.equal(f.root.querySelector('.nlc-coupon').open,false);
  assert.match(f.root.querySelector('.nlc-proceed').textContent,/\$165\.00/);
  assert.match(f.root.querySelector('[data-nlc-cart-totals]').textContent,/Subtotal\$160\.00/);
  for(const key of ['ap-checkout-coupon','ap-cart-coupon'])assert.equal(f.w.localStorage.getItem(key),null);
 }finally{f.dom.window.close();}
});

test('a temporarily unavailable quote keeps the saved coupon and allows retrying the same cart',async()=>{
 const f=fixture('cart');
 try{
  f.w.localStorage.setItem('ap-cart-coupon','AP-ABCDEFGH2345');
  const fetch=f.w.fetch;
  f.w.fetch=async(url,options)=>String(url).includes('checkout=cart')?{ok:false,status:503,json:async()=>({})}:fetch(url,options);
  await f.w.AltaCartNmi.offer(f.root);
  assert.equal(f.w.localStorage.getItem('ap-cart-coupon'),'AP-ABCDEFGH2345');
  assert.match(f.root.querySelector('[data-nlc-cart-totals]').textContent,/Items subtotal\$160\.00/);
  assert.doesNotMatch(f.root.querySelector('.nlc-proceed').textContent,/\$/);
  f.w.fetch=fetch;
  f.root.querySelector('[data-nlc-retry]').click();await tick();
  assert.match(f.root.querySelector('.nlc-proceed').textContent,/\$133\.00/);
  assert.equal(f.root.querySelector('[data-nlc-retry]'),null);
 }finally{f.dom.window.close();}
});

for(const example of [
 {country:'US',currency:'USD',rate:1,zone:'US',free:true},
 {country:'CA',currency:'CAD',rate:1.4,zone:'Canadian',free:true},
 {country:'GB',currency:'CAD',rate:1.4,zone:'International',free:false}
])test('cart uses the detected '+example.country+' location without a destination picker',async()=>{
 const f=fixture('cart',{displayCountry:example.country,initializeLocale:false,nativeCad:example.currency==='CAD'});
 try{
  const fetch=f.w.fetch;
  const supported=['USD','CAD'];
  const now=new Date(),expires=new Date(now.getTime()+3600000);
  f.w.localStorage.removeItem('ap-shipping-country');
  f.w.fetch=(url,options)=>{
   if(String(url).includes('display_locale=country'))return Promise.resolve({ok:true,json:async()=>({
    version:'display-locale-v1',base:'USD',country:example.country,suggested_currency:require('../display-pricing').currencyForCountry(example.country),supported_currencies:supported
   })});
   if(String(url).includes('display_locale=rates'))return Promise.resolve({ok:true,json:async()=>({
    version:'display-fx-v1',base:'USD',source:'European Central Bank',provider:'frankfurter-ecb-v2',status:'fresh',
    rate_date:now.toISOString().slice(0,10),fetched_at:now.toISOString(),expires_at:expires.toISOString(),
    supported_currencies:supported,rates:{USD:1,CAD:1.4}
   })});
   return fetch(url,options);
  };
  f.w.eval(fs.readFileSync('locale.js','utf8'));
  await Promise.all([f.w.AltaLocale.ready,f.w.AltaCartNmi.offer(f.root)]);
  const button=f.root.querySelector('.nlc-proceed');
  assert.equal(f.root.querySelector('select'),null);
  assert.equal(f.requests[0].country,example.country);
  assert.equal(f.w.AltaLocale.effectiveCurrency,example.country==='CA'?'CAD':'USD');
  assert.doesNotMatch(button.textContent,/CA\$/);
  assert.equal(f.requests[0].delivery.shipping,'economy');
  const q=f.quote(f.requests.at(-1)),format=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:q.currency,currencyDisplay:'narrowSymbol'}).format(value/100);
  assert.equal(q.pricing.delivery.shipping_cents===0,example.free);
  const shipping=q.pricing.delivery.shipping_cents===0?'FREE':format(q.pricing.delivery.shipping_cents);
  assert.ok(f.root.querySelector('[data-nlc-cart-totals]').textContent.includes(example.zone+' shipping estimate'+shipping));
  assert.equal(button.textContent,'Proceed to Checkout ('+format(q.total_cents)+' '+q.currency+')');
  assert.equal(button.querySelector('[data-cart-quote-cents]').dataset.cartQuoteCents,String(q.total_cents));
  assert.equal(button.querySelector('[data-cart-quote-currency]').dataset.cartQuoteCurrency,example.currency);
 }finally{f.dom.window.close();}
});


test('opening checkout directly removes an expired saved code only after a successful new quote',async()=>{
 const f=fixture('checkout');
 try{
  for(const key of ['ap-checkout-coupon','ap-cart-coupon'])f.w.localStorage.setItem(key,'BLACKFRIDAY15');
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  assert.deepEqual(f.requests.map(body=>body.coupon),['BLACKFRIDAY15','']);
  assert.match(f.root.querySelector('[data-nlx-totals]').textContent,/Total \(USD\)\$165\.00/);
  for(const key of ['ap-checkout-coupon','ap-cart-coupon'])assert.equal(f.w.localStorage.getItem(key),null);
  assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'');
 }finally{f.dom.window.close();}
});

test('an obsolete failed response cannot erase a newer checkout total',async()=>{
 const f=fixture('checkout');
 try{
  let rejectOld;
  const fetch=f.w.fetch;
  f.w.fetch=(url,options)=>JSON.parse(options.body).items[0].qty===2?new Promise((resolve,reject)=>{rejectOld=reject;}):fetch(url,options);
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  f.root.querySelector('[data-nlx-qty="1"]').click();await tick();
  const totals=f.root.querySelector('[data-nlx-totals]');
  assert.match(totals.textContent,/Total \(USD\)\$245\.00/);
  rejectOld(Error('Old quote failed'));await tick();
  assert.match(totals.textContent,/Total \(USD\)\$245\.00/);
  assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'');
 }finally{f.dom.window.close();}
});


test('checkout shows second-unit savings without adding physical items',async()=>{
 const campaign={discount_bps:2500,eligible_variants:['fixture:5mg']};
 const f=fixture('checkout',{campaign});
 const summary=f.root;
 function check(paid,pairs){
  const rows=summary.querySelectorAll('.nlx-product');
  assert.equal(rows.length,1);
  assert.equal(rows[0].querySelector('.nlx-promo-free'),null);
  assert.equal(rows[0].querySelector('.nlx-qty span').textContent,String(paid));
  assert.equal(rows[0].querySelector('.nlx-product-price').textContent,'$'+(paid*80).toFixed(2));
  assert.equal(summary.querySelector('[data-nlx-item-count]').textContent,paid+(paid===1?' item':' items'));
  const savings=[...summary.querySelector('[data-nlx-totals]').children].find(row=>row.textContent.includes('Second-unit savings'));
  if(pairs)assert.match(savings.textContent,new RegExp(String(pairs*20)));
  else assert.equal(savings,undefined);
 }
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
  check(2,1);
  summary.querySelector('[data-nlx-qty="-1"]').click();await tick();check(1,0);
  for(let i=2;i<=4;i++){
   summary.querySelector('[data-nlx-qty="1"]').click();await tick();check(i,Math.floor(i/2));
  }
  summary.querySelector('[data-nlx-qty="-1"]').click();await tick();check(3,1);
 }finally{f.dom.window.close();}
});

test('default and non-US checkout shows and confirms the same native Canadian card total',async()=>{
 for(const displayCountry of [null,'CA','GB']){
  const f=fixture('checkout',{displayCountry,nativeCad:true});
  try{
   await f.w.DirectCheckout.checkout(f.root,f.auth,f.user);await tick();
   const quote=f.quote(f.requests.at(-1)),money=n=>new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD',currencyDisplay:'narrowSymbol'}).format(n/100);
   assert.equal(f.w.AltaLocale.effectiveCurrency,displayCountry==='CA'?'CAD':'USD');assert.equal(quote.currency,'CAD');
   assert.equal(f.root.querySelector('.nlx-product-price').textContent,money(quote.pricing.lines[0].gross_cents));
   assert.ok(f.root.querySelector('[data-nlx-totals]').textContent.endsWith('Total (CAD)'+money(quote.total_cents)));
   assert.doesNotMatch(f.root.querySelector('[data-nlx-totals]').textContent,/CA\$|USD|Estimated/);
   assert.equal(f.root.querySelector('[data-nlx-quote-note]').textContent,'');
   assert.equal(f.root.querySelector('[name=country]').value,'US','Shipping address does not choose payment currency');
   f.root.querySelector('[data-nlx-next]').click();f.root.querySelector('[data-nlx-next]').click();await tick();
   for(const name of ['ruo','responsibility']){const input=f.root.querySelector('[name='+name+']');input.checked=true;input.dispatchEvent(new f.w.Event('change',{bubbles:true}));}
   f.root.querySelector('[data-nlx-place]').click();await tick();
   assert.equal(f.orderRequests.filter(body=>body.action==='place').length,1);
   assert.equal(f.payments[0][2],quote.total_cents);assert.equal(f.payments[0][3],'CAD');
   assert.equal(f.orderRequests.find(body=>body.action==='place').fx_quote,quote.fx_quote);
  }finally{f.dom.window.close();}
 }
});

test('saved Canadian card orders require a matching accepted invoice and never repeat an uncertain handoff',async()=>{
 for(const change of [{status:'void',replayed:true},{status:'paid',replayed:true},{cancellation_status:'pending'},{currency:'USD'},{total_cents:1},{disconnect:true}]){
  const f=fixture('checkout',{displayCountry:'CA',nativeCad:true});
  try{
   const route=f.w.DirectCheckout, api=route.api;
   route.api=async(auth,body,...rest)=>{
    const reply=await api(auth,body,...rest);
    return body?.action==='place'?{...reply,...change}:reply;
   };
   if(change.disconnect)route.openHostedPayment=async()=>{f.payments.push('attempt');throw new TypeError('private connection details');};
   await route.checkout(f.root,f.auth,f.user);await tick();
   f.root.querySelector('[data-nlx-next]').click();f.root.querySelector('[data-nlx-next]').click();await tick();
   assert.match(f.root.querySelector('.nlx-payment-choice-body').textContent,/PURE is the seller and Stripe processes your card/);
   for(const name of ['ruo','responsibility']){const input=f.root.querySelector('[name='+name+']');input.checked=true;input.dispatchEvent(new f.w.Event('change',{bubbles:true}));}
   const submit=f.root.querySelector('[data-nlx-place]');submit.click();await tick();submit.click();await tick();
   assert.equal(f.orderRequests.filter(body=>body.action==='place').length,1);
   assert.equal(f.payments.length,change.disconnect?1:0);
   assert.equal(submit.disabled,true);
   assert.ok(f.root.querySelector('a[href^="/account/purchases?id="]'));
   const message=f.root.querySelector('[data-nlx-status]').textContent;
   assert.match(message,change.disconnect?/Do not pay again/:/Check your saved order/);
   assert.doesNotMatch(message,/private connection details|TypeError/);
  }finally{f.dom.window.close();}
 }
});
