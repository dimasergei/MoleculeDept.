'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const {handle}=require('../lib/journal-publishing');
const {generate}=require('../scripts/collection/journal.cjs');
const issues=require('../scripts/collection/issues.json');
const read=file=>fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
const owner={method:'session',role:'ADMIN',actor_role:'ADMIN',owner_hash:'owner'};
const doc={title:'Example',topic:'Design',art:'prism',dek:'One question.',sections:[{heading:'Details',body:'Original text.'}],link:{href:'/coas',label:'See reports'}};
const first=Date.parse('2026-12-21T01:00:00Z');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(calendar=[]){
 let now=first,actor=owner;
 const records=new Map();
 // Reproduce the two different projections from the SQL migration and the
 // conditional update. The public projection intentionally has no draft key.
 const db={from(table){
  const visible=table==='pure_journal_visible';
  assert(visible||table==='pure_journal_posts');
  const filters={};
  let insert,patch;
  function view(record){
   if(!record||!visible)return record;
   const ready=record.scheduled_for&&Date.parse(record.scheduled_for)<=now;
   const content=ready?record.scheduled:record.published;
   return {id:record.id,content,released_at:ready?record.scheduled_for:record.published_at};
  }
  return {
   select(){return this},order(){return this},eq(key,value){filters[key]=value;return this},
   insert(row){assert(!visible);insert=row;return this},
   update(row){assert(!visible);patch=row;return this},
   range(from,to){
    const data=Array.from(records.values()).slice(from,to+1).map(r=>{
     const row=view(r),s=visible?row.content:row.draft;
     return {...row,title:s?.title,topic:s?.topic,art:s?.art,dek:s?.dek};
    });
    return {data};
   },
   maybeSingle(){
    let row=records.get(filters.id);
    if(insert){
     if(records.has(insert.id))return {error:{code:'23505'}};
     row=insert;records.set(row.id,row);
    }else if(patch){
     if(!row||filters.version!==row.version)return {data:null};
     row={...row,...patch};records.set(row.id,row);
    }
    return {data:structuredClone(view(row))};
   }
  };
 }};
 async function call(query='feed',body,headers={'content-type':'application/json'}){
  const params=new URLSearchParams('journal='+query);
  const req={method:body?'POST':'GET',body,headers};
  const auth={assertAdmin:async()=>{
   if(!actor)throw Object.assign(Error(),{status:401});
   return actor;
  },ownerHash:()=>owner.owner_hash};
  const res={headers:{},setHeader(n,v){this.headers[n]=v},status(s){this.code=s;return this},json(data){return {code:this.code,headers:this.headers,data}}};
  const reply=await handle(req,res,params,{db,now:()=>now,auth,issues:calendar});
  assert.match(reply.headers['Cache-Control'],/no-store/);
  return reply;
 }
 return {call,records,at(value){now=value},as(value){actor=value}};
}

test('Studio requires its owner session, and the public feed is read-only',async()=>{
 const f=fixture();
 for(const bad of [null,{...owner,method:'legacy'},{...owner,actor_role:'TEAM'},{...owner,role:'TEAM'},{...owner,owner_hash:'another'},{...owner,impersonating:{}}]){
  f.as(bad);
  assert.equal((await f.call('manage')).code,bad?403:401);
  assert.equal((await f.call('manage',{action:'publish',version:0,draft:doc})).code,bad?403:401);
 }
 assert.equal((await f.call('feed',{action:'publish',draft:doc})).code,405);
 assert.equal((await f.call('feed&journal=manage')).code,404);
 assert.equal(f.records.size,0);
});

test('Draft, live and scheduled versions are independent and stale writes conflict',async()=>{
 const f=fixture(),send=input=>f.call('manage',input);
 const draft=(await send({action:'save',version:0,draft:doc})).data.post;
 const id=draft.id,publicPost=()=>f.call('feed&id='+id);
 assert.match(id,/^post-/);assert.equal(draft.version,1);
 assert.equal((await publicPost()).code,404);
 assert.deepEqual((await f.call()).data.posts,[]);
 await send({action:'publish',version:1,id,draft:doc});
 assert.equal((await publicPost()).data.post.title,doc.title);
 assert.equal((await send({action:'save',version:1,id,draft:doc})).code,409);
 const scheduledFor=new Date(first+60000).toISOString();
 await send({action:'schedule',version:2,id,scheduledFor,draft:{...doc,title:'Scheduled'}});
 await send({action:'save',version:3,id,draft:{...doc,title:'Secret draft'}});
 assert(!JSON.stringify((await f.call()).data).includes('Secret'));
 assert.equal((await publicPost()).data.post.title,doc.title);
 f.at(first+60000);
 assert.equal((await publicPost()).data.post.title,'Scheduled');
 const latest=(await f.call('manage&id='+id)).data.post;
 assert.equal(latest.draft.title,'Secret draft');
 assert.equal(latest.scheduledFor,null);
 await send({action:'unpublish',version:4,id});
 assert.equal((await publicPost()).code,404);
 assert.equal((await f.call('manage&id='+id)).data.post.draft.title,'Secret draft');
});

