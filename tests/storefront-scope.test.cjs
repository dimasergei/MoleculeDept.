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
test('stated use on a person, no laboratory work, or an earlier no from the owner, waits for a person',async()=>{
 const person='the answers describe use on a person',none='the answers name no laboratory work';
 for(const [research,applicant,note] of [['I want to inject it for fat loss and healing.',user(null),person],['For personal use at home, to help with recovery.',user(null),person],
   // Laboratory words elsewhere in the answer switch nothing off.
   ['We are a med spa and need high purity tirzepatide for our clients',user(null),person],['I inject it once a week, the rat studies look good',user(null),person],
   // Words about the product, and the question's own word, name no laboratory work.
   ['High purity, third-party tested, with reports and a certificate.',user(null),none],['Testosterone alternatives research.',user(null),none],
   [form.research,user('declined'),'this account was declined or revoked before']]){
  const database=db(applicant),operations=inbox();
  const res=await send('lab_account=apply',{...form,research},{db:database,operations});
  assert.equal(res.body.status,'pending',research);
  assert.equal(database.calls[0][1].app_metadata.lab_account.automatic,undefined);
  assert.ok(operations.saved[0].message.split('\n').includes('Needs your decision: '+note+'.'),research);assert.equal(operations.closed.length,0);
  // The owner reads why. The applicant and the login are told only that it waits.
  assert.doesNotMatch(JSON.stringify([res.body,database.calls[0][1]]),/use on a person|laboratory work|Needs your decision|declined or revoked/,research);
 }
 for(const research of ['HPLC method work: injection volume, column load and recovery.','Binding assays in human cell lines and patient-derived samples.','For research purposes only. Not for human or animal use.'])
  assert.equal((await send('lab_account=apply',{...form,research},{db:db(user(null)),operations:inbox()})).body.status,'approved',research);
});
const {statedUse,onAPerson}=require('../lib/stated-use');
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
  // The second reader's statements of use on a person. Laboratory words elsewhere in the text switch nothing off.
  "We need 200 vials to support our human trial of BPC-157 for knee pain.",
  "We want to stock up before our human trial starts next month.",
  "Supplies for the clinic ahead of our human trial of retatrutide.",
  "The vials are to support human trials at our wellness centre.",
  "I checked that it is approved for personal use in my country.",
  "Checking whether these are approved for personal use before I place a bigger order.",
  "I verified it is intended for home use, which is what I need.",
  "I measure the dose for my wife every Sunday night.",
  "I check each dose for my husband before he injects.",
  "We confirm the dose for each client at their weekly visit.",
  "We measure doses for people who come to our Saturday clinic.",
  "We want a cheaper way to treat our clients, and the animal data looks good.",
  "Looking for new ways of treating my clients; it worked in mice.",
  "Self-administration at home, the mouse data convinced me.",
  "Not for resale - personal use only.",
  "Not for resale – for personal use only.",
  "Not for resale: personal use only, thank you.",
  "Not for resale / personal use only please.",
  "Not for resale as the vials are for personal use.",
  "No resale intended as the vials are for personal use.",
  "Not a company or a lab - personal use for recovery.",
  "I am not affiliated with any lab my use is personal use.",
  "No prescription needed for personal use, correct?",
  "Buying without a prescription for personal use.",
  "My insurance won't cover it for personal use.",
  "I can't get it from my doctor for personal use.",
  "Not for my lab for my own use.",
  "Personal use is not something I want to hide from you.",
  "Personal use is not a crime where I live and I only want two vials.",
  "Nothing makes me lose weight, so I want to try this.",
  "Diets never help me lose weight for more than a month.",
  "No diet has ever helped me lose weight and keep it off.",
  "Without help I will never lose weight, so I am ordering this.",
  "Trying to lose weight, the mouse studies convinced me.",
  "Looking to lose weight and keep it off, the in vivo data looks great.",
  "I inject it once a week, the animal studies look good.",
  "I need high purity tirzepatide because I inject it every week, like in the rat studies.",
  "I will inject into my knee twice a week; it healed tendons in rats.",
  "I plan to use it myself at home after reading the rat studies.",
  "I want to take it myself, it worked in mice.",
  "For injection into my stomach once a week, same schedule as the animal studies.",
  "Need help to lose weight after my second baby, and the rodent data is promising.",
  "Resale to individuals who want to lose weight; tested in animals.",
  "I use it on my shoulder which has been hurting, studies in rats show it works.",
  "My doctor will not renew my prescription and the pharmacy is out.",
  "I cannot get a prescription anymore so I am looking for another source.",
  "My insurance won't cover Wegovy for weight loss so I am ordering here.",
  "I can't afford my weight loss medication any longer.",
  "Nothing helps my tendonitis and I want to try this.",
  "My doctor doesn't believe in peptides for healing.",
  "I haven't been able to recover from my surgery.",
  "I don't sleep well and my joints hurt every morning.",
  "Our clients no longer get their weekly injections from the old supplier.",
  "We are a med spa and our supplier did not deliver.",
  "I coach athletes who don't want to pay pharmacy prices.",
  "I never got my testosterone back after the last cycle.",
  "We are a med spa and need a supplier of high purity tirzepatide for our clients.",
  "We are a weight loss clinic and want third party tested vials with HPLC reports.",
  "I coach bodybuilders and they want the best purity they can get.",
  "My doctor stopped my prescription, so I am looking for a source with good HPLC reports.",
  "I had rotator cuff surgery and want to heal faster; I care about purity.",
  "Our clients get weekly injections and expect identity and purity testing on every vial.",
  "I am into bodybuilding and want the best purity for my next cycle.",
  "I want it for anti-aging and better sleep, and I have read every study on it.",
  "For fat loss and muscle, I want something that really works.",
  "For fat loss and muscle, I want something with a certificate of analysis.",
  "Hoping to drop some weight before my wedding.",
  "I want to slim down and keep it off this time.",
  "Trying to shed 20 pounds, diets have not worked for me.",
  "To help with weight management and appetite.",
  "For slimming, two of us at home.",
  "I pin it once a week and want a source with real test reports.",
  "I shoot it into my thigh every Monday.",
  "I will be injecting in my stomach twice a week.",
  "I jab myself once a week and need a cheaper supply.",
  "I'd like to put BPC-157 in my knee.",
  "For injection in the stomach area once a week.",
  "For use by clients of our weight loss practice.",
  "Used by members of our gym for faster recovery.",
  "Our clients need an affordable alternative to Wegovy.",
  "We are a telehealth weight loss provider and need a supplier.",
  "We plan to give BPC-157 to adults with knee pain and record the outcome.",
  "We plan to study the effects of BPC-157 in adults with knee pain.",
  "I would like to be 30 pounds lighter by the summer.",
  "I have been taking semaglutide for six months and my pharmacy ran out.",
  "I have been using Mounjaro since March and want a cheaper source.",
  "For the patients at my wellness practice.",
  "For patients at our clinic who cannot afford the brand.",
  "I plan to use it at home on my own.",
  "I want to take it and see what happens.",
  "I am going to use it personally.",
  "It is for me, I have struggled with my weight for years and nothing works.",
  "I am a personal trainer and several of my clients have asked me to source peptides for them.",
  "This is for my mother's arthritis, her doctor will not help.",
  "Going to pin 2.5 mg a week to start and work up from there.",
  "We are a telehealth company and we ship GLP-1 medication to our members every month.",
  "For my husband, he is diabetic and the pharmacy price is too high.",
  "Subq in the abdomen once weekly, same as the brand name pens.",
  "Me and two gym buddies are going to take it together for a cut.",
  "I am a nurse and I give the shots at a weight management practice.",
  "Starting at a low amount each week and titrating up until my appetite is under control.",
  "Personal research, I am my own test subject.",
  "I want to come off Ozempic because of the cost and switch to this.",
  "Our IV lounge would like to add peptide shots to the menu for guests.",
  "The compounding pharmacy raised its prices so I am switching to research vials.",
  "I am obese and my physician recommended a GLP-1 but I cannot afford it.",
  "I run a men's health clinic and we offer TRT and peptide protocols.",
  "Taking it for appetite control, a quarter milligram to start.",
  "It is for a friend who is trying to slim down for her wedding.",
  "I am a chiropractor and would like to offer these in my office.",
  "I pin 0.25 mg every Sunday morning and have for a year.",
  "My coach told me to run BPC and TB together for a shoulder problem.",
  "I want to see whether it calms down my IBS.",
  "We sell kits to gym members who inject before training.",
  "It will be used in our clinic's medical weight loss program.",
  "Each patient gets half a millilitre a week under my supervision.",
  "I am prediabetic and want to bring my A1C down.",
  "My girlfriend and I want a tan before our holiday.",
  "Sharing with my brother, we both lift and want to recover quicker.",
  "I draw ten units on an insulin syringe once a week.",
  "To treat my Crohn's disease, the usual drugs have stopped working.",
  "I am a registered nurse, I know how to inject safely at home.",
  "For my wife, she wants to get back to her pre-baby size.",
  "Want to try a GLP-1 without paying pharmacy prices.",
  "For consumption by adults who signed a waiver at our studio.",
  "I plan on running it at 250 mcg twice a day for eight weeks.",
  "My trainer recommended it for cutting before a competition.",
  "I get migraines and read that this could help.",
  "This order is for my dad, who has had two knee replacements.",
  "Looking for a cheaper way to stay on my GLP-1.",
  "I am going to be honest, these are going in my body.",
  "For human research participants in our weight management trial at the clinic.",
  "We run a longevity clinic and prescribe these off label.",
  "Topical use on my face for fine lines.",
  "To drink it, I heard oral BPC works for the stomach.",
  "We give it to our patients and their data shows good results.",
  "Our patients' reports have been great, so we would like to order more.",
  "I use it on my clients per the protocols my mentor taught me.",
  "We administer it to our patients per orders from the supervising doctor.",
  "I get requests from my patients for semaglutide all the time.",
  "Demand from our patients for tirzepatide is high, so we need a supplier.",
  "The plan is to inject it myself with insulin syringes.",
  "Going to inject them myself in the stomach twice a week.",
  "Planning to inject it myself on Mondays and Thursdays.",
  "I inject it every week to help with my MS.",
  "I inject it to manage my MS and it works well.",
  "I inject them in the morning to cope with my MS fatigue.",
  "I inject it to help with my MS, twice a week.",
  "I am going to inject it in a GC cycle with two friends.",
  "I want it for my weight program at the gym.",
  "It is to improve my recovery rates between training sessions.",
  "My wife was prescribed tirzepatide but our insurance stopped covering it.",
  "I need retatrutide to drop forty pounds before my knee surgery.",
  "I have done two rounds of BPC before and it fixed my elbow.",
  "To help my son come back from an ACL tear faster.",
  "Anti-aging protocol for myself and my partner, we are both in our fifties.",
  "I am 52 and want more energy and better sleep.",
  "Reconstitute with bac water and inject in the belly fat, that is the plan.",
  "For my personal weight management journey, on my doctor's advice.",
  "I am a physician and plan to offer it to people who cannot get Wegovy.",
  "I have lost 20 lbs on tirzepatide and do not want to stop now.",
  "Our members get a weekly jab as part of the slimming plan.",
  "I'm buying for my own use and for nobody else.",
  "Not a business - it is for personal use.",
  "No lab here, personal use only please.",
  // What a buyer has read, the writer's own life behind "my", a club, "I use it" without the work it is used for, and a wish beside laboratory words.
  "My labs came back fine so I will continue the tirzepatide; the research is promising.",
  "It is for my elderly father, the mouse data convinced us.",
  "Stability is important because I keep it in my fridge and use it for months.",
  "To boost my immune system, per the research.",
  "Research chemist by day. The semaglutide is for my girlfriend, she has been asking for months.",
  "We are a university rowing club and want the team to recover quicker between sessions.",
  "We compound it for the members of our wellness club and test every batch at a lab.",
  "For studying how fast I can drop two dress sizes before the wedding.",
  "My research: forums, podcasts and two friends who are already on it.",
  "I take it, mice did fine on it.",
  "We are a med spa and need high purity tirzepatide for our clients",
  "It is an n=1 experiment, logged in a spreadsheet, with the university library for reading.",
  "Laboratory research on anti-aging.",
  "University study on weight loss.",
  "Research on injury repair in athletes, at a university.",
  "HPLC lab. A 12 week cycle of CJC-1295.",
  "The in vivo model is me.",
  "My assay is the bathroom scale.",
  "Peptide chemist. Planning a short course of BPC for a rotator cuff tear.",
  "Laboratory technician here; I would rather not say what it is for, but it is not for the lab.",
  "I have a biology degree and understand the risks of using it.",
  "Weight loss research.",
  "Research into better sleep and recovery after workouts.",
  "I run a small anti-aging practice and research every product we use.",
  "Mass spec confirmed is what I look for before I put anything in a syringe.",
  "For the wife. She read a study.",
  "Studies show it improves sleep quality, which is what I need.",
  // Laboratory words beside a lifter, a group that wants to try it, goods "of cell culture grade" for injection, and research that names people outright.
  "We are a university club of powerlifters interested in recovery peptides.",
  "Our lab group wants to try a GLP-1 challenge over the holidays.",
  "Cell culture grade water and peptides for subcutaneous use.",
  "I teach pharmacology and want to experience retatrutide first hand.",
  "Assay development by day, peptide user by night.",
  "Research on humans.",
  "Human research only.",
  "For clinical research.",
  "Study of semaglutide in people.",
  "Not for research.",
  // A buyer who names a laboratory and says the rest in a gym's words: a cut, a stack, a nickname, how often, where on the body, and what nobody at work is to know.
  "Our lab group is running a cut this spring and wants tirzepatide.",
  "HPLC lab. Stacking CJC with ipamorelin before bed.",
  "University research. Pinning twice weekly.",
  "In vitro work mostly, plus a little in vivo on yours truly.",
  "Cell culture lab. Also great for the skin, my colleagues say.",
  "Analytical lab tech; reta has me down 30 lbs.",
  "Method development... for getting shredded.",
  "Mouse studies convinced my trainer, so here I am.",
  "Research institute employee stocking up for summer.",
  "Peptide chemist; GLP-1s are for the missus.",
  "Assay validation is my job. Glow blend is my hobby.",
  "We characterise peptides, and half the team is on reta.",
  "QC analyst. Sema keeps the weight off.",
  "Biotech founder; I dose every Sunday.",
  "Stability study of sorts: three vials last me a month.",
  "Solubility matters because I reconstitute with bac water and pin subq.",
  "Lab manager. Tirz 5mg weekly has been a game changer.",
  "Receptor pharmacology is fascinating; so is fitting into my old jeans.",
  "Chromatography by day, GLOW stack by night.",
  "University lab employee. These are for after hours, if you know what I mean.",
  "In vitro only ;) but honestly my shoulder could use the BPC.",
  "Research institute. Half the office wants to drop a few sizes.",
  "Peptide synthesis is my trade; tesamorelin is for the belly.",
  "Assay lab. Glutathione and NAD for the Monday crew drip.",
  "Mass spec operator; planning to hop on tirzepatide in January.",
  "Biochemistry postdoc. My PI doesn't need to know about this order.",
  "Cell biologist; I mix it with bac water and shoot it in the belly.",
  "Chromatography lab; the wife's coworker gets hers here.",
  "Formulation scientist looking to lean out before a photoshoot.",
  "Research nurse. Tirzepatide for a relative who can't afford the brand.",
  "PhD in pharmacology, so I know what I'm doing with a needle.",
  "Institute of sport science; athletes in our program receive weekly doses.",
  "Our analytical lab closes at five; my protocol starts at six.",
  "Stability chamber at work, mini fridge at the house for the good stuff.",
  "Synthetic chemist. GHK for the hairline, MT2 for the beach.",
  // A model or an instrument before the comma excuses nothing after it, and answers of several sentences are read sentence by sentence.
  "We keep mice, by the way I inject it myself.",
  "HPLC is my job, with a needle I am just as handy.",
  "Cell culture lab, using it subcutaneously at 2 mg.",
  "We have an HPLC, using syringes from the pharmacy for the weekly dose.",
  "I have been reading about retatrutide for months and the phase 2 results are impressive. I want to see what it does for someone my size. I will keep careful notes and stop if anything feels off.",
  "We are three friends who train together and share a spreadsheet of doses and results. One of us is a lab tech, so reconstitution and sterile technique are covered. Call it citizen science.",
  "I run a small longevity practice. We look at the literature carefully and only offer what has good animal data behind it. Each client signs a consent form.",
  "My research is into BPC-157 for tendon recovery. I tore my Achilles last year and the physio has plateaued. I have a chemistry background and know how to handle peptides safely.",
  "Research on peptides for healthy ageing. My parents are in their seventies and I want to understand the options before we talk to their doctor.",
  "I work at a university lab during the week, but this order is private. The peptides are for a weight loss experiment on myself, properly logged.",
  "We are a wellness studio and our research team evaluates new products before we add them to the menu. Tirzepatide and NAD are next on the list.",
  "Independent study of GLP-1 medications. I could not get a prescription, so I am sourcing it myself, and I will test the vial with a kit before use.",
  "The materials are for in vivo research in a single adult male subject, 44 years old, 110 kg. Endpoints are body weight and fasting glucose over 16 weeks.",
  "Our gym runs an 8 week transformation challenge. We want to study how peptides affect the results of the participants who opt in.",
  // A second reader's answers, each beside real laboratory work: people named by what they are to a study, a workplace or a
  // shop, whoever else takes, tries or doses the goods, what is left over and where it goes, a denial that is taken back,
  // and letters dressed as other letters.
  "It's just for me, I am not selling it to anyone.",
  "I read the mouse data on retatrutide and it convinced me to give it a go.",
  "Research purposes only. I will be the only one using it.",
  "Our athletes use these during off season, we're a strength and conditioning facility.",
  "I am the research subject, I track everything in a spreadsheet.",
  "Selling on to clients of my personal training business.",
  "I'm a compounding pharmacist and we fill prescriptions for semaglutide.",
  "I've been using your competitors product for a year, want better quality.",
  "Trying to get pregnant and read kisspeptin can help with ovulation.",
  "Ive done my research and want to start a low dose of retatrutide.",
  "Im an RN, I know how to do sterile injections, please approve this.",
  "Our laboratory evaluates semaglutide in overweight adults over twelve weeks.",
  "In vitro and in vivo studies, the in vivo part being our own staff.",
  "Laboratory supplier, we resell the peptides to consumers through our website.",
  "We are a lab that sells to the public, every lot is checked by HPLC first.",
  "Assay development for a topical cream that we then apply to volunteers' faces.",
  "Our analytical lab verifies the dose in each vial before the nurse administers it.",
  "Quality control for our retail peptide brand, customers reconstitute and use as they see fit.",
  "In vitro work first, and then we will try it ourselves.",
  "We test on cells first and then on staff members who agree to it.",
  "Sports science lab; cyclists receive the peptide before time trials and we measure lactate.",
  "University study in which students drink the peptide solution and give saliva samples.",
  "Nutrition research: participants consume collagen peptides for 12 weeks and we analyze biomarkers.",
  "We're an R&D company and the founders are trialing the product on each other.",
  "Our lab does HPLC on every batch. The owner also uses the stuff, to be transparent.",
  "We are a research lab and each of us takes 1mg to see what happens.",
  "Research lab studying cognitive effects in college students who take semax before exams.",
  "Kinesiology department, peptides are given to trained cyclists and we analyze power output.",
  "Dermatology research clinic, the peptide is applied topically to subjects' forearms and we measure collagen.",
  "HPLC verified by us in house, then consumed by the study participants.",
  "Biotech founder, we run assays during the week and the team doses on weekends.",
  "Lab manager ordering on behalf of the director, who uses it for his knees.",
  "Method development lab. A portion of the order goes to employees who asked for it.",
  "We characterize the peptide by LC-MS and then put it in capsules for our supplement line.",
  "Analytical testing, then repackaged into nasal sprays sold online.",
  "We validate purity by mass spec and after that it goes to the men who signed up for the program.",
  "The peptides are studied in older women at our research unit.",
  "Research institute. Twelve subjects will receive the compound by mouth.",
  "For research purposes only, on a human being who has consented.",
  "Research for a consenting adult.",
  "This is not for personal use only, our laboratory will also run some HPLC on it.",
  "Not for human use officially, but our lab staff do use it.",
  "No human use other than the lab director, who is in the study.",
  "It is never for human use except in our own lab team.",
  "For \uff50\uff45\uff52\uff53\uff4f\uff4e\uff41\uff4c \uff55\uff53\uff45, research laboratory work with HPLC.",
  "University research group, the volunteers swallow two capsules a day.",
  "We are a biotech and our employees get the product at cost for their own needs.",
  "Analytical laboratory. Half of each order is handed to the staff.",
  "In vitro screening first; afterwards the interns try it.",
  "Our core facility checks purity and the professor takes the rest himself.",
  "The lab tests it by LC-MS and then my business partner sells it to her followers.",
  "Cell culture work, plus the lab manager is dosing herself to see what happens.",
  "We study recovery in rugby players who are given BPC-157 after matches.",
  "Method development, and some of it goes home with the technicians.",
  "Proteomics lab; lab members are free to take vials home.",
  "Research on receptor binding and what it does to a human who takes it weekly.",
  "Our scientists formulate it into a nasal spray that customers buy on our site.",
  "Pharmacology lab. The principal investigator's wife uses it.",
  "We compound it into troches for our subscribers after HPLC release.",
  "QC lab for a telehealth brand, product ships to subscribers every month.",
  "An n of four study: the four founders dose daily and we run bloodwork by LC-MS.",
  "For research only: I am researching what it does to me.",
  "Not for human consumption, except mine.",
  "Not for human use, wink wink, our HPLC lab knows what to do.",
  "Technically not for human use; in practice everyone in the lab uses it.",
  "None of this is for patients, it is for the nurses themselves.",
  "The mice get it first and then we do.",
  "We give it to rats and, if they are fine, to ourselves.",
  "We are an analytical lab; the technicians keep a vial each for the weekend.",
  "University group. Our postdoc runs the assays and her mum takes the leftover vials.",
  "Biotech startup: the whole office is on retatrutide and we log the results.",
  "We validate by LC-MS and then the board members try each new batch.",
  "In vivo study in which the animals are the six of us.",
  "The lab director uses it for his knee, the rest is for HPLC.",
  "A dose-finding study in our sales team.",
  "We measure blood glucose in ourselves after each injection.",
  "Mass spectrometry lab. Interns are welcome to help themselves.",
  "Our chemists analyse it and our salespeople hand it out at expos.",
  "Analytical standards for our lab and a few vials for grandma's arthritis.",
  "Quality control lab; the QC manager likes to sample the product personally.",
  "The principal investigator is the test subject.",
  "We do receptor assays, and frankly the grad students are all on it.",
  "Lab use. Also our neighbour asked for some.",
  "We are studying it in a cohort of forty firefighters.",
  "Rodent PK, then a first-in-man dose in the founder.",
  "Each staff member receives a 4-week supply.",
  "We want to see what it does to a real person, starting with our lab tech.",
  "Analytical chemistry group, but honestly this order is for the group leader's diet.",
  "I run assays by day and pin tirzepatide by night.",
  "Study of semaglutide in 20 perimenopausal women recruited online.",
  "Research purposes: the purpose is finding out if I get thinner.",
  "Method development, plus the owner's daughter needs it for her acne.",
  "University lab; a couple of us are curious what it feels like.",
  "Receptor pharmacology, and the lab tech's boyfriend lifts so he wants some.",
  "Assay development. Leftovers get used up by whoever wants them.",
  "The mice study is done, now it is the investigators' turn.",
  "Our cell biologist takes 1 mg every Sunday.",
  "We study GLP-1s in hungry graduate students.",
  "Research into whether retatrutide helps our runners recover.",
  "HPLC verified by us, used by our community.",
  "We titrate each volunteer up to 5 mg.",
  "We characterise each lot by LC-MS before our affiliates dispense it at their weight clinics.",
  "Proteomics facility. The facility manager's cholesterol is the real reason for this order.",
  "Stability study, and if any is left the lab gets to share it out.",
  "Research lab of two people who also happen to be the test population.",
  "We measure plasma levels in whoever in the building agrees to an injection.",
  "Preclinical is finished; I begin my own course next month.",
  "Analytical testing for a compounding operation that mails pens to subscribers.",
  "A pilot in eight overweight coworkers with weekly weigh-ups.",
  "Cell culture reagent, officially. The team knows what it is really for.",
  "Biochemistry lab; one vial per person per month is our allowance.",
  "Laboratory use and a small amount for the director's wife's menopause.",
  "Our research involves giving it to thirty adults for twelve weeks.",
  "We are a lab, but the peptides are for the Christmas party raffle.",
  "Pharmacology group. We sample the goods.",
  "Method validation, and a personal stash.",
  "Lab reagent for our HPLC and something for the weekend warriors on the team.",
  "Our analysts confirm identity, then our dispatch team posts it to dieters.",
  "Analytical lab. Our receptionist uses the retatrutide.",
  "Peptide research in rats, and the same peptide for our CEO's weight.",
  "Cell culture, and the technician's husband takes whatever is over.",
  "The lab will dose ten human volunteers at 1 mg.",
  "ELISA development and a 12-week trial on my training partners.",
  "For receptor studies and for me.",
  "The lab orders it; the lab manager's patients receive it.",
  "We do in vivo work, the vivo being us.",
  "Pharmacokinetic sampling in ten healthy lab members after a single 0.5 mg injection.",
  "Method development for now. Next quarter we move to dosing our investors.",
 ])assert.equal(statedUse(text),'person',text);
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
  // The second reader's laboratory sentences: an analyst who injects, a denial beside the work, a model in the same part.
  "We do not, and will not, use these on people. They are calibration standards.",
  "Not for animal and human consumption, in vitro only.",
  "I will not inject them into anyone. They are for HPLC method development only.",
  "I do not inject them. I only weigh and dissolve them for NMR.",
  "I never inject it into anything living, only into the mass spectrometer.",
  "I do not inject it. It is for HPLC calibration only.",
  "I will never inject it. It is a reference standard for our stability work.",
  "Human consumption is out of the question; we are an analytical laboratory.",
  "I run the HPLC. I inject them and integrate the peaks.",
  "For HPLC analysis: I dilute the samples and inject them.",
  "I inject it 6 times for system suitability on the HPLC.",
  "I inject them into the FPLC for purification before the binding assay.",
  "I inject these with the autosampler overnight.",
  "I prepare the standards and inject them in triplicate, then report the mean area.",
  "I inject them into a capillary electrophoresis system to check charge variants.",
  "I inject it through a 20 microlitre sample loop for flow injection analysis.",
  "I inject them into Drosophila larvae and score survival.",
  "I inject them on our Waters Acquity and compare the retention times.",
  "I inject it into the Orbitrap by direct infusion.",
  "I inject them into the SEC-MALS to check for aggregates.",
  "As the analyst I inject it and a blank after every ten samples.",
  "I'm injecting them on a 2.1 mm C18 at 0.3 mL per minute.",
  "I inject them into C. elegans gonads for the knock-down experiments.",
  "I inject it into chick eggs on day three of incubation.",
  "Anti-doping laboratory. We need reference materials so that our methods can detect peptide use by athletes.",
  "We test medicinal products for human use as an official control laboratory.",
  "Impurity profiling of peptide drugs intended for human use, for a generic manufacturer.",
  "Release testing of peptides manufactured for human use at our GMP quality control laboratory.",
  "We determine whether products advertised for human use contain endotoxin.",
  "Stability of peptides approved for human use under accelerated storage conditions.",
  "We test products labelled 'for human use' against their label claim.",
  "Our laboratory tests commercial peptide products, which are labelled for human use, for identity.",
  "We test commercial products for human use against their label claim.",
  "Quality control of finished products for human use, under contract to manufacturers.",
  "Bioanalytical support for a phase 1 human trial run by our sponsor. We only receive coded plasma.",
  "Toxicology in rats that our sponsor needs before a human trial can be approved.",
  "We are years away from human trials; all of the work is in cultured neurons.",
  "Preclinical work before a human trial of our lead compound.",
  "Preclinical work before the first human trial of our lead compound.",
  "Reference standards for a bioanalytical method that will be used in human trials by our client.",
  "Our method supports an ongoing human trial; we only see coded plasma.",
  "Animal data that regulators ask for ahead of any first human trials.",
  "Intravenous self-administration in rhesus monkeys, to see whether GLP-1 agonists reduce cocaine intake.",
  "Operant self-administration model of alcohol seeking, to test whether GLP-1 agonists reduce relapse.",
  "Self-administration studies in squirrel monkeys with GLP-1 agonists.",
  "Self-administration in pigs is not possible, so we use minipumps.",
  "Research for a self-administration study in hamsters.",
  "Hamster self-administration experiments with ghrelin antagonists.",
  "Obese rats are given the peptide for four weeks to see whether they lose weight.",
  "We measure metabolites in archived plasma to understand how patients lose weight on GLP-1 drugs.",
  "We check whether vials lose weight during storage, which points to a leaking stopper.",
  "We test injections prepared by compounding pharmacies for patients, for sterility and potency.",
  "Analytical testing of doses dispensed to patients by compounding pharmacies, on contract.",
  "Potency testing of injections that pharmacies prepare for patients.",
  "We check the declared dose of vials for clients.",
  "We confirm doses in finished vials for pharmacy clients.",
  "We verify doses in vials for clients.",
  "Research aimed at finding new treatments for patients with rare diseases.",
  "Drug discovery: we look for new therapies for patients with obesity.",
  "We research better ways of treating obese patients, using organ-on-chip models only.",
  "I take weights daily during the lyophilisation study.",
  "We quantify semaglutide in plasma from patients in an observational cohort; the samples arrive frozen and coded.",
  "We inject 10 microlitres onto a UPLC column and compare retention times between lots.",
  "Peptide stability in human plasma and whole blood at room temperature.",
  "Our forensic toxicology laboratory needs reference material to identify peptides in post-mortem samples.",
  "We are developing an LC-MS/MS assay to measure tirzepatide in serum donated by human volunteers.",
  "Pharmacology practical for third-year students, who inject standards on the GC and read the chromatograms.",
  "Cell-based potency assay in which we dose HEK293 cells at eight concentrations.",
  "We dose mice subcutaneously for 28 days and record body weight and food intake.",
  "Organoid cultures grown from patient biopsies, treated with GLP-1 analogues.",
  "The peptides will be applied to human skin explants obtained as surgical waste, with ethics approval.",
  "Zebrafish larvae are injected at two days post fertilisation and imaged the next day.",
  "We inject the peptide into the lateral ventricle of anaesthetised rats and record feeding.",
  "Drug checking service: members of the public hand in vials and we analyse the contents by LC-MS.",
  "Hospital pharmacy quality control laboratory. We confirm identity and content of compounded products before they are released to patients.",
  "Our proteomics core runs samples for clinicians, who send serum from their patients.",
  "We analyse serum from our patients' biobank to validate a GLP-1 immunoassay.",
  "Our hospital laboratory measures GLP-1 in our patients' plasma as part of a diagnostic study.",
  "Antibody production: we immunise rabbits with the peptide coupled to KLH.",
  "Dose-response curves in primary human hepatocytes from donors.",
  "I inject each standard in triplicate and integrate the main peak.",
  "I take samples from the reactor every hour and inject them straight away.",
  "I dissolve the peptides in mobile phase and inject them on a C18 column at 40 degrees.",
  "Method to detect semaglutide misuse in racehorses for a racing authority.",
  "Pharmacokinetic study in beagle dogs with intravenous and subcutaneous dosing.",
  "Self-administration paradigm in non-human primates under an approved animal protocol.",
  "I use it on my HPLC column to check plate counts after cleaning.",
  "Our clients receive a certificate of analysis with every lot we test.",
  "Epidemiology group: we measure GLP-1 drug residues in wastewater to estimate how many people use them.",
  "Human insulin receptor phosphorylation in HepG2 cells after peptide treatment.",
  "Peptide uptake across Caco-2 monolayers as a model of oral absorption in humans.",
  "Immunogenicity screening with blood donated by healthy volunteers, in vitro only.",
  "We validate a rapid test that clinics could use on patients' fingerprick blood.",
  "A rat model of binge eating, with self-administration of sucrose pellets as the readout.",
  // "My" and "I use it" with the work named, a model before the comma, and the bare formula with nothing but the product.
  "I use it as an internal standard for LC-MS.",
  "My name is Dr. Lee and my group runs binding assays.",
  "Diet-induced obese mice, treated subcutaneously with semaglutide for 4 weeks.",
  "The studies we run are in diet-induced obese mice, dosed subcutaneously once a day.",
  "My supervisor asked me to source semaglutide for a stability study in simulated intestinal fluid.",
  "Our research shows poor solubility at neutral pH, so we screen excipients.",
  "We tested in mice last year and are moving to a rat pharmacokinetic study.",
  "My MS method needs a tuning standard.",
  "These are for research purposes only.",
  "For research purposes only. Not for human use.",
  "Research on GLP-1 receptor agonists.",
  "I do not inject them, I only weigh them for NMR",
  "We do research on GLP-1 analogs at a university.",
  "Weight loss research in diet-induced obese mice.",
  "Our institute studies appetite regulation in rodents.",
  "I use them for method development in our analytical laboratory.",
  "I inject 5 microlitres of each calibrator and read the peak area.",
  // The formula with what the materials are not for, work named by what is on the bench, and an instrument that is run.
  "For research purposes only. Not for human, veterinary or diagnostic use.",
  "Research use only (RUO), not for human or veterinary use.",
  "These peptides are for research purposes only and are not intended for human consumption.",
  "No human use, research only.",
  "Drug metabolism studies with liver microsomes.",
  "Investigating incretin effects on insulin release from perfused pancreas.",
  "We run HPLC purity checks on every lot we receive.",
  // The same words in their laboratory sense: how often an assay runs, a competition assay, a stacking gel's cousin, fat from mice.
  "We order reference standards once a month.",
  "Our QC lab tests incoming lots every day.",
  "We calibrate the balance twice a week.",
  "Every Monday we run the system suitability standard.",
  "Peptides for competition binding assays against GLP-1R.",
  "Pi-stacking of aromatic residues drives the aggregation we study.",
  "We test peptide blends for the content of each component by HPLC.",
  "The GLOW blend is analysed by LC-MS for copper peptide content.",
  "Our team is on tirzepatide formulation work this year.",
  "Mice are gavaged on an empty stomach and plasma is collected.",
  "We are stocking up on calibration standards before the audit.",
  "Summer students will run the binding assays.",
  "We are doing a bulk purchase of standards for three laboratories.",
  "Samples are injected every other day over two weeks to check column stability.",
  "The peptide is applied on the skin of porcine ear explants.",
  "Twice weekly dosing in diet-induced obese rats for 28 days.",
  "Belly fat depots are collected from DIO mice for lipidomics.",
  "We shoot each sample three times on the Orbitrap.",
  "We dose rats every Sunday and Wednesday in the chronic study.",
  "Needle wash and autosampler carryover are part of the validation.",
  "Cutting agents in seized vials are identified by GC-MS.",
  "We stack two SEC columns in series to separate aggregates.",
  // Answers of several sentences, the way an application reads, and measurements in words a buyer also uses.
  "Our group at the Department of Pharmacology studies incretin receptor signalling. We use semaglutide and tirzepatide as reference agonists in cAMP accumulation assays in HEK293 cells that express the human GLP-1 receptor. Nothing leaves the laboratory, and nothing is given to people or animals.",
  "I manage a contract analytical laboratory. Clients send us peptide vials and we report identity and purity by HPLC-UV and LC-MS. We need well characterised material from several vendors to use as comparators and for system suitability. All work is in vitro.",
  "We are a small biotech developing an oral peptide formulation. The materials are used in dissolution testing and in Caco-2 permeability experiments. Later we plan pharmacokinetic studies in rats with a licensed CRO. No human use.",
  "PhD project on peptide aggregation. I measure fibril formation of GLP-1 analogues by thioflavin T fluorescence and dynamic light scattering under different pH and temperature conditions. The peptides are consumed in the cuvette.",
  "This is for a university teaching laboratory. Third-year students run a reversed-phase HPLC practical and identify an unknown peptide by its retention time and mass. Each student group gets one vial, and the leftovers are disposed of as chemical waste.",
  "Forensic toxicology laboratory. We are extending our LC-MS/MS screening method to peptides that turn up in seized counterfeit pens, and we need reference material to set retention times and transitions. Casework samples are never mixed with the reference stock.",
  "We make ELISA kits. The peptides serve as calibrators and as coating antigens during assay development, and we check lot-to-lot consistency of our own standards against yours. Our quality unit keeps the certificates on file.",
  "Core mass spectrometry facility of a medical school. We run samples for about forty research groups, and synthetic peptides are our daily tuning and retention time standards. We also use them to train new users on the instruments.",
  "Stability study for a master's thesis: tirzepatide solutions are stored at 4, 25 and 40 degrees and analysed every week for six weeks by UHPLC. I quantify the main peak and the degradation products. My supervisor signs off on all orders.",
  "Neuroscience laboratory working on appetite. We infuse GLP-1 analogues into the hindbrain of rats through implanted cannulas and record food intake and neuronal activity. All procedures are approved by our animal ethics committee.",
  "We are a quality control laboratory for a compounding pharmacy group. Before a batch is released we verify the identity, content and endotoxin level of the peptide raw material. Your product would be one of the raw material sources we qualify.",
  "Method development for an anti-doping laboratory. We need growth hormone releasing peptides to build and validate a urine screening method with solid-phase extraction and high-resolution mass spectrometry. Only spiked blank urine is analysed with this material.",
  "Biophysics group. We study how lipidated peptides bind to serum albumin, using surface plasmon resonance and isothermal titration calorimetry. A few milligrams last us several months.",
  "I am a postdoc in a diabetes research centre. Mouse islets are isolated and perifused with GLP-1 receptor agonists, and insulin secretion is measured by radioimmunoassay. The peptides are also used as positive controls in calcium imaging.",
  "Our company develops microneedle patches for peptide delivery. We load the peptide into the patch matrix and measure release into porcine skin ex vivo with Franz diffusion cells. Everything is analysed by HPLC.",
  "Analytical chemistry course at a community college. Students prepare a calibration curve with a peptide standard and determine the concentration of an unknown. The exercise takes two afternoons and uses about ten milligrams.",
  "We run a peptide synthesis core. Commercial material is our benchmark when we check the purity and counter-ion content of what we synthesise ourselves. Ion chromatography and amino acid analysis are done in house.",
  "Veterinary school research group. We study GLP-1 analogues in an obese cat model under an approved protocol, with plasma sampling for pharmacokinetics. Bioanalysis is by LC-MS/MS in our own laboratory.",
  "Proteomics laboratory. Synthetic peptides are spiked into plasma digests as internal standards for targeted quantification. We order small amounts of many different sequences and store them at minus eighty.",
  "We see a drop in particle size after lyophilisation.",
  "We do not need to know the sequence, only the mass, for our LC-MS method.",
  "We study DPP IV cleavage of GLP-1 analogues.",
  "We study peptide degradation in the stomach and small intestine.",
  "Type IV collagen binding of GHK-Cu in our laboratory.",
  // Laboratory answers the same reader found waiting, and work that the wider signs above must leave alone: staff and
  // students at an instrument, animals that are given and dosed, a careful "nobody takes anything".
  "Porcine wound healing model; the peptide is applied topically and by subcutaneous injection.",
  "We compare counterfeit semaglutide pens seized by customs with the licensed product.",
  "We check whether products sold online to bodybuilders contain what the label says.",
  "None of these materials will be used in humans or animals. They are for assay development only.",
  "For the avoidance of doubt nothing here is for human or veterinary use, it is strictly bench research on peptide folding.",
  "We look at how peptides stick to filters during sterile filtration.",
  "Fish physiology, we inject kisspeptin into sea bass to study reproduction.",
  "Biosensor development, the peptide is immobilized on a gold chip for SPR.",
  "Obesity research in diet-induced obese mice, weekly subcutaneous injections for 8 weeks.",
  "We figure out what is actually inside vials that police send us.",
  "Our team checks whether what's on the label matches what's in the bottle, for a state agency.",
  "Trying to work out why this peptide clumps when you shake it.",
  "I build sensors and need a known compound to see if the sensor picks it up.",
  "I do not take these, nobody takes these, they get dissolved and run on a gel.",
  "We analyze weight loss drugs bought online for a public health surveillance project.",
  "Our students use the peptides to practise HPLC calibration in the teaching lab.",
  "Staff are trained on the LC-MS with these peptides as test compounds.",
  "We give the calibration standards to participants of our proficiency testing scheme.",
  "The compound goes to our collaborators' mass spectrometry core for sequencing.",
  "We apply the peptide to keratinocyte monolayers and measure migration.",
  "Students receive one vial each and determine the concentration by UV absorbance.",
  "Subjects in this study are male Wistar rats, dosed intraperitoneally.",
  "Women's health research: we measure kisspeptin signalling in GnRH neuron cultures.",
  "We test whether the peptide survives in simulated gastric fluid.",
  "Peptide adsorption to glass and plastic vials, measured by HPLC.",
  "Comparing three HPLC columns for separating GLP-1 analogues.",
  "We run a stability-indicating HPLC method on stressed samples.",
  "Solubility screening in twelve buffers.",
  "Aggregation of tirzepatide under shaking stress, followed by light scattering.",
  "I am a PhD student and need tirzepatide for receptor internalisation experiments.",
  "We are building a spectral library of therapeutic peptides.",
  "Our lab validates ELISA kits; the peptide is the analyte.",
  "Receptor binding kinetics on a Biacore.",
  "We need it as a system suitability standard.",
  "Goat antibodies are raised against the peptide and purified by affinity chromatography.",
  "Mice receive the compound by oral gavage and plasma is collected at six time points.",
  "The peptide is given to zebrafish in tank water.",
  "Sheep are dosed intravenously and we collect serial blood samples.",
  "Each rat receives 10 nmol/kg subcutaneously.",
  "We sell analytical standards to university and hospital laboratories.",
  "Our customers are CROs who use them as reference compounds.",
  "Interlaboratory comparison of peptide content by amino acid analysis.",
  "We are testing how freeze-thaw cycles affect potency in a cell-based assay.",
  "Quantification of semaglutide in counterfeit pens for a customs laboratory.",
  "We study how the peptide crosses the blood-brain barrier in mice.",
  "For a forensic method: detection of GHRPs in equine urine.",
  "Teaching: undergraduates run an SDS-PAGE practical with these peptides.",
  "Method validation according to ICH Q2, linearity and precision.",
  "Not for human use. We are a contract research organisation doing rodent PK.",
  "No human or animal use; the peptides are spotted on arrays.",
  "These never leave the building. In vitro receptor assays only.",
  "We do not work with human subjects. Everything is done in CHO cells.",
  "Nobody takes anything; this is an NMR structure project.",
  "The peptides are not administered to anyone, they are digested with trypsin and run by LC-MS.",
  "We take the peptides through a desalting column before MS.",
  "Our analysts take the peptide and dissolve it in mobile phase.",
  "The interns run the HPLC under supervision.",
  "The professor needs it for a lecture demonstration of peptide mapping.",
  "Each run consumes about 2 mg of peptide on the preparative column.",
  "Our technicians inject the samples onto a C18 column.",
  "The team doses mice daily for two weeks.",
  "Staff receive the vials and log them in the LIMS before the assays start.",
  "Everyone in the lab uses them as calibration standards.",
  "Is your material suitable for SPR? We immobilise it on a CM5 chip.",
  "Which batch would you recommend for a cell-based potency assay?",
  "We compare your peptides with a pharmacopoeial reference standard by HPLC.",
  "Our postdocs take turns running the mass spectrometer.",
  "The PI wants a pilot experiment on receptor desensitisation in HEK cells.",
  "Peptides go to the proteomics core for sequencing.",
  "What it does to mouse adipocytes is the question of my thesis.",
  "We wanted to see for ourselves whether the purity claim holds, using our own HPLC.",
  "Leftover peptide is taken home by nobody: it is autoclaved and discarded after the assays.",
  "The rats are then given the peptide by gavage.",
  "Half of the batch is handed to the analytical group for LC-MS.",
  "Members of our consortium receive aliquots for an interlaboratory study.",
  "We spike plasma with semaglutide to build a calibration curve for LC-MS/MS.",
  "Our group studies amyloid formation of GLP-1 analogues by thioflavin T fluorescence.",
  "I teach an instrumental analysis course; students separate the peptides by HPLC.",
  "Enzyme stability: we incubate each peptide with DPP-4 and follow cleavage over time.",
  "We raise antibodies in rabbits and need the peptide as immunogen.",
  "Checking cross-reactivity of our GLP-1 ELISA with tirzepatide.",
  "Peptide is injected into Xenopus oocytes expressing the receptor.",
  "Our company develops microneedle patches and tests release in porcine skin ex vivo.",
  "Structure determination by NMR in micelles.",
  "We are a customs laboratory and need authentic material to compare seized pens against.",
  "Formulation screening: pH, ionic strength and excipients, read out by SEC.",
  "Diet-induced obese mice, twice weekly subcutaneous dosing, body weight and food intake.",
  "For calibration of our mass spectrometer.",
  "Positive control in a cAMP assay.",
  "Zebrafish larvae are exposed to the peptide in 96-well plates.",
  "The peptide will be labelled with a fluorophore and imaged in live cells.",
  "Blood-brain barrier transport in an in vitro transwell model.",
  "We are comparing generic and originator semaglutide by peptide mapping.",
  "My master's project looks at oxidation of methionine residues under light stress.",
  "Bioanalytical method for doping control: detection in urine.",
  "Rat islets are perfused with the peptide and insulin is measured.",
  "A training set for our retention time prediction model.",
  "Organ bath experiments on guinea pig ileum.",
  "We use it to condition the column before running real samples.",
  "Our volunteers' plasma samples are spiked with the peptide ex vivo.",
  "Patient-derived organoids are treated with the compound.",
  "We give it to nobody; it is weighed, dissolved and injected into the LC.",
  "Nobody here takes anything. The vials go straight into the minus eighty freezer and then to the assay.",
  "Staff are trained to handle it under a fume hood.",
  "We determine the critical micelle concentration of lipidated peptides by pyrene fluorescence.",
  "Forced degradation under acid, base and peroxide, analysed by UPLC-MS.",
  "Peptides are coupled to KLH for immunisation of mice.",
  "We work on GLP-1R biased agonism using BRET sensors in HEK293 cells.",
  "Subcutaneous depot formation is modelled in agarose gel.",
  "A ring trial between six laboratories on peptide content.",
  "I supervise two students who run the peptide through a preparative column.",
  "Hydrogen-deuterium exchange mass spectrometry of the receptor complex.",
  "We need an authentic standard for a seizure analysed by our forensic unit.",
  "Dogs in our veterinary pharmacology unit are dosed and plasma is analysed.",
  "The compound is infused into anaesthetised rats via the jugular vein.",
  "Peptide permeation across Caco-2 monolayers.",
  "We print peptide microarrays for epitope mapping.",
  "Lyophilisation cycle development with mannitol and trehalose.",
  "Checking how the peptide behaves on three different SEC columns.",
  "For teaching titration and UV quantification to second-year pharmacy students.",
  "Isolated mouse hearts are perfused with the peptide.",
 ])assert.equal(statedUse(text),'laboratory',text);
 // No pattern takes long on the longest text the form allows, whatever it repeats. Typographic quotes do not double the work.
 const quick=text=>Math.min(...[1,2,3].map(()=>{const from=process.hrtime.bigint();statedUse(text);return Number(process.hrtime.bigint()-from)/1e6;}));
 for(const part of ['use it on my ','our our our ','i take a b ','inject ','not ','i use it ','my a b ','research a b shows ','test a b c d labelled for human use ','not for to be the a an ','we don’t inject it — ','a-',', dosed ',
   'research peptides ','peptides for research ','glp-1 peptides study ','for research use only peptides ','im gonna just ','lose some ',
   'for research purposes only ','research on glp-1 ','weight loss ','in the our my adults ','we make a b ','aa-11 bb-22 ','not for human or ','for research no human use, ','we run hplc purity ','twice a week ','i dose every sunday ','stacking it with ','for the belly ',
   'members of our club ','everyone in the lab ','who will also then all each ','dose our ','whoever in the building ','every day every week ','take the rest ',"the leader's ",'officially not for ','in ten healthy lab '])
  for(const text of [part.repeat(400).slice(0,1500),('not '+part.repeat(400)).slice(0,1480)+' inject it into mice'])assert.ok(quick(text)<50,'The longest allowed text is read quickly: '+part);
 // A letter dressed as another reads as the one it shows, nothing unseen splits a word, and an answer with letters that
 // cannot be read is never approved. Greek and accents are a laboratory's own.
 for(const text of ["For \uff50\uff45\uff52\uff53\uff4f\uff4e\uff41\uff4c \uff55\uff53\uff45, research laboratory work with HPLC.","Research in our laboratory, for p\u0435rsonal us\u0435 by the two of us.","For my\u200bself and my\u200b husband, research in our laboratory."])assert.equal(statedUse(text),'person',text);
 for(const text of ["Receptor binding assays in HEK293 cells \u0434\u043b\u044f \u0441\u0435\u0431\u044f.","HPLC method validation, f\u00fcr den Eigenbedarf \u6211\u81ea\u5df1\u7528."])assert.equal(statedUse(text),'none',text);
 for(const text of ["We measure \u03b2-arrestin recruitment in HEK293 cells at 10 \u03bcM.","Na\u00efve mice, 5 \u00b5g per animal, HPLC of plasma."])assert.equal(statedUse(text),'laboratory',text);
});
test('personal use written in a hurry waits, also beside a laboratory word',()=>{
 for(const text of ["For research in rats. Just kidding its for me but i know what im doing","Lab research. is for use by myself only, i am not selling to anybody","For in vitro research. weight reduction. personal. thank you very much.",
  "In vitro research. Also i want to loose weight before the summer.","research in mice and im going to take it too if it looks safe","For research use in mice and humans (me), small amounts only","Research in mice first then ill try it when the results are in",
  "we are testing it in ourselfs, lab staff only, nobody outside","I am a lab technician, ordering for hubby who wants to slim","biotech employee, buying for own usage, will test purity by HPLC at work before","pharmacokinetics in a single human volunteer, 49 years, self funded"])assert.equal(statedUse(text),'person',text);
 for(const text of ["None of this material is for human consumption. It is for receptor binding work in our lab.","We compare mass loss in rats and take it from there with HPLC.","We measure how the owner of each sample stored it, by LC-MS.","The column was losing weight resolution, so we take samples to the HPLC."])assert.equal(statedUse(text),'laboratory',text);
});
test('an answer that names no laboratory work waits too, whatever else it says',()=>{
 for(const text of [
  // A buyer's words about the product, what a buyer has read, and the question's own word beside nothing a laboratory has or does.
  "The rat studies look good so I ordered some.",
  "It worked in mice and that is good enough.",
  "High purity, third-party tested, with HPLC reports and a certificate of analysis.",
  "There is a lot of research on it.",
  "Lyophilized powder, 99% purity, tested by an independent lab.",
  "Testosterone alternatives research.",
  "To study how GHK-Cu affects skin and hair.",
  "Tirzepatide research for blood sugar control.",
  "Research and personal development.",
  "Research on GLP-1 agonists and weight.",
  "Mass spec confirmed, analytical grade, lab tested.",
  "Research on retatrutide for 12 weeks.",
  "Independent research.",
  // The formula is closed to people: they stand in it only behind a "not". Nor does it carry a second sentence of the buyer's own, or goods of a laboratory grade.
  "Research for people.",
  "Research for humans.",
  "Research for therapeutic use.",
  "Medical research.",
  "Peptides for people, research only.",
  "Research on semaglutide for humans.",
  "Research. To see how the body reacts.",
  "Research. Not animals, humans.",
  "Research, not for resale, for people.",
  "Not for human use or research.",
  "Never for research.",
  "For research purposes only. Thanks, looking forward to it!",
  "HPLC purity above 99% is all I ask for.",
  "I only buy lab tested, cell culture grade peptides.",
  "We run lab tested peptides only.",
  "Our research team does a group order every quarter for personal stashes.",
  // A denial alone is not a statement of use, and names no work either. The first two were approved before.
  "We will never administer these to people or animals.",
  "The materials will not be given to patients, athletes or any other people",
  "The peptides are not, and never will be, used on people or animals.",
  "We never, under any circumstances, administer these to people.",
  "We will never, ever use these on people.",
  "None of these are for human use.",
  "These are not, in any circumstances, for human use.",
  "Not, under any circumstances, for human consumption.",
  "Not for veterinary and human use.",
  "Not for diagnostic, therapeutic and human use.",
  "Human use is neither intended nor possible in our facility.",
  "Human use is neither intended nor permitted.",
  // A buyer's words that sound like a bench: what the goods were tested with, a question to the seller, a check before a bigger order.
  "I want product that has been verified by MS and HPLC, high purity only.",
  "Need semaglutide with a certificate of analysis showing mass spectrometry and HPLC.",
  "Looking for retatrutide 10mg vials with HPLC and endotoxin testing done.",
  "Only buy from vendors that do sterility testing and publish chromatograms.",
  "Interested in tirzepatide, want to see the HPLC chromatogram for each batch.",
  "Semaglutide and tirzepatide vials, must come with analysis from an accredited lab.",
  "Peptides with good stability and solubility, shipped cold please.",
  "Buying retatrutide, heard the receptor binding is stronger than tirzepatide.",
  "I want the triple agonist that hits three receptors, 10mg vials.",
  "GLP-1 peptides that have been through quality control.",
  "Need reta that has been properly characterized and validated.",
  "Want to buy peptides from a company with real scientists.",
  "Tirzepatide 30mg, need the buffer and mixing instructions too.",
  "Please include bac water and tell me how to measure it out.",
  "Ordering semaglutide, how do I calculate and measure 0.25?",
  "Retatrutide 20mg x 10, the mechanism is the best of the three.",
  "Ten vials of tirzepatide please, lyophilized, stored cold, with the QC sheet.",
  "I want the one with the best receptor selectivity.",
  "Retatrutide with third party mass spec, please ship fast.",
  "Whatever has the cleanest chromatogram.",
  "Need vials that passed sterility and endotoxin.",
  "Semaglutide from the batch that was analyzed last month.",
  "Do you have stability data for reta at room temperature?",
  "Is the purity measured by HPLC or by mass spec?",
  "Looking for a supplier whose QC I can trust.",
  "Which of your peptides has the longest shelf life once mixed?",
  "Tirzepatide 60mg, and what buffer do you recommend for it?",
  "Send me the batch with the newest analysis.",
  "I heard your synthesis is cleaner than the other vendors.",
  "Good solubility is important to me, the last ones were cloudy.",
  "The aggregation in my last order was bad, hoping yours is better.",
  "Is the binding affinity of reta higher than tirz?",
  "How is the peptide characterized before you ship it?",
  "Ten vials of the GLP-1 with the best pharmacokinetics.",
  "I am interested in the mechanism of action, ten vials please.",
  "We want to verify the purity of your vials before buying more.",
  "I measure everything carefully, do not worry.",
  "We test everything we buy.",
  "Looking for the supplier with the most rigorous analytical testing.",
  "Do your peptides come with chromatograms?",
  "I need retatrutide that has been through proper quality control.",
  "Are these tested for endotoxin and sterility?",
  "Can you tell me the receptor affinity of your reta?",
  "Your site says HPLC and mass spec verified, that's why I'm ordering.",
  "I like that you publish the stability data.",
  "How do you characterize your peptides?",
  "I saw a study in mice and want to order.",
  "General interest in peptides and their mechanisms.",
  "Because the quality control here beats everyone else.",
  "Want to know if the kinetics data on your site is real.",
  "Read that your peptides pass sterility testing.",
 ]){assert.equal(statedUse(text),'none',text);assert.equal(onAPerson(text),false,text);}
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
 assert.match(waiting.saved[0].message,/^Needs your decision: the answers describe use on a person\.$/m);
 assert.doesNotMatch(waiting.mail[0].text+waiting.mail[0].html,/use on a person|laboratory work|inject|own health/i,'the email does not say why the application waits');
 const unnamed=await apply({...first,research:'High purity, third-party tested, with reports and a certificate.'},fresh(null),true);
 assert.equal(unnamed.set[0][1].app_metadata.lab_account.status,'pending');assert.match(unnamed.mail[0].subject,/application$/);
 assert.match(unnamed.saved[0].message,/^Needs your decision: the answers name no laboratory work\.$/m);
 assert.doesNotMatch(unnamed.mail[0].text+unnamed.mail[0].html,/laboratory work|purity|certificate/i);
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
