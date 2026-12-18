'use strict';
const {createHash,randomBytes}=require('node:crypto');
const enabled=env=>env?.PURE_REVIEW_SEQUENCE_V2==='true';
const optOutEnabled=env=>env?.PURE_REVIEW_UNSUBSCRIBE_ENABLED==='true';
const hex=/^[a-f0-9]{64}$/;
const key=/^[A-Za-z0-9_-]{8,128}$/;
const capability=/^[A-Za-z0-9_-]{43}$/;
const digest=token=>createHash('sha256').update('pure-review-global-unsubscribe-v1\n').update(token).digest('hex');
const row=(r)=>r.rows[0];
const RESULT=Object.freeze({status:'suppressed'});
const MAX_OPT_OUT_AGE=60*86400000;
const LEGACY_REVIEW_ACTIONS=Object.freeze(['guest_review_invitation','product_review_reminder','review_invitation']);
const isLegacyProductReview=record=>Boolean(record?.snapshot?.review_code&&LEGACY_REVIEW_ACTIONS.includes(record.event_action));

// Reference DDL. This file has no production import and never installs schema.
// Install only through an audited PostgreSQL migration in a private schema.
function schema(prefix='review_v2_internal.') {
  if(!['review_v2_internal.',''].includes(prefix))throw Error('Invalid review schema.');
  return [
    `create table ${prefix}customer_guard (customer_key text primary key, opted_out integer not null default 0 check(opted_out in (0,1)))`,
    `create table ${prefix}program (invoice_id text primary key, program text not null check(program in ('legacy','v2')))`,
    `create table ${prefix}review_sequence (id text primary key, customer_key text not null references ${prefix}customer_guard(customer_key), invoice_id text not null unique references ${prefix}program(invoice_id), product_id text not null, delivered_at bigint not null, customer_kind text not null, status text not null check(status in ('active','closed')), reason text)`,
    `create unique index review_v2_one_active_customer on ${prefix}review_sequence(customer_key) where status='active'`,
    `create table ${prefix}phase (sequence_id text not null references ${prefix}review_sequence(id), day integer not null check(day in (7,14,28)), due_at bigint not null, state text not null check(state in ('pending','reserved','accepted')), idempotency_key text not null unique, primary key(sequence_id,day))`,
    `create table ${prefix}unsubscribe (digest text primary key, customer_key text not null references ${prefix}customer_guard(customer_key), expires_at bigint not null, used_at bigint)`
  ];
}
function createStore({transaction,readFacts,readLegacyProductReview,env={},clock=Date.now,schemaPrefix='review_v2_internal.'}) {
  if(typeof transaction!=='function'||typeof readFacts!=='function'||typeof readLegacyProductReview!=='function')
    throw Error('Atomic transaction and authoritative review adapters are required.');
  if(!['review_v2_internal.',''].includes(schemaPrefix))throw Error('Invalid review schema.');
  const p=schemaPrefix;
  function requireOn(){if(!enabled(env))throw Error('Review sequence disabled.');}
  async function guard(q,customerKey){
    if(!hex.test(customerKey||''))throw Error('Canonical keyed buyer identity is required.');
    await q(`insert into ${p}customer_guard(customer_key) values($1) on conflict do nothing`,[customerKey]);
    const current=row(await q(`select opted_out from ${p}customer_guard where customer_key=$1 for update`,[customerKey]));
    if(!current)throw Error('Customer transaction lock unavailable.');
    return Boolean(current.opted_out);
  }
  async function cohort(q,invoiceId,requested){
    if(!key.test(invoiceId||''))throw Error('Invoice identity is required.');
    await q(`insert into ${p}program(invoice_id,program) values($1,$2) on conflict do nothing`,[invoiceId,requested]);
    return row(await q(`select program from ${p}program where invoice_id=$1 for update`,[invoiceId]))?.program===requested;
  }
  function withCustomerLock(customerKey,fn){
    requireOn();
    return transaction(async q=>{
      const localStop=await guard(q,customerKey);
      return fn({
        async readActiveSequence(){
          const r=row(await q(`select * from ${p}review_sequence where customer_key=$1 and status='active'`,[customerKey]));
          if(!r)return null;
          const phases=(await q(`select day,due_at,state,idempotency_key from ${p}phase where sequence_id=$1 order by day`,[r.id])).rows;
          return {id:r.id,customerKey:r.customer_key,invoiceId:r.invoice_id,productId:r.product_id,deliveredAt:Number(r.delivered_at),customerKind:r.customer_kind,status:r.status,
            phases:phases.map(x=>({day:Number(x.day),dueAt:Number(x.due_at),state:x.state,idempotencyKey:x.idempotency_key}))};
        },
        async readFacts({invoiceId,productId}){
          const facts=await readFacts(q,{customerKey,invoiceId,productId});
          if(!facts||facts.customerKey!==customerKey||facts.invoiceId!==invoiceId||facts.productId!==productId)return null;
          // An explicit lock-safe negative is required. Unknown is not clear.
          const legacy=await readLegacyProductReview(q,{customerKey,invoiceId});
          if(legacy===true)return {...facts,legacyReviewSequence:true,optedOut:localStop||facts.optedOut};
          if(legacy!==false)return null;
          const program=row(await q(`select program from ${p}program where invoice_id=$1 for update`,[invoiceId]))?.program;
          if(program==='legacy')return {...facts,legacyReviewSequence:true,optedOut:localStop||facts.optedOut};
          return {...facts,optedOut:localStop||facts.optedOut};
        },
        async insertSequence(value){
          if(value.customerKey!==customerKey||localStop)return false;
          const legacy=await readLegacyProductReview(q,{customerKey,invoiceId:value.invoiceId});
          if(legacy!==false||!await cohort(q,value.invoiceId,'v2'))return false;
          const placed=await q(`insert into ${p}review_sequence(id,customer_key,invoice_id,product_id,delivered_at,customer_kind,status) values($1,$2,$3,$4,$5,$6,'active') on conflict do nothing`,
            [value.id,customerKey,value.invoiceId,value.productId,value.deliveredAt,value.customerKind]);
          if(placed.rowCount!==1)return false;
          for(const phase of value.phases)await q(`insert into ${p}phase(sequence_id,day,due_at,state,idempotency_key) values($1,$2,$3,'pending',$4)`,
            [value.id,phase.day,phase.dueAt,phase.idempotencyKey]);
          return true;
        },
        async closeSequence(id,reason){
          await q(`update ${p}review_sequence set status='closed',reason=$1 where id=$2 and customer_key=$3 and status='active'`,[reason,id,customerKey]);
        },
        async reservePhase(id,phaseKey){
          if(localStop)return false;
          const reservation=await q(`update ${p}phase set state='reserved' where sequence_id=$1 and idempotency_key=$2 and state='pending'
           and exists(select 1 from ${p}review_sequence s join ${p}program g on g.invoice_id=s.invoice_id where s.id=$1 and s.customer_key=$3 and s.status='active' and g.program='v2')`,[id,phaseKey,customerKey]);
          return reservation.rowCount===1;
        },
        async acceptPhase(id,phaseKey){
          const r=await q(`update ${p}phase set state='accepted' where sequence_id=$1 and idempotency_key=$2 and state='reserved'
            and exists(select 1 from ${p}review_sequence s where s.id=$1 and s.customer_key=$3 and s.status='active')`,[id,phaseKey,customerKey]);
          return r.rowCount===1;
        }
      });
    });
  }
  // Legacy integration must call this in the SAME transaction as inserting
  // its actual review-specific outbox row. Private survey rows are excluded.
  async function reserveLegacyProgram(q,invoiceId) {
    requireOn();
    return cohort(q,invoiceId,'legacy');
  }
  async function issueUnsubscribe(customerKey) {
    requireOn();
    if(!optOutEnabled(env))throw Error('Review unsubscribe is disabled.');
    return transaction(async q=>{
      const stopped=await guard(q,customerKey);
      if(stopped)return null;
      const token=randomBytes(32).toString('base64url');
      await q(`insert into ${p}unsubscribe(digest,customer_key,expires_at) values($1,$2,$3)`,
        [digest(token),customerKey,clock()+MAX_OPT_OUT_AGE]);
      return token;
    });
  }
  async function confirmUnsubscribe(token) {
    if(!optOutEnabled(env))throw Error('Review unsubscribe is disabled.');
    if(typeof token!=='string'||!capability.test(token)||Buffer.from(token,'base64url').toString('base64url')!==token)return RESULT;
    return transaction(async q=>{
      const ref=digest(token), now=clock();
      // Resolve without locking token first. Acquire the same customer lock
      // as claim; then recheck expiry and consume atomically.
      const invite=row(await q(`select customer_key from ${p}unsubscribe where digest=$1 and expires_at>$2`,[ref,now]));
      if(!invite)return RESULT;
      await guard(q,invite.customer_key);
      const hit=await q(`update ${p}unsubscribe set used_at=$1 where digest=$2 and customer_key=$3 and used_at is null and expires_at>$1`,[now,ref,invite.customer_key]);
      if(hit.rowCount===1){
        await q(`update ${p}customer_guard set opted_out=1 where customer_key=$1`,[invite.customer_key]);
        await q(`update ${p}review_sequence set status='closed',reason='suppressed' where customer_key=$1 and status='active'`,[invite.customer_key]);
      }
      return RESULT;
    });
  }
  return {withCustomerLock,reserveLegacyProgram,issueUnsubscribe,confirmUnsubscribe};
}
// Existing mixed order-survey invitations only count when carrying the
// existing guest review code. An ordinary private survey remains unrelated.
async function legacyReviewInPostgresOutbox(q,{invoiceId}) {
  const x=await q(`select exists(select 1 from public.commerce_notifications
    where invoice_id=$1::uuid and event_action in ('guest_review_invitation','product_review_reminder','review_invitation')
    and nullif(snapshot->>'review_code','') is not null) as present`,[invoiceId]);
  return row(x)?.present===true?true:row(x)?.present===false?false:null;
}
function postgresTransaction(pool) {
  if(!pool||typeof pool.connect!=='function')throw Error('Private PostgreSQL pool required.');
  return async run=>{
    const c=await pool.connect();
    try{
      await c.query('begin isolation level serializable');
      const result=await run((sql,args=[])=>c.query(sql,args));
      await c.query('commit');
      return result;
    }catch(error){
      try{await c.query('rollback');}catch{}
      throw error;
    }finally{c.release();}
  };
}
module.exports={schema,createStore,postgresTransaction,isLegacyProductReview,legacyReviewInPostgresOutbox};
