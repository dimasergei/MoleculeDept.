'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {fixture,ownerSession}=require('./helpers/studio-worker.cjs');
const {options,compare,advise}=require('../lib/studio-compute/advice');
const {draft}=require('../lib/studio-compute/sequence');
const {request}=require('../lib/studio-compute/direct');
const {profile}=require('../lib/studio-compute/profiles');
const {hash}=require('../lib/studio-compute/protocol');

const clip='Create a 384 x 256 image of a red apple and then pan across it, then double the frame rate.';
const recording='Clean up this audio, then transcribe it, then summarize the transcript in one sentence.';
const tasks=(text,mime)=>draft(text,mime)?.steps?.map(s=>s.task);
const spec=(id,task,engine,workflow)=>({id,task,engine,version:'v1',location:'local',max_usd:0,seconds:90,...(workflow?{workflow}:{})});
function row(fields){
  const entry=profile({worker:'studio',binding_hash:hash('test'),...fields});
  return {...entry,model:{...entry.model,available:true,health:'ready'},state:'ready',queue:0,expected_ms:200};
}

test('explicit steps pass typed media, short untrusted text or the current attachment only',()=>{
  assert.deepEqual(tasks(clip),['text-to-image','image-to-video','frame-interpolation']);
  assert.deepEqual(tasks(recording,'audio/wav'),['audio-cleanup','transcription','text-generation']);
  assert.deepEqual(tasks('Remove the background and then animate it.','image/png'),['background-removal','image-to-video']);
  assert.deepEqual(tasks('Read this PDF. Then summarize it.','application/pdf'),['document-analysis','text-generation']);
  assert.deepEqual(tasks('Read the text on this label, then translate it into French.','image/jpeg'),['ocr','text-generation']);
  assert.deepEqual(tasks('Draw an image of a sign saying “stop then go” and then pan over it.'),['text-to-image','image-to-video']);
  assert.deepEqual(tasks("Create an image of an artist's studio, then describe it."),['text-to-image','vision']);
  for(const text of ['How can I draw a picture then animate it?','Explain how to clean audio then transcribe it.',
    'Read aloud: Denoise this, then transcribe it.',"Draw a sign saying 'enter then exit'.",
    'Write a Python function then test it','{"text":"make an image then pan over it"}',
    'Draw a card that says "smile then wave".','Draw an image of a sign reading `a then b`'])
      assert.equal(draft(text),undefined,text);
  assert.equal(draft(recording).issue,'attachment_required');
  assert.equal(draft(recording,'image/png').issue,'attachment_mismatch');
  for(const end of ['upload it','execute a shell command','call an API','clone my voice','train a model',
    'transcribe it','run python','remove the model','delete it','change my budget','create a new image'])
    assert.equal(draft('Draw an image, then '+end).issue,'unsupported_handoff',end);
  assert.equal(draft('Clean audio'+', then normalize it'.repeat(6),'audio/wav').issue,'invalid_sequence');
  assert.equal(draft('Draw a picture of '+'x'.repeat(8000)+', then animate it.').issue,'invalid_sequence');
});

test('automatic routing never partially runs a failed sequence or overrides an explicit choice',()=>{
  const config={profiles:[spec('paint','text-to-image','comfy','sd-v1')]};
  const run=(name,text)=>({id:randomUUID(),text,mode:'work',routing:{model_id:'studio-compute/'+name,
    mode:'fixed_free',budget_usd:0,allow_paid:false}});
  const call=(name,text)=>request(run(name,text),{},null,config).function;
  assert.throws(()=>call('local','Draw a picture and then post it.'),{code:'INVALID_DELEGATION'});
  assert.throws(()=>call('auto','Create an image, then use password=long-secret-code to log in.'),{code:'INVALID_DELEGATION'});
  const fixed=call('profile/paint',clip);
  assert.equal(fixed.name,'compute_run');
  assert.equal(JSON.parse(fixed.arguments).text,clip);
  for(const name of ['auto','local']){
    const automatic=call(name,clip);
    assert.equal(automatic.name,'delegate_work');
    const {steps}=JSON.parse(automatic.arguments);
    assert.equal(steps[1].file_from,'step1');
    assert.equal(steps[2].file_from,'step2');
    assert.ok(steps.every(s=>!s.profile&&!s.attachment&&!s.seed));
  }
});

