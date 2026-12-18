'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {controller}=require('../lib/review-sequence-policy');
const {schema,createStore,postgresTransaction,isLegacyProductReview,legacyReviewInPostgresOutbox}=require('../lib/review-sequence-durable.cjs');
const {createHandler}=require('../lib/review-sequence-unsubscribe.cjs');
const time=Date.UTC(2026,11,18,12),day=86400000;
const on={PURE_REVIEW_SEQUENCE_V2:'true',PURE_REVIEW_UNSUBSCRIBE_ENABLED:'true'};
const customerKey='a'.repeat(64),otherKey='b'.repeat(64);
const paid={customerKey,invoiceId:'invoice_alpha',productId:'fixture-product',customerKind:'first',paid:true,goods:true,delivered:true,
 deliveredAt:time,reviewPassExpiresAt:time+52*day,consentEligible:true,optedOut:false,hardBounce:false,complaint:false,
 refunded:false,reversed:false,replaced:false,reviewSubmitted:false,previouslyReviewedSku:false,disputed:false};
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec('pragma foreign_keys=on');
 for(const sql of schema(''))db.exec(sql);
 db.exec('create table legacy_product_outbox (invoice_id text,event_action text,snapshot text)');
 let previous=Promise.resolve(),now=time,turns=0;
 const transaction=fn=>{
   const pending=previous.then(async()=>{
     turns++;db.exec('begin immediate');
     try{
       const result=await fn(async(sql,args=[])=>{
         const binds=[],text=sql.replace(/ for update\b/g,'').replace(/\$(\d+)/g,(m,n)=>{binds.push(args[Number(n)-1]);return '?'});
         const statement=db.prepare(text);
         if(/^select\b/i.test(text.trim()))return {rows:statement.all(...binds)};
         return {rows:[],rowCount:Number(statement.run(...binds).changes)};
       });
       db.exec('commit');return result;
     }catch(error){db.exec('rollback');throw error;}
   });
   previous=pending.catch(()=>{});return pending;
 };
 const store=(env=on)=>createStore({transaction,schemaPrefix:'',env,clock:()=>now,
   async readFacts(q,{customerKey,invoiceId,productId}){return {...paid,customerKey,invoiceId,productId};},
   async readLegacyProductReview(q,{invoiceId}){return (await q('select event_action,snapshot from legacy_product_outbox where invoice_id=$1',[invoiceId])).rows
      .some(r=>isLegacyProductReview({...r,snapshot:JSON.parse(r.snapshot)}));}
 });
 const sequencer=()=>controller({store:store(),env:on,clock:()=>now});
 return {db,store,sequencer,transaction,advance:n=>{now=time+n*day},get turns(){return turns;}};
}
test('new cohort is default off and legacy/V2 are mutually exclusive under actual SQLite transactions',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 await assert.rejects(f.store({}).issueUnsubscribe(customerKey),/disabled/);
 assert.equal(f.turns,0);
 const ctl=f.sequencer(),st=f.store();
 assert.equal(await f.transaction(q=>st.reserveLegacyProgram(q,'invoice_legacy')),true);
 assert.equal((await ctl.prepare(customerKey,'invoice_legacy',paid.productId)).reason,'legacy_review_program');
 f.db.prepare('insert into legacy_product_outbox values(?,?,?)').run('invoice_earlier','review_invitation','{"review_code":"existing"}');
 assert.equal((await ctl.prepare(customerKey,'invoice_earlier',paid.productId)).reason,'legacy_review_program');
 f.db.prepare('insert into legacy_product_outbox values(?,?,?)').run('invoice_alpha','review_invitation','{}');
 const cc=await Promise.all([ctl.prepare(customerKey,'invoice_alpha',paid.productId),ctl.prepare(customerKey,'invoice_alpha',paid.productId)]);
 assert.equal(cc.filter(x=>x.action==='schedule').length,1);
 assert.equal(await f.transaction(q=>st.reserveLegacyProgram(q,'invoice_alpha')),false);
 assert.equal(f.db.prepare('select count(*) n from phase').get().n,3);
 f.advance(7);
 const restarted=f.sequencer();
 const claims=await Promise.all([restarted.claim(customerKey),restarted.claim(customerKey)]);
 assert.equal(claims.filter(x=>x.action==='reserved').length,1);
 const first=claims.find(x=>x.action==='reserved');
 assert.equal((await restarted.accept(customerKey,first.sequenceId,first.idempotencyKey)).action,'accepted');
 f.advance(14);assert.equal((await f.sequencer().claim(customerKey)).day,14);
});
test('hashed opt-out capability closes all current and future reviews for a buyer, not another buyer',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 const ctl=f.sequencer(),st=f.store();
 assert.equal((await ctl.prepare(customerKey,'invoice_alpha',paid.productId)).action,'schedule');
 const issued=await st.issueUnsubscribe(customerKey);
 assert.equal(issued.length,43);
 const stored=f.db.prepare('select * from unsubscribe').get();
 assert.match(stored.digest,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(stored).includes(issued));
 assert.deepEqual(await st.confirmUnsubscribe('b'.repeat(43)),{status:'suppressed'});
 assert.equal(f.db.prepare('select status from review_sequence').get().status,'active');
 assert.deepEqual(await f.store({PURE_REVIEW_UNSUBSCRIBE_ENABLED:'true'}).confirmUnsubscribe(issued),{status:'suppressed'});
 assert.deepEqual(await f.store().confirmUnsubscribe(issued),{status:'suppressed'});
 assert.equal(f.db.prepare('select status from review_sequence').get().status,'closed');
 assert.equal((await ctl.prepare(customerKey,'invoice_later',paid.productId)).reason,'suppressed');
 assert.equal((await ctl.prepare(otherKey,'invoice_other',paid.productId)).action,'schedule');
});
test('unsubscribe on GET and cross-origin POST never write; valid same-origin confirmation opts out',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 const st=f.store(),token=await st.issueUnsubscribe(customerKey),handle=createHandler({store:st,env:on});
 const res=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},end(html){this.html=html;return this;},json(body){this.body=body;return this;}});
 const get=await handle({method:'GET',url:'/preferences#stop='+token},res());
 assert.equal(get.code,200);assert.doesNotMatch(get.html,new RegExp(token));
 assert.equal(get.headers['Cache-Control'],'private, no-store');
 assert.equal(f.db.prepare('select opted_out from customer_guard').get().opted_out,0);
 const req={method:'POST',headers:{origin:'https://untrusted.example','content-type':'application/json'},body:{token}};
 assert.equal((await handle(req,res())).code,403);
 assert.equal(f.db.prepare('select opted_out from customer_guard').get().opted_out,0);
 req.headers.origin='https://getpurelabs.com';
 assert.equal((await handle(req,res())).code,200);
 assert.equal(f.db.prepare('select opted_out from customer_guard').get().opted_out,1);
});
test('PostgreSQL adapter requests SERIALIZABLE with rollback and never returns an unknown legacy answer as clear',async()=>{
 const log=[];const pg=postgresTransaction({async connect(){return {async query(q,args){log.push(q);return {rows:[{present:true}]};},release(){log.push('release');}};}});
 assert.equal(await pg(q=>legacyReviewInPostgresOutbox(q,{invoiceId:'fixture'})),true);
 assert.deepEqual(log.slice(-2),['commit','release']);assert.match(log[0],/serializable/);
 assert.match(log[1],/nullif\(snapshot->>'review_code',''\)/);
 await assert.rejects(pg(()=>{throw Error('contended');}),/contended/);
 assert.deepEqual(log.slice(-2),['rollback','release']);
 assert.equal(await legacyReviewInPostgresOutbox(async()=>({rows:[{}]}),{invoiceId:'fixture'}),null);
});

test('failure inserting a phase rolls back the full sequence and its cohort selection',async t=>{
 const f=fixture();t.after(()=>f.db.close());
 f.db.exec("create trigger fail_phase before insert on phase when new.day=14 begin select raise(abort,'fixture phase failed');end");
 await assert.rejects(f.sequencer().prepare(customerKey,'invoice_alpha',paid.productId),/fixture phase failed/);
 for(const table of ['program','review_sequence','phase']) assert.equal(f.db.prepare('select count(*) n from '+table).get().n,0);
});
