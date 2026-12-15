'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const {ownerSession}=require('./helpers/studio-worker.cjs');
const {executeSlice}=require('../lib/studio-agent');
const {plan,verifySchedule}=require('../lib/studio-action-review');
const png='iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWMI7VyKFTEMLQkAufNgwa30TwoAAAAASUVORK5CYII=';
const schedule=()=>({name:'Private synthetic example',prompt:'Summarize a column.',start_at:new Date(Date.now()+3600000).toISOString(),interval_minutes:60});

async function fixture(t){
  const f=await database(t);
  f.env.VENICE_API_KEY=randomBytes(32).toString('hex');
  const owner=await ownerSession(f);
  const rates={prompt:0.000001,completion:0.000002};
  const model={id:'reviewed',provider:'venice',name:'Reviewed',free:false,dynamic:false,pricing:rates,
    pricing_bounds:{...rates},top_provider:{max_completion_tokens:1024},context_length:65536,
    architecture:{input_modalities:['text'],output_modalities:['text']},supported_parameters:['tools']};
  const image={id:'image-v1',type:'image',model_spec:{constraints:{promptCharacterLimit:7000,widthHeightDivisor:8},
    pricing:{generation:{usd:0.02,diem:0.02}}}};
  const saved=[],sent=[],turns=[];
  let tool;
  const deps={db:f.db,env:f.env,provider:{...require('../lib/studio-provider'),catalog:async()=>[model],
    streamTurn:async({messages})=>{
      turns.push(messages);
      const assistant=messages.some(m=>m.role==='tool')?{role:'assistant',content:'Synthetic end of turn.'}:
        {role:'assistant',content:'',tool_calls:[{id:'private_call',type:'function',function:tool}]};
      return {assistant,usage:{cost:0.00001}};
    }},fetchImpl:async(url,options)=>{
      assert.equal(new URL(url).origin,'https://api.venice.ai');
      if(options.method==='GET'){
        assert.equal(options.body,undefined);
        return Response.json({data:[image]});
      }
      assert.equal(new URL(url).pathname,'/api/v1/image/generate');
      sent.push(JSON.parse(options.body));
      return Response.json({images:[png],request:{model:image.id},cost:{usd:0.02,diem:0}});
    },files:{createArtifact:async payload=>{
      saved.push(payload);return {file:{id:randomUUID(),name:payload.name,mime:payload.mime}};
    }}};
  const start=async(name,args,routing={mode:'fixed_paid',model_id:model.id,allow_paid:true,budget_usd:0.15})=>{
    tool={name,arguments:JSON.stringify(args)};
    const run=await f.run({text:'Please review this example.',routing:{...routing,provider:'venice'}});
    const slice=()=>executeSlice({run_id:run.id,actor:f.actor},deps);
    const pending=await slice();
    assert.equal(pending.run.status,'waiting',JSON.stringify(pending.error));
    const snapshot=await f.store.getRun({runId:run.id});
    const approval=snapshot.checkpoint.pending_approval;
    assert.equal(approval.name,name);
    assert.match(approval.review_key,/^tool:0:0:[0-9a-f]{32}$/);
    const review=(decision='approve',wrongCsrf=false,key=approval.review_key)=>owner({
      request_id:randomUUID(),run_id:run.id,step_key:key,decision
    },'run_approve','POST',wrongCsrf);
    assert.equal((await slice()).run.status,'waiting');
    const events=await owner(undefined,new URLSearchParams({studio:'run_events',id:run.id}),'GET');
    assert.equal(events.code,200);
    const serialized=JSON.stringify(events.data);
    assert.ok(serialized.includes(approval.review_key));
    assert.ok(!serialized.includes(f.env.VENICE_API_KEY));
    assert.ok(!serialized.includes('action_plan'));
    assert.ok(!serialized.includes(approval.action_plan.media?.binding||approval.action_plan.binding||'secret_missing'));
    return {slice,review,approval,run};
  };
  return {...f,sent,saved,turns,start,model,image,schedules:()=>f.store.recordList({namespace:'schedule',prefix:'',limit:50})};
}
test('a model cannot create or delete a schedule on its own, widen billing, replay consent or send account locks back to a model',async t=>{
  const f=await fixture(t);
  const requested=schedule();
  const first=await f.start('schedule_task',requested);
  assert.equal(first.approval.kind,'schedule');
  assert.equal(first.approval.review.maximum_usd,0.15);
  assert.equal(first.approval.review.scope,'venice');
  assert.equal(first.approval.review.interval_minutes,60);
  assert.equal((await first.review('approve',false,'tool:0:0')).code,409);
  assert.notEqual((await first.review('approve',true)).code,200);
  assert.equal((await f.schedules()).length,0);
  assert.equal((await first.review()).code,200);
  assert.equal((await first.review()).code,409);
  const done=await first.slice();
  assert.equal(done.run.status,'completed',JSON.stringify(done.error));
  assert.equal((await first.slice()).claimed,false);
  const list=await f.schedules();
  assert.equal(list.length,1);
  const row=list[0],routing=row.value.routing;
  assert.equal(row.value.prompt,requested.prompt);
  assert.equal(routing.model_id,f.model.id);assert.equal(routing.budget_usd,0.15);
  assert.match(routing.price_lock,/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(f.turns).includes(routing.price_lock));
  const cancel=await f.start('cancel_scheduled_task',{id:row.key,version:row.version});
  assert.equal(cancel.approval.review.name,requested.name);
  assert.equal((await cancel.review('deny')).code,200);
  assert.equal((await cancel.slice()).run.status,'completed');
  assert.equal((await f.schedules()).length,1);
  const remove=await f.start('cancel_scheduled_task',{id:row.key,version:row.version});
  assert.equal((await remove.review()).code,200);
  assert.equal((await remove.slice()).run.status,'completed');
  assert.equal((await f.schedules()).length,0);
});
test('denial and rate drift stop scheduled effects and an automatic grant retains the reviewed scope',async t=>{
  const f=await fixture(t);
  const denied=await f.start('schedule_task',schedule());
  assert.equal((await denied.review('deny')).code,200);
  assert.equal((await denied.slice()).run.status,'completed');
  assert.equal(f.turns.length,1);
  const fixed=await f.start('schedule_task',schedule());
  assert.equal((await fixed.review()).code,200);
  f.model.pricing_bounds.prompt*=2;
  await fixed.slice();
  assert.equal((await f.schedules()).length,0);
  const auto=await f.start('schedule_task',schedule(),{mode:'auto_paid',allow_paid:true,budget_usd:.2,provider_scope:'venice'});
  assert.equal(auto.approval.review.groups[0].count,1);
  assert.equal((await auto.review()).code,200);
  await auto.slice();
  const list=await f.schedules();
  assert.equal(list.length,1);
  assert.equal(list[0].value.routing.provider_scope,'venice');
  assert.match(list[0].value.routing.scope_lock,/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(f.turns).includes(list[0].value.routing.scope_lock));
});
test('image consent protects one Venice request, exact private PNG, reservation and receipt, even after resume',async t=>{
  const f=await fixture(t);
  const action=await f.start('generate_image_paid',{prompt:'A blue square.'});
  assert.equal(action.approval.kind,'image');
  assert.equal(action.approval.review.model_id,f.image.id);
  assert.equal(action.approval.review.maximum_usd,0.02);
  assert.equal(f.sent.length,0);
  assert.equal((await action.review()).code,200);
  const done=await action.slice();
  assert.equal(done.run.status,'completed',JSON.stringify(done.error));
  assert.equal((await action.slice()).claimed,false);
  assert.equal(f.sent.length,1);assert.equal(f.saved.length,1);
  assert.equal(f.sent[0].prompt,'A blue square.');
  assert.deepEqual(f.saved[0].content,Buffer.from(png,'base64'));
  assert.equal(f.saved[0].runId,action.run.id);
  assert.ok(!JSON.stringify(f.turns).includes(action.approval.action_plan.media.binding));
  const totals=(await f.store.resourceSettings()).totals;
  assert.equal(totals.reserved_usd,0);
  assert.equal(totals.provider_usd,0.02002);
});
test('declined and stale image proposals send no prompt, write no PNG and release their image reservation',async t=>{
  const f=await fixture(t);
  for(const scenario of ['decline','account','price']){
    const action=await f.start('generate_image_paid',{prompt:'Review the image.'});
    assert.equal((await action.review(scenario==='decline'?'deny':'approve')).code,200);
    if(scenario==='account')f.env.VENICE_API_KEY=randomBytes(32).toString('hex');
    if(scenario==='price')f.image.model_spec.pricing.generation.usd=0.03;
    await action.slice();
    assert.equal(f.sent.length,0);assert.equal(f.saved.length,0);
  }
  f.image.model_spec.pricing.generation={usd:0,diem:0};
  const free=await f.start('generate_image',{prompt:'Free test.'});
  assert.equal(free.approval.review.maximum_usd,0);
  await free.review('deny');
  assert.equal(f.sent.length,0);
  const totals=(await f.store.resourceSettings()).totals;
  assert.equal(totals.reserved_usd,0);
  assert.ok(totals.booked_usd<0.001);
});
test('a pending schedule cannot inherit a changed plugin, a different prompt or forged consent',async()=>{
  const id=randomUUID(),value={name:'Test plugin',cost_kind:'free',state:'connected'};
  let version=1;
  const ctx={step_id:randomUUID(),actor:{owner_hash:'a'.repeat(64)},run:{id:randomUUID(),mode:'work',routing:{mode:'auto_free'}},
    args:schedule(),tool_id:'schedule_task',enabled_connection_ids:[id],store:{recordGet:async()=>({version,value})}};
  ctx.action_plan=await plan(ctx.tool_id,ctx.args,ctx);
  await assert.rejects(verifySchedule(ctx),{code:'ACTION_REVIEW_CHANGED',effect_not_started:true});
  ctx.approved=true;await verifySchedule(ctx);
  await assert.rejects(verifySchedule({...ctx,step_id:null}),{code:'ACTION_REVIEW_CHANGED'});
  ctx.args.prompt+=' New task';
  await assert.rejects(verifySchedule(ctx),{code:'ACTION_REVIEW_CHANGED'});
  ctx.args.prompt=ctx.args.prompt.replace(' New task','');version++;
  await assert.rejects(verifySchedule(ctx),{code:'ACTION_REVIEW_CHANGED'});
});
