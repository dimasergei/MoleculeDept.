'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {guard,allow,labStatus,productIds}=require('../lib/storefront-scope');
const {handle}=require('../lib/lab-accounts');
const uid='11111111-1111-4111-8111-111111111111',order='22222222-2222-4222-8222-222222222222';
const token='Bearer '+'a'.repeat(40);
const user=(status,extra={})=>({id:uid,email:'lab@example.edu',email_confirmed_at:'2026-01-01',app_metadata:status?{provider:'email',lab_account:{status,organization:'Lab',request_id:order}}:{provider:'email'},...extra});
function db(person,{invoice=null}={}){
 const calls=[];
 return {calls,auth:{getUser:async()=>({data:{user:person},error:null}),admin:{
   updateUserById:async(id,patch)=>{calls.push([id,patch]);return {error:null};},
   getUserById:async()=>({data:{user:person},error:null}),
   listUsers:async()=>({data:{users:[person]},error:null})}},
  from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:invoice,error:null})})};
}
const items=[{id:'bpc-157',size:'10mg',qty:1}];
const sale={action:'quote',items,address:{country:'US'}};
const run=(query,body,database=db(user('approved')),headers={authorization:token})=>
 guard({method:'POST',headers,body},new URLSearchParams(query),()=>database);
const code=(expected)=>error=>error.code===expected;

test('approved US lab accounts can order current products',async()=>{
 await run('checkout=customer&balance=usd',sale);
 await run('checkout=cart',{items,country:'US'});
 await run('commerce=customer',{...sale,action:'request',kind:'goods'});
});
test('every sale route needs an approved account',async()=>{
 for(const status of [null,'pending','declined'])
  await assert.rejects(run('checkout=customer&balance=usd',sale,db(user(status))),code('lab_account'));
 await assert.rejects(run('checkout=customer&balance=usd',sale,db(null),{}),code('sign_in'));
 await assert.rejects(run('checkout=customer&balance=usd',sale,db(user('approved',{email_confirmed_at:null}))),code('sign_in'));
 await assert.rejects(run('checkout=guest&storefront=1',{...sale,guest:true}),code('lab_account'));
 await assert.rejects(run('checkout=guest&storefront=1',{...sale,action:'wallet-estimate',country:'US'}),code('lab_account'));
 await assert.rejects(run('checkout=customer',{...sale,action:'place',id:order},db(user('pending'))),code('lab_account'));
});
test('customer-writable metadata never approves an account',()=>{
 assert.equal(labStatus({user_metadata:{lab_account:{status:'approved'}},app_metadata:{}}),'none');
 assert.equal(labStatus({app_metadata:{lab_account:{status:'yes'}}}),'none');
});
test('retired products and other countries are refused',async()=>{
 for(const id of ['tesamorelin','retatrutide-pen','format-pens-Retatrutide','insulin-syringes','glow','melanotan-ii','cagrilintide'])
  await assert.rejects(run('checkout=customer',{...sale,items:[...items,{id}]}),code('retired_item'));
 for(const country of ['CA','FR','us',undefined])
  await assert.rejects(run('checkout=customer',{...sale,address:{country}}),code('us_only'));
 assert.equal(productIds.size,19);
});
test('closed programs refuse new orders but leave existing plans manageable',async()=>{
 for(const [query,body] of [['research_builder=1',{action:'quote'}],['repeat_orders=1',{action:'enroll'}],['repeat_orders=1',{action:'resume'}],
  ['gift_order=create',{}],['spin_save=1',{}],['checkout=customer',{...sale,kind:'membership'}],['commerce=customer',{action:'request',kind:'membership'}]])
  await assert.rejects(run(query,body),code('retired_program'));
 await run('repeat_orders=1',{action:'cancel'});
 await run('gift_order=claim',{});
 await run('checkout=customer',{action:'cancel',id:order});
 await run('commerce=customer',{action:'accept',id:order});
});
test('an accepted order can still be read back',async()=>{
 const accepted=db(null,{invoice:{id:order,checkout_version:'v'}});
 await run('checkout=guest&storefront=1',{guest:true,action:'place',id:order,items:[{id:'glow'}],address:{country:'CA'}},accepted,{});
 await assert.rejects(run('checkout=guest',{guest:true,action:'place',id:order},db(null),{}),code('lab_account'));
});
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};}
test('an unavailable account service fails closed',async()=>{
 const res=response(),broken={auth:{getUser:async()=>{throw Error('down');}}};
 assert.equal(await allow({method:'POST',headers:{authorization:token},body:sale},res,new URLSearchParams('checkout=customer'),{db:broken}),false);
 assert.equal(res.code,503);
});
test('the public API applies the sales rules before any engine',async()=>{
 const res=response();
 await require('../api/customer-config')({method:'POST',url:'/api/customer-config?research_builder=1',headers:{},body:{action:'quote'}},res);
 assert.equal(res.code,409);assert.equal(res.body.code,'retired_program');
});

