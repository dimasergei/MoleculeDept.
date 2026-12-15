'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const {ownerSession}=require('./helpers/studio-worker.cjs');
const {quote,verify}=require('../lib/studio-compute/hosted-review');
const {normalizeRouting,selectRoute}=require('../lib/studio-provider');
const agent=require('../lib/studio-agent');
const token=()=>randomBytes(32).toString('hex');
function example(id='venice'){
  const model_id=id==='openai'?'openai/reviewed':'reviewed';
  const pricing={prompt:0.000001,completion:0.000002,image:0.01};
  const model={id:model_id,provider:id,name:'Example',free:false,dynamic:false,pricing,
    pricing_bounds:{...pricing},top_provider:{max_completion_tokens:1024},context_length:32768,
    architecture:{input_modalities:['text','image'],output_modalities:['text']},supported_parameters:['tools']};
  const calls=[];
  const ctx={env:{OPENAI_API_KEY:token(),VENICE_API_KEY:token()},actor:{owner_hash:token()},
    store:{resourceSettings:async()=>({policy:{job_usd:1,lifetime_usd:5,daily_usd:0.25},
      totals:{day_committed_usd:0.05,booked_usd:1,reserved_usd:1}})},
    provider:{...require('../lib/studio-provider'),catalog:async args=>{
      calls.push({provider:args.catalogProvider,model:args.catalogModelId,check:args.requireRunnable});
      return [model];
    },streamTurn:()=>assert.fail('Unexpected charge')}};
  const body={model_id,mode:'work',draft_bytes:42,attachments:[]};
  const request=(patch={},method='POST')=>quote({method,headers:{'content-type':'application/json'},body:{...body,...patch}},ctx);
  const routing=review=>normalizeRouting({model_id,mode:'fixed_paid',allow_paid:true,budget_usd:1,price_lock:review.price_lock});
  return {model,ctx,calls,body,request,routing};
}

test('the draft estimate discloses no content, honors live limits and locks only the approved account and rates',async()=>{
  for(const id of ['venice','openai']){
    const {ctx,request,model,routing,calls}=example(id);
    const proposal=await request();
    assert.deepEqual(calls,[{provider:id,model:model.id,check:true}]);
    assert.ok(proposal.estimate_usd>0);
    assert.equal(proposal.remaining_usd,0.2);
    assert.equal(proposal.allowance_bytes,65536);
    assert.ok(proposal.context_usd>=proposal.estimate_usd);
    const chat=await request({mode:'chat'});
    assert.equal(chat.allowance_bytes,16384);
    assert.ok(chat.context_usd>chat.estimate_usd);
    assert.ok((await request({mode:'chat',history_bytes:16000})).context_usd>=chat.context_usd);
    const image=await request({attachments:['image','image']});
    assert.ok(Math.abs(image.estimate_usd-0.054816)<0.0000011);
    assert.equal(image.full_window,true);
    assert.equal(image.context_usd,image.estimate_usd);
    assert.equal(image.price_lock,proposal.price_lock);
    assert.match(proposal.price_lock,/^[a-f0-9]{64}$/);
    for(const secret of [...Object.values(ctx.env),ctx.actor.owner_hash])assert.ok(!JSON.stringify(proposal).includes(secret));
    const run={mode:'work',routing:routing(proposal)};
    const select=()=>selectRoute({models:[model],routing:run.routing});
    verify(run,select(),ctx);
    assert.throws(()=>verify({...run,mode:'chat'},select(),ctx),{code:'MODEL_PRICE_CHANGED'});
    assert.throws(()=>verify(run,select(),{...ctx,actor:{owner_hash:token()}}),{code:'MODEL_PRICE_CHANGED'});
    const account=id==='openai'?'OPENAI_API_KEY':'VENICE_API_KEY';
    assert.throws(()=>verify(run,select(),{...ctx,env:{...ctx.env,[account]:token()}}),{code:'MODEL_PRICE_CHANGED'});
    model.pricing_bounds.prompt*=2;
    assert.throws(()=>verify(run,select(),ctx),{code:'MODEL_PRICE_CHANGED'});
    const fresh=await request();
    assert.notEqual(fresh.price_lock,proposal.price_lock);
    assert.ok(fresh.estimate_usd>proposal.estimate_usd);
  }
});
test('a quote cannot accept a URL, prompt, file identifier, credential, automatic route or arbitrary response limit',async()=>{
  const {calls,request,model,routing,ctx}=example();
  for(const patch of [{draft_bytes:0},{draft_bytes:128001},{history_bytes:2097153},{history_bytes:'123'},{mode:'other'},{model_id:'studio-compute/auto'},
    {model_id:'local/private'},{model_id:'free/auto/all'},{model_id:'https://example.org?query'},{model_id:42},
    {attachments:['one.jpg']},{attachments:Array(21).fill('document')},{attachments:[{}]},
    {text:'private'},{provider:'other'},{reasoning_effort:'huge'},{max_tokens:1},{key:'private'}])
    await assert.rejects(request(patch));
  await assert.rejects(request({},'GET'),{code:'METHOD_NOT_ALLOWED'});
  assert.equal(calls.length,0);
  const r=routing(await request());
  for(const patch of [{price_lock:'broken'},{price_lock:null},{price_lock:[]},
    {mode:'fixed_free',allow_paid:false,budget_usd:0},{model_id:'studio-compute/profile/x'},{mode:'auto_paid'}])
    assert.throws(()=>normalizeRouting({...r,...patch}));
  model.pricing_bounds.request=null;
  await assert.rejects(request());
  ctx.provider.catalog=async()=>[model,model];
  await assert.rejects(request());
});
test('owner-only CSRF review and durable Work revalidate a quote before the first model call and settle the receipt',async t=>{
  const f=await database(t);
  const {ctx,model,routing,body}=example();
  Object.assign(f.env,ctx.env);
  const owner=await ownerSession(f);
  const deps={provider:ctx.provider,db:f.db,env:f.env};
  const review=async()=>owner(body,'hosted_quote','POST',false,deps);
  assert.notEqual((await owner(body,'hosted_quote','POST',true,deps)).code,200);
  const result=await review();
  assert.equal(result.code,200,JSON.stringify(result.data));
  const approved={...routing(result.data),provider:'venice'};
  let calls=0;
  deps.provider.streamTurn=async({messages})=>{
    assert.ok(!JSON.stringify(messages).includes(approved.price_lock));
    calls++;
    return {assistant:{role:'assistant',content:'Verified result.'},usage:{cost:0.00012}};
  };
  const submit=async routing=>{
    const run=await f.run({text:'Check a public number',routing});
    assert.equal(run.routing.price_lock,routing.price_lock);
    return agent.executeSlice({run_id:run.id,actor:f.actor},deps);
  };
  const ok=await submit(approved);
  assert.equal(ok.run.status,'completed',JSON.stringify(ok.error));
  assert.equal(calls,1);
  assert.equal((await f.store.resourceSettings()).totals.provider_usd,0.00012);
  model.pricing_bounds.completion*=2;
  assert.notEqual((await submit(approved)).run.status,'completed');
  const fresh=await review();
  assert.notEqual(fresh.data.price_lock,approved.price_lock);
  f.env.VENICE_API_KEY=token();
  assert.notEqual((await submit({...routing(fresh.data),provider:'venice'})).run.status,'completed');
  const next=await review();
  assert.notEqual((await submit({...routing(next.data),budget_usd:0.000001,provider:'venice'})).run.status,'completed');
  assert.equal(calls,1);
  assert.equal((await f.store.resourceSettings()).totals.provider_usd,0.00012);
});
