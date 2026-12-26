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
const {onAPerson}=require('../lib/stated-use');
test('a research text that describes use on a person waits, and ordinary laboratory text does not',()=>{
 for(const text of [
  "We will use these peptides on patients at our clinic for fat loss.",
  "We will administer the peptides to patients in our weight loss clinic",
  "We inject patients with semaglutide",
  "Our med spa injects clients with peptides",
  "For human consumption, to help with weight loss",
  "I plan to take BPC-157 daily to heal my shoulder injury",
  "Self-administration for injury recovery",
  "Human use: subcutaneous injection for tendon repair",
  "I want to inject it for fat loss and healing.",
  "For personal use at home, to help with recovery.",
  "I will inject it myself, for my own health.",
  "I want to lose weight and heard this works well.",
  "To help me lose weight before my wedding in June",
  "I am going to use it on myself to see if it works",
  "Looking for peptides for my knee injury and general healing",
  "We sell them to athletes who want faster recovery",
  "We provide peptides to patients at our practice",
  "I am a biohacker exploring longevity peptides",
  "We are a wellness clinic using them with our patients",
  "I would like to try this on my wife and me",
  "To treat patients with obesity at our clinic",
  "Peptides for our weight loss patients at the clinic",
  "It helps people lose weight, so we stock it for the gym",
  "We are not a clinic, but I will inject it for recovery",
  "I take semaglutide weekly and need a cheaper source",
  "Dosing clients who want to build muscle",
  "I will be injecting this for muscle growth and fat loss",
  "We give patients injections of semaglutide each week",
  "Subcutaneous injections for tendon repair",
  "For my own body, to recover faster from training",
  "We dispense to patients through our telehealth service",
  "I use it on me every day for joint pain",
  "Not only for lab work but also for personal use",
  "I'm taking tirzepatide weekly for weight loss and need more",
  "Planning to run a 12 week cycle for fat loss and muscle",
  "My doctor stopped my prescription so I need another source of semaglutide",
  "Research on myself for anti aging",
  "I want this for my husband who has a bad back",
  "Our patients get weekly injections as part of our program",
  "Weight loss for me and my wife",
  "We offer peptide therapy to our clients",
  "Peptide therapy for my patients",
  "trying to get rid of belly fat and get lean",
  "I need it for tendonitis in my elbow",
  "Clients at our medspa receive these weekly",
  "We are going to inject our members with it",
  "I have an old injury in my shoulder and want to heal it",
  "We compound these for patients",
  "Used for injecting into people for skin rejuvenation",
  "I will use this for bodybuilding",
  "It is for my personal research on weight loss, I will inject once a week",
  "Our clinic prescribes peptides to patients for weight loss",
  "Using for healing my torn rotator cuff",
  "I am using it to recover from surgery",
  "I tore my hamstring and a friend told me this speeds up healing",
  "My wife and I want to try it for weight loss",
  "We run a hormone clinic and patients receive weekly shots from us",
  "Looking to cut body fat before summer, I have used it before",
  "I need something for my gut issues and sleep",
  "We offer IV and peptide treatments to clients",
  // Approved by mistake in the last release: a "no" next to the statement, a wish to lose weight, the buyer's own injections, and people named plainly.
  "For personal use and not for resale.",
  "Not for resale, for personal use only.",
  "I will not resell it, it is only for personal use.",
  "I cannot get a prescription and plan to inject it myself.",
  "My doctor won't prescribe it so I want to use it on myself.",
  "I am not a lab and plan to use this on myself for weight loss.",
  "I do not have a lab, just personal use for recovery.",
  "I will use them on myself and not on anyone else.",
  "Trying to lose weight, nothing else has worked for me.",
  "Looking to lose weight and keep it off.",
  "Need help to lose weight after my second baby.",
  "To lose weight and build muscle.",
  "Resale to individuals who want to lose weight.",
  "I inject it once a week and want a source with real HPLC reports.",
  "I need high purity tirzepatide because I inject it every week.",
  "I will inject into my knee twice a week until the pain is gone.",
  "I will use it on my shoulder, which has been hurting for a year.",
  "I plan to use it myself at home.",
  "I want to take it myself and see what happens.",
  "I'd like to inject BPC-157 into my knee.",
  "For injection into my stomach once a week",
  "For use by our patients under a doctor's supervision.",
  "Our patients need an affordable alternative to Wegovy.",
  "We are a med spa and need a supplier of tirzepatide for our clients.",
  "I coach bodybuilders and they use these for recovery between shows.",
  "Used by our athletes for faster recovery after competition.",
  "We plan to study the effects of BPC-157 in volunteers with knee pain.",
  "I would like to lose 30 pounds before the summer.",
  "I have been on semaglutide for six months and my pharmacy ran out.",
  "We will be giving weekly shots to people enrolled in our weight program.",
  "For our patients at the wellness clinic.",
 ])assert.equal(onAPerson(text),true,text);
 for(const text of [
  "We inject them into an HPLC-MS to confirm identity and purity.",
  "we inject it onto a C18 column for purity analysis",
  "LC-MS method work: we will inject these at three concentrations",
  "We will use them on my HPLC instrument",
  "I run the peptide synthesis core myself",
  "Reference standards for analytical chemistry, not for human use.",
  "These are not for human or animal use. We run stability studies.",
  "HPLC method work: injection volume, column load and recovery.",
  "Binding assays in human cell lines and patient-derived samples.",
  "We will never administer these to people or animals.",
  "We test samples for clients in the pharmaceutical industry",
  "Contract laboratory: clients send us vials and we test purity by HPLC",
  "We use the peptides on human cell cultures to study receptor binding",
  "Human GLP-1 receptor binding assays in transfected CHO cells",
  "We inject samples from clients onto a C18 column",
  "We inject client samples on our LC-MS every week",
  "Human use is strictly prohibited in our laboratory",
  "Nothing will be used on patients. Calibration standards only.",
  "I take aliquots daily and measure degradation by HPLC",
  "To improve my recovery rates on the SPE column",
  "I need to fix my back pressure problem with a new column method",
  "Studying wound healing in a mouse model with subcutaneous injections",
  "I inject them for purity analysis on an Agilent 1260 HPLC",
  "We supply reference materials to laboratory customers",
  "Testing for degradation, no human consumption or personal use",
  "In vitro study of weight loss related receptors in adipocytes",
  "Mice lose weight in our diet model and we compare peptides",
  "For our own use in the analytical laboratory",
  "We do not treat patients. We develop ELISA methods.",
  "Diagnostic assay development using patient serum samples",
  "Non-human use only, stability testing of lyophilized peptides",
  "We provide data to clients in the biotechnology sector",
  "Teaching students in our department to use a mass spectrometer",
  "We purchase these for my research group at the university",
  "I will test them on the mass spectrometer myself",
  "Peptide mapping for customers who need third-party purity data",
  "We test each vial our customers send in for identity",
  "Evaluation of skin models for my skin tissue research project",
  "The materials will not be given to patients, athletes or any other people",
  "I use this in my lab for method validation and reference standards",
  "Our clients are pharma companies. We quantify peptides in plasma from patients by LC-MS.",
  "We characterize synthetic peptides by mass spectrometry and publish the methods.",
  "Our laboratory studies peptide aggregation kinetics under stress conditions.",
  "Developing a validated impurity method for a pharmaceutical customer.",
  "Cell signalling work in HEK293 cells expressing human receptors",
  "Pharmacokinetics in rats after subcutaneous injection, under IACUC approval",
  "Quality control comparison of peptide suppliers for our procurement team",
  "We are a CRO that supports people developing new peptide drugs",
  "Incoming material identity testing. Nothing leaves the lab.",
  "Our customers are universities; we supply reference standards to them",
  "We use peptides to calibrate instruments used by hospital laboratories",
  "I am a graduate student and my thesis is about peptide stability",
  "We evaluate cosmetic ingredients in reconstructed human epidermis models",
  "Weight loss drug analogs: we compare degradation profiles by LC-MS",
  "Our team takes daily readings of peptide concentration in buffer",
  "Receptor binding of incretin analogs in membrane preparations",
  "We test for endotoxin and sterility on behalf of clients",
  "Used as a positive control in a competitive ELISA",
  "To study tendon fibroblast migration in vitro",
  "We run a teaching lab and students practice reconstitution technique",
  "We use this on our own HPLC to train new analysts",
  "Reference material for forensic drug testing in seized samples",
  "Our lab tests supplements for people who sell them",
  "Stability of peptides in human serum at 37 C",
  "For use in the lab only; we do not inject anyone",
  "We help customers verify the purity of what they bought",
  "Method transfer between two sites for a peptide drug substance",
  "We need small vials for an undergraduate chemistry course",
  "Our group works on antimicrobial peptides against resistant bacteria",
  "Blind proficiency testing across five laboratories",
  "My lab manager asked me to order materials for method work",
  "I manage purchasing for the core facility and order for several groups",
  "We make labelled peptides and need unlabelled comparison lots",
  "Peptide solubility tests in different buffers for our project",
  "Comparing vial fill weight between suppliers for our own records",
  "We measure how fast peptides break down in simulated gastric fluid",
  "I am setting up a new mass spec lab and need test compounds",
  "Bench research on tissue repair signalling pathways in fibroblasts",
  "We are a distributor to university laboratories and hospitals",
  "Our company develops test kits; we need raw peptides for development",
  "We work with clients on early stage discovery programs",
  "Muscle cell differentiation work in C2C12 myotubes",
  "Training technicians in reconstitution, dilution and pipetting",
  "Our interest is in the shelf life of reconstituted vials when stored cold",
  // Held by mistake in the last release: animal work, work before a trial, and laboratories that test what others give to patients.
  "Rat self-administration experiments with ghrelin antagonists.",
  "Research for a self-administration study in rats",
  "Reference standards for a bioanalytical method that will support human trials.",
  "Preclinical work before human trials of our lead compound.",
  "We test commercial products labelled for human use against their label claim.",
  "In the lab I inject them into Xenopus oocytes.",
  "Structure and activity research to find therapies for patients with rare diseases.",
  "Potency testing for compounding pharmacies, who send us injections they prepare for patients.",
  "We verify doses in vials for clients before they publish label claims.",
  "We research new ways of treating patients with type 2 diabetes, working only with cell lines.",
  "I take pH twice per day during the stability run.",
  "We test products sold for human use for contaminants.",
 ])assert.equal(onAPerson(text),false,text);
 const long=Date.now();for(const part of ['use it on my ','our our our ','i take a b ','inject ','not '])onAPerson(part.repeat(300).slice(0,1500));
 assert.ok(Date.now()-long<500,'The longest allowed text is read quickly.');
});
test('a declined, revoked or waiting lab does not come back through a second login',async()=>{
 const second='33333333-3333-4333-8333-333333333333';
 const send2=async(old,email,organization='Another Lab')=>{
  const person=user(null,{id:second,email}),database=db(person),operations=inbox();
  database.auth.admin.listUsers=async()=>({data:{users:[person,old]},error:null});
  const res=await send('lab_account=apply',{...form,organization},{db:database,operations});
  return [res.body.status,operations.saved[0].message];
 };
 const revoked=email=>user('declined',{email}),waiting=email=>user('pending',{email});
 for(const [old,now] of [[revoked('a.chemist@gmail.com'),'achemist+2@googlemail.com'],[revoked('lab@example.edu'),'LAB+new@example.edu'],
   // A held application is not a yes either: the same person with neutral words and another address waits too.
   [waiting('mary@gmail.com'),'mary+lab@gmail.com']]){
  const [status,message]=await send2(old,now);
  assert.equal(status,'pending',now);assert.match(message,/Needs your decision: this mailbox already has an account that was declined or revoked, or is still waiting\./);
 }
 // A revoked lab that signs in and applies again is waiting, no longer declined. Its other addresses wait with it.
 const again=revoked('jdoe@gmail.com'),store=db(again);
 store.auth.admin.updateUserById=async(id,patch)=>{Object.assign(again,patch);return {error:null};};
 assert.equal((await send('lab_account=apply',form,{db:store,operations:inbox()})).body.status,'pending');
 assert.equal(labStatus(again),'pending');
 assert.equal((await send2(again,'jdoe+2@gmail.com'))[0],'pending');
 // A colleague at the same organization is let in, and the owner is told.
 for(const [old,now,organization] of [[revoked('lab@example.edu'),'other@example.edu','Another Lab'],[revoked('lab@example.edu'),'other@gmail.com','LAB, Inc.'],[waiting('lab@example.edu'),'other@example.edu','Another Lab']]){
  const [status,message]=await send2(old,now,organization);
  assert.equal(status,'approved',now);assert.match(message,/Worth a look: .*an account for this organization was declined or revoked before, or is still waiting\./);
 }
 for(const old of [revoked('someone@gmail.com'),waiting('someone@gmail.com'),user('approved',{email:'b.chemist@gmail.com'})]){
  const [status,message]=await send2(old,'b.chemist@gmail.com');
  assert.equal(status,'approved');assert.doesNotMatch(message,/declined or revoked/);
 }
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
  assert.match(known.mail[0].subject,/already have/);assert.match(known.mail[0].text,/This application was not saved/);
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
 // Somebody who never opened the first email has no password, so this email carries a link to choose one.
 const letters=[],unopened=db(user('pending',{email_confirmed_at:null}));
 unopened.auth.admin.generateLink=async({type})=>({data:{user:user('pending',{email_confirmed_at:null}),properties:{hashed_token:'fresh',verification_type:type==='magiclink'?'signup':type}},error:null});
 const opened=await send('lab_account=admin',{id:uid,status:'approved'},{db:unopened,assertAdmin:async()=>{},sendEmail:async m=>letters.push(m),operations:inbox()});
 assert.equal(opened.body.email_sent,true);assert.equal(letters.length,1);assert.match(letters[0].subject,/is approved$/);
 assert.match(letters[0].text,/account\/password\?token_hash=fresh&next=%2Fpeptides/);
 const list=await send('lab_account=admin&status=pending',undefined,{db:db(user('pending')),assertAdmin:async()=>{}},'GET');
 assert.equal(list.body.accounts.length,1);assert.equal(list.body.complete,true);
});