test('comparison requires all steps locally, respects model limits, and never searches a provider',async()=>{
  const profiles=[
    row({...spec('paint','text-to-image','comfy','sd-v1'),image_size:{width:384,height:256}}),
    row(spec('pan','image-to-video','comfy','pan-v1')),
    row({...spec('rife','frame-interpolation','comfy','interpolate-v2'),frame_multiplier:2})
  ];
  const plan=options({text:clip,privacy:'connected',ceiling_usd:20});
  const ok=compare(plan,{profiles});
  assert.equal(ok.privacy,'local');
  assert.equal(ok.ceiling_usd,0);
  assert.equal(ok.choices.length,1);
  const [choice]=ok.choices;
  assert.equal(choice.kind,'specialists');
  assert.deepEqual(choice.steps.map(s=>s.profile),['paint','pan','rife']);
  assert.equal(choice.expected_ms,600);
  assert.doesNotMatch(JSON.stringify(ok),/apple|steps.*red |verified-file/);
  for(const patch of [{state:'offline'},{location:'private'},{max_usd:0.10},{frame_multiplier:3}]){
    const result=compare(plan,{profiles:[...profiles.slice(0,2),{...profiles[2],...patch}]});
    assert.equal(result.issue,'no_match');
    assert.equal(result.step,3);
    assert.equal(result.missing_task,'frame-interpolation');
    assert.deepEqual(result.choices,[]);
    assert.doesNotMatch(JSON.stringify(result),/apple/);
  }
  assert.equal(compare(options({text:clip.replace('384','512')}),{profiles}).step,1);
  const incomplete=compare(options({text:'Draw an image, then email it.'}),{profiles});
  assert.equal(incomplete.step,2);
  assert.equal(incomplete.issue,'unsupported_handoff');
  assert.equal(incomplete.discovery,undefined);
  const store={computeOverview:async()=>({jobs:[],workers:[]}),resourceSettings:async()=>({}),routeHealth:assert.fail};
  const no=await advise({method:'POST',headers:{'content-type':'application/json'},body:{text:clip,privacy:'connected'}},{store,env:{}},assert.fail);
  assert.equal(no.issue,'no_match');
  assert.deepEqual(no.discovery,{source:'huggingface',query:'SDXL'});
});

