'use strict';
// The owner's partner page: totals, search, pausing a partner, chargebacks and the monthly report.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {JSDOM}=require('jsdom');
const {PGlite}=require('@electric-sql/pglite');
const program=require('../lib/partner-program'),{partner:terms}=require('../config/conversion.json');
const read=name=>readFileSync(join(__dirname,'..',name),'utf8');
const id=n=>`${n}0000000-0000-4000-8000-000000000001`;

test('only the service can pause or resume a partner, and earlier commission is untouched',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role service_role;create role anon;create role authenticated;create table commerce_partners(customer_id uuid primary key,code text,status text not null default 'active' check(status in ('active','suspended')));
  grant select on commerce_partners to service_role;insert into commerce_partners values('${id(1)}','ONE','active'),('${id(2)}','TWO','active');`);
 await db.exec(read('supabase/migrations/20261225130000_partner_status_control.sql'));
 const set=(who,status)=>db.query('select commerce_partner_set_status($1,$2) r',[who,status]);
 await db.exec('set role service_role');
 assert.deepEqual((await set(id(1),'suspended')).rows[0].r,{customer_id:id(1),status:'suspended'});
 assert.deepEqual((await db.query('select code,status from commerce_partners order by code')).rows,[{code:'ONE',status:'suspended'},{code:'TWO',status:'active'}]);
 assert.equal((await set(id(1),'active')).rows[0].r.status,'active');
 for(const [who,status] of [[id(1),'closed'],[id(1),null],[null,'active'],[id(3),'active']])await assert.rejects(set(who,status));
 for(const role of ['anon','authenticated']){await db.exec('reset role;set role '+role);await assert.rejects(set(id(1),'suspended'),/permission denied/);}
});

test('the server needs an admin and a confirmed, valid status',async()=>{
 const password='fixture-admin-password-0123456789abcdef',calls=[];
 const db={rpc:async(name,args)=>{if(name==='commerce_partner_set_status')calls.push(args);return {data:{status:args.p_status}};},from(){return {select(){return this;},eq(){return this;},async maybeSingle(){return {data:null};}};}};
 const env={SITE_URL:'https://shop.example',CHECKOUT_RATE_LIMIT_SECRET:'fixture-signing-secret',ADMIN_ORDERS_PASSWORD:password};
 const post=async(body,headers={'x-admin-password':password})=>{const res={setHeader(){},status(n){this.code=n;return this;},json(b){this.body=b;}};
  await program.handle({method:'POST',headers:{origin:env.SITE_URL,'content-type':'application/json',...headers},body},res,new URLSearchParams('partner=admin'),{db,env});return res;};
 const good={action:'set_status',partner_id:id(1),status:'suspended',confirmed:true};
 assert.notEqual((await post(good,{})).code,200);
 for(const bad of [{...good,confirmed:false},{...good,status:'closed'},{...good,partner_id:'x'}])assert.equal((await post(bad)).code,400);
 assert.deepEqual(calls,[]);
 const done=await post(good);
 assert.equal(done.code,200);assert.equal(done.body.partner.status,'suspended');assert.deepEqual(calls,[{p_partner:id(1),p_status:'suspended'}]);
});

function page(){
 const dom=new JSDOM('<form id="partner-login"></form><section id="partner-records"></section>',{url:'https://shop.example/admin-partners.html',runScripts:'outside-only'}),w=dom.window,calls=[];
 const partner=(n,name,code,eligible,status='active')=>({customer_id:id(n),name,email:code.toLowerCase()+'@example.test',code,codes:[code,code+'2'],status,created_at:'2026-12-01T00:00:00Z',bank:null,payout_preference:null,payouts:[],
  performance:{starts:1,paid_orders:1,delivered_orders:1,first_orders:1,repeat_orders:0,reversed_orders:0,merchandise_cents:10000,commission_cents:4000},summary:{earned_cents:eligible,pending_cents:1000,eligible_cents:eligible,paid_cents:500}});
 const partners=[partner(1,'Ana','ALPHA',2000),partner(2,'Ben','BRAVO',15000),partner(3,'Cy','CHARLIE',0,'suspended')];
 let open;w.URL.createObjectURL=()=>'blob:fixture';w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){calls.push({download:this.download});};
 w.PureAdminAuth={authenticated:true,role:'ADMIN',impersonating:null,bindForm(options){open=options.onAuthenticated;},fetch:async(url,options)=>{
  const body=options.body?JSON.parse(options.body):null;calls.push({url,body});
  if(body?.action==='set_status')partners.find(row=>row.customer_id===body.partner_id).status=body.status;
  return {ok:true,blob:async()=>new w.Blob(['id']),json:async()=>({partners,terms,crypto_payout_available:true})};}};
 w.eval(read('admin-partners.js'));
 return {dom,w,calls,root:w.document.querySelector('#partner-records'),open:()=>open()};
}
const send=async(w,form)=>{form.querySelectorAll('[type=checkbox]').forEach(box=>{box.checked=true;});await form.onsubmit({preventDefault(){}});};

test('the owner sees totals and rates, finds partners, and payouts due come first',async()=>{
 const env=page();
 try{
  await env.open();
  const overview=env.root.querySelector('.rd-partner-overview').textContent;
  for(const text of ['2 active, 1 paused','$170.00','$30.00','$15.00','$300.00','40% of a first order, 10% after that. Customers get 20% off'])assert(overview.includes(text),text);
  const cards=()=>[...env.root.querySelectorAll('article')];
  assert.deepEqual(cards().map(card=>card.querySelector('h2').textContent),['Ben','Ana','Cy']);
  const find=env.root.querySelector('[name=partner_search]');
  for(const [words,names] of [['charlie2',['Cy']],['ALPHA@',['Ana']],['nobody',[]],['',['Ben','Ana','Cy']]]){find.value=words;find.oninput();assert.deepEqual(cards().filter(card=>!card.hidden).map(card=>card.querySelector('h2').textContent),names);}
 }finally{env.dom.window.close();}
});

test('the owner pauses and resumes a partner, records a chargeback and downloads a month',async()=>{
 const env=page();
 try{
  await env.open();
  const card=name=>[...env.root.querySelectorAll('article')].find(row=>row.querySelector('h2').textContent===name);
  const form=card('Ana').querySelector('[data-action=set_status]');
  await form.onsubmit({preventDefault(){}});assert.equal(env.calls.filter(call=>call.body).length,0,'needs the checkbox');
  await send(env.w,form);
  assert.deepEqual(env.calls.find(call=>call.body).body,{action:'set_status',partner_id:id(1),status:'suspended',confirmed:true});
  assert.match(card('Ana').textContent,/Resume this partner/);
  await send(env.w,card('Ana').querySelector('[data-action=set_status]'));assert.match(card('Ana').textContent,/Pause this partner/);
  const chargeback=env.root.querySelector('[data-action=record_chargeback]');
  chargeback.elements.invoice_id.value=id(7);chargeback.elements.reference.value='dp_fixture_1';await send(env.w,chargeback);
  assert.deepEqual(env.calls.filter(call=>call.body).at(-1).body,{action:'record_chargeback',invoice_id:id(7),reference:'dp_fixture_1',confirmed:true});
  const report=env.root.querySelector('[data-action=report]');report.elements.month.min='';report.elements.month.max='';report.elements.month.value='2026-12';await send(env.w,report);
  assert(env.calls.some(call=>call.url?.endsWith('?partner=admin&month=2026-12')));assert.equal(env.calls.at(-1).download,'molecule-dept-commissions-2026-12.csv');
 }finally{env.dom.window.close();}
});
