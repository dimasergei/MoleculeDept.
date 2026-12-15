'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {randomUUID}=require('node:crypto');
const {database}=require('./helpers/studio-compute-db.cjs');
const {fixture}=require('./helpers/studio-worker.cjs');
const {api,lookup}=require('../lib/studio-knowledge');
const {analyze,privateData,graph,digest}=require('../lib/studio-knowledge/extract');
const {encoder,pinned,fallback}=require('../lib/studio-knowledge/encoder');
const {hash}=require('../lib/studio-compute/protocol');

function harness(f) {
  const request=(key,body)=>api('knowledge_'+key,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body},f);
  const save=async body=>{
    const preview=await request('preview',body);
    assert.equal(preview.content,undefined);
    assert.equal(preview.embedding,undefined);
    return request('save',{...body,digest:preview.digest,confirm:true});
  };
  const query=async (query,options={})=>(await request('search',{query,...options})).matches;
  return {request,save,query};
}
const note={kind:'note',scope:'workspace',title:'Supplier process',content:'Ember Labs is based in Toronto. Shipments use the courier service.'};

test('private detectors, extractive summaries, stable entity offsets and pinned local embedding verification',async()=>{
  const model=await encoder({});
  assert.equal(model.name,fallback);
  assert.deepEqual(model.encode('TEST'),model.encode('test'));
  const analyzeText=content=>analyze({title:'Notes',content},model);
  for(const item of ['api_key=abcdefghijklmnop','password is top secret','Authorization: Bearer '+'8'.repeat(20),
    'do not remember this note','me@private.example','SSN 111-22-3333','supplied by sk-liveabcdefghijk0123456',
    'read https://cloud.example/test?token=abcdefgh1234','0123 4567 8901 1111']){
    assert.equal(privateData(item),true,item);
    assert.throws(()=>analyzeText(item),{code:'SENSITIVE_CONTENT'});
  }
  assert.equal(digest('  Save  This\nNote'),digest('save this note'));
  const value=analyzeText(note.content+' '+note.content);
  assert.equal(value.summary,note.content);
  assert.deepEqual(graph(note.content).edges[0],{from:'Ember Labs',to:'Toronto',relation:'based in',offset:0});
  assert.deepEqual(value.sections[0].entities,['Ember Labs','Toronto']);
  const long=analyzeText('a'.repeat(1799)+'🧪'.repeat(30)+' A second chunk.');
  assert.equal(long.sections[1].offset,1799);
  assert.equal(long.sections.map(p=>p.body).join(''),'a'.repeat(1799)+'🧪'.repeat(30)+' A second chunk.');
  await assert.rejects(encoder({STUDIO_KNOWLEDGE_DIR:__dirname}),{code:'ENCODER_UNAVAILABLE'});
});

test('preview, idempotency, proper version history, denial of stale changes, deletion and RLS',async t=>{
  const f=await database(t),{request,save,query}=harness(f);
  const preview=await request('preview',note);
  await assert.rejects(request('save',{...note,confirm:true,digest:'forged'}),{code:'CONFLICT'});
  await assert.rejects(request('save',{...note,confirm:true,content:'Something else',digest:preview.digest}),{code:'CONFLICT'});
  const first=await save(note);
  assert.equal(first.duplicate,false);
  const dup=await save({...note,content:note.content.toLowerCase()});
  assert.equal(dup.id,first.id);
  assert.equal(dup.duplicate,true);
  const revised={...note,id:first.id,version:first.version,content:'Cedar Works uses Spark Analytics on Windows.'};
  const next=await save(revised);
  assert.equal(next.version,2);
  assert.equal((await save(revised)).duplicate,true);
  await assert.rejects(save({...revised,content:'Something else'}),{code:'CONFLICT'});
  assert.deepEqual((await request('history',{id:first.id})).versions.map(v=>v.note),[revised.content,note.content]);
  assert.deepEqual((await f.rpc('knowledge_library',{},f.other)).entries,[]);
  assert.deepEqual(await f.rpc('knowledge_history',{p_id:first.id},f.other),[]);
  await assert.rejects(f.rpc('knowledge_library',{},f.team),{code:'42501'});
  await assert.rejects(f.rpc('knowledge_delete',{p_id:first.id,p_version:2},f.other),{code:'PT409'});
  for(const name of ['studio_knowledge','studio_knowledge_chunks','studio_knowledge_history']){
    const [security]=(await f.pg.query("select relrowsecurity as rls,has_table_privilege('authenticated',oid,'select') as allowed from pg_class where relname=$1",[name])).rows;
    assert.deepEqual(security,{rls:true,allowed:false});
  }
  assert.equal((await query('Spark Analytics'))[0].id,first.id);
  await assert.rejects(request('delete',{id:first.id,version:2,confirm:false}));
  await assert.rejects(request('delete',{id:first.id,version:1,confirm:true}),{code:'CONFLICT'});
  await request('delete',{id:first.id,version:2,confirm:true});
  assert.deepEqual(await query('Spark Analytics'),[]);
  assert.deepEqual((await request('history',{id:first.id})).versions,[]);
});

