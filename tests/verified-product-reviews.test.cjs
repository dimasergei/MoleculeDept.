'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const {JSDOM} = require('jsdom');
const reviews = require('../lib/product-reviews');
const credit = require('../lib/review-credit');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const migration = name => source('supabase/migrations/' + name + '.sql');
const productId = 'cagrilintide';

test('verified review lifecycle uses delivered paid lines, due invitations and per-customer uniqueness', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role; create schema commerce_internal;');
    await db.exec(migration('20261110040926_manual_invoice_commerce'));
    await db.exec(migration('20261122000400_storefront_reviews'));
    await db.exec(migration('20261122000500_review_credit'));
    await db.exec(migration('20261210130000_verified_product_reviews'));
    const customerId = randomUUID(), invoiceId = randomUUID(), other = randomUUID();
    await db.query(`insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,request_digest,request_data,status,pricing)
      values($1,$2,'person@example.test','Private customer','goods',repeat('a',64),'{"items":[{"id":"some-other-item"}]}','delivered',
        '{"lines":[{"id":"cagrilintide","size":"5mg","qty":2},{"id":"cagrilintide","size":"10mg","qty":1}]}')`, [invoiceId,customerId]);
    await db.query("insert into commerce_storefront_reviews(invoice_id,rating) values($1,5)", [invoiceId]);
    await db.query("insert into commerce_review_invitations values($1,$2,now()+interval '7 days')", [invoiceId,customerId]);
    const rpc = async (name, args) => (await db.query('select public.' + name + '(' + args.map((_, i) => '$'+(i+1)).join(',') + ') as value', args)).rows[0].value;
    const eligibility = (customer, id) => rpc('commerce_product_review_eligibility',[customer,id]);
    const submit = (customer, id) => rpc('commerce_submit_product_review',[customer,id,1,'  Genuine critical feedback.  ']);
    const page = () => rpc('commerce_product_review_page',[productId,0]);
    await db.exec('set role anon');
    await assert.rejects(page(), error => error.code === '42501');
    await db.exec('reset role; set role authenticated');
    await assert.rejects(submit(customerId,productId), error => error.code === '42501');
    await db.exec('reset role; set role service_role');
    assert.equal((await page()).count, 0);
    await assert.rejects(db.query('select customer_id from commerce_product_reviews'), error => error.code === '42501');
    await db.exec('reset role');
    await assert.rejects(submit(customerId,productId), error => error.code === '22023');
    await db.query('update commerce_review_invitations set due_at=now()');
    await assert.rejects(submit(customerId,productId), error => error.code === '22023');
    await db.query('update commerce_invoices set paid_at=now()');
    assert.deepEqual(await eligibility(customerId, productId), {status:'eligible'});
    assert.deepEqual(await eligibility(other, productId), {status:'ineligible'});
    await assert.rejects(submit(customerId,'some-other-item'), error => error.code === '22023');
    await assert.rejects(submit(other,productId), error => error.code === '22023');
    await db.query("update commerce_invoices set status='refunded'");
    await assert.rejects(submit(customerId,productId), error => error.code === '22023');
    await db.query('alter table commerce_invoices disable trigger commerce_review_invitation');
    await db.query("update commerce_invoices set status='delivered'");
    await assert.rejects(rpc('commerce_submit_product_review',[customerId,productId,6,'invalid rating']),error=>error.code==='22023');
    assert.deepEqual(await submit(customerId,productId),{status:'pending'});
    await assert.rejects(submit(customerId,productId),error=>error.code==='22023');
    assert.deepEqual(await page(),{rating:null,count:0,distribution:[0,0,0,0,0],reviews:[]});
    assert.equal((await eligibility(customerId,productId)).status,'pending');
    const queue = await rpc('commerce_product_review_queue',['pending',0]);
    assert.equal(queue.length,1);
    await rpc('commerce_moderate_product_review',[queue[0].id,'pending','approved']);
    assert.equal((await eligibility(customerId,productId)).status,'approved');
    const visible = await page();
    assert.equal(visible.rating,1);
    assert.equal(visible.count,1);
    assert.deepEqual(visible.distribution,[1,0,0,0,0]);
    assert.deepEqual(Object.keys(visible.reviews[0]).sort(),['date','feedback','rating']);
    assert.equal(visible.reviews[0].feedback,'Genuine critical feedback.');
    assert.doesNotMatch(JSON.stringify(visible),/Private customer|@example|invoice|customer_id/);
    assert.deepEqual(await rpc('commerce_storefront_review_summary',[]),{count:1,rating:5});
    assert.equal((await db.query('select count(*) from commerce_review_credits')).rows[0].count,0);
    const batch = await rpc('commerce_product_review_summaries',[[productId,'bpc-157']]);
    assert.equal(batch[productId].rating,1);
    assert.equal(batch['bpc-157'].count,0);
    await assert.rejects(rpc('commerce_moderate_product_review',[queue[0].id,'pending','rejected']),error=>error.code==='22023');
    await rpc('commerce_moderate_product_review',[queue[0].id,'approved','rejected']);
    assert.equal((await eligibility(customerId,productId)).status,'rejected');
    assert.equal((await page()).count,0);
  } finally { await db.close(); }
});

