'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync(require.resolve('../admin-studio-external.js'),'utf8');
const submit='external_model_chat', poll='external_model_job_status', cancel='external_model_job_cancel';
const job='82304dea-b58b-42d4-a974-ecc9fcfff52d';
const queued={pending:true,job,status:'IN_QUEUE'};
const generating={pending:true,job,status:'IN_PROGRESS'};
const success={text:'Completed answer'};
const failure=(status,code)=>Object.assign(Error(code),{status,code});

// Run the public chat service with browser-like events and a virtual clock.
// The fake transport never connects to a provider or allocates hardware.
function fixture(sequence,{cancelResult={cancelled:true},delayHook,advance}={}) {
  const tab=new EventTarget(), controller=new AbortController(), calls=[], waits=[], labels=[], text=[];
  const mod={exports:{}};
  let time=0;
  runInNewContext(source,{
    module:mod, URL, TextEncoder, AbortController, Date:{now:()=>time}, crypto:{randomUUID:()=>job},
    addEventListener:tab.addEventListener.bind(tab), removeEventListener:tab.removeEventListener.bind(tab),
    setTimeout(cb,ms) {
      const timer={};
      waits.push(ms);
      queueMicrotask(()=>{
        delayHook?.({controller,tab});
        if(!timer.cleared){time+=advance??ms;cb();}
      });
      return timer;
    },
    clearTimeout(timer){timer.cleared=true;}
  });
  const {record,service}=mod.exports;
  const model=record({id:'external-c2047a4a-3357-4a7e-a0b0-676c0c875d80:chat', model:'OBLITERATUS/Kimi-K3.1-Pro-OBLITERATED',
    name:'Kimi · RunPod',base_url:'https://api.runpod.ai/v2/mock/openai/v1',runpod:true,custom:true,asyncJob:true,gpu:'8 × B300'});
  const api=async(action,data,opts)=>{
    calls.push({action,data:structuredClone(data),opts});
    const next=action===cancel ? cancelResult : sequence.shift();
    if(next instanceof Error)throw next;
    if(typeof next==='function')return next({controller,tab,opts});
    assert.ok(next,'unexpected request '+action);
    return next;
  };
  const run=options=>service(model,api,true).chat(model,{
    text:'Task',signal:controller.signal,onStatus:v=>labels.push(v),onText:v=>text.push(v),...options
  });
  return {run,calls,waits,labels,text,model,controller,tab,actions:()=>calls.map(c=>c.action)};
}
function checkStop(f) {
  const stops=f.calls.filter(c=>c.action===cancel);
  assert.equal(stops.length,1);
  assert.deepEqual(stops[0].data,{id:f.model.id,job});
  assert.equal(stops[0].opts.keepalive,true);
  assert.equal(stops[0].opts.signal,undefined);
  assert.equal(f.calls.filter(c=>c.action===submit).length,1);
  assert.deepEqual(f.text,[]);
}

test('queued chat submits once, polls one ticket, and reports only phase transitions',async()=>{
  const f=fixture([queued,queued,generating,generating,success]);
  assert.equal(await f.run(),success.text);
  assert.deepEqual(f.actions(),[submit,poll,poll,poll,poll]);
  assert.equal(f.calls[0].data.confirm_runpod,true);
  assert.equal(f.calls[0].data.request_id,job);
  assert.equal(f.calls[0].data.max_tokens,12288);
  for(const c of f.calls.slice(1))assert.deepEqual(c.data,{id:f.model.id,job});
  assert.deepEqual(f.waits,[10000,10000,5000,5000]);
  assert.deepEqual(f.labels,['Checking RunPod capacity','Waiting for RunPod GPUs','Generating on RunPod']);
  assert.deepEqual(f.text,[success.text]);
  f.tab.dispatchEvent(new Event('pagehide'));
  f.controller.abort();
  assert.equal(f.calls.length,5,'completed jobs detach page and abort listeners');
});