test('Weekly embargo, Studio overrides, cancellation and withdrawal of a bundled issue',async()=>{
 const f=fixture(issues), id='issue-'+issues[0].slug;
 f.at(first-1);
 assert.deepEqual((await f.call()).data.posts,[]);
 assert.equal((await f.call('feed&id='+id)).code,404);
 assert.equal((await f.call('manage')).data.posts.length,issues.length);
 f.at(first);
 assert.deepEqual((await f.call()).data.posts.map(p=>p.id),[id]);
 assert.equal((await f.call('feed&id='+id)).data.post.title,issues[0].title);
 assert.equal((await f.call('manage',{action:'unpublish',version:0,id})).code,200);
 assert.equal((await f.call('feed&id='+id)).code,404);
 assert.equal((await f.call('manage',{action:'cancel',version:0,id:'issue-'+issues[1].slug})).code,200);
 f.at(first+7*86400000);
 assert.deepEqual((await f.call()).data.posts,[]);
 f.at(first+14*86400000);
 assert.equal((await f.call()).data.posts[0].title,issues[2].title);
});

test('Reject markup, invalid image IDs, offsite links, past times and unsupported bodies',async()=>{
 const {call}=fixture(),send=draft=>call('manage',{action:'publish',version:0,draft});
 for(const draft of [{...doc,title:'<img>'},{...doc,sections:[]},{...doc,art:'../file'},
  {...doc,link:{label:'Open',href:'//example.com'}},{...doc,link:{label:'Link',href:'javascript:alert(1)'}},
  {...doc,sections:[{heading:'Sample',body:'<script>'}]},{...doc,body:'unexpected'}]){
  assert.equal((await send(draft)).code,400);
 }
 assert.equal((await call('manage',{action:'schedule',version:0,draft:doc,scheduledFor:new Date(first).toISOString()})).code,400);
 assert.equal((await call('manage',{action:'save',version:0,draft:doc},{})).code,415);
});

test('Studio opens, previews plain text, persists a draft and clears it on sign out',async()=>{
 const {call}=fixture(),dom=new JSDOM('<button data-studio-journal>Journal</button>',{url:'https://getpurelabs.com/admin-studio.html',runScripts:'outside-only',pretendToBeVisual:true});
 try{
  const w=dom.window,d=w.document,$=s=>d.querySelector(s);
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.HTMLDialogElement.prototype.close=function(){this.open=false};
  w.PureAdminAuth={authenticated:true,username:'owner',role:'ADMIN',canAccess:()=>true,
   fetch:async(url,options)=>{
    const response=await call(url.split('journal=')[1],options.body&&JSON.parse(options.body));
    return {ok:response.code===200,json:async()=>response.data};
   }};
  w.eval(read('admin-studio-journal.js'));
  $('[data-studio-journal]').click();await tick();
  $('.sj-filters button').click();
  const input=$('.sj-editor>.sj-field input');
  input.value='<img src=bogus>';
  $('footer button').click();assert.equal($('.sj-preview h3').textContent,input.value);
  assert.equal($('.sj-preview h3 img'),null);
  $('footer button').click();input.value='Private draft';
  $('footer button:nth-child(2)').click();await tick();
  assert.equal($('.sj-message').textContent,'Draft saved.');
  assert.equal((await call('manage')).data.posts[0].title,'Private draft');
  w.PureAdminAuth.authenticated=false;
  w.dispatchEvent(new w.Event('pure-admin-auth-change'));
  assert.equal($('dialog').open,false);assert.equal($('.sj-editor'),null);
 }finally{dom.window.close()}
});

test('Public story links hydrate, archive search includes new titles and static content survives outages',async()=>{
 const {call}=fixture(issues);
 const home='<!doctype html><html><head><link rel="canonical" href="/"></head><body><div id="series"><a class="brand"></a><main id="main"></main></div></body></html>';
 for(const offline of [false,true]){
  const dom=new JSDOM(generate(home),{url:'https://getpurelabs.com/journal#issue-'+issues[0].slug,runScripts:'outside-only',pretendToBeVisual:true});
  try{
   const w=dom.window,$=s=>w.document.querySelector(s);
   w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
   w.matchMedia=()=>({matches:true,addEventListener(){}});
   w.fetch=async url=>{
    if(offline)throw Error('Offline');
    const response=await call(url.split('journal=')[1]);return {ok:response.code===200,json:async()=>response.data};
   };
   w.eval(read('scripts/collection/journal.js'));await tick();
   assert.equal($('#latest').hidden,offline);
   assert.equal(w.document.querySelectorAll('#archive li').length,offline?9:10);
   if(!offline){
    assert.equal($('#pj-reader-title').textContent,issues[0].title);
    assert.equal($('.pj-reader article a').getAttribute('href'),issues[0].link.href);
    const search=$('.pj-filters input');search.value=issues[0].title;search.dispatchEvent(new w.Event('input'));
    assert.equal(w.document.querySelectorAll('#archive li:not([hidden])').length,1);
   }
  }finally{dom.window.close()}
 }
});
test('standalone review deployments serve only released editorial pages, with no writes or private database',async()=>{
 const res={setHeader(){},status(code){this.code=code;return this},json(data){this.data=data}};
 const opts={env:{VERCEL_ENV:'preview'},now:()=>first};
 await handle({method:'GET'},res,new URLSearchParams('journal=feed'),opts);
 assert.equal(res.code,200);assert.equal(res.data.posts.length,1);
 await handle({method:'GET'},res,new URLSearchParams('journal=feed&id=issue-'+issues[1].slug),opts);
 assert.equal(res.code,404);
 await handle({method:'GET'},res,new URLSearchParams('journal=feed&id=issue-'+issues[0].slug),opts);
 assert.equal(res.data.post.title,issues[0].title);
 await handle({method:'POST'},res,new URLSearchParams('journal=feed'),opts);
 assert.equal(res.code,405);
});
