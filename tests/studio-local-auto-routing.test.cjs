'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const compact = {id:'qwen3:0.6b',name:'Compact',digest:'a'.repeat(64),bytes:500000000};
const standard = {id:'qwen3:8b',name:'Standard',digest:'b'.repeat(64),bytes:5000000000};
const coder = {id:'qwen2.5-coder:7b',name:'Coder',digest:'c'.repeat(64),bytes:4800000000};
const taskId = '10000000-0000-4000-8000-000000000001';
const threadId = '20000000-0000-4000-8000-000000000002';
const action = (action,args={}) => JSON.stringify({action,arguments:JSON.stringify(args)});
function fixture(withAdapter=false) {
  const window = {PureStudioOllama:{dialogueRecall:text=>text==='Recall our last answer.'}};
  const context = vm.createContext({window,URL,AbortController,DOMException,TextEncoder,TextDecoder,setTimeout,clearTimeout});
  for (const file of ['local','local-work',...(withAdapter ? ['ollama'] : [])])
    vm.runInContext(fs.readFileSync(require.resolve('../admin-studio-'+file+'.js'),'utf8'),context);
  const selected=[], calls=[], signal = new AbortController();
  return {window,selected,calls,signal,rank:window.PureStudioLocal.rankInstalledLocal,
    run(text,chat,options={}) {
      return window.PureStudioLocalWork.run(compact,{text,signal:signal.signal,
        onText:()=>assert.fail('Unverified Work text was streamed')},{
        service:{chat}, taskId, threadId, fallbackModels:[standard],
        onModelSelected:model=>selected.push(model.id),
        api:async (name,body)=>{calls.push(body.tool);return {content:{total_matches:12}};},
        ...options
      });
    }};
}

test('Auto filters nonlocal, stale, unsupported and embedding rows before catalog matching',()=>{
  const f=fixture();
  const excluded=[
    {remote_host:'example.invalid'},{remote_model:'other'},{cloud:true},{external:true},
    {stale:true},{available:false},{installed:false},{capabilities:['embedding']},
    {id:'bge-m3:latest'},{id:'all-minilm:latest'},{id:'qwen3:30b-cloud'},{id:'qwen3-reranker:8b'}
  ];
  for(const row of excluded)assert.equal(f.rank([{...compact,...row}]).length,0,JSON.stringify(row));
  const aliases=f.rank([standard,{...standard,id:'latest:8b'},compact]);
  assert.equal(aliases.length,2);
  assert.equal(aliases[0].id,compact.id);
});

test('Work mode uses the compact model for conversation and a stronger model for planning and code',()=>{
  const {rank}=fixture(), rows=[compact,standard,coder];
  assert.equal(rank(rows,'Tell me a short story.',true)[0].id,compact.id);
  assert.equal(rank(rows,'Use the Gmail plugin to find my latest emails.',true)[0].id,standard.id);
  assert.equal(rank(rows,'Check files on my paired Mac.',true)[0].id,standard.id);
  assert.equal(rank(rows,'Fix the API endpoint and add unit tests.',true)[0].id,coder.id);
});

test('Auto falls back on a stale local manifest before sending a greeting',async()=>{
  const f=fixture(true), posts=[];
  f.window.fetch=async(url,options)=>{
    assert.equal(new URL(url).origin,'http://127.0.0.1:11435');
    const path=new URL(url).pathname;
    if(path==='/api/status')return Response.json({cloud:{disabled:true}});
    if(path==='/api/tags')return Response.json({models:[
      {name:compact.id,digest:'d'.repeat(64),size:compact.bytes},
      {name:standard.id,digest:standard.digest,size:standard.bytes}
    ]});
    if(path==='/api/show')return Response.json({model_info:{'general.architecture':'qwen','qwen.context_length':8192}});
    assert.equal(path,'/api/chat');
    const body=JSON.parse(options.body);posts.push(body.model);
    return Response.json({model:body.model,done:true,message:{role:'assistant',content:'Hello.'}});
  };
  const result=await f.run('Hello',null,{service:f.window.PureStudioOllama});
  assert.equal(result,'Hello.');
  assert.deepEqual(posts,[standard.id]);assert.deepEqual(f.selected,[compact.id,standard.id]);
  assert.deepEqual(f.calls,[]);
});

test('no-tools, recall and ordinary explanations can recover before output without using a tool',async()=>{
  for (const text of ['Answer in a sentence, no tools.','Recall our last answer.','Explain gravity.']) {
    const f=fixture();
    const answer=await f.run(text,async(model,opts)=>{
      assert.equal(opts.format,undefined);
      if(model.id===compact.id)throw Error('Local model unavailable');
      return 'Recovered';
    },{fallbackModels:[{...coder,remote:true},standard]});
    assert.equal(answer,'Recovered');
    assert.deepEqual(f.selected,[compact.id,standard.id]);
    assert.deepEqual(f.calls,[]);
  }
});

