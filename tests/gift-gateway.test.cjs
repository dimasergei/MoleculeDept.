'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHmac}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const gifts=require('../lib/gift-orders');
const gateway=require('../lib/pure-gateway');
const payments=require('../lib/pure-gateway-payments');

const env={
  SITE_URL:'https://store.test',RESEND_API_KEY:'fixture',ORDER_CONFIRMATION_FROM:'store@store.test',
  COMMERCE_NOTIFICATION_JOB_SECRET:'m'.repeat(40),CHECKOUT_RATE_LIMIT_SECRET:'l'.repeat(40),
  PURE_GATEWAY_ENABLED:'true',PURE_GATEWAY_CURRENCIES:'CAD,USD',PURE_GATEWAY_URL:'https://pay.test',
  PURE_GATEWAY_API_SECRET:'a'.repeat(40),PURE_GATEWAY_WEBHOOK_SECRET:'b'.repeat(40)
};
const makeUser=()=>({id:randomUUID(),email:randomUUID()+'@example.test',email_confirmed_at:'2026-01-01'});
const date=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);

// Run the actual card RPC in Postgres. Stand-ins stand only for the pre-existing
// wire ledger, authentication and external services. No real charges or email.
async function fixture(t) {
  const sql=await PGlite.create();
  t.after(()=>sql.close());
  await sql.exec(`
    create role service_role;create role anon;create role authenticated;
    create table public.pure_gift_orders(
      id uuid primary key,purchaser_id uuid,purchaser_email text,recipient_email text,recipient_name text,note text,
      amount_cents integer,send_date date,digest text,method_id uuid,payment jsonb,status text default 'pending',
      payment_reference text,refund_reference text,claimed_by uuid,notification_status text default 'waiting',
      notification_round int default 0,created_at timestamptz default now());
    create table public.commerce_payment_methods (id uuid default gen_random_uuid(),active boolean default true,
      native_provider text default 'pure_gateway',kind text default 'hosted_link',currency text default 'USD',
      sale_scope text default 'goods',display_order integer default 1);
    create table public.commerce_gateway_accounts (method_id uuid,provider text default 'pure_gateway',
      mode text default 'live',account_tag text,countries text[] default array['US','CA']);
    create function public.pure_gift_delivery_ready() returns boolean language sql as $$select true$$;
    create function public.pure_gift_transition(oid uuid,action text,info jsonb)
    returns text language plpgsql as $$
    begin
      if action='fund' then
        update public.pure_gift_orders set status='funded',payment_reference=info->>'reference' where id=oid and status='pending';
      elsif action='refund_start' then
        update public.pure_gift_orders set status='refund_pending' where id=oid and status in ('funded','claimed');
      elsif action='refund_finish' then
        update public.pure_gift_orders set status='refunded',refund_reference=info->>'reference' where id=oid and status='refund_pending';
      elsif action='cancel' then
        update public.pure_gift_orders set status='cancelled' where id=oid and status='pending';
      end if;
      return 'ok';
    end $$;
    insert into public.commerce_payment_methods default values;
  `);
  await sql.query('insert into public.commerce_gateway_accounts(method_id,account_tag) select id,$1 from public.commerce_payment_methods',[gateway.configuration(env).account_tag]);
  await sql.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261221040000_gift_card_gateway.sql'),'utf8'));
  const buyer=makeUser(),other=makeUser(),calls=[],intents=new Map();
  const state={buyer,other,user:buyer,sql,calls,intents,allow:true};
  const snapshot=async()=> (await sql.query('select to_jsonb(g) as gift from public.pure_gift_orders g')).rows.map(x=>x.gift);
  state.snapshot=snapshot;
  const db={
    auth:{getUser:async()=>({data:{user:state.user}})},
    from(name){
      const filters=[];
      const rows=async()=>({data:name==='commerce_gateway_attempts'?[]:(await snapshot()).filter(row=>filters.every(test=>test(row)))});
      const single=async()=>({data:(await rows()).data[0]||null});
      return {
        select(){return this;},order(){return this;},or(){return this;},
        lte(key,value){filters.push(row=>row[key]<=value);return this;},
        eq(key,value){filters.push(row=>row[key]===value);return this;},
        single,maybeSingle:single,range:rows,limit:rows
      };
    },
    async rpc(name,params){
      if (name==='consume_store_checkout_limit') return {data:state.allow};
      if (name==='pure_gift_transition') {
        if (params.p_action==='notify_claim') return {data:'skip'};
        throw Error('Unexpected legacy transition '+params.p_action);
      }
      assert.equal(name,'pure_gift_card');
      try {
        const result=await sql.query('select public.pure_gift_card($1,$2,$3) as outcome',[params.p_id,params.p_action,JSON.stringify(params.p_data)]);
        return {data:result.rows[0].outcome};
      } catch (error) {return {error};}
    }
  };
  const fetchImpl=async(url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer '+env.PURE_GATEWAY_API_SECRET);
    const body=JSON.parse(options.body);
    calls.push({url,body});
    if (url==='https://pay.test/api/payments/create') {
      const pi='pi_'+body.orderId.replaceAll('-','');
      if (!intents.has(pi)) intents.set(pi,{
        paymentIntentId:pi,status:'requires_payment_method',currency:'usd',metadata:{orderId:body.orderId},
        amount:body.amountCents,amountReceived:0,amountRefunded:0,livemode:true,chargeId:null,paidAt:null
      });
      return Response.json({paymentIntentId:pi,payUrl:(state.badUrl?'https://other.test':'https://pay.test')+'/pay?pi='+pi});
    }
    assert.equal(url,'https://pay.test/api/payments/status');
    return Response.json(intents.get(body.paymentIntentId));
  };
  state.request=async(action,body,region='US',overrides={})=>{
    const headers={'x-vercel-ip-country':region,origin:env.SITE_URL,authorization:'Bearer '+'k'.repeat(28),'content-type':'application/json'};
    const req={headers,url:'/api/customer-config?gift_order='+action,body,method:body?'POST':'GET',...overrides};
    const res={setHeader(){},status(code){this.code=code;return this;},json(payload){return {code:this.code,...payload};}};
    return gifts.handle(req,res,action,{db,env,fetchImpl,assertAdmin:async()=>{}});
  };
  state.event=(orderId,paymentIntentId,eventType='succeeded',valid=true)=>{
    const raw=Buffer.from(JSON.stringify({orderId,paymentIntentId,eventType}));
    const time=Math.floor(Date.now()/1000);
    const mac=createHmac('sha256',valid?env.PURE_GATEWAY_WEBHOOK_SECRET:'invalid').update(time+'.').update(raw).digest('hex');
    return payments.event(db,raw,{headers:{'x-pure-gateway-signature':'t='+time+',v1='+mac}},env,fetchImpl);
  };
  return state;
}
const form=()=>({request_id:randomUUID(),design:'iris',amount_cents:7500,mode:'gift',recipient:'Alex',
  recipient_email:'alex@example.test',confirm_email:'alex@example.test',note:'Hello!',consent:true,send_date:date(1)});