const response = () => ({
  headers: {}, setHeader(k,v){this.headers[k]=v;}, status(code){this.code=code;return this;}, json(value){this.value=value;return this;}
});
test('product API enforces account identity, public field selection and failure states',async()=>{
  const authenticated = randomUUID(), posted = randomUUID(), calls=[];
  const auth = {getUser:async()=>({data:{user:{id:authenticated,email_confirmed_at:new Date().toISOString()}}})};
  const rpc = async(name,args)=>{calls.push({name,args});return {data:{status:'pending'}};};
  const base = {method:'POST',headers:{origin:'https://www.moleculedept.com','content-type':'application/json',authorization:'Bearer '+'a'.repeat(24)},
    body:{action:'submit_product',product_id:productId,customer_id:posted,invoice_id:randomUUID(),rating:1,feedback:'My feedback'}};
  const deps = {env:{SITE_URL:'https://www.moleculedept.com'},db:{auth,rpc}};
  const result = await credit.handle(base,response(),deps);
  assert.equal(result.code,200);
  assert.deepEqual(calls,[{name:'commerce_submit_product_review',args:{p_customer:authenticated,p_product:productId,p_rating:1,p_feedback:'My feedback'}}]);
  for (const body of [{...base.body,feedback:' '},{...base.body,rating:'5'},{...base.body,product_id:'unknown'}]){
    assert.equal((await credit.handle({...base,body},response(),deps)).code,400);
  }
  assert.equal((await credit.handle({...base,headers:{...base.headers,authorization:''}},response(),deps)).code,401);
  assert.equal((await credit.handle({...base,headers:{...base.headers,origin:'https://other.example'}},response(),deps)).code,403);
  const failure = {db:{rpc:async()=>({error:{message:'private storage failure'}})}};
  const get = async(params,services)=>reviews.read({method:'GET'},response(),new URLSearchParams(params),services);
  assert.equal((await get({reviews:'products',ids:'removed-product'},deps)).code,400);
  const unavailable = await get({reviews:'product',id:productId},failure);
  assert.equal(unavailable.code,503);
  assert.doesNotMatch(JSON.stringify(unavailable.value), /private storage failure/);
});

