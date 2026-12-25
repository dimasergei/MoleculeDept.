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
const inbox=()=>{const saved=[],closed=[];return {saved,closed,storeRequest:async(_,x)=>saved.push(x),deliverRequest:async()=>{},requestDetail:async()=>({request:{status:'new',version:1}}),updateRequest:async(_,x)=>closed.push(x)};};
test('a complete application is approved on the spot and the owner is told what to look at',async()=>{
 const database=db(user(null)),operations=inbox();
 const res=await send('lab_account=apply',{...form,status:'declined'},{db:database,operations});
 assert.deepEqual([res.code,res.body.status],[200,'approved']);
 const {app_metadata}=database.calls[0][1];
 assert.deepEqual([app_metadata.lab_account.status,app_metadata.lab_account.automatic,app_metadata.provider],['approved',true,'email']);
 const [first]=operations.saved;
 assert.equal(first.topic,'Lab account application');assert.equal(operations.closed[0].status,'resolved');
 assert.match(first.message,/Approved on the spot\. You can revoke it/);assert.doesNotMatch(first.message,/Came from|Worth a look/);
 // A free mailbox or an odd address is approved too. The owner's email says so.
 const odd=await send('lab_account=apply',{...form,website:'other.com',address:'10 King Street',organization:'Glow Med Spa',source:'google / labs <b>gclid:abc</b>'},{db:db(user(null,{email:'a@examplelab.com'})),operations});
 assert.equal(odd.body.status,'approved');
 assert.match(operations.saved[1].message,/Worth a look: the email and the website do not match; the address has no US state and ZIP code; the organization may supply people/);
 assert.match(operations.saved[1].message,/^Came from: google \/ labs bgclid:abc\/b$/m);
 for(const patch of [{adult:false},{laboratory_use:undefined},{no_resale_for_use:'yes'},{organization_type:'Personal'},{research:'short'}])
  assert.equal((await send('lab_account=apply',{...form,...patch},{db:db(user(null))})).code,400);
});
test('stated use on a person, or an earlier no from the owner, still waits for a person',async()=>{
 for(const [research,person] of [['I want to inject it for fat loss and healing.',user(null)],['For personal use at home, to help with recovery.',user(null)],[form.research,user('declined')]]){
  const database=db(person),operations=inbox();
  assert.equal((await send('lab_account=apply',{...form,research},{db:database,operations})).body.status,'pending',research);
  assert.equal(database.calls[0][1].app_metadata.lab_account.automatic,undefined);
  assert.match(operations.saved[0].message,/Needs your decision/);assert.equal(operations.closed.length,0);
 }
 for(const research of ['HPLC method work: injection volume, column load and recovery.','Binding assays in human cell lines and patient-derived samples.'])
  assert.equal((await send('lab_account=apply',{...form,research},{db:db(user(null)),operations:inbox()})).body.status,'approved',research);
});
test('a buyer without a login applies in one form and gets one email',async()=>{
 const apply=async(body,person,created=false)=>{
  const mail=[],saved=[],limits=[],database=db(person);
  database.auth.admin.generateLink=async({type})=>({data:{user:person,properties:{hashed_token:'token',verification_type:created?'signup':type}},error:null});
  const res=response();
  await handle({method:'POST',url:'/',headers:{origin:headers.origin,'content-type':'application/json','x-real-ip':'203.0.113.9'},body},res,new URLSearchParams('lab_account=apply'),
   {env,db:database,rateLimit:async(_,key)=>limits.push(key),sendEmail:async m=>mail.push(m),
    operations:{storeRequest:async(_,x)=>saved.push(x),deliverRequest:async()=>{},requestDetail:async()=>({request:{status:'resolved'}})}});
  return {res,mail,saved,limits,set:database.calls.filter(([,patch])=>patch.app_metadata)};
 };
 const fresh=(status,email='chem@example.edu')=>user(status,{email,email_confirmed_at:null});
 const first={...form,email:' Chem@Example.edu ',next:'/checkout'};
 const approved=await apply(first,fresh(null),true);
 assert.deepEqual([approved.res.code,approved.res.body],[200,{status:'sent'}]);
 assert.deepEqual(approved.limits,['account-link-address:203.0.113.9','account-link:chem@example.edu']);
 assert.equal(approved.set[0][1].app_metadata.lab_account.status,'approved');
 assert.equal(approved.mail.length,1);assert.match(approved.mail[0].subject,/is approved$/);
 assert.match(approved.mail[0].text,/token_hash=token&next=%2Fcheckout/);
 assert.doesNotMatch(approved.mail[0].text+approved.mail[0].html,/Example Lab/,'the email repeats nothing typed into the form');
 const free=await apply({...first,email:'chem@gmail.com'},fresh(null,'chem@gmail.com'),true);
 assert.equal(free.set[0][1].app_metadata.lab_account.status,'approved','no organization address is needed');
 const waiting=await apply({...first,research:'I will inject it myself, for my own health.'},fresh(null),true);
 assert.deepEqual(waiting.res.body,{status:'sent'});
 assert.equal(waiting.set[0][1].app_metadata.lab_account.status,'pending');assert.match(waiting.mail[0].subject,/application$/);
 // Same answer for an address with a login, and nothing on that login changes.
 for(const person of [user(null),user('approved'),user('declined'),fresh('declined')]){
  const known=await apply(first,person);
  assert.deepEqual([known.res.body,known.saved.length,known.set.length,known.mail.length],[{status:'sent'},0,0,1]);
  assert.match(known.mail[0].subject,/already have/);
 }
 const repeat=await apply(first,fresh('pending'));
 assert.deepEqual([repeat.saved.length,repeat.set.length],[0,0]);assert.match(repeat.mail[0].subject,/application$/);
 const robot=await apply({...first,fax:'1'},fresh(null),true);
 assert.deepEqual([robot.res.body,robot.mail.length,robot.saved.length],[{status:'sent'},0,0]);
 assert.equal((await apply({...first,email:'nobody'},fresh(null))).res.code,400);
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
 // Taking access away from an approved account says so.
 const gone=[],closing=db(user('approved'));
 await send('lab_account=admin',{id:uid,status:'declined'},{db:closing,assertAdmin:async()=>{},sendEmail:async m=>gone.push(m),operations:inbox()});
 assert.equal(closing.calls[0][1].app_metadata.lab_account.status,'declined');assert.match(gone[0].subject,/is closed$/);
 const list=await send('lab_account=admin&status=pending',undefined,{db:db(user('pending')),assertAdmin:async()=>{}},'GET');
 assert.equal(list.body.accounts.length,1);assert.equal(list.body.complete,true);
});
