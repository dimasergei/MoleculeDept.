'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const {envelope} = require('../lib/invoice-notifications');
const {handle} = require('../lib/guest-product-reviews');
const reviews = require('../lib/product-reviews');
const source = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const env = {SITE_URL:'https://www.moleculedept.com', ORDER_CONFIRMATION_FROM:'PURE <support@moleculedept.com>'};
const product = 'bpc-157';
const fields = {headline:'Packaging',nickname:'Reviewer',feedback:'Could improve.',rating:1,product_id:product,consent:true};

test('guest feedback is tied to a paid, delivered line, a due code, and independent moderation',async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role; create schema commerce_internal;');
  for (const migration of ['20261110040926_manual_invoice_commerce','20261110061306_invoice_notification_outbox',
    '20261122000400_storefront_reviews','20261122000500_review_credit','20261210130000_verified_product_reviews',
    '20261210193000_review_invitations']) await db.exec(source('supabase/migrations/'+migration+'.sql'));
  const rpc = async (name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') value',args)).rows[0].value;
  const deliver = async (guest=true,customer=randomUUID())=>{
    const invoice = randomUUID();
    await db.query(`insert into commerce_invoices(id,customer_id,customer_email,customer_name,kind,request_digest,request_data,status,paid_at,pricing)
      values($1,$2,'person@example.test','Private customer','goods',repeat('a',64),$3,'shipped',now(),
      '{"lines":[{"id":"bpc-157"},{"id":"bpc-157"}]}')`,[invoice,customer,JSON.stringify({checkout:{guest}})]);
    await db.query("update commerce_invoices set status='delivered' where id=$1",[invoice]);
    const rows = (await db.query(`select *,extract(epoch from (next_attempt_at-created_at))::int delay from commerce_notifications
      where invoice_id=$1 and event_action like '%review%' order by delay`,[invoice])).rows;
    assert.deepEqual(rows.map(r=>r.delay),[604800,1814400]);
    assert.equal(rows[0].event_action, guest?'guest_review_invitation':'review_invitation');
    const code = rows[0].snapshot.review_code;
    assert.match(code,/^[a-f0-9]{32}$/);
    for (const row of rows) {
      const msg=envelope(row,env);
      assert.equal(row.snapshot.review_code, code);
      assert.ok(msg.text.includes(code));
      assert.match(msg.text,/https:\/\/www\.moleculedept\.com\/shop#write-review\n/);
      assert.doesNotMatch(msg.text,/credit|\$50|discount/i);
      assert.equal(msg.text.includes('/account/purchases?review='+invoice),!guest && row.event_action==='review_invitation');
    }
    await db.query('update commerce_notifications set next_attempt_at=now() where invoice_id=$1',[invoice]);
    return {code,invoice,rows,customer};
  };
  const {code,invoice,rows}=await deliver();
  const guest = (action, data={}, token=code)=>rpc('commerce_guest_product_review',token,action,JSON.stringify(data));
  const open = id=>db.query("update commerce_internal.product_review_passes set opens_at=now() where invoice_id=$1",[id]);
  const claim = row=>rpc('commerce_claim_notification',row.id,JSON.stringify(envelope(row,env)));
  const page = (stars=0)=>rpc('commerce_filtered_product_reviews',product,0,'highest',stars);
  const blocked = error=>error.code==='22023';
  assert.equal((await db.query('select count(*)::int n from commerce_review_invitations')).rows[0].n,0);
  await assert.rejects(guest('items'),blocked);
  await open(invoice);
  await db.exec('set role anon');
  await assert.rejects(guest('items'),error=>error.code==='42501');
  await db.exec('reset role');
  await assert.rejects(guest('items',{},'0'.repeat(32)),blocked);
  await assert.rejects(guest('stop',{},'0'.repeat(32)),blocked);
  assert.deepEqual(await guest('items'),{ids:[product]});
  const first = await claim(rows[0]);
  assert.equal(first.claimed,true);
  await rpc('commerce_finish_notification',rows[0].id,first.claim,'accepted','fixture',null);
  await assert.rejects(guest('submit',{...fields,product_id:'other'}),blocked);
  await assert.rejects(guest('submit',{...fields,consent:false}),blocked);
  assert.deepEqual(await guest('submit',fields),{status:'pending'});
  await assert.rejects(guest('submit',fields),blocked);
  assert.deepEqual(await guest('items'),{ids:[]});
  assert.equal((await page()).count,0);
  assert.equal((await claim(rows[1])).state,'skipped');
  const [pending]=await rpc('commerce_product_review_queue','pending',0);
  assert.equal(pending.headline,fields.headline);
  await rpc('commerce_moderate_product_review',pending.id,'pending','approved');
  const visible=await page();
  assert.equal(visible.count,1);
  assert.equal(visible.rating,1);
  assert.equal(visible.reviews[0].nickname,fields.nickname);
  assert.doesNotMatch(JSON.stringify(visible),/customer_id|invoice|@example|review_code/);
  assert.equal((await page(5)).matches,0);
  assert.equal((await page(5)).count,1);
  await rpc('commerce_moderate_product_review',pending.id,'approved','rejected');
  assert.equal((await page()).count,0);
  const acceptFirst=async purchase=>{
    await open(purchase.invoice);
    const invitation=await claim(purchase.rows[0]);
    assert.equal(invitation.claimed,true);
    await rpc('commerce_finish_notification',purchase.rows[0].id,invitation.claim,'accepted','fixture',null);
  };
  const second=await deliver(false);
  await acceptFirst(second);
  assert.deepEqual(await guest('stop',{},second.code),{stopped:true});
  assert.deepEqual(await guest('stop',{},second.code),{stopped:true});
  assert.equal((await claim(second.rows[1])).state,'skipped');
  await db.query("update commerce_invoices set status='refunded' where id=$1",[second.invoice]);
  await assert.rejects(guest('items',{},second.code),blocked);

  await t.test('a reminder needs an accepted first invitation and can only be claimed once',async()=>{
    const undelivered=await deliver();
    await open(undelivered.invoice);
    assert.equal((await claim(undelivered.rows[1])).state,'skipped');
    const valid=await deliver();
    await acceptFirst(valid);
    const reminder=await claim(valid.rows[1]);
    assert.equal(reminder.claimed,true);
    await rpc('commerce_finish_notification',valid.rows[1].id,reminder.claim,'accepted','fixture',null);
    assert.equal((await claim(valid.rows[1])).claimed,false);
  });
  await t.test('an old code cannot disclose an order after the recipient changes or the code expires',async()=>{
    for (const sql of [
      "update commerce_invoices set customer_email='changed@example.test' where id=$1",
      'update commerce_invoices set customer_id=gen_random_uuid() where id=$1',
      'update commerce_internal.product_review_passes set expires_at=now() where invoice_id=$1'
    ]) {
      const changed=await deliver();
      await acceptFirst(changed);
      await db.query(sql,[changed.invoice]);
      await assert.rejects(guest('items',{},changed.code),blocked);
      await assert.rejects(guest('submit',fields,changed.code),blocked);
      assert.equal((await claim(changed.rows[1])).state,'skipped');
    }
  });
  await t.test('a review on another order suppresses reminders for an already-reviewed product',async()=>{
    const a=await deliver(false), b=await deliver(false,a.customer);
    await acceptFirst(a);
    await acceptFirst(b);
    await guest('submit',fields,a.code);
    assert.deepEqual(await guest('items',{},b.code),{ids:[]});
    assert.equal((await claim(b.rows[1])).state,'skipped');
  });
});

