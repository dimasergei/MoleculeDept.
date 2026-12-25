'use strict';
// Stripe is the only way to pay. Saved settings for any other route must not reopen it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{Readable}=require('node:stream');
const {accepted,choices}=require('../lib/pure-payment-policy'),checkout=require('../lib/direct-checkout'),multi=require('../lib/multi-payment-commerce'),native=require('../lib/native-gateway');
const id=n=>'c1000000-0000-4000-8000-00000000000'+n;
const password='offline-admin-fixture-not-a-real-secret-123';
const env={SITE_URL:'https://www.moleculedept.com',ADMIN_ORDERS_PASSWORD:password,CHECKOUT_RATE_LIMIT_SECRET:'x'.repeat(40),
 ...require('./helpers/fake-stripe.cjs').stripeEnv,
 RAMPEX_ENABLED:'true',RAMPEX_MODE:'live',RAMPEX_API_KEY:'isolated-rampex-key',RAMPEX_WEBHOOK_SECRET:'isolated-rampex-webhook-secret',
 POLYGON_USDC_ENABLED:'true',POLYGON_USDC_RECIPIENT:'0x1111111111111111111111111111111111111111',POLYGON_USDC_RPC_URL:'https://polygon-rpc.test',POLYGON_USDC_SECONDARY_RPC_URL:'https://second-polygon.test'};
const base={active:true,kind:'hosted_link',currency:'USD',sale_scope:'goods',version:1,countries:['US'],label:'Payment',display_order:1};
const stripe={...base,id:id(1),native_provider:'pure_gateway'};
const others=[{...base,id:id(2),native_provider:'rampex',rampex_provider:'hosted'},...['polygon_usdc','base_usdc','ethereum_usdc'].map((native_provider,i)=>({...base,id:id(3+i),native_provider})),
 {...base,id:id(6),kind:'interac',provider_key:'interac',currency:'CAD',sale_scope:'both'},{...base,id:id(7),kind:'bank_transfer',provider_key:'bank_transfer'}];
const list=rows=>({from(table){
 const data=table==='commerce_gateway_accounts'?rows.filter(m=>m.native_provider).map(m=>({method_id:m.id,provider:m.native_provider,mode:'live',countries:m.countries,rampex_provider:m.rampex_provider,
  account_tag:require('../lib/gateway-config').configuration(m.native_provider,env).account_tag})):rows;
 const query={then:(ok,no)=>Promise.resolve({data}).then(ok,no)};for(const name of ['select','eq','in','is','order','limit'])query[name]=()=>query;return query;}});
const response=()=>({setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}});
const admin=body=>({method:'POST',url:'/',headers:{origin:env.SITE_URL,'content-type':'application/json','x-admin-password':password},body});

