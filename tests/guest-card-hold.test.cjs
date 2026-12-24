'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const native=require('../lib/native-gateway');
const guest=require('../lib/guest-checkout');
const {configuration}=require('../lib/pure-gateway');
const env={SITE_URL:'https://www.moleculedept.com',CHECKOUT_RATE_LIMIT_SECRET:'g'.repeat(40),
 PURE_GATEWAY_ENABLED:'true',PURE_GATEWAY_URL:'https://pay.example.test',PURE_GATEWAY_API_SECRET:'a'.repeat(40),
 PURE_GATEWAY_WEBHOOK_SECRET:'b'.repeat(40),PURE_GATEWAY_CURRENCIES:'CAD,USD'};

function fixture(currency='CAD'){
 const owner=randomUUID(),id=randomUUID(),method={id:randomUUID(),active:true,kind:'hosted_link',native_provider:'pure_gateway',currency:'USD',sale_scope:'goods'};
 const account={method_id:method.id,provider:'pure_gateway',mode:'live',account_tag:configuration(env).account_tag,countries:['US','CA']};
 const invoice={id,customer_id:owner,method_id:method.id,status:'accepted',kind:'goods',checkout_version:'checkout-2026-11-v8',
  request_data:{checkout:{guest:true},address:{country:'CA'}},payment_snapshot:{kind:'hosted_link'},currency,total_cents:10999,
  expires_at:new Date(Date.now()+600000).toISOString(),accepted_at:new Date(Date.now()-60000).toISOString(),paid_at:null,
  cancellation_status:null,cancellation_requested_at:null};
 const attempt={id:randomUUID(),invoice_id:id,method_id:method.id,account_tag:account.account_tag,mode:'live',provider:account.provider,
  amount_cents:invoice.total_cents,currency,operation:'sale',state:'unknown',error_code:'pure_gateway_session_uncertain',
  provider_session_id:null,provider_transaction_id:null,redirect_url:null,settlement_address:null,rampex_link_id:null,rampex_provider:null};
 const attempts=[attempt],calls=[],rates=[],fetches=[];
 const expected={id,status:'accepted',cancellation_status:'pending'};
 const db={auth:{getUser:async()=>({data:{user:{id:owner,email:'customer@example.test',email_confirmed_at:invoice.accepted_at}}})},
  from(table){
   const rows={commerce_invoices:[invoice],commerce_gateway_accounts:[account],commerce_payment_methods:[method],commerce_gateway_attempts:attempts}[table];
   const conditions=[],select=()=>rows.filter(row=>conditions.every(([k,v])=>row[k]===v));
   const q={select(){return q;},order(){return q;},limit(){return q;},eq(k,v){conditions.push([k,v]);return q;},
    then(resolve,reject){return Promise.resolve({data:select()}).then(resolve,reject);},
    single:async()=>select().length?{data:select()[0]}:{error:{code:'PGRST116'}},maybeSingle:async()=>({data:select()[0]||null})};
   return q;
  },
  async rpc(name,args){
   calls.push({name,args});
   assert.equal(name,'commerce_request_unbound_card_cancellation');
   assert.deepEqual(args,{p_id:id,p_attempt:attempt.id,p_customer:owner,p_actor:'customer:'+owner});
   invoice.cancellation_status='pending';invoice.cancellation_requested_at||=new Date().toISOString();
   return {data:{...expected,internal:'must not be sent'}};
  }
 };
 const deps={db,env:{...env},rateLimit:async(_db,key)=>rates.push(key),fetchImpl:async url=>{fetches.push(url);throw Error('No provider call allowed');}};
 let cookie;
 guest.credentialFor(id,{setHeader:(_,value)=>{cookie=value.split(';')[0];}},env,owner).issue();
 const post={action:'guest_card_hold',invoice_id:id,no_payment_sent:true};
 async function call(body,headers={},target=id){
  const req={method:body?'POST':'GET',headers:{origin:env.SITE_URL,'content-type':'application/json',cookie,...headers}};
  if(body)req.body=JSON.stringify(body);
  const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
  await native.handle(req,res,new URLSearchParams('native=customer&invoice='+target),deps);
  assert.deepEqual(fetches,[]);
  return res;
 }
 return {call,post,owner,invoice,attempts,attempt,account,method,deps,cookie,calls,rates,expected};
}

test('only a guest can put the exact unbound live card attempt on hold, including safe retries',async()=>{
 for(const currency of ['CAD','USD']){
  const f=fixture(currency),info=await f.call();
  assert.equal(info.code,200);assert.equal(info.data.invoice.can_request_card_hold,true);
  assert.deepEqual(info.data.attempts,[{id:f.attempt.id,state:'unknown',operation:'sale',error_code:f.attempt.error_code,redirect_url:null}]);
  assert.ok(!JSON.stringify(info.data).includes(f.account.account_tag));
  assert.equal(f.calls.length,0);
  const before=structuredClone(f.attempt);
  const first=await f.call(f.post);
  assert.equal(first.code,200);assert.deepEqual(first.data,f.expected);
  const stamp=f.invoice.cancellation_requested_at;
  assert.ok(stamp);assert.equal(f.invoice.status,'accepted');assert.deepEqual(f.attempt,before);
  const refreshed=await f.call();
  assert.equal(refreshed.data.invoice.cancellation_status,'pending');
  assert.equal(refreshed.data.gateway.ready,false);assert.ok(!Object.hasOwn(refreshed.data.invoice,'can_request_card_hold'));
  assert.deepEqual((await f.call(f.post)).data,f.expected);assert.equal(f.invoice.cancellation_requested_at,stamp);
  assert.equal(f.calls.length,2);assert.deepEqual(f.calls[0],f.calls[1]);
  assert.deepEqual(f.rates,Array(2).fill('guest-card-hold:'+f.owner));
 }
});

