'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const payouts=require('../lib/partner-payouts'),program=require('../lib/partner-program'),bank=require('../lib/partner-bank');
const terms='partner-2026-12-v2',id='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222';
const wallet='0x'+'1'.repeat(40),otherWallet='0x'+'2'.repeat(40),tx='0x'+'a'.repeat(64);
const env={POLYGON_USDC_RPC_URL:'https://primary.example',POLYGON_USDC_SECONDARY_RPC_URL:'https://secondary.example',PARTNER_BANK_ENCRYPTION_KEY:'1'.repeat(64)};
function database(batch={id,partner_id:owner,status:'processing',version:2,method:'bank'}){
 const calls=[];
 const db={calls,async rpc(name,args){calls.push([name,args]);return{data:{id,status:'paid',version:3}};},
  from(name){
   assert.equal(name,'commerce_partner_payout_batches');
   return{select(fields){assert.ok(!fields.includes('encrypted_details'));return this;},eq(k,v){assert.equal(k,'id');assert.equal(v,id);return this;},async maybeSingle(){return{data:batch};}};
  }
 };
 return db;
}
test('payout preference requires current terms, explicit consent and matching valid address',async()=>{
 const db=database(),body={method:'usdc_polygon',address:wallet,confirm_address:wallet,accepted:true,authorized:true,terms_version:terms};
 await payouts.savePreference(db,owner,body,terms);
 assert.deepEqual(db.calls[0],['commerce_partner_save_payout_preference',{p_partner:owner,p_method:'usdc_polygon',p_address:wallet,p_terms_version:terms,p_authorized:true}]);
 for(const change of [{confirm_address:otherWallet},{accepted:false},{authorized:false},{terms_version:'old'},{method:'usdc_base'},{address:'0x'+'0'.repeat(40)}]){
  const bad=database();await assert.rejects(payouts.savePreference(bad,owner,{...body,...change},terms));assert.equal(bad.calls.length,0);
 }
});
test('legacy direct recording and unconfirmed cancellation cannot bypass the batch lifecycle',async()=>{
 const db=database();await assert.rejects(payouts.adminAction(db,{action:'record_payout',funds_sent:true}),/prepare a payout/);
 for(const funds_sent of [undefined,true])await assert.rejects(payouts.adminAction(db,{action:'cancel_payout',id,version:2,funds_sent}),/no funds/);
 assert.equal(db.calls.length,0);
 await payouts.adminAction(db,{action:'cancel_payout',id,version:2,funds_sent:false});
 assert.equal(db.calls[0][0],'commerce_cancel_partner_payout');assert.equal(db.calls[0][1].p_no_funds_sent,true);
});
test('preparation takes amount and destination from SQL, not client payout fields',async()=>{
 const db=database();await payouts.adminAction(db,{action:'prepare_payout',id,partner_id:owner,method:'usdc_polygon',sender_address:wallet,amount_cents:999999999,destination:otherWallet},{env});
 assert.deepEqual(db.calls[0],['commerce_prepare_partner_payout',{p_id:id,p_partner:owner,p_method:'usdc_polygon',p_sender_address:wallet}]);
});
test('bank completion requires processing, external-send attestation and server-owned actor',async()=>{
 const body={action:'record_bank_payout',id,version:2,reference:'bank-reference-123',funds_sent:true,actor:'forged'};
 const db=database();await payouts.adminAction(db,body,{actor:'admin:owner'});
 assert.deepEqual(db.calls[0],['commerce_complete_partner_payout',{p_id:id,p_version:2,p_reference:'bank-reference-123',p_proof:{type:'bank_manual',funds_sent:true},p_actor:'admin:owner'}]);
 for(const change of [{funds_sent:false},{reference:'short'},{version:-1}])await assert.rejects(payouts.adminAction(database(),{...body,...change}));
 await assert.rejects(payouts.adminAction(database({status:'prepared',method:'bank'}),body),/Start this bank/);
 await assert.rejects(payouts.adminAction(database({status:'processing',method:'usdc_polygon'}),body),/Start this bank/);
});
test('bank detail access reads the immutable batch snapshot with explicit purpose',async()=>{
 const saved={holder:'Test Holder',account_number:'12345678'},encrypted=bank.encrypt(saved,owner,env),db=database();
 db.rpc=async(name,args)=>{db.calls.push([name,args]);return{data:{partner_id:owner,encrypted_details:encrypted}};};
 await assert.rejects(payouts.adminAction(db,{action:'read_payout_bank',id}),/Confirm/);
 const result=await payouts.adminAction(db,{action:'read_payout_bank',id,payout_purpose:true},{env});
 assert.deepEqual(result.bank,saved);assert.equal(db.calls[0][0],'commerce_partner_read_payout_bank');
});
test('client-supplied crypto proof is ignored and no completion occurs when chain verification fails',async()=>{
 const db=database({id,status:'processing',method:'usdc_polygon',currency:'USD',amount_cents:10000,chain_id:137,token_address:require('../lib/partner-crypto-payout').TOKEN_ADDRESS,
  sender_address:wallet,destination:{address:otherWallet},processing_at:new Date().toISOString()});
 await assert.rejects(payouts.adminAction(db,{action:'verify_crypto_payout',id,version:2,tx_hash:tx,funds_sent:true,proof:{valid:true}},{env,fetchImpl:async()=>{throw Error('offline');}}),/temporarily unavailable/);
 assert.equal(db.calls.length,0);
});
test('replaying a paid crypto payout reuses only its stored matching proof',async()=>{
 const proof={type:'usdc_polygon_transfer',tx_hash:tx,log_index:4};
 const db=database({id,status:'paid',method:'usdc_polygon',proof});
 await payouts.adminAction(db,{action:'verify_crypto_payout',id,version:2,tx_hash:tx,funds_sent:true},{env});
 assert.deepEqual(db.calls[0][1].p_proof,proof);assert.equal(db.calls[0][1].p_reference,'polygon:'+tx+':4');
 await assert.rejects(payouts.adminAction(database({id,status:'paid',method:'usdc_polygon',proof}),{action:'verify_crypto_payout',id,version:2,tx_hash:'0x'+'b'.repeat(64),funds_sent:true},{env}),/different transfer/);
});
test('admin overview refreshes before parallel reads, bounds concurrency, and preserves partner order',async()=>{
 const partners=Array.from({length:17},(_,n)=>({customer_id:'p'+n,code:'CODE'+n,status:'active'}));
 const refreshed=new Set();let active=0,maxActive=0;
 const pause=async()=>{active++;maxActive=Math.max(maxActive,active);await new Promise(resolve=>setImmediate(resolve));active--;};
 const db={
  async rpc(name,args){
   if(name==='commerce_partner_performance')return{data:{}};
   const partner=args.p_customer||args.p_partner;
   if(name==='commerce_refresh_partner'){await pause();refreshed.add(partner);return{data:null};}
   assert.ok(refreshed.has(partner));await pause();
   if(name==='commerce_partner_payout_overview')return{data:{preference:null,batches:[]}};
   if(name==='commerce_partner_summary')return{data:{eligible_cents:0}};
   throw Error('Unexpected RPC');
  },
  from(name){let partner;return{select(){return this;},eq(k,v){partner=v;return this;},order(){return this;},async limit(){assert.equal(name,'commerce_partners');return{data:partners};},
   async maybeSingle(){assert.equal(name,'commerce_partner_banks');assert.ok(refreshed.has(partner));await pause();return{data:null};}};}
 };
 const password='test-admin-password-not-a-secret',res={setHeader(){},status(n){this.statusCode=n;return this;},json(value){this.body=value;return this;}};
 await program.handle({method:'GET',headers:{'x-admin-password':password}},res,new URLSearchParams('partner=admin'),{db,env:{ADMIN_ORDERS_PASSWORD:password}});
 assert.equal(res.statusCode,200);assert.deepEqual(res.body.partners.map(p=>p.customer_id),partners.map(p=>p.customer_id));
 assert.ok(maxActive>=12,'reads should run concurrently');assert.ok(maxActive<=24,'only eight partners, with three reads each, may run at once');
});

