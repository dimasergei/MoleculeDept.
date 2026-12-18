'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {controller,schedule,nextPhase}=require('../lib/review-sequence-policy');
const DAY=86400000, at=Date.UTC(2026,10,10,12);
const on={PURE_REVIEW_SEQUENCE_V2:'true'};
const base={customerKey:'customer_key_fixture',invoiceId:'invoice_first_fixture',productId:'fixture-product',
  customerKind:'first',delivered:true,goods:true,paid:true,deliveredAt:at,reviewPassExpiresAt:at+52*DAY,
  consentEligible:true,optedOut:false,hardBounce:false,complaint:false,refunded:false,reversed:false,
  replaced:false,reviewSubmitted:false,previouslyReviewedSku:false,disputed:false};
function memory(initial=base){
  const all=new Map();
  let active=null, facts={...initial}, insertions=0, reservations=0;
  let backlog=Promise.resolve();
  const store={withCustomerLock(key,job){
    const run=backlog.then(()=>job({
      readActiveSequence:async()=>active&&structuredClone(active),
      readFacts:async (invoice)=>({...facts,...invoice}),
      insertSequence:async seq=>{
        if(active||all.has(seq.id))return false;
        insertions++;active=structuredClone(seq);all.set(seq.id,active);return true;
      },
      closeSequence:async(id,why)=>{assert.equal(active?.id,id);active.status='closed';active.reason=why;active=null;},
      reservePhase:async(id,key)=>{const p=active?.phases.find(x=>x.idempotencyKey===key);if(active?.id!==id||p?.state!=='pending')return false;p.state='reserved';reservations++;return true;},
      acceptPhase:async(id,key)=>{const p=active?.phases.find(x=>x.idempotencyKey===key);if(active?.id!==id||p?.state!=='reserved')return false;p.state='accepted';return true;}
    }));backlog=run.catch(()=>{});return run;
  }};
  return {store,replace:obj=>{facts={...facts,...obj};},get count(){return {insertions,reservations};}};
}
const setup=(f)=>{let now=at;
  const c=controller({store:f.store,env:on,clock:()=>now});
  return {c,day:n=>{now=at+n*DAY;},prepare:(invoice=base.invoiceId)=>c.prepare(base.customerKey,invoice,base.productId),claim:()=>c.claim(base.customerKey)};
};
test('default-off will not query store; first and repeat phases use exact elapsed days',async()=>{
  const off=controller({store:{withCustomerLock(){throw Error('disabled path entered store');}}});
  assert.equal((await off.prepare(base.customerKey,base.invoiceId,base.productId)).reason,'feature_disabled');
  assert.equal((await off.claim(base.customerKey)).reason,'feature_disabled');
  assert.deepEqual(schedule(base,{now:at,env:on}).sequence.phases.map(p=>[p.day,p.dueAt-at]),[[7,7*DAY],[14,14*DAY],[28,28*DAY]]);
  assert.deepEqual(schedule({...base,customerKind:'repeat'},{now:at,env:on}).sequence.phases.map(p=>p.day),[14,28]);
  assert.equal(schedule({...base,paid:null},{now:at,env:on}).reason,'rules_unverified');
  assert.equal(schedule({...base,consentExpiresAt:at},{now:at,env:on}).reason,'consent_expired');
});
test('concurrent per-customer preparation and claims cannot create duplicates; waits for accepted prior phases',async()=>{
  const f=memory(),s=setup(f);
  const plans=await Promise.all([s.prepare(),s.prepare('invoice_other_fixture'),s.prepare()]);
  assert.equal(plans.filter(x=>x.action==='schedule').length,1);
  assert.equal(f.count.insertions,1);
  s.day(6);assert.equal((await s.claim()).reason,'not_due');
  s.day(7);
  const rr=await Promise.all([s.claim(),s.claim(),s.claim()]);
  const claimed=rr.filter(x=>x.action==='reserved');
  assert.equal(claimed.length,1);assert.equal(claimed[0].day,7);
  s.day(14);assert.equal((await s.claim()).reason,'awaiting_provider_receipt');
  const accept=x=>s.c.accept(base.customerKey,x.sequenceId,x.idempotencyKey);
  assert.equal((await accept(claimed[0])).action,'accepted');
  const d14=await s.claim();assert.equal(d14.day,14);
  assert.equal((await accept(claimed[0])).reason,'no_matching_reservation');
  await accept(d14);
  s.day(27);assert.equal((await s.claim()).reason,'not_due');
  s.day(28);const d28=await s.claim();assert.equal(d28.day,28);
  await accept(d28);assert.equal((await s.claim()).reason,'no_active_sequence');
  assert.equal(f.count.reservations,3);
  assert.equal((await s.prepare()).reason,'sequence_already_recorded');
});
test('customer-wide opt-out, review, refund, replacement and expiry fence later claims; disputes hold',async()=>{
  for(const [field,reason] of [['optedOut','suppressed'],['hardBounce','suppressed'],['complaint','suppressed'],
    ['reviewSubmitted','review_exists'],['previouslyReviewedSku','review_exists'],['refunded','order_superseded'],
    ['reversed','order_superseded'],['replaced','order_superseded'],['consentEligible','no_consent']]){
    const f=memory(),s=setup(f);await s.prepare();s.day(7);f.replace({[field]:field!=='consentEligible'});
    assert.equal((await s.claim()).reason,reason);assert.equal((await s.claim()).reason,'no_active_sequence');
    assert.equal(f.count.reservations,0);
  }
  const f=memory(),s=setup(f);await s.prepare();s.day(7);f.replace({disputed:true});
  assert.deepEqual(await s.claim(),{action:'hold',reason:'delivery_dispute'});
  f.replace({disputed:false,reviewPassExpiresAt:at+7*DAY});
  assert.equal((await s.claim()).reason,'review_pass_expired');
});
test('changing delivery timestamp or scope closes the original sequence and reservations cannot cross customers',()=>{
  const seq=schedule(base,{now:at,env:on}).sequence;
  assert.equal(nextPhase(seq,{...base,deliveredAt:at+DAY},{now:at+8*DAY,env:on}).reason,'order_changed');
  assert.equal(nextPhase(seq,{...base,customerKey:'other-customer-fixture'},{now:at+8*DAY,env:on}).reason,'order_changed');
});

test('overdue phases never stack messages after enabling or recovering a scheduler',()=>{
  const seq=schedule(base,{now:at,env:on}).sequence;
  assert.equal(nextPhase(seq,base,{now:at+8*DAY,env:on}).reason,'missed_send_window');
  assert.equal(nextPhase(seq,base,{now:at+28*DAY,env:on}).reason,'missed_send_window');
});
