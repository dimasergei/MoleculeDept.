'use strict';
// Pure, default-off review sequencing for the future private worker. No I/O,
// network, mail transport, customer lookups or production imports here.
const {createHash}=require('node:crypto');
const HOUR=3600000, DAY=24*HOUR;
const DAYS=Object.freeze([7,14,28]);
const knownBuyer=new Set(['first','repeat']);
const safeKey=/^[a-zA-Z0-9_-]{8,128}$/;
const slug=/^[a-z0-9][a-z0-9-]{0,119}$/;
const gates=e=>e?.PURE_REVIEW_SEQUENCE_V2==='true';
const date=v=>typeof v==='number'?v:typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)?Date.parse(v):NaN;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stop=(why)=>({action:'closed',reason:why});
const hold=(why)=>({action:'hold',reason:why});

function eligible(facts,now) {
  if(!facts||!Number.isFinite(now))return hold('rules_unverified');
  if(facts.optedOut===true || facts.hardBounce===true || facts.complaint===true) return stop('suppressed');
  if(facts.legacyReviewSequence===true)return stop('legacy_review_program');
  if(facts.refunded===true||facts.reversed===true||facts.replaced===true) return stop('order_superseded');
  if(facts.reviewSubmitted===true || facts.previouslyReviewedSku===true) return stop('review_exists');
  if(facts.disputed===true)return hold('delivery_dispute');
  const delivery=date(facts.deliveredAt), passExpiry=date(facts.reviewPassExpiresAt);
  if(Number.isFinite(passExpiry)&&passExpiry<=now)return stop('review_pass_expired');
  if(facts.consentEligible===false)return stop('no_consent');
  if(facts.consentExpiresAt!=null&&Number.isFinite(date(facts.consentExpiresAt))&&date(facts.consentExpiresAt)<=now)
    return stop('consent_expired');
  if(!safeKey.test(facts.customerKey||'')||!safeKey.test(facts.invoiceId||'')||
    !slug.test(facts.productId||'')||!knownBuyer.has(facts.customerKind)||
    !Number.isFinite(delivery)||delivery>now||!Number.isFinite(passExpiry)||passExpiry<=delivery+7*DAY||
    facts.paid!==true||facts.goods!==true||facts.delivered!==true||
    facts.consentEligible!==true||(facts.consentExpiresAt!=null&&!Number.isFinite(date(facts.consentExpiresAt)))||
    ['optedOut','hardBounce','complaint','refunded','reversed','replaced','reviewSubmitted','previouslyReviewedSku','disputed'].some(key=>facts[key]!==false))
    return hold('rules_unverified');
  return {action:'eligible',delivery,passExpiry};
}

function schedule(facts,{now=Date.now(),env={}}={}) {
  if(!gates(env))return hold('feature_disabled');
  const check=eligible(facts,now);
  if(check.action!=='eligible')return check;
  const sequenceId=hash(['pure-review-v2',facts.customerKey,facts.invoiceId,facts.productId,check.delivery]);
  const days=facts.customerKind==='repeat'?DAYS.slice(1):DAYS;
  const phases=days.map(day=>({day,dueAt:check.delivery+day*DAY,state:'pending',
    idempotencyKey:hash(['pure-review-v2-phase',sequenceId,day])}));
  return {action:'schedule',sequence:{id:sequenceId,customerKey:facts.customerKey,invoiceId:facts.invoiceId,
    productId:facts.productId,deliveredAt:check.delivery,customerKind:facts.customerKind,status:'active',phases}};
}