test('the admin overview names each partner and still opens when names cannot be read',async()=>{
 const rows=[{customer_id:'p1',code:'ONE',status:'active'},{customer_id:'p2',code:'TWO',status:'active'}];
 const load=async users=>{
  const db={auth:{admin:{getUserById:users}},rpc:async name=>({data:name==='commerce_partner_payout_overview'?{preference:null,batches:[]}:{}}),
   from(name){return{select(){return this;},eq(){return this;},in(){return this;},order(){return name==='commerce_partner_codes'?Promise.resolve({data:[{partner_id:'p1',code:'ONE'},{partner_id:'p1',code:'EXTRA'}]}):this;},limit:async()=>({data:rows}),maybeSingle:async()=>({data:null})};}};
  const password='test-admin-password-not-a-secret',res={setHeader(){},status(n){this.statusCode=n;return this;},json(value){this.body=value;return this;}};
  await program.handle({method:'GET',headers:{'x-admin-password':password}},res,new URLSearchParams('partner=admin'),{db,env:{ADMIN_ORDERS_PASSWORD:password}});
  assert.equal(res.statusCode,200);return res.body.partners;
 };
 const [one]=await load(async id=>({data:{user:{id,email:id+'@example.test',user_metadata:{full_name:' Sample Name ',secret:'kept back'}}}}));
 assert.equal(one.name,'Sample Name');assert.equal(one.email,'p1@example.test');assert.deepEqual(one.codes,['ONE','EXTRA']);assert.equal(JSON.stringify(one).includes('kept back'),false);
 const without=await load(async()=>{throw Error('down');});
 assert.equal(without.length,2);assert.equal(without[0].email,undefined);
});
