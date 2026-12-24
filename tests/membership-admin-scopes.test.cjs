'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {JSDOM}=require('jsdom'),options=require('../lib/payment-provider-options');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const fixtureId='d1000000-0000-4000-8000-000000000001';

function page(file,script,data){
 const dom=new JSDOM(fs.readFileSync(file,'utf8'),{url:'https://getpurelabs.com/'+file,runScripts:'outside-only'});
 const window=dom.window,calls=[];
 window.HTMLElement.prototype.scrollIntoView=()=>{};
 window.crypto.randomUUID=()=>fixtureId;
 window.fetch=async(url,init={})=>{calls.push({url,body:init.body?JSON.parse(init.body):null});return{ok:true,json:async()=>init.body?{saved:true}:data};};
 window.eval(fs.readFileSync(script,'utf8'));
 return{dom,window,document:window.document,calls};
}

test('editing Interac preserves its approved sales and activation state; new routes stay products-only',async t=>{
 for(const scope of ['goods','both'])for(const active of [true,false]){
  const method={id:fixtureId,version:8,provider_key:'interac',kind:'interac',label:'Fixture Interac',currency:'CAD',
   display_order:30,sale_scope:scope,active,payee:'Fixture business',instructions:'Fixture business receiving@example.test',acceptance_reference:'Offline fixture approval'};
  const h=page('admin-payments.html','payment-options-ui.js',{provider_options:options.definitions,methods:[method]});
  t.after(()=>h.dom.window.close());
  const {document:d,window:w}=h,form=d.getElementById('pay-method-form');
  d.getElementById('pay-password').value='offline-admin-fixture';
  d.getElementById('pay-login').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
  const card=d.querySelector('.ops-card[data-provider="interac"]'),row=card.querySelector('.ops-provider-row');
  assert.match(row.textContent,scope==='both'?/Products and prepaid memberships/:/Products/);
  row.querySelector('button').click();
  assert.equal(form.elements.sale_scope.value,scope);assert.equal(form.elements.active.checked,active);
  const saved=new w.FormData(form);assert.equal(saved.get('sale_scope'),scope);assert.equal(saved.get('version'),'8');assert.equal(saved.get('id'),fixtureId);
  card.querySelector('button').click();
  assert.equal(form.elements.sale_scope.value,'goods');assert.equal(form.elements.active.checked,false);
  assert.deepEqual(Array.from(form.elements.sale_scope.options,option=>option.value),['goods','both']);
  const paypal=d.querySelector('.ops-card[data-provider="paypal"]');paypal.querySelector('button').click();
  assert.equal(form.elements.sale_scope.value,'goods');assert.equal(form.elements.active.checked,false);
  assert.deepEqual(Array.from(form.elements.sale_scope.options,option=>option.value),['goods']);
  assert.equal(h.calls.filter(call=>call.body).length,0,'Opening or editing a form must not save or activate a route');
 }
});

test('gateway controls offer only cards through Stripe, for products in US dollars',async t=>{
 const h=page('admin-gateways.html','admin-gateways.js',{configuration:[],methods:[],accounts:[],attempts:[],events:[]});
 t.after(()=>h.dom.window.close());
 const form=h.document.getElementById('ng-configure'),values=name=>Array.from(form.elements[name].options,option=>option.value);
 assert.deepEqual([values('provider'),values('currency'),values('sale_scope')],[['pure_gateway'],['USD'],['goods']]);
 assert.equal(form.elements.active.checked,false);
 form.elements.payee.value='Fixture business';form.elements.approval_reference.value='Offline approved route fixture';form.elements.countries.value='US';form.elements.confirmed.checked=true;
 await form.onsubmit({preventDefault(){},target:form});
 const [saved,...rest]=h.calls.filter(call=>call.body).map(call=>call.body);
 assert.equal(rest.length,0);
 assert.deepEqual([saved.action,saved.provider,saved.currency,saved.sale_scope,saved.active],['configure','pure_gateway','USD','goods',false]);
});