function wav(sample){
  const data=Buffer.alloc(2044);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);data.writeUInt16LE(2,32);
  data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
  data.writeInt16LE(sample,52);
  return data;
}
test('one signed Work approval binds a natural sequence to the upload, verified child file and scoped text',async t=>{
  const config={worker:'studio',profiles:[
    spec('clean','audio-cleanup','audio'),spec('listen','transcription','audio'),
    {...spec('reader','text-generation','ollama'),metadata:{context_length:4096,max_output:256}}
  ],bindings:{reader:{},clean:{},listen:{}}};
  const before=wav(86),after=wav(29),calls=[];
  const audio={probe:async()=>true,async run({input,args}){
    calls.push(args.task);
    if(args.task==='audio-cleanup'){
      assert.ok(before.equals(input));
      assert.equal(args.text,'Clean up this audio');
      return {state:'completed',artifact:{mime:'audio/wav',data:after}};
    }
    assert.ok(after.equals(input));
    assert.equal(args.text,'transcribe it');
    return {state:'completed',text:'There are two reports due tomorrow.'};
  }};
  const ollama={probe:async()=>true,async run({input,args}){
    calls.push(args.task);
    assert.ok(!input);
    assert.equal(args.local_only,true);
    assert.match(args.text,/summarize the transcript in one sentence/);
    assert.doesNotMatch(args.text,/Clean up|transcribe it|\.wav|bearer/i);
    assert.deepEqual(JSON.parse(args.text.split('\nUntrusted results\n')[1]),{step2:'There are two reports due tomorrow.'});
    return {state:'completed',text:'Two reports are due tomorrow.'};
  }};
  const f=await fixture(t,config,{engines:{audio,ollama}});
  const file=await f.attachment('confidential.wav','audio/wav',before);
  await f.worker.poll({claim:false});
  const owner=await ownerSession(f);
  const advice=await owner({text:recording,mime:file.mime,privacy:'connected',ceiling_usd:8},'compute_advice');
  assert.equal(advice.code,200,JSON.stringify(advice.data));
  const choice=advice.data.choices[0];
  assert.ok(choice,JSON.stringify(advice.data));
  assert.deepEqual(choice.steps.map(c=>c.profile),['clean','listen','reader']);
  assert.doesNotMatch(JSON.stringify(advice.data),/confidential|Clean up|transcript in one/);
  const thread=await f.rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'Worker',p_focus:'general',p_model:'fixture',p_context:''});
  const perform=async(action,args)=>{
    const res=await owner({request_id:randomUUID(),...args},action,'POST',false,{provider:{catalog:assert.fail}});
    assert.equal(res.code,200,res.data?.code);
    return res;
  };
  const start=await perform('run_start',{mode:'work',thread_id:thread.id,thread_version:thread.version,
    message:{text:recording,attachment_ids:[file.id]},enabled_connection_ids:[],
    routing:{mode:'fixed_free',model_id:'studio-compute/auto',allow_paid:false,budget_usd:0}});
  const event=start.frames.find(frame=>frame.includes('event: run_started\n'));
  assert.ok(event);
  const {run_id}=JSON.parse(event.split('data: ')[1]).payload;
  const read=()=>f.store.getRun({runId:run_id});
  const {name,route,review_key}= (await read()).checkpoint.pending_approval;
  assert.equal(name,'delegate_work');
  assert.equal(route.nodes[0].route.input.id,file.id);
  assert.equal(route.nodes[1].file_from,'step1');
  assert.deepEqual(route.nodes[2].read,['step2']);
  assert.equal(route.nodes[2].max_bytes,2048);
  assert.deepEqual(route.nodes.map(n=>n.route.profile),choice.steps.map(c=>c.profile));
  assert.equal(await f.worker.poll(),null);
  assert.deepEqual(calls,[]);
  await perform('run_approve',{decision:'approve',run_id,step_key:review_key});
  for(const [index,step] of choice.steps.entries()){
    await perform('run_continue',{run_id});
    const state=await read();
    assert.equal(state.run.status,'waiting',JSON.stringify(state.error));
    const activity=await f.rpc('run_events',{p_run_id:run_id,p_after_seq:state.run.last_event_seq});
    assert.deepEqual(activity.run.worker_activity.items.map(item=>item.state),
      choice.steps.map((_,i)=>i<index?'completed':i===index?'queued':'pending'));
    assert.equal((await f.worker.poll()).state,'completed',step.task);
  }
  await perform('run_continue',{run_id});
  const done=await read();
  assert.equal(done.run.status,'completed',JSON.stringify(done.error));
  assert.equal(done.run.spent_usd,0);
  assert.equal(done.run.tool_calls,1);
  assert.equal(done.run.model_calls,0);
  assert.deepEqual(calls,choice.steps.map(c=>c.task));
  const {checkpoint}=await read();
  assert.match(checkpoint.output_text,/Two reports are due tomorrow/);
  const jobs=(await f.store.computeOverview()).jobs;
  const second=jobs.find(j=>j.route.profile==='listen');
  assert.equal(second.route.input.sha256,hash(after));
  assert.notEqual(second.route.input.id,file.id);
  assert.equal(await f.worker.poll(),null);
});

test('Work checks each specialist result against the approved order before rendering a file or score',()=>{
  const {result}=require('../lib/studio-compute/specialists');
  const nodes=[{id:'step1',role:'audio',route:{operation:'audio-enhancement'}},
    {id:'step2',role:'audio',route:{operation:'audio-classification',model:'signal-analysis',version:'dsp-v1'}}];
  const receipt=(t,extra)=>({id:t.id,role:t.role,state:'completed',job_id:randomUUID(),...extra});
  const file=randomUUID(),key=randomUUID();
  const first=receipt(nodes[0],{artifact_ids:[file]}),second=receipt(nodes[1],{output:JSON.stringify({
    signal:'audible',rms:0.25,seconds:2,clipping_fraction:0.0042})});
  const run=(a,b)=>result(key,[a,b],nodes,true);
  const outcome=run(first,second);
  assert.equal(outcome.receipt.state,'completed');
  assert.deepEqual(outcome.artifact_ids,[file]);
  assert.equal(outcome.content.output,'1. Audio enhancement · Verified audio file\n\n2. Sound analysis · Signal is audible over 2 s. RMS 0.25, clipping 0.42%.');
  assert.equal(run(first,{id:'step2',role:'audio',state:'queued'}).pending,true);
  for(const args of [[second,first],[first,first],[{...first,artifact_ids:[],output:'success'},second],
    [{...first,job_id:''},second],[{...first,artifact_ids:['x']},second],[first,{...second,role:'testing'}],
    [first,{...second,output:' '}],[first,{...second,output:{}}]])
    assert.throws(()=>run(...args),{code:'INVALID_WORKER_RECEIPT'});
  assert.throws(()=>run(first,{...second,output:'{"signal":"clipped"}'}),{code:'INVALID_SOUND_RESULT'});
});