test('queued Work also accepts an immediate result without streaming tool planning text',async()=>{
  const f=fixture([success]);
  assert.equal(await f.run({format:{type:'object'}}),success.text);
  assert.deepEqual(f.actions(),[submit]);
  assert.equal(f.calls[0].data.max_tokens,8192);
  assert.deepEqual(f.text,[]);
});

test('abort before submission does nothing and Stop or pagehide during a wait cancels once',async()=>{
  const prior=fixture([]);
  prior.controller.abort();
  await assert.rejects(prior.run(),{name:'AbortError'});
  assert.deepEqual(prior.calls,[]);
  for(const event of ['abort','pagehide']){
    const f=fixture([queued],{delayHook:({controller,tab})=>{
      if(event==='abort')controller.abort();
      else tab.dispatchEvent(new Event('pagehide'));
    }});
    await assert.rejects(f.run(),{name:'AbortError'});
    assert.deepEqual(f.actions(),[submit,cancel]);
    checkStop(f);
  }
});

test('an in-flight cancellation never renders a late answer or reuses the aborted signal',async()=>{
  for (const prefix of [[],[generating]]){
    const f=fixture([...prefix,({controller,opts})=>{
      controller.abort();
      assert.ok(opts.signal.aborted);
      return success;
    }]);
    await assert.rejects(f.run(),{name:'AbortError'});
    checkStop(f);
  }
});

test('temporary failures retry only status reads, resetting the failure count on success',async()=>{
  const f=fixture([queued,failure(429,'BUSY'),failure(502,'TEMPORARY'),generating,Error('offline'),failure(503,'TEMPORARY'),success]);
  assert.equal(await f.run(),success.text);
  assert.deepEqual(f.actions(),[submit,poll,poll,poll,poll,poll,poll]);
  assert.deepEqual(f.text,[success.text]);
  const lost=fixture([queued,Error('offline'),Error('offline'),Error('offline')]);
  await assert.rejects(lost.run(),/offline/);
  assert.deepEqual(lost.actions(),[submit,poll,poll,poll,cancel]);
  checkStop(lost);
});

test('terminal statuses and definite submission denials never retry a paid request',async()=>{
  for(const error of [failure(409,'MODEL_UNAVAILABLE'),failure(502,'PROVIDER_RESPONSE'),failure(504,'PROVIDER_TIMEOUT'),failure(409,'STOPPED')]){
    const f=fixture([queued,error]);
    await assert.rejects(f.run(),{code:error.code});
    assert.deepEqual(f.actions(),[submit,poll,cancel]);
    checkStop(f);
  }
  const denied=fixture([failure(403,'PROVIDER_AUTH')]);
  await assert.rejects(denied.run(),{code:'PROVIDER_AUTH'});
  assert.deepEqual(denied.actions(),[submit]);
});

test('uncertain submission, failed cancellation, and deadline never resubmit',async()=>{
  const stopped=fixture([queued],{cancelResult:{cancelled:false},delayHook:({controller})=>controller.abort()});
  await assert.rejects(stopped.run(),{code:'RUNPOD_UNCONFIRMED'});
  checkStop(stopped);
  for (const cancelResult of [Error('offline'),{cancelled:false}]){
    const f=fixture([failure(502,'RUNPOD_UNCONFIRMED')],{cancelResult});
    await assert.rejects(f.run(),/could not confirm that billing stopped/);
    assert.deepEqual(f.actions(),[submit,cancel]);
    checkStop(f);
  }
  const timed=fixture([queued],{advance:6000000});
  await assert.rejects(timed.run(),/time limit/);
  assert.deepEqual(timed.actions(),[submit,cancel]);
  checkStop(timed);
});

test('a foreign job handle or unknown phase can never be followed or used as the cancellation target',async()=>{
  for(const bad of [{...queued,job:'different'},{...queued,status:'UNRECOGNIZED'}]){
    for(const prefix of [[],[queued]]){
      const f=fixture([...prefix,bad]);
      await assert.rejects(f.run(),/unknown job/);
      assert.deepEqual(f.actions(),prefix.length?[submit,poll,cancel]:[submit,cancel]);
      checkStop(f);
    }
  }
});