const paid=entry=>({...entry,amountReceived:entry.amount,status:'succeeded',chargeId:'ch_784544655',paidAt:new Date().toISOString()});

test('US/CA verified checkout, scoped replay, strict settlement and reversals',async t=>{
  const f=await fixture(t), {request,sql,calls,intents}=f;
  await t.test('service-only RPC and enabled USD regions',async()=>{
    for (const role of ['anon','authenticated']) {
      await sql.exec('set role '+role);
      await assert.rejects(sql.query("select public.pure_gift_card(null,'options','{}')"),/permission denied/);
      await sql.exec('reset role');
    }
    for (const country of ['US','CA','GB','']) {
      const response=await request('card_options',null,country);
      assert.equal(response.available,['US','CA'].includes(country));
      assert.equal(response.currency,'USD');
    }
    await sql.exec('update public.commerce_payment_methods set active=false');
    assert.equal((await request('card_options')).available,false);
    await sql.exec('update public.commerce_payment_methods set active=true');
  });
  await t.test('identity, consent, date, amount, design, country and rate checks precede payment',async()=>{
    f.user={...f.buyer,email_confirmed_at:null};
    assert.equal((await request('checkout',form())).code,401);
    f.user=f.buyer;
    for (const input of [{amount_cents:2499},{amount_cents:100001},{design:'fake'},{consent:false},{send_date:date(29)}]) {
      assert.equal((await request('checkout',{...form(),...input})).code,400);
    }
    assert.equal((await request('checkout',form(),'GB')).code,409);
    f.allow=false;
    assert.equal((await request('checkout',form())).code,429);
    f.allow=true;
    assert.equal(calls.length,0);
  });
  const input=form();
  const created=await request('checkout',input,'CA');
  assert.equal(created.code,200,JSON.stringify(created));
  const id=created.order.id,pi=new URL(created.redirect_url).searchParams.get('pi');
  await t.test('one persisted binding, no exposed provider metadata, no unsafe wire actions',async()=>{
    assert.equal(id[14],'8');
    assert.notEqual(id,input.request_id);
    assert.equal(created.order.design,'iris');
    assert.equal(created.order.card,true);
    assert.equal(created.order.payment,null);
    assert.equal(calls[0].body.returnUrl,'https://store.test/gift-cards?order='+id);
    assert.equal(calls[0].body.currency,'usd');
    assert.equal(calls[0].body.amountCents,7500);
    assert.equal((await request('checkout',input)).redirect_url,created.redirect_url);
    assert.equal((await request('checkout',{...input,design:'ruby'})).code,409);
    assert.equal((await request('checkout',{...input,amount_cents:8000})).code,409);
    assert.equal(calls.filter(row=>row.url.endsWith('/create')).length,1);
    assert.equal((await request('account')).purchases[0].payment,null);
    assert.equal((await request('admin',{id,action:'fund',confirmed:true})).code,409);
    assert.equal((await request('admin',{id,action:'refund_finish',confirmed:true})).code,409);
    assert.equal((await request('cancel',{id,confirmed:true})).code,409);
    f.user=f.other;
    assert.equal((await request('sync',{id})).code,404);
    assert.equal((await request('claim',{id})).code,404);
    const second=await request('checkout',input);
    assert.notEqual(second.order.id,id);
    assert.notEqual(second.redirect_url,created.redirect_url);
    await assert.rejects(f.event(second.order.id,pi),/does not match/);
    f.user=f.buyer;
  });
  await t.test('bad signature, wrong order, forged success and incomplete payments never fund',async()=>{
    const initial=intents.get(pi);
    await assert.rejects(f.event(id,pi,'succeeded',false),/signature/);
    await assert.rejects(f.event(id,pi),/could not confirm/);
    for (const wrong of [{livemode:false},{amountReceived:7499},{amount:7501},{currency:'cad'},
        {metadata:{orderId:randomUUID()}},{paymentIntentId:'pi_unrelated123'},{chargeId:null},{paidAt:null}]) {
      intents.set(pi,{...paid(initial),...wrong});
      const result=await request('sync',{id,status:'paid'});
      assert.ok(result.code>=400);
      assert.equal((await f.snapshot()).find(row=>row.id===id).status,'pending');
    }
    intents.set(pi,{...initial,status:'processing'});
    assert.equal((await request('sync',{id})).redirect_url,null);
    intents.set(pi,initial);
  });
  await t.test('signed provider notification and customer sync converge on one settlement',async()=>{
    intents.set(pi,paid(intents.get(pi)));
    await assert.rejects(f.event(id,pi,'refunded'),/could not confirm/);
    assert.equal((await f.snapshot()).find(row=>row.id===id).status,'pending');
    assert.equal((await f.event(id,pi)).live_payment_applied,true);
    assert.equal((await f.event(id,pi)).live_payment_applied,true);
    const synced=await request('sync',{id});
    assert.equal(synced.order.status,'funded');
    assert.equal(synced.redirect_url,null);
    assert.equal((await request('checkout',input)).redirect_url,null);
    const record=(await f.snapshot()).find(row=>row.id===id);
    assert.equal(record.payment_reference,'ch_784544655');
    assert.equal(record.payment.provider_session_id,pi);
  });
  await t.test('verified full refund closes gift and stale success cannot revive it',async()=>{
    const before=intents.get(pi);
    intents.set(pi,{...before,amountRefunded:7500,refund:{id:'re_1234567',amount:7500,status:'succeeded',createdAt:new Date().toISOString()}});
    assert.equal((await f.event(id,pi,'refunded')).refunded,true);
    intents.set(pi,before);
    assert.equal((await f.event(id,pi)).live_payment_applied,false);
    assert.equal((await request('sync',{id})).order.status,'refunded');
  });
  await t.test('verified cancelled intent is never re-created and hostile redirects are rejected',async()=>{
    const self={...form(),mode:'self',design:'graphite'};
    const res=await request('checkout',self);
    assert.equal(res.order.recipient_email,f.buyer.email);
    const ownPi=new URL(res.redirect_url).searchParams.get('pi');
    intents.get(ownPi).status='canceled';
    assert.equal((await f.event(res.order.id,ownPi,'canceled')).canceled,true);
    assert.equal((await request('checkout',self)).redirect_url,null);
    f.badUrl=true;
    assert.equal((await request('checkout',form())).code,503);
  });
});