const env={SITE_URL:'https://www.moleculedept.com',CHECKOUT_RATE_LIMIT_SECRET:'s'.repeat(40),ORDER_CONFIRMATION_FROM:'Pure <orders@example.com>'};
const headers={authorization:token,origin:'https://www.moleculedept.com','content-type':'application/json'};
const form={name:'A. Chemist',role:'Lab manager',organization:'Example Lab',organization_type:'Contract research laboratory',website:'',address:'1 Main St, Austin, TX 78701',
 research:'Chromatography method development with reference peptides.',adult:true,laboratory_use:true,no_resale_for_use:true};
const send=(mode,body,deps,method='POST')=>{const res=response();return handle({method,url:'/',headers,body},res,new URLSearchParams(mode),{env,rateLimit:async()=>{},...deps}).then(()=>res);};
test('an application is saved for review and never approves itself',async()=>{
 const database=db(user(null)),saved=[];
 const res=await send('lab_account=apply',{...form,status:'approved'},{db:database,operations:{storeRequest:async(_,x)=>saved.push(x),deliverRequest:async()=>{}}});
 assert.equal(res.code,200);assert.equal(res.body.status,'pending');
 assert.equal(saved[0].topic,'Lab account application');
 assert.equal(database.calls[0][1].app_metadata.lab_account.status,'pending');
 assert.equal(database.calls[0][1].app_metadata.provider,'email');
 assert.doesNotMatch(saved[0].message,/Came from/);
 await send('lab_account=apply',{...form,source:'google / labs <b>gclid:abc</b>'},{db:db(user(null)),operations:{storeRequest:async(_,x)=>saved.push(x),deliverRequest:async()=>{}}});
 assert.match(saved[1].message,/^Came from: google \/ labs bgclid:abc\/b$/m);
 for(const patch of [{adult:false},{laboratory_use:undefined},{no_resale_for_use:'yes'},{organization_type:'Personal'},{research:'short'}])
  assert.equal((await send('lab_account=apply',{...form,...patch},{db:db(user(null))})).code,400);
});
test('only an administrator can review accounts',async()=>{
 const denied=async()=>{throw Object.assign(Error('Unauthorized.'),{status:401});};
 assert.equal((await send('lab_account=admin',{id:uid,status:'approved'},{db:db(user('pending')),assertAdmin:denied})).code,401);
 const database=db(user('pending')),mail=[];
 const res=await send('lab_account=admin',{id:uid,status:'approved'},{db:database,assertAdmin:async()=>{},sendEmail:async m=>mail.push(m)});
 assert.equal(res.code,200);assert.equal(database.calls[0][1].app_metadata.lab_account.status,'approved');assert.equal(mail.length,1);
 const person=user('pending'),closed=[],message={status:'new',version:2,assigned_to:'Sam',public_reply:'Thanks'};
 person.app_metadata.lab_account.request_id=uid;
 const review=operations=>send('lab_account=admin',{id:uid,status:'declined'},{db:db(person),assertAdmin:async()=>{},sendEmail:async()=>{},operations});
 await review({requestDetail:async()=>({request:message}),updateRequest:async(_,change)=>closed.push(change)});
 assert.deepEqual(closed,[{request_id:uid,version:2,status:'resolved',note:'Lab account declined.',assigned_to:'Sam',public_reply:'Thanks'}]);
 assert.equal((await review({requestDetail:async()=>{throw Error('offline');}})).code,200,'the decision stands when the inbox is unavailable');
 const list=await send('lab_account=admin&status=pending',undefined,{db:db(user('pending')),assertAdmin:async()=>{}},'GET');
 assert.equal(list.body.accounts.length,1);assert.equal(list.body.complete,true);
});