function nextPhase(sequence,facts,{now=Date.now(),env={}}={}) {
  if(!gates(env))return hold('feature_disabled');
  if(!sequence||sequence.status!=='active')return hold('no_active_sequence');
  const check=eligible(facts,now);
  if(check.action!=='eligible')return check;
  if(sequence.customerKey!==facts.customerKey||sequence.invoiceId!==facts.invoiceId||
    sequence.productId!==facts.productId||sequence.customerKind!==facts.customerKind||
    sequence.deliveredAt!==check.delivery)return stop('order_changed');
  const index=sequence.phases.findIndex(p=>p.state!=='accepted');
  if(index<0)return stop('all_phases_accepted');
  const phase=sequence.phases[index];
  if(phase.state==='reserved')return hold('awaiting_provider_receipt');
  if(phase.state!=='pending')return hold('phase_requires_reconciliation');
  if(now<phase.dueAt)return hold('not_due');
  if(now>=phase.dueAt+DAY)return hold('missed_send_window');
  return {action:'reserve',phase};
}

// An adapter must implement a single SERIALIZABLE database transaction with
// an actual customer row lock. It must re-read facts inside that transaction,
// not accept an HTTP body's eligibility flags. There is no live adapter here.
function controller({store,env={},clock=Date.now}) {
  if(!store||typeof store.withCustomerLock!=='function')throw Error('Atomic review store required.');
  async function prepare(customerKey,invoiceId,productId) {
    if(!gates(env))return hold('feature_disabled');
    if(!safeKey.test(customerKey||'')||!safeKey.test(invoiceId||'')||!slug.test(productId||''))return hold('rules_unverified');
    return store.withCustomerLock(customerKey,async tx=>{
      const seen=await tx.readActiveSequence();
      if(seen)return hold('customer_has_active_sequence');
      const facts=await tx.readFacts({invoiceId,productId});
      if(facts?.customerKey!==customerKey||facts.invoiceId!==invoiceId||facts.productId!==productId)
        return hold('rules_unverified');
      const plan=schedule(facts,{now:clock(),env});
      if(plan.action!=='schedule')return plan;
      // Insert sequence + all phases together with unique customer/phase keys.
      if(!await tx.insertSequence(plan.sequence))return hold('sequence_already_recorded');
      return plan;
    });
  }
  async function claim(customerKey) {
    if(!gates(env))return hold('feature_disabled');
    if(!safeKey.test(customerKey||''))return hold('rules_unverified');
    return store.withCustomerLock(customerKey,async tx=>{
      const sequence=await tx.readActiveSequence();
      if(!sequence)return hold('no_active_sequence');
      if(sequence.customerKey!==customerKey)return hold('rules_unverified');
      const facts=await tx.readFacts({invoiceId:sequence.invoiceId,productId:sequence.productId});
      const result=nextPhase(sequence,facts,{now:clock(),env});
      if(result.action==='closed'){
        await tx.closeSequence(sequence.id,result.reason);
        return result;
      }
      if(result.action!=='reserve')return result;
      if(!await tx.reservePhase(sequence.id,result.phase.idempotencyKey))return hold('phase_already_reserved');
      return {action:'reserved',sequenceId:sequence.id,day:result.phase.day,idempotencyKey:result.phase.idempotencyKey};
    });
  }
  async function accept(customerKey,sequenceId,idempotencyKey) {
    if(!gates(env))return hold('feature_disabled');
    if(!safeKey.test(customerKey||'')||!safeKey.test(sequenceId||'')||!safeKey.test(idempotencyKey||''))return hold('rules_unverified');
    return store.withCustomerLock(customerKey,async tx=>{
      const sequence=await tx.readActiveSequence();
      const pending=sequence?.phases.find(p=>p.state!=='accepted');
      if(!sequence||sequence.customerKey!==customerKey||sequence.id!==sequenceId||
        pending?.state!=='reserved'||pending.idempotencyKey!==idempotencyKey)
        return hold('no_matching_reservation');
      if(!await tx.acceptPhase(sequenceId,idempotencyKey))return hold('no_matching_reservation');
      if(sequence.phases.every(p=>p.state==='accepted'||p.idempotencyKey===idempotencyKey))
        await tx.closeSequence(sequenceId,'all_phases_accepted');
      return {action:'accepted'};
    });
  }
  return {prepare,claim,accept};
}
module.exports={DAYS,schedule,nextPhase,controller};
