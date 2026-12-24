'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),{JSDOM}=require('jsdom');
const path=require('path');
const base=path.join(__dirname,'..');
const delivery=require('../config/delivery-options.json'),config=require('../config/checkout.json'),zones=require('../config/shipping-zones.json');
const {price}=require('../lib/direct-checkout');
const {fx}=require('./cad-shipping-fixture.cjs');
const billingData={terms:{conversion:require('../config/conversion.json')},balances:{points:0,credit_cents:0},delivery_options:delivery,shipping_zones:zones,
 config:{...config,currency:'USD'},methods:[{id:'11111111-1111-4111-8111-111111111111',kind:'hosted_link',native_provider:'rampex',rampex_provider:'hosted',currency:'USD',countries:['US','CA'],label:'Card'}],nmi:null};
const user={id:'22222222-2222-4222-8222-222222222222',email:'buyer@example.test',user_metadata:{full_name:'Sample Researcher',alta_profile:{shipping:{name:'Sample Researcher',line1:'123 Research Lane',city:'Miami',region:'FL',postal_code:'33101',country:'US',phone:'305-555-0157'}}}};
const wait=()=>new Promise(resolve=>setTimeout(resolve,35));
const source=fs.readFileSync(path.join(base,'checkout-reference.js'),'utf8');
function fixture(ready=false,seedUnselected=false){
 const dom=new JSDOM('<main id="checkout"></main>',{url:'https://altapurelabs.com/checkout',runScripts:'outside-only'});
 const w=dom.window,orders=[],quotes=[],requests=[];
 // These legacy-hosted layout cases exercise US ingress, including a Canadian destination.
 w.AltaLocale={country:'US',countryReady:Promise.resolve()};
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 Object.defineProperty(w.crypto,'randomUUID',{value:()=> '33333333-3333-4333-8333-333333333333',configurable:true});
 const data=JSON.parse(JSON.stringify(billingData));
 if(ready){data.nmi={ready:true,method_id:'11111111-1111-4111-8111-111111111111',tokenization_key:'public-fixture-key',wallets:{apple:true,google:true}};data.methods[0].native_provider='nmi';}
 const products=[{id:'fixture',name:'Research compound',variants:[{size:'5mg',price:100}]}];
 let cart=[{key:'fixture:5mg',id:'fixture',name:'Research compound',size:'5mg',qty:2,price:100}];
 w.AltaStore={get cart(){return cart},product:()=>products[0],image:()=>'/assets/compound.png',adjustQuantity(key,delta){
  cart=cart.map(x=>x.key===key?{...x,qty:x.qty+delta}:x);return true;}};
 w.eval(fs.readFileSync(path.join(base,'direct-checkout-client.js'),'utf8'));
 w.DirectCheckout={...w.DirectCheckout,checkout:async()=>{},api:async(_auth,body)=>{
  if(!body)return data;
  orders.push(body);
  if(body.action==='quote')return{...quotes.at(-1),quote:'a'.repeat(64)};
  if(body.action==='place')return{id:'44444444-4444-4444-8444-444444444444',status:'accepted'};
  throw Error('Unexpected action');
 }};
 w.fetch=async(_url,opt)=>{
  if(String(_url).includes('native=customer&invoice=')){
   orders.push({...JSON.parse(opt.body),action:'native_pay'});
   return{ok:true,json:async()=>({state:'paid'})};
  }
  const body=JSON.parse(opt.body);requests.push(body);
  const q=price({kind:'goods',request:{items:w.AltaStore.cart.map(item=>({...item,unit_price_usd_cents:10000})),address:{country:body.country},checkout:{coupon:body.coupon||'',points:0,credit_cents:0,delivery:body.delivery}}},data.methods[0],null,data.balances,null,delivery,null,null,null,null,fx);
  quotes.push(q);
  return{ok:true,json:async()=>q};
 };
 const auth={auth:{getSession:async()=>({data:{session:{access_token:'fixture-access-token'}}})}};
 if(seedUnselected)w.sessionStorage.setItem('ap-v2-cart-extras:'+JSON.stringify([{id:'fixture',size:'5mg',qty:2}]),'[]');
 w.eval(source);
 return{dom,w,root:w.document.getElementById('checkout'),data,orders,quotes,requests,auth};
}
test('three-step checkout shows preselected US protection, editable order summary and global country dropdown without new rewards',async()=>{
 const f=fixture();
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);
  await wait();
  assert.equal(f.root.querySelectorAll('[data-nlx-step]').length,3);
  assert.match(f.root.textContent,/Order Summary/);
  assert.doesNotMatch(f.root.textContent,/Earn .* points|membership/i);
  assert.match(f.root.textContent,/Shipping Protection/);
  assert.equal(f.root.querySelector('[data-nlx-extra="protection"]').checked,true);
  const countries=f.root.querySelector('select[name=country]');
  assert.ok(countries.options.length>200);
  assert.equal(countries.value,'US');
  assert.ok([...countries.options].some(x=>x.value==='CA'));
  assert.ok([...countries.options].some(x=>x.value==='GB'));
  assert.equal(f.quotes.at(-1).currency,'USD');
  assert.equal(f.quotes.at(-1).shipping_fx_quote,fx.token);
  assert.equal(f.quotes.at(-1).total_cents,20500);
  assert.match(f.root.textContent,/Country \/ Region/);
 }finally{f.dom.window.close();}
});
test('US-visit Canadian delivery offers next-day service and keeps protection selected while priority is optional',async()=>{
 const f=fixture();
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);await wait();
  const country=f.root.querySelector('select[name=country]');
  country.value='CA';country.dispatchEvent(new f.w.Event('change',{bubbles:true}));
  await new Promise(r=>setTimeout(r,290));
  assert.equal(f.root.querySelector('[data-nlx-extra="protection"]').checked,true,'Protection remains selected for Canadian destinations');
  assert.equal(f.quotes.at(-1).currency,'USD','Changing the delivery country does not change settlement currency');
  assert.equal(f.quotes.at(-1).total_cents,20500);
  f.root.querySelector('[data-nlx-next]').click();await wait();
  assert.match(f.root.textContent,/Delivery speed/);
  const nextDay=f.root.querySelector('input[name=delivery_speed][value=next_day]');
  assert.equal(nextDay.disabled,false);
  nextDay.checked=true;nextDay.dispatchEvent(new f.w.Event('change',{bubbles:true}));
  await new Promise(r=>setTimeout(r,260));
  assert.equal(f.quotes.at(-1).total_cents,26995);
  assert.equal(f.requests.at(-1).delivery.shipping,'next_day');
  assert.match(nextDay.closest('label').textContent,/Next business day after dispatch/i);
  f.root.querySelector('[data-nlx-extra=priority]').checked=true;
  f.root.querySelector('[data-nlx-extra=priority]').dispatchEvent(new f.w.Event('change',{bubbles:true}));
  await new Promise(r=>setTimeout(r,260));
  assert.equal(f.quotes.at(-1).total_cents,27994);
  assert.match(f.root.textContent,/Priority Processing/);
  f.root.querySelector('[data-nlx-next]').click();await wait();
  assert.match(f.root.textContent,/Choose how to pay/);
  assert.match(f.root.textContent,/provider displays its fees/);
  assert.doesNotMatch(f.root.textContent,/SETUP PENDING|crypto payment/i);
  assert.equal(f.root.querySelectorAll('.nlx-terms input[type=checkbox]').length,2);
  assert.equal(f.root.querySelectorAll('[data-nlx-wallet]').length,2);
  assert.ok([...f.root.querySelectorAll('[data-nlx-wallet]')].every(b=>!b.disabled),'Canadian hosted Card supports wallet-selection shortcuts');
 }finally{f.dom.window.close();}
});
test('protected line is added/removed from server quote and cart quantities update via AltaStore',async()=>{
 const f=fixture();
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);await wait();
  const protection=f.root.querySelector('[data-nlx-extra=protection]');
  protection.checked=false;protection.dispatchEvent(new f.w.Event('change',{bubbles:true}));
  await new Promise(r=>setTimeout(r,280));
  assert.equal(f.quotes.at(-1).total_cents,20000);
  f.root.querySelector('[data-nlx-qty="1"]').click();await new Promise(r=>setTimeout(r,280));
  assert.equal(f.w.AltaStore.cart[0].qty,3);
  assert.equal(f.quotes.at(-1).total_cents,30000);
 }finally{f.dom.window.close();}
});
test('NMI absent never submits an order or creates a fake wallet payment',async()=>{
 const f=fixture();
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);await wait();
  f.root.querySelector('[data-nlx-next]').click();await wait();
  f.root.querySelector('[data-nlx-next]').click();await wait();
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);
  assert.equal(f.orders.length,0);
 }finally{f.dom.window.close();}
});