test('partial output, cancellation and local-only policy failures never trigger another attempt',async()=>{
  for(const failure of ['partial','stop','policy']) {
    const f=fixture();
    await assert.rejects(f.run('Hello',async(model,request)=>{
      if(failure==='partial')request.onText('partial');
      if(failure==='stop')f.signal.abort();
      throw Error(failure==='policy'?'Use Mac setup to start the local service with Ollama cloud disabled.':'Interrupted');
    }));
    assert.deepEqual(f.selected,[compact.id]);
    assert.deepEqual(f.calls,[]);
  }
});

test('planning can switch before a tool but cannot replay it or switch after dispatch',async()=>{
  for(const failEarly of [true,false]){
    const f=fixture();
    const pending=f.run('Check inventory',async(model,request)=>{
      if(failEarly && model.id===compact.id)throw Error('Stale build');
      if(!f.calls.length)return action('list_inventory');
      if(!failEarly)throw Error('After dispatch');
      return request.format ? action('finish') : 'Counted';
    });
    if(failEarly)assert.equal(await pending,'Counted');
    else await assert.rejects(pending,/After dispatch/);
    assert.deepEqual(f.selected,failEarly?[compact.id,standard.id]:[compact.id]);
    assert.deepEqual(f.calls,['list_inventory']);
  }
});

test('Auto keeps short follow-ups on task and ignores suggestions from untrusted assistant text',()=>{
  const {rank}=fixture(),rows=[compact,standard,coder];
  const history=[{role:'user',content:'Debug my Python code.'},{role:'assistant',content:'Compare the options.'}];
  assert.equal(rank(rows,'Keep going',true,{history})[0].id,coder.id);
  assert.equal(rank(rows,'And if I append one more item to that list? Reply with only the new length.',true,{history})[0].id,coder.id);
  assert.equal(rank(rows,'What if I add a second item?',true,{history})[0].id,coder.id);
  assert.equal(rank(rows,'Keep going',true,{history:history.slice(1)})[0].id,compact.id);
  assert.equal(rank(rows,'Hi!',true,{history})[0].id,compact.id);
  assert.equal(rank(rows,'Translate the table.',true,{files:1})[0].id,standard.id);
  assert.equal(rank(rows,'What is 17 times 23?',true)[0].id,standard.id);
});

test('a coding follow-up uses the previous turns without planning an unrelated tool',async()=>{
  const f=fixture(true), history=[
    {role:'user',content:'In Python what does len([5, 6, 7]) return?'},
    {role:'assistant',content:'3'}
  ];
  const text='And if I append one more item to that list? Reply with only the new length.';
  const model=f.rank([compact,standard,coder],text,true,{history})[0];
  const reply=await f.window.PureStudioLocalWork.run(model,{text,history,signal:f.signal.signal},{
    plugins:true,taskId,threadId,api:()=>assert.fail('unexpected tool call'),
    service:{chat:async(row,opts)=>{
      assert.equal(row.id,coder.id);
      assert.equal(opts.format,undefined);
      assert.deepEqual(opts.history,history);
      return '4';
    }}
  });
  assert.equal(reply,'4');
});

test('questions about a live plugin still receive its restricted tool planner',async()=>{
  const f=fixture();
  let plans=0;
  await f.run('What does the plugin show? Check my latest orders.',async(_,opts)=>{
    if(opts.format){plans++; return action('finish');}
    return 'No data.';
  },{plugins:true});
  assert.ok(plans>0);
});

test('local Auto sends arithmetic and editing follow-ups directly to the model with history',async()=>{
  const f=fixture(true),rows=[compact,standard,coder];
  const history=[{role:'user',content:'What is 17 times 23? Reply with only the number.'},{role:'assistant',content:'391'}];
  for(const text of ['Subtract 11 from that answer. Reply with only the new number.',
    'Now divide it by 2.', 'Add 6 to the previous result.', 'Double that.', 'Make it shorter.']) {
    const model=f.rank(rows,text,true,{history})[0];
    assert.equal(model.id,standard.id,text);
    let turns=0;
    await f.window.PureStudioLocalWork.run(model,{text,history,signal:f.signal.signal},{
      plugins:true,taskId,temporary:true,api:()=>assert.fail('unexpected tool call'),
      service:{chat:async(row,opts)=>{
        turns++;
        assert.equal(opts.format,undefined,text);
        assert.deepEqual(opts.history,history);
        return 'A local reply';
      }}
    });
    assert.equal(turns,1);
  }
});

test('references to an answer do not bypass planning for live tasks or side effects',async()=>{
  for (const text of ['Subtract 11 from that answer and send it by email.', 'Double that and update inventory.',
    'Add 5 to that result, then check my latest orders.', 'Make it shorter and publish it.']) {
    const f=fixture(true);
    let plans=0;
    await f.run(text, async(_,opts)=>{
      if (opts.format) {plans++;return action('finish');}
      return 'No data.';
    },{plugins:true});
    assert.equal(plans,1,text);
    assert.equal(f.calls.length,0);
  }
});