test('only Stripe cards and Stripe invoices are accepted',()=>{
 assert.equal(accepted(stripe),true);assert.equal(accepted({provider_key:'stripe',native_provider:null}),true);
 for(const method of [...others,{provider_key:'paypal'},{provider_key:'btcpay'},{provider_key:'custom'},{native_provider:'nmi',provider_key:'stripe'},{},null])assert.equal(accepted(method),false);
});
test('checkout offers Stripe alone while every other route is still active in the database',async()=>{
 for(const currency of ['USD','CAD']){
  const offered=await checkout.methods(list([...others,stripe]),env,'US',currency);
  assert.deepEqual(offered.map(m=>m.id),currency==='USD'?[stripe.id]:[]);
 }
 // The same fixtures are all usable routes once the rule is lifted, so the rule is what closes them.
 const {payments}=require('../config/checkout.json'),rule=payments.accepted;
 try{payments.accepted=[...rule,...others.map(m=>m.native_provider||m.kind)];assert.ok((await checkout.methods(list([...others,stripe]),env,'US','USD')).length>1);}finally{payments.accepted=rule;}
 assert.deepEqual(choices([stripe]).map(choice=>choice.key),['card']);
});
test('staff cannot reopen another route or issue an invoice through one',async()=>{
 const deps={env,rateLimit:async()=>{},db:{rpc(){throw Error('Nothing may be written');},from:table=>({select(){return this;},eq(){return this;},single:async()=>({data:table==='commerce_payment_methods'?others[4]:{kind:'goods'}})})}};
 const saved=response();
 await multi.handle(admin({action:'save_method',id:id(6),version:0,provider_key:'interac',kind:'interac',currency:'CAD',label:'Interac',payee:'Fixture payee',instructions:'Send to receiving@example.test',acceptance_reference:'Fixture reference',
  display_order:1,sale_scope:'goods',active:true,business_confirmed:true,catalog_accepted:true}),saved,new URLSearchParams('commerce=admin&view=methods'),deps);
 assert.equal(saved.code,409,saved.body.error);assert.match(saved.body.error,/Stripe only/);
 const issued=response();
 await multi.handle(admin({action:'issue',id:id(8),method_id:id(6)}),issued,new URLSearchParams('commerce=admin&view=methods'),deps);
 assert.equal(issued.code,409);assert.match(issued.body.error,/Stripe only/);
 const configured=response();
 const raw={action:'configure',provider:'polygon_usdc',active:true},{body:_,...request}=admin(raw);
 await native.handle(Object.assign(Readable.from([Buffer.from(JSON.stringify(raw))]),request),configured,new URLSearchParams('native=admin'),deps);
 assert.equal(configured.code,409,configured.body.error);assert.match(configured.body.error,/Stripe only/);
});
test('the storefront publishes no transfer or wallet payment page',()=>{
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 // The last publish step deletes every file that no published page or server file names.
 const out=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'stripe-only-')),earlier=['guest-interac-pay.js','polygon-usdc-pay.js','workspace-v2.js'];
 for(const [file,text] of [['pay.html','<script src="/pay.js"></script>'],['pay.js','start()'],...earlier.map(file=>[file,'start()'])])fs.writeFileSync(path.join(out,file),text);
 require('../scripts/lab-store/sweep.cjs').sweep(out);
 assert.deepEqual(fs.readdirSync(out).sort(),['pay.html','pay.js']);fs.rmSync(out,{recursive:true});
 assert.doesNotMatch(read('scripts/lab-store/publish.cjs').match(/const documents = .*/)[0],/interac/);
 assert.doesNotMatch(read('api/customer-config.js'),/guest_interac/);
 assert.doesNotMatch(read('lib/invoice-notifications.js'),/guest-interac-pay/);
 assert.match(read('admin-gateways.html'),/name="provider" value="pure_gateway"/);
 assert.doesNotMatch(read('admin-gateways.html'),/usdc|rampex|payerurl|peptidepay|nmi/i);
});
test('the database change switches off every other route, records it and keeps the rows',async()=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
 await db.exec(`create table commerce_payment_methods(id uuid primary key,kind text,provider_key text,native_provider text,active boolean,version integer,updated_at timestamptz);
  create table commerce_events(id bigserial primary key,method_id uuid,action text,actor text,details jsonb);`);
 const rows=[[1,'hosted_link','custom','pure_gateway',true],[2,'hosted_link','stripe',null,true],[3,'hosted_link','custom','rampex',true],[4,'hosted_link','custom','base_usdc',true],
  [5,'interac','interac',null,true],[6,'bank_transfer','bank_transfer',null,true],[7,'hosted_link','paypal',null,false]];
 for(const [n,...row] of rows)await db.query('insert into commerce_payment_methods values($1,$2,$3,$4,$5,1,now())',[id(n),...row]);
 const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261224082528_stripe_only_payment_methods.sql'),'utf8');
 await db.exec(sql);await db.exec(sql);
 const after=(await db.query('select id,active,version from commerce_payment_methods order by id')).rows;
 assert.deepEqual(after.map(row=>[row.active,row.version]),[[true,1],[true,1],[false,2],[false,2],[false,2],[false,2],[false,1]]);
 assert.equal((await db.query('select count(*)::int n from commerce_events')).rows[0].n,4);
 await db.close();
});
