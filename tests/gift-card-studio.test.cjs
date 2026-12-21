'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const {generate}=require('../scripts/collection/gift-card.cjs');
const giftEmail=require('../lib/gift-email');
const html=generate('<head><link rel="canonical" href="/"></head><body><div id="series"><a class="brand"></a><main id="main"></main></div></body>');
const client=fs.readFileSync(require.resolve('../scripts/collection/gift-card.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function setup(t,{signed=true,available=true,received=[],purchases=[],query=''}={}){
 const dom=new JSDOM(html,{url:'https://getpurelabs.com/gift-cards'+query,runScripts:'outside-only'});
 t.after(()=>dom.window.close());
 const w=dom.window,doc=w.document;
 const calls=[],id=w.crypto.randomUUID();
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 const session=signed?{access_token:'example',user:{id}}:null;
 w.AltaWorkspace={authClient:async()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange(){}}})};
 w.fetch=async(path,init)=>{
  const action=new URL(path,w.location.origin).searchParams.get('gift_order');
  const data=init.body&&JSON.parse(init.body);
  calls.push({action,data,headers:init.headers});
  const response={card_options:{available,currency:'USD'},account:{received,purchases},
   checkout:{order:{status:'pending',id,amount_cents:data?.amount_cents,recipient_email:data?.recipient_email,send_date:'2026-12-22'},redirect_url:null},
   sync:{order:{status:'pending',id,amount_cents:3000,recipient_email:'test@example.test',send_date:'2026-12-23'},redirect_url:null},
   claim:{amount_cents:3000,status:'claimed'}}[action];
  return {ok:true,json:async()=>response};
 };
 w.eval(client);await flush();
 const form=doc.querySelector('form');
 return {doc,calls,form,f:form.elements,change:()=>form.dispatchEvent(new w.Event('input',{bubbles:true}))};
}
test('studio keeps delivery details private until a valid, authenticated purchase and binds retries',async t=>{
 const {doc,calls,form,f,change}=await setup(t);
 assert.equal(f.design.value,'ocean');assert.equal(doc.getElementById('gc-total').textContent,'$100 USD');
 f.design.value='iris';f.amount.value='custom';change();
 f.custom.value='24.99';f.recipient_email.value='someone@example.test';f.confirm_email.value='different@example.test';f.consent.checked=true;
 f.later.checked=true;change();
 assert(!form.checkValidity());assert(f.send_date.max);f.send_date.value=f.send_date.max;
 f.custom.value='130.55';change();assert(!form.checkValidity());
 f.confirm_email.value=f.recipient_email.value;change();
 assert.equal(doc.querySelector('.gc-art').dataset.design,'iris');
 assert.equal(doc.querySelector('#gc-total').textContent,'$130.55 USD');
 assert(form.checkValidity());
 form.requestSubmit();form.requestSubmit();await flush();
 const requests=()=>calls.filter(c=>c.action==='checkout');
 assert.equal(requests().length,1);
 const {data,headers}=requests()[0];assert.equal(headers.Authorization,'Bearer example');
 assert.equal(data.amount_cents,13055);assert.equal(data.design,'iris');assert.equal(data.send_date,f.send_date.max);
 form.requestSubmit();await flush();assert.equal(requests()[1].data.request_id,data.request_id);
 f.mode.value='self';change();form.requestSubmit();await flush();
 assert.equal(requests()[2].data.recipient_email,'');assert.notEqual(requests()[2].data.request_id,data.request_id);
});
test('guests see verified sign-in, no checkout call is made when unavailable',async t=>{
 const guest=await setup(t,{signed:false});
 assert.equal(guest.doc.querySelector('#gc-go').textContent,'Sign in to continue');
 assert.deepEqual(guest.calls.map(x=>x.action),['card_options']);
 const {doc,calls,form,f,change}=await setup(t,{available:false});
 f.mode.value='self';f.consent.checked=true;change();form.requestSubmit();await flush();
 assert(doc.querySelector('#gc-go').disabled);assert(!calls.some(c=>c.action==='checkout'));
});
test('a return parameter cannot mark a card paid, and claim renders untrusted text inert',async t=>{
 const id='3d479e34-7648-837b-ab28-2fd49311a1bd';
 const gift={id,purchaser_email:'send@example.test',design:'ruby',note:'<script>evil</script>',send_date:'2026-12-20',status:'funded',amount_cents:3000};
 const {doc,calls}=await setup(t,{received:[gift],query:'?order='+id+'&paid=1'});
 assert.equal(doc.querySelector('#gc-result h2').textContent,'Awaiting payment');
 assert(!doc.querySelector('#gc-cards script'));assert(doc.querySelector('#gc-cards').textContent.includes(gift.note));
 doc.querySelector('#gc-cards button').click();await flush();
 assert.equal(calls.find(c=>c.action==='claim').data.id,id);
 assert(doc.querySelector('#gc-result a[href="/checkout?balance=1"]'));
});
test('recipient message is escaped and references only the correct studio image and private account screen',()=>{
 for(const design of ['graphite','ocean','iris','ruby']){
  const html=giftEmail({recipient_name:'<test>',amount_cents:3500,payment:{design},note:'<a href="https://example.test/">bad</a>'},'https://getpurelabs.com','G-test');
  assert(html.includes('/gift-cards?cards=1'));assert(html.includes('/images/studio/gift-'+design+'.jpg'));
  assert(!html.includes('<test>'));assert(!html.includes('<a href="https://example.test/'));
  assert(fs.existsSync(require.resolve('../images/studio/gift-'+design+'.jpg')));
 }
});