test('public rating links and review section distinguish empty, approved and unavailable data',async()=>{
  for(const expected of ['empty','approved','unavailable']){
    const dom = new JSDOM('<!doctype html><html lang="en"><head><link rel="canonical" href="https://www.moleculedept.com/product/cagrilintide"></head><body><a data-product-rating="cagrilintide"></a><div data-product-reviews="cagrilintide"></div></body></html>',{url:'https://www.moleculedept.com/product/cagrilintide',runScripts:'outside-only'});
    try{
      const {window} = dom;
      const row = {rating:1,feedback:'<b>Critical feedback</b>',date:'2026-12-01'};
      const summary = expected==='approved'?{count:1,rating:1,distribution:[1,0,0,0,0],reviews:[row]}:{count:0,rating:null,distribution:[0,0,0,0,0],reviews:[]};
      window.fetch=async value=>({ok:expected!=='unavailable',json:async()=>String(value).includes('reviews=products')?{'bpc-157':summary}:summary});
      window.eval(source('redesign/client/product-reviews.js'));
      await new Promise(resolve=>setImmediate(resolve));
      const doc=window.document, section=doc.querySelector('[data-product-reviews]'),link=doc.querySelector('a');
      assert.equal(section.querySelector('.pure-write-review').getAttribute('href'),'/account/purchases?product_review=cagrilintide');
      if(expected==='approved'){
        assert.match(link.textContent,/1.0\/5 · 1 review/);
        assert.match(section.textContent,/<b>Critical feedback<\/b>/);
        assert.equal(section.querySelector('b'),null);
        assert.equal(section.querySelectorAll('meter').length,5);
        assert.equal(JSON.parse(doc.querySelector('#pure-product-rating-schema').textContent).aggregateRating.reviewCount,1);
      }else{
        assert.equal(link.textContent,expected==='empty'?'No reviews yet':'Reviews unavailable');
        assert.equal(doc.querySelector('#pure-product-rating-schema'),null);
      }
      const next=doc.createElement('a');next.dataset.productRating='bpc-157';doc.body.append(next);
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(next.textContent,link.textContent);
    }finally{dom.window.close();}
  }
});

test('account product review form sends verified-session feedback and reports moderation status',async()=>{
  const dom=new JSDOM('<main></main>',{url:'https://www.moleculedept.com/account/purchases?product_review=cagrilintide',runScripts:'outside-only'});
  const {window}=dom;
  try{
    const requests=[];
    window.fetch=async (url,options)=>{
      assert.match(url,/reviews=credit/);
      assert.equal(options.headers.Authorization,'Bearer fixture-token');
      const body=JSON.parse(options.body);
      requests.push(body);
      return {ok:true,json:async()=>body.action==='product_eligibility'?{name:'Cagrilintide',status:'eligible'}:{status:'pending'}};
    };
    window.DirectCheckout={orders:async()=>{}};
    window.eval(source('account-experience.js'));
    const root=window.document.querySelector('main');
    await window.AccountExperience.orders(root,{auth:{getSession:async()=>({data:{session:{access_token:'fixture-token'}}})}},{},async()=>({orders:[]}),()=>{});
    assert.equal(root.querySelector('.ae-panel h2').textContent,'Review Cagrilintide');
    const form=root.querySelector('.ae-panel form');
    form.elements.rating.value='1';form.elements.feedback.value='My honest feedback';
    await form.onsubmit({preventDefault(){}});
    assert.deepEqual(requests[1],{action:'submit_product',product_id:productId,rating:1,feedback:'My honest feedback'});
    assert.match(root.querySelector('.ae-panel [role=status]').textContent,/awaiting moderation/);
    assert.equal(root.querySelector('.ae-panel form'),null);
  }finally{window.close();}
});

test('moderation requires existing admin authorization, origin and an expected prior status',async()=>{
  const admin=require('../lib/admin-operations');
  const env={SITE_URL:'https://www.moleculedept.com',ADMIN_ORDERS_PASSWORD:'a'.repeat(35)};
  const id=randomUUID(),calls=[];
  const deps={env,db:{rpc:async(name,args)=>{calls.push([name,args]);return {data:{status:'approved'}}}}};
  const req={method:'POST',headers:{origin:env.SITE_URL,'content-type':'application/json'},body:{action:'moderate_product_review',id,previous:'pending',status:'approved'}};
  const params=new URLSearchParams({admin_operations:'product_reviews'});
  let res=response();await admin.handle(req,res,params,deps);assert.equal(res.code,401);
  res=response();await admin.handle({...req,headers:{...req.headers,origin:'https://elsewhere.example','x-admin-password':env.ADMIN_ORDERS_PASSWORD}},res,params,deps);assert.equal(res.code,403);
  req.headers['x-admin-password']=env.ADMIN_ORDERS_PASSWORD;
  res=response();await admin.handle({...req,body:{...req.body,previous:'other'}},res,params,deps);assert.equal(res.code,400);
  res=response();await admin.handle(req,res,params,deps);assert.equal(res.code,200);
  assert.deepEqual(calls,[['commerce_moderate_product_review',{p_id:id,p_previous:'pending',p_status:'approved'}]]);
});