test('source attribution, graph traversal, scope isolation and explicit cross-project search with duplicate consolidation',async t=>{
  const f=await database(t),{save,request,query}=harness(f);
  const a=await f.store.saveProject({name:'Ember'}),b=await f.store.saveProject({name:'Cedar'});
  const memory=await f.store.saveMemory({projectId:a.id,title:'Shipping rules',content:note.content});
  const first=await save({kind:'memory',source_id:memory.id});
  const second=await save({...note,scope:'project',target:b.id});
  assert.equal(first.scope,'project');
  assert.equal(first.project_id,a.id);
  assert.deepEqual(await query('Toronto'),[]);
  assert.deepEqual((await query('Toronto',{project_id:a.id})).map(m=>m.id),[first.id]);
  const combined=await query('Toronto',{cross_project:true,entity:'Toronto'});
  assert.equal(combined.length,1);
  assert.equal(combined[0].citations.length,2);
  assert.deepEqual(combined[0].edges[0].relation,'based in');
  assert.equal((await query('delivery',{project_id:a.id}))[0].id,first.id);
  await assert.rejects(save({...note,scope:'project',target:randomUUID()}),{code:'NOT_FOUND'});
  await assert.rejects(save({kind:'memory',source_id:memory.id,scope:'owner'}),{code:'INVALID_KNOWLEDGE'});
  await assert.rejects(f.rpc('knowledge_source',{p_kind:'memory',p_id:memory.id},f.other),{code:'P0002'});
  const ctx={...f,run:{id:randomUUID(),mode:'work',project_id:a.id,routing:{model_id:'authorized'}},args:{query:'Toronto'}};
  await assert.rejects(lookup(ctx),{code:'APPROVAL_REQUIRED'});
  await assert.rejects(lookup({...ctx,approved:true,args:{...ctx.args,cross_project:true}}),{code:'INVALID_KNOWLEDGE'});
  await assert.rejects(lookup({...ctx,approved:true,run:{...ctx.run,routing:{model_id:'free/public'}}}),{code:'APPROVAL_REQUIRED'});
  const match=await lookup({...ctx,approved:true});
  assert.equal(match.content.matches[0].citations.length,1);
  assert.equal(match.content.matches[0].citations[0].id,first.id);
  assert.ok(!JSON.stringify(match).includes(b.id));
  await f.store.saveMemory({id:memory.id,version:memory.version,projectId:a.id,title:memory.title,content:'Revised notice.'});
  assert.deepEqual(await query('Toronto',{project_id:a.id}),[]);
  assert.deepEqual((await request('history',{id:first.id})).versions,[]);
  assert.equal((await query('Toronto',{cross_project:true}))[0].id,second.id);
  await f.store.saveSettings({version:0,value:{memory_enabled:false}});
  await assert.rejects(query('Toronto',{cross_project:true}),{code:'MEMORY_DISABLED'});
  await assert.rejects(save(note),{code:'MEMORY_DISABLED'});
  assert.equal((await request('library')).enabled,false);
  assert.equal((await request('delete',{id:second.id,version:1,confirm:true})).deleted,true);
});