test('public review endpoint rejects cross-site requests, strips photo metadata, never trusts client identity',async()=>{
  const sharp = require('sharp');
  const image = await sharp({create:{width:8,height:8,channels:3,background:'blue'}}).withMetadata().jpeg().toBuffer();
  const body = {...fields,action:'submit',code:'a'.repeat(32),invoice_id:'forged',status:'approved',photo:'data:image/jpeg;base64,'+image.toString('base64')};
  let stored;
  const db={rpc:async (name,args)=>{stored=args;return {data:{status:'pending'}};}};
  const response = ()=>({status(n){this.code=n;return this;},setHeader(){},json(data){this.data=data;return this;}});
  const post = (changes={},origin=env.SITE_URL)=>handle({method:'POST',body:{...body,...changes},headers:{origin,'content-type':'application/json'}},response(),{db,env,limit:async()=>{}});
  assert.equal((await post({},'https://example.test')).code,403);
  for (const invalid of [{code:' '},{nickname:'x@y'},{rating:6},{consent:false},{photo:'data:image/svg+xml,<svg/>'},{photo:'data:image/jpeg;base64,/9j/AAAA'}]) assert.equal((await post(invalid)).code,400);
  assert.deepEqual((await post()).data,{status:'pending'});
  assert.equal(stored.p_review.invoice_id,undefined);
  assert.equal(stored.p_review.status,undefined);
  const meta = await sharp(Buffer.from(stored.p_review.photo.split(',')[1],'base64')).metadata();
  assert.equal(meta.format,'jpeg');
  assert.equal(meta.exif,undefined);
  assert.equal(meta.icc,undefined);
  for (const params of ['stars=6','sort=invalid']) assert.equal((await reviews.read({method:'GET'},response(),new URLSearchParams('reviews=product&id='+product+'&'+params),{db})).code,400);
});

