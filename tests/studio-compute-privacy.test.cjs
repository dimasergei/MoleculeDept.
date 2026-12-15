'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const test=require('node:test');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const agent=require('../lib/studio-agent');

test('direct worker turns stay visible without replaying private inputs, history, tool calls or files at another model',async t=>{
  const f=await fixture(t,{
    worker:'local',profiles:[{id:'document',task:'document-analysis',engine:'container',version:'v1',location:'local',seconds:60,max_usd:0}],
    bindings:{document:{}}
  },{engines:{container:{probe:async()=>true,run:async()=>({state:'completed',text:'Private response 8291.'})}}});
  const file=await f.attachment('private-8291.txt','text/plain',Buffer.from('Private attachment 8291.'));
  const task=await f.start('Private request 8291.',{file});
  const done=await task.execute();
  assert.equal(done.run.status,'completed');
  const owner=await ownerSession(f);
  const {data:{thread}}=await owner(null,new URLSearchParams({studio:'thread',id:task.run.thread_id}),'GET');
  assert.equal(thread.messages.length,2);
  assert.deepEqual(thread.messages.map(x=>x.content),['Private request 8291.','Private response 8291.']);
  assert.ok(thread.messages.every(x=>x.model==='studio-compute/profile/document'));
  const child=await f.rpc('branch_thread',{p_thread_id:thread.id,p_expected_version:thread.version,p_mode:'chat',p_index:1});
  assert.equal(child.messages.length,2);
  assert.ok(child.messages.every(x=>x.model==='studio-compute/profile/document'));
  const captured=[];
  const provider={catalog:async()=>[{id:'test-paid'}],selectRoute:()=>({model_id:'test-paid',reason:'fixture',cost_kind:'free',max_tokens:2048}),
    estimateCost:()=>0,streamTurn:async({messages})=>{
      captured.push(messages);
      return {assistant:{role:'assistant',content:'Public reply.'},usage:{cost:0}};
    }};
  for(const record of [thread,child]) {
    const start=await f.store.startRun({threadId:record.id,expectedThreadVersion:record.version,text:'New public question',requestId:randomUUID(),
      mode:'chat',routing:{mode:'fixed_paid',provider:'venice',model_id:'test-paid',allow_paid:true,budget_usd:1}});
    const saved=await f.store.getRun({runId:start.run.id});
    assert.deepEqual(saved.context.prior_attachment_ids,[]);
    assert.match(JSON.stringify(saved.messages),/Private request 8291/);
    const res=await agent.executeSlice({run_id:start.run.id,actor:f.actor},{db:f.db,env:f.env,provider});
    assert.equal(res.run.status,'completed',JSON.stringify(res.error));
    const payload=captured.at(-1);
    assert.equal(payload.at(-1).content,'New public question');
    assert.doesNotMatch(JSON.stringify(payload),/Private (attachment|request|response) 8291|runtime_compute_|private-8291\.txt/);
    assert.equal(payload.filter(x=>x.role!=='system').length,1);
  }
  assert.equal(captured.length,2);
});