test('card and wallet displays stay disabled even with legacy NMI configuration',async()=>{
 const f=fixture(true);
 let mounts=0;
 f.w.AltaNmiInline={available:()=>true,mount:async()=>{mounts++;return{destroy(){}}}};
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);await wait();
  f.root.querySelector('[data-nlx-next]').click();await wait();
  f.root.querySelector('[data-nlx-next]').click();await wait();
  const boxes=f.root.querySelectorAll('.nlx-terms input[type=checkbox]');
  boxes.forEach(b=>{b.checked=true;b.dispatchEvent(new f.w.Event('change',{bubbles:true}));});
  await wait();
  assert.equal(mounts,0,'Historical NMI configuration cannot mount in the new hosted layout');
  assert.equal(f.root.querySelectorAll('[data-nlx-wallet]').length,2);
  assert.ok([...f.root.querySelectorAll('[data-nlx-wallet]')].every(b=>b.disabled));
  assert.equal(f.root.querySelector('[data-nlx-place]').disabled,true);
  assert.equal(f.orders.filter(x=>x.action==='place').length,0);
 }finally{f.dom.window.close();}
});

test('an existing explicit protection opt-out stays unchecked on checkout entry and can be re-enabled',async()=>{
 const f=fixture(false,true);
 try{
  await f.w.DirectCheckout.checkout(f.root,f.auth,user);await wait();
  const box=f.root.querySelector('[data-nlx-extra="protection"]');
  assert.ok(box,'Shipping Protection must be available for eligible US checkout');
  assert.equal(box.checked,false,'A previous checkout opt-out must remain unchecked');
  assert.equal(f.quotes.at(-1).total_cents,20000);
  box.checked=true;box.dispatchEvent(new f.w.Event('change',{bubbles:true}));
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.equal(f.root.querySelector('[data-nlx-extra="protection"]').checked,true);
  assert.equal(f.quotes.at(-1).total_cents,20500);
 }finally{f.dom.window.close();}
});