test('the generic QR opens an account-free form with a private POST and no token in the URL',async t=>{
  const dom = new JSDOM('<main></main>',{url:env.SITE_URL+'/shop#write-review',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window:w}=dom, doc=w.document;
  const code='a'.repeat(32);
  const calls=[];
  w.fetch=async (url,options)=>{
    assert.equal(url,'/api/customer-config?reviews=guest');
    assert.equal(options.method,'POST');
    assert.equal(options.credentials,'omit');
    calls.push(JSON.parse(options.body));
    return {ok:true,json:async()=>calls.length===1?{items:[{id:product,name:'BPC-157'}]}:{status:'pending'}};
  };
  w.eval(source('redesign/client/product-reviews.js'));
  const gate=doc.querySelector('#write-review form');
  gate.elements.code.value=code;
  await gate.onsubmit({preventDefault(){}});
  const form=doc.querySelector('#write-review form');
  assert.equal(form.querySelectorAll('input[type=radio]').length,5);
  for(const key of ['headline','nickname','feedback','rating']) form.elements[key].value=String(fields[key]);
  form.querySelector('[type=checkbox]').checked=true;
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(calls[1],{...fields,code,action:'submit',photo:null});
  assert.match(doc.querySelector('[role=status]').textContent,/awaiting moderation/);
  assert.ok(!w.location.href.includes(code));
  assert.equal(doc.querySelector('form'),null);
});

test('approved product-level feedback binds to its existing product group, with accessible filters and safe text',async t=>{
  const url=env.SITE_URL+'/product/'+product;
  const dom=new JSDOM(`<link rel="canonical" href="${url}"><script type="application/ld+json">{"@type":"ProductGroup","@id":"${url}#product-group","name":"BPC-157"}</script>
    <main><div data-product-reviews="${product}"></div></main>`,{url,runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window:w}=dom, doc=w.document;
  const calls=[];
  w.fetch=async url=>{
    const params=new URL(url,env.SITE_URL).searchParams;
    calls.push(params.get('stars'));
    const shown=params.get('stars')!=='5';
    return {ok:true,json:async()=>({count:1,rating:1,distribution:[1,0,0,0,0],matches:shown?1:0,
      reviews:shown?[{...fields,date:'2026-12-10',headline:'<b>My feedback</b>'}]:[]})};
  };
  w.eval(source('redesign/client/product-reviews.js'));
  await new Promise(resolve=>setImmediate(resolve));
  const graph=()=>JSON.parse(doc.querySelector('#pure-product-rating-schema').textContent);
  assert.equal(graph()['@id'],url+'#product-group');
  assert.equal(graph().review[0].author.name,fields.nickname);
  assert.equal(doc.querySelector('b'),null);
  const stars=doc.querySelectorAll('select')[1];
  stars.value='5'; stars.dispatchEvent(new w.Event('change'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['0','5']);
  assert.equal(graph().review,undefined);
  assert.equal(graph().aggregateRating.ratingValue,1);
  assert.match(doc.body.textContent,/No reviews match/);
});