test('file indexing follows storage erasure and conversation snapshots exclude tool and hidden assistant messages',async t=>{
  const f=await database(t),{save,request,query}=harness(f);
  const content='Project Lighthouse uses PostgreSQL. Engineers track availability in Montreal.';
  const size=Buffer.byteLength(content),mime='text/plain';
  const pending=await f.store.reserveFile({requestId:randomUUID(),name:'Design.txt',size,mime});
  await assert.rejects(save({kind:'file',source_id:pending.id}),{code:'NOT_FOUND'});
  const file=await f.store.completeFile({id:pending.id,size,mime,sha256:hash(content),text:content,extractionStatus:'ready'});
  const doc=await save({kind:'file',source_id:file.id});
  assert.equal((await query('Lighthouse'))[0].source_id,file.id);
  await f.store.deleteFile({id:file.id,version:file.version});
  assert.deepEqual((await request('history',{id:doc.id})).versions,[]);
  const thread=await f.rpc('save_thread',{p_thread_id:null,p_expected_version:null,p_title:'Design',p_focus:'general',p_model:'demo',p_context:''});
  const messages=[{role:'user',content:'What is the architecture?'},{role:'tool',content:'authorization: Bearer '+'x'.repeat(30)},
    {role:'assistant',tool_calls:[{}],content:'sensitive tool call'},{role:'assistant',content}];
  await f.pg.query("update pure_admin.studio_threads set messages=$1::jsonb where id=$2",[JSON.stringify(messages),thread.id]);
  const conversation=await save({kind:'conversation',source_id:thread.id});
  assert.equal(conversation.scope,'conversation');
  assert.equal(conversation.thread_id,thread.id);
  assert.deepEqual(await query('Lighthouse',{cross_project:true}),[]);
  const found=await query('Lighthouse',{thread_id:thread.id});
  assert.equal(found[0].body,'What is the architecture?\n'+content);
  await f.rpc('delete_thread',{p_thread_id:thread.id,p_expected_version:thread.version});
  assert.deepEqual((await request('history',{id:conversation.id})).versions,[]);
});

test('only completed job metadata can supply workflow and model memory',async t=>{
  const f=await fixture(t,{worker:'local',profiles:[{id:'analysis',task:'python',version:'v1',engine:'sandbox',location:'local',
    seconds:20,max_usd:0}],bindings:{}},{engines:{sandbox:{async probe(){return true;},async run(){
      return {state:'completed',text:'private result'};
    }}}});
  const {save,request}=harness(f);
  const job=await f.start('private input',{id:'analysis'});
  const {job:completed}=await job.execute();
  const source=await f.store.knowledgeSource({kind:'workflow',id:completed.id});
  assert.doesNotMatch(JSON.stringify(source),/private input|private result/);
  for(const kind of ['model','workflow']){
    assert.match((await save({kind,source_id:completed.id})).summary,/Verified completed job/);
    assert.equal((await request('library')).sources.some(r=>r.kind===kind&&r.id===completed.id),true);
  }
});
if(process.env.STUDIO_TEST_KNOWLEDGE_DIR){
  test('verified offline Potion embeddings retrieve related terms without literal overlap',async t=>{
    const f=await database(t);
    f.env.STUDIO_KNOWLEDGE_DIR=process.env.STUDIO_TEST_KNOWLEDGE_DIR;
    const {save,query}=harness(f);
    const a=await save({...note,title:'Horticulture',content:'Apple trees grow edible fruit in orchards.'});
    await save({...note,title:'Driving',content:'Repairing a flat tire on a car.'});
    const result=await query('When is the harvest?');
    assert.equal(a.encoder,pinned);
    assert.equal(result[0].id,a.id);
    assert.equal(result[0].lex,0);
    assert.ok(result[0].cosine>0.32);
  });
}

test('all index writes including a private search require the authenticated owner and a matching CSRF token',async t=>{
  const f=await require('./helpers/studio-workbench.cjs').workbench({});
  t.after(()=>f.close());
  const preview=await f.request(note,'knowledge_preview');
  assert.equal(preview.code,200);
  const body={...note,confirm:true,digest:preview.data.digest};
  for(const key of ['knowledge_preview','knowledge_save','knowledge_search','knowledge_delete','knowledge_history'])
    assert.equal((await f.request(body,key,'POST',true)).code,403);
  assert.equal((await f.request(null,'knowledge_save','GET')).code,405);
  assert.deepEqual((await f.request(null,'knowledge_library','GET')).data.entries,[]);
  assert.equal((await f.request(body,'knowledge_save')).code,200);
  assert.equal((await f.request({query:'Ember Labs'},'knowledge_search')).data.matches.length,1);
});