test('hostile origins, signed-in users, guest cookie substitution and extra request fields are refused',async()=>{
 const f=fixture(),authorization='Bearer account-token-fixture-01234';
 const signedIn=await f.call(undefined,{authorization});
 assert.equal(signedIn.code,200);assert.ok(!Object.hasOwn(signedIn.data.invoice,'can_request_card_hold'));
 for(const [body,headers,code] of [
  [f.post,{origin:'https://wrong.example.test'},403],[f.post,{origin:undefined},403],[f.post,{authorization},403],
  [f.post,{cookie:undefined},401],[f.post,{cookie:f.cookie+'x'},401],[f.post,{cookie:f.cookie+'; '+f.cookie},401],
  [{...f.post,invoice_id:randomUUID()},{},401],[{...f.post,invoice_id:'bad'},{},400],
  [{...f.post,no_payment_sent:false},{},400],[{...f.post,no_payment_sent:'true'},{},400],
  [{...f.post,attempt_id:f.attempt.id},{},400],[{...f.post,customer_id:randomUUID()},{},400],
  [{...f.post,p_actor:'admin:unpaid-cancellation'},{},400],[f.post,{'content-type':'text/plain'},415]
 ])assert.equal((await f.call(body,headers)).code,code);
 assert.equal((await f.call(undefined,{},randomUUID())).code,401);
 f.invoice.customer_id=randomUUID();
 assert.equal((await f.call(f.post)).code,404);
 assert.equal(f.calls.length,0);
});

test('stale, paid, bound, mismatched and ambiguous attempts never advertise or request a hold',async()=>{
 for(const [key,changes] of [
  ['invoice',[{status:'paid'},{paid_at:new Date().toISOString()},{status:'void'},{accepted_at:null},
    {expires_at:new Date(Date.now()-1).toISOString()},{expires_at:null},{checkout_version:null},{kind:'membership'},
    {payment_snapshot:{kind:'interac'}},{request_data:{checkout:{guest:false}}},{tracking_number:'1'},
    {cancellation_status:'review'},{cancellation_status:'pending'},{cancellation_requested_at:new Date().toISOString()}]],
  ['account',[{mode:'sandbox'},{account_tag:'x'.repeat(64)},{provider:'rampex'}]],
  ['method',[{kind:'bank_transfer'},{active:false},{sale_scope:'membership'},{native_provider:'rampex'}]],
  ['attempt',[{id:'bad'},{invoice_id:randomUUID()},{method_id:randomUUID()},{amount_cents:1},{currency:'USD'},
    {state:'paid'},{state:'started'},{state:'declined'},{error_code:'other'},{operation:'refund'},{provider:'rampex'},
    {mode:'sandbox'},{account_tag:'x'.repeat(64)},{provider_session_id:'pi_test'},{provider_transaction_id:'ch_test'},
    {redirect_url:'https://pay.example.test'},{settlement_address:'address'},{rampex_link_id:'1'},{rampex_provider:'hosted'}]]
 ]){
  for(const change of changes){
   const f=fixture();Object.assign(f[key],change);
   const info=await f.call();assert.ok(!info.data.invoice?.can_request_card_hold,JSON.stringify(change));
   const result=await f.call(f.post);assert.ok([404,409].includes(result.code),JSON.stringify(change));
   assert.equal(f.calls.length,0);
  }
 }
 for(const change of [f=>f.attempts.pop(),f=>f.attempts.push({...f.attempt,id:randomUUID(),state:'declined'}),f=>f.deps.env.PURE_GATEWAY_ENABLED='false']){
  const f=fixture();change(f);
  assert.ok(!(await f.call()).data.invoice.can_request_card_hold);assert.equal((await f.call(f.post)).code,409);
  assert.equal(f.calls.length,0);
 }
});

test('rate limits and database races cannot be reported as completed cancellations',async()=>{
 const f=fixture();
 f.deps.rateLimit=async()=>{throw Object.assign(Error('Rate limited'),{status:429});};
 assert.equal((await f.call(f.post)).code,429);assert.equal(f.calls.length,0);
 for(const bad of [{error:{code:'PT409'}},{data:null},{data:{id:'wrong',status:'accepted',cancellation_status:'pending'}},
  {data:{status:'void'}},{data:{status:'paid'}},{data:{cancellation_status:'review'}}]){
  const r=fixture();r.deps.db.rpc=async()=>bad.data?{data:{...r.expected,...bad.data}}:bad;
  const response=await r.call(r.post);
  assert.equal(response.code,409);assert.deepEqual(Object.keys(response.data),['error']);
 }
});
