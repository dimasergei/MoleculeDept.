'use strict';
const {randomUUID}=require('node:crypto');
const TABLE='pure_journal_posts', VIEW='pure_journal_visible';
const ID=/^(issue|post)-[a-z0-9][a-z0-9-]{0,95}$/;
const URL_PATH=/^\/(?:series|product|research-documentation|research-tools|research-library|guides|coas|customer-care|research-use-policy|collection-directory|shop|journal|collections|about)(?:\/[a-z0-9-]+)*(?:\?[a-z0-9&=,_-]{1,240})?(?:#[a-z0-9-]{1,100})?$/;
const ARTS=['silver','barcode','transit','serial','blue','cells','parcel','chart','vials','layers','prism','amber'];
class RequestError extends Error {
 constructor(status,message){super(message);this.status=status}
}
function check(ok,message,status=400){if(!ok)throw new RequestError(status,message)}
function record(value,allowed){
 check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)),'Check the article fields.');
}
function plain(value,name,limit,optional=false){
 check(typeof value==='string'&&value.length<=limit&&!/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)&&(optional||value.trim()),
  'Check '+name+'. Use plain text up to '+limit+' characters.');
 return value.trim();
}
function validate(doc,draft=false){
 record(doc,['title','topic','dek','art','sections','link']);
 const title=plain(doc.title,'the title',150), topic=plain(doc.topic,'the topic',54,draft),dek=plain(doc.dek,'the introduction',500,draft);
 check(ARTS.includes(doc.art),'Choose a cover.');
 check(Array.isArray(doc.sections)&&doc.sections.length>0&&doc.sections.length<=12,'Include one to twelve sections.');
 const sections=doc.sections.map(s=>{
  record(s,['heading','body']);
  return {heading:plain(s.heading,'a section heading',150,true),body:plain(s.body,'the section text',8000,draft)};
 });
 check(sections.reduce((n,s)=>n+s.body.length,0)<=24000,'Keep the article under 24,000 characters.');
 let link=null;
 if(doc.link!=null){
  record(doc.link,['href','label']);
  const href=plain(doc.link.href,'the link',400);
  check(URL_PATH.test(href),'Choose a Pure page using a path such as /coas.');
  link={href,label:plain(doc.link.label,'the link label',72)};
 }
 return {title,topic,dek,art:doc.art,sections,link};
}
// Assign one Sunday evening in Toronto to each entry. The first issue is
// December 20, 2026 at 8 pm EST. Keep the wall time across daylight saving.
const easternHour=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',hour:'numeric',hourCycle:'h23'});
function releaseDate(i){
 const reference=Date.UTC(2026,11,21+i*7,1);
 return new Date(reference+(20-Number(easternHour.format(reference)))*3600000).toISOString();
}
function calendar(issues){
 const map=new Map();
 issues.forEach(({slug,...value},i)=>{
  const id='issue-'+slug;
  check(typeof slug==='string'&&ID.test(id)&&!map.has(id),'Invalid editorial calendar.',503);
  const draft=validate(value);
  map.set(id,{id,version:0,draft,published:null,published_at:null,scheduled:draft,scheduled_for:releaseDate(i),updated_at:null});
 });
 return map;
}
function current(row,now){
 return row.scheduled_for&&Date.parse(row.scheduled_for)<=now?
  {...row,published:row.scheduled,published_at:row.scheduled_for,scheduled:null,scheduled_for:null}:row;
}
function editor(row){
 return {id:row.id,version:row.version,draft:row.draft,publishedAt:row.published_at,scheduledFor:row.scheduled_for,updatedAt:row.updated_at};
}
function card(id,doc,releasedAt){
 return {id,title:doc.title,topic:doc.topic,dek:doc.dek,art:doc.art,publishedAt:releasedAt};
}
function unwrap(result){
 if(result?.error){
  check(result.error.code!=='23505','This article has changed. Reopen it to get the latest version.',409);
  throw Error('Journal store unavailable.');
 }
 return result.data;
}
async function list(db,editions,manage,now){
 // The public view never returns drafts or future copy. Only card fields are
 // needed here. A detail request fetches one complete article.
 const columns=manage?'id,title:draft->>title,topic:draft->>topic,updated_at,published_at,scheduled_for':
  'id,released_at,title:content->>title,topic:content->>topic,dek:content->>dek,art:content->>art';
 const posts=[];
 for(let offset=0;db;offset+=250){
  const page=unwrap(await db.from(manage?TABLE:VIEW).select(columns).order('id').range(offset,offset+249));
  for(const row of page){
   editions.delete(row.id);
   if(manage){
    const state=current(row,now);
    posts.push({id:row.id,title:row.title,topic:row.topic,updatedAt:row.updated_at,publishedAt:state.published_at,scheduledFor:state.scheduled_for});
   }else if(row.released_at&&Date.parse(row.released_at)<=now)posts.push(card(row.id,row,row.released_at));
  }
  if(page.length<250)break;
 }
 for(const row of editions.values()){
  const r=current(row,now);
  if(manage)posts.push({id:r.id,title:r.draft.title,topic:r.draft.topic,publishedAt:r.published_at,scheduledFor:r.scheduled_for,updatedAt:null});
  else if(r.published)posts.push(card(r.id,r.published,r.published_at));
 }
 const sortDate=r=>Date.parse(r.updatedAt||r.publishedAt||r.scheduledFor)||0;
 return posts.sort((a,b)=>sortDate(b)-sortDate(a)||a.id.localeCompare(b.id));
}
async function get(db,editions,id,manage,now){
 check(typeof id==='string'&&ID.test(id),'Article not found.',404);
 const row=db&&unwrap(await db.from(manage?TABLE:VIEW).select(manage?'*':'id,content,released_at').eq('id',id).maybeSingle());
 if(manage){
  const item=row||editions.get(id);
  check(item,'Article not found.',404);
  return current(item,now);
 }
 // An explicit null row in the view represents a withdrawal, so do not
 // fall back to the original calendar copy when it exists.
 const fallback=!row&&editions.get(id);
 const item=fallback?current(fallback,now):null;
 const content=row?row.content:item?.published, date=row?row.released_at:item?.published_at;
 check(content&&date&&Date.parse(date)<=now,'Article not found.',404);
 const article=validate(content);
 return {...card(id,article,date),sections:article.sections,link:article.link};
}
function parseRequest(req){
 check(/^application\/json(?:;|$)/i.test(req.headers?.['content-type']||''),'Send JSON.',415);
 const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);
 check(raw&&Buffer.byteLength(raw)<=120000,'Article too large.',413);
 let body;
 try{body=JSON.parse(raw)}catch{throw new RequestError(400,'Check the article data.')}
 record(body,['action','id','version','draft','scheduledFor']);
 return body;
}
async function update(db,editions,input,now){
 const {id,action,version}=input;
 check(['save','publish','schedule','cancel','unpublish'].includes(action),'Choose a publishing action.');
 check(Number.isSafeInteger(version)&&version>=0,'Reopen the article and try again.');
 const item=id==null?{id:'post-'+randomUUID(),version:0,published:null,published_at:null,scheduled:null,scheduled_for:null}:
  await get(db,editions,id,true,now);
 const conflict='This article has changed. Reopen it to get the latest version.';
 check(version===item.version,conflict,409);
 const changes={version:version+1,updated_at:new Date(now).toISOString()};
 if(action==='cancel'||action==='unpublish'){
  check(item.draft&&(action==='cancel'?item.scheduled:item.published),'The publishing status changed. Refresh and try again.',409);
 }else item.draft=validate(input.draft,action==='save');
 if(action==='publish'){
  item.published=item.draft;
  item.published_at=changes.updated_at;
 }
 if(action==='unpublish'){item.published=null;item.published_at=null}
 if(action==='schedule'){
  const when=input.scheduledFor;
  check(typeof when==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(when)&&Date.parse(when)>now&&new Date(when).toISOString()===when,'Choose a future date and time.');
  item.scheduled=item.draft;item.scheduled_for=when;
 }else if(action!=='save'){
  item.scheduled=null;item.scheduled_for=null;
 }
 for(const k of ['draft','published','published_at','scheduled','scheduled_for'])changes[k]=item[k];
 // Compare-and-swap also protects two simultaneous edits to the same
 // bundled issue. Only the first insert can claim its stable primary key.
 const mutation=version?db.from(TABLE).update(changes).eq('id',item.id).eq('version',version):
  db.from(TABLE).insert({id:item.id,...changes});
 const saved=unwrap(await mutation.select().maybeSingle());
 check(saved,conflict,409);
 return editor(saved);
}
async function handle(req,res,params,deps={}){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Vary','Cookie');
 try{
  const mode=params.get('journal'),manage=mode==='manage';
  check(params.getAll('journal').length===1&&(manage||mode==='feed'),'Unknown Journal request.',404);
  if(req.method!=='GET'&&!(manage&&req.method==='POST')){
   res.setHeader('Allow',manage?'GET, POST':'GET');
   throw new RequestError(405,'Use a supported request method.');
  }
  if(manage){
   const auth=deps.auth||require('./admin-auth');
   let actor;
   try{actor=await auth.assertAdmin(req,deps)}
   catch(err){throw new RequestError([401,403].includes(err.status)?err.status:503,'Sign in to the ADMIN workspace.')}
   check(actor.method==='session'&&actor.role==='ADMIN'&&actor.actor_role==='ADMIN'&&!actor.impersonating&&actor.owner_hash===auth.ownerHash(deps.env||process.env),
    'Only the Studio owner can manage Journal articles.',403);
  }
  const now=(deps.now||Date.now)();
  // Standalone Vercel previews have no inventory database credentials.
  // Render the released calendar only there. Production must always load
  // the current withdrawal state and fails closed on any database error.
  const env=deps.env||process.env;
  const preview=!manage&&env.VERCEL_ENV==='preview'&&(!env.SUPABASE_URL||
   (!env.SUPABASE_SERVICE_ROLE_KEY&&!env.QA_SUPABASE_SERVICE_ROLE_KEY));
  const db=deps.db||(preview?null:require('./inventory-db').inventoryDb());
  const editions=calendar(deps.issues||require('../scripts/collection/issues.json'));
  if(req.method==='POST')return res.status(200).json({post:await update(db,editions,parseRequest(req),now)});
  if(params.has('id')){
   const item=await get(db,editions,params.get('id'),manage,now);
   return res.status(200).json({post:manage?editor(item):item});
  }
  return res.status(200).json({posts:await list(db,editions,manage,now)});
 }catch(error){
  if(error instanceof RequestError)return res.status(error.status).json({error:error.message});
  return res.status(503).json({error:'The Journal is temporarily unavailable.'});
 }
}
module.exports={handle};
