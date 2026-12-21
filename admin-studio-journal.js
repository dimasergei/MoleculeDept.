(() => {
 'use strict';
 const endpoint='/api/customer-config?journal=manage';
 const artwork=['silver','barcode','transit','serial','blue','cells','parcel','chart','vials','layers','prism','amber'];
 const auth=()=>window.PureAdminAuth;
 const permitted=()=>auth()?.authenticated&&auth().role==='ADMIN'&&!auth().impersonating&&auth().canAccess('studio');
 const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const format=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
 const when=iso=>format.format(new Date(iso));
 const image=art=>'/images/journal/'+(artwork.includes(art)?art:'prism')+'.svg';
 const localTime=iso=>{
  const date=new Date(iso);
  date.setMinutes(date.getMinutes()-date.getTimezoneOffset());
  return date.toISOString().slice(0,16);
 };
 function node(tag,cls,copy){
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(copy)e.textContent=copy;
  return e;
 }
 function button(text,click,cls=''){
  const b=node('button',cls,text);b.type='button';b.addEventListener('click',click);return b;
 }
 function field(host,label,el){
  const box=node('label','sj-field');box.append(node('span','',label),el);host.append(box);return el;
 }
 function input(host,label,value,max,rows=0){
  const e=node(rows?'textarea':'input');
  if(rows)e.rows=rows;
  e.maxLength=max;e.value=value||'';
  return field(host,label,e);
 }
 function publicLink(id){
  const link=node('a','','View live article');
  link.href='/journal#'+id;link.target='_blank';link.rel='noopener noreferrer';return link;
 }
 function statusOf(post){
  if(post.scheduledFor)return (post.publishedAt?'Live · Update scheduled ':'Scheduled ')+when(post.scheduledFor);
  if(post.publishedAt)return 'Published '+when(post.publishedAt);
  return post.updatedAt?'Draft · Saved '+when(post.updatedAt):'New draft';
 }
 const dialog=node('dialog');dialog.id='st-journal-editor';dialog.setAttribute('aria-labelledby','sj-heading');
 const header=node('header'),heading=node('h2','','Pure Journal'),body=node('div','sj-body'),bar=node('footer');
 heading.id='sj-heading';
 const note=node('div','sj-message');note.setAttribute('role','status');note.setAttribute('aria-live','polite');
 const close=button('×',()=>dismiss(),'sj-close');
 close.setAttribute('aria-label','Close Journal');
 const back=button('‹ Articles',()=>{if(canLeave())loadList()});
 header.append(back,heading,close);dialog.append(header,note,body,bar);
 let busy=false,dirty=false,owner='',controller,posts=[],filter='all',search='',current=null;
 function message(text='',bad=false){
  note.textContent=text;note.hidden=!text;note.classList.toggle('sj-error',bad);
 }
 function canLeave(){return !busy&&(!dirty||window.confirm('Discard your unsaved changes?'))}
 function dismiss(force=false){
  if(!force&&!canLeave())return;
  controller?.abort();controller=null;
  busy=false;dirty=false;owner='';posts=[];current=null;search='';filter='all';
  if(dialog.open)dialog.close();
  body.replaceChildren();bar.replaceChildren();message();
  if(location.hash==='#journal')history.replaceState(history.state,'',location.pathname+location.search);
 }
 function view(title,editor=false){
  back.hidden=!editor;heading.textContent=title;
  bar.replaceChildren();body.replaceChildren();body.scrollTop=0;
  dirty=false;message();
 }
 async function request(suffix,mutation,accept){
  if(busy||!permitted()||owner!==auth().username)return;
  const task=controller=new AbortController();
  const timeout=setTimeout(()=>task.abort(),25000);
  busy=true;dialog.setAttribute('aria-busy','true');
  body.inert=true;bar.inert=true;message(mutation?'Saving…':'Loading…');
  try{
   const result=await auth().fetch(endpoint+suffix,{
    method:mutation?'POST':'GET',signal:task.signal,cache:'no-store',
    ...(mutation?{headers:{'Content-Type':'application/json'},body:JSON.stringify(mutation)}:{})
   });
   const data=await result.json();
   if(controller!==task||!permitted()||owner!==auth().username)return;
   if(!result.ok){message(data.error||'Unable to open the Journal. Try again.',true);return}
   message();accept(data);
  }catch{
   if(controller===task)message(mutation?'Could not confirm the save. Reopen the article before retrying.':'Could not load the Journal. Please retry.',true);
  }finally{
   clearTimeout(timeout);
   if(controller===task){
    busy=false;body.inert=false;bar.inert=false;dialog.removeAttribute('aria-busy');
   }
  }
 }
 function loadList(){
  current=null;view('Pure Journal');
  const filters=node('div','sj-filters');
  const find=node('input');find.type='search';find.placeholder='Search articles';find.value=search;find.setAttribute('aria-label','Search articles');
  const picker=node('select');picker.setAttribute('aria-label','Publication status');
  for(const [value,name] of [['all','All articles'],['draft','Drafts'],['scheduled','Scheduled'],['published','Published']]){
   const opt=node('option','',name);opt.value=value;picker.append(opt);
  }
  picker.value=filter;filters.append(find,picker,button('New article',()=>edit(),'sj-primary'));
  const list=node('div','sj-list');body.append(filters,list);
  const count=node('span','sj-caption');bar.append(count,button('Refresh',loadList));
  function refresh(){
   list.replaceChildren();
   const result=posts.filter(p=>{
    const match=(p.title+' '+p.topic).toLowerCase().includes(search.toLowerCase().trim());
    return match&&(filter==='all'||(filter==='draft'&&!p.publishedAt&&!p.scheduledFor)||(filter==='scheduled'&&p.scheduledFor)||(filter==='published'&&p.publishedAt));
   });
   result.sort((a,b)=>{
    if(!a.scheduledFor!==!b.scheduledFor)return a.scheduledFor?-1:1;
    if(a.scheduledFor)return Date.parse(a.scheduledFor)-Date.parse(b.scheduledFor);
    return Date.parse(b.updatedAt||b.publishedAt)-Date.parse(a.updatedAt||a.publishedAt);
   });
   count.textContent=result.length+(result.length===1?' article':' articles');
   if(!result.length)list.append(node('p','sj-muted',posts.length?'No matching articles.':'Create an article to start your Journal.'));
   for(const post of result){
    const row=button('',()=>request('&id='+encodeURIComponent(post.id),null,({post})=>edit(post)),'sj-post');
    const title=node('span');title.append(node('small','',post.topic||'Draft'),node('strong','',post.title));
    const state=node('span','sj-state',statusOf(post));
    state.dataset.state=post.scheduledFor?'scheduled':post.publishedAt?'published':'draft';
    row.append(title,state,node('span','sj-chev','›'));list.append(row);
   }
  }
  find.oninput=()=>{search=find.value;refresh()};
  picker.onchange=()=>{filter=picker.value;refresh()};
  request('',null,data=>{posts=data.posts;refresh()});
 }
 function edit(post={version:0,draft:{title:'',topic:'',dek:'',art:'prism',sections:[{heading:'',body:''}]}}){
  current=post;
  view(post.id?'Edit article':'New article',true);
  const draft=post.draft, editor=node('div','sj-editor'), preview=node('article','sj-preview');
  preview.hidden=true;
  const state=node('div','sj-status');state.append(node('span','sj-caption',statusOf(post)));
  if(post.publishedAt)state.append(publicLink(post.id));
  editor.append(state);
  const title=input(editor,'Title',draft.title,150);
  const topic=input(editor,'Topic',draft.topic,54);topic.placeholder='Field notes';
  const dek=input(editor,'Introduction',draft.dek,500,3);
  const covers=node('fieldset','sj-covers');covers.append(node('legend','','Cover'));
  for(const art of artwork){
   const pick=node('input');pick.type='radio';pick.name='sj-art';pick.value=art;pick.checked=art===draft.art;
   const img=node('img');img.width=1600;img.height=1200;img.src=image(art);img.alt='';
   const label=node('label');label.append(pick,img,node('span','',art[0].toUpperCase()+art.slice(1)));covers.append(label);
  }
  editor.append(covers);
  const sections=node('div','sj-sections');
  const add=button('+ Add section',()=>{addSection({}).focus();changed()});
  function addSection(section){
   const group=node('fieldset','sj-section');
   const heading=input(group,'Section heading (optional)',section.heading,150);
   input(group,'Body',section.body,8000,6);
   const remove=button('Remove section',()=>{
    if(sections.childElementCount===1)return;
    if(group.querySelector('textarea').value&&!window.confirm('Remove this section?'))return;
    group.remove();setSections();changed();
   },'sj-link');
   group.append(remove);sections.append(group);setSections();
   return heading;
  }
  function setSections(){
   add.disabled=sections.childElementCount>=12;
   sections.querySelectorAll('button').forEach(b=>{b.hidden=sections.childElementCount===1});
  }
  for(const section of draft.sections)addSection(section);
  editor.append(sections,add);
  const links=node('div','sj-links');editor.append(links);
  const label=input(links,'Link label (optional)',draft.link?.label,72);
  const href=input(links,'Pure page path',draft.link?.href,400);href.placeholder='/coas';
  const release=node('div','sj-release');editor.append(release);
  const date=node('input');date.type='datetime-local';date.min=localTime(Date.now());
  if(post.scheduledFor)date.value=localTime(post.scheduledFor);
  field(release,'Schedule in '+timeZone,date);
  release.append(button(post.scheduledFor?'Replace schedule':'Schedule',()=>save('schedule')));
  editor.append(node('p','sj-muted','Saving a draft leaves the live and scheduled copies unchanged. Publishing now replaces both.'));
  const controls=node('div','sj-actions');editor.append(controls);
  if(post.scheduledFor)controls.append(button('Cancel schedule',()=>save('cancel')));
  if(post.publishedAt)controls.append(button('Unpublish',()=>save('unpublish'),'sj-danger'));
  function changed(){dirty=true;message('Unsaved changes')}
  editor.addEventListener('input',changed);
  body.append(editor,preview);
  function read(){
   const link=label.value||href.value?{label:label.value,href:href.value}:null;
   return {title:title.value,topic:topic.value,dek:dek.value,art:covers.querySelector(':checked').value,
    sections:[...sections.children].map(el=>({heading:el.querySelector('input').value,body:el.querySelector('textarea').value})),link};
  }
  const toggle=button('Preview',()=>{
   const show=preview.hidden;
   editor.hidden=show;preview.hidden=!show;
   toggle.textContent=show?'Edit':'Preview';
   body.scrollTop=0;
   if(!show)return;
   const doc=read();const cover=node('img');cover.width=1600;cover.height=1200;cover.src=image(doc.art);cover.alt='';
   preview.replaceChildren(cover,node('small','',doc.topic),node('h3','',doc.title||'Untitled article'),node('p','sj-dek',doc.dek));
   for(const item of doc.sections){
    if(item.heading)preview.append(node('h4','',item.heading));
    preview.append(node('p','',item.body));
   }
   if(doc.link)preview.append(node('span','sj-preview-link',doc.link.label));
  });
  bar.append(toggle,button('Save draft',()=>save('save')),button('Publish now',()=>save('publish'),'sj-primary'));
  function save(action){
   const doc=read(), writing=['save','publish','schedule'].includes(action);
   if(writing&&!doc.title.trim()){message('Enter a title before saving.',true);return}
   const payload={action,id:post.id,version:post.version};
   if(writing)payload.draft=doc;
   const prompts={publish:'Publish this article now? This replaces any scheduled copy.',cancel:'Cancel this scheduled release?',unpublish:'Remove the article from the public Journal and cancel any scheduled version?'};
   if(action==='schedule'){
    const instant=new Date(date.value);
    if(!date.value||!Number.isFinite(+instant)||+instant<=Date.now()){message('Choose a future date and time.',true);return}
    payload.scheduledFor=instant.toISOString();
    prompts.schedule='Schedule this version for '+when(instant)+' ('+timeZone+')?';
   }
   if(!writing&&dirty)prompts[action]+=' Unsaved edits will be discarded.';
   if(prompts[action]&&!window.confirm(prompts[action]))return;
   request('',payload,({post})=>{
    edit(post);
    message(({save:'Draft saved.',publish:'Published.',schedule:'Release scheduled.',cancel:'Schedule cancelled.',unpublish:'Unpublished. Your draft is still available.'})[action]);
   });
  }
 }
 function open(){
  if(dialog.open||!permitted())return;
  owner=auth().username;
  if(!dialog.isConnected)document.body.append(dialog);
  dialog.showModal();loadList();
 }
 function maybeOpen(){
  if(dialog.open&&(!permitted()||auth().username!==owner)){dismiss(true);return}
  if(location.hash==='#journal'&&permitted())open();
 }
 dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss()});
 dialog.addEventListener('keydown',e=>{
  e.stopPropagation();
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&current){e.preventDefault();bar.children[1]?.click()}
 });
 document.addEventListener('click',event=>{
  if(event.target.closest('[data-studio-journal]')){event.preventDefault();open()}
 });
 window.addEventListener('pure-admin-auth-change',maybeOpen);
 window.addEventListener('hashchange',maybeOpen);
 window.addEventListener('pagehide',()=>dismiss(true));
 window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=''}});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',maybeOpen,{once:true});
 else maybeOpen();
})();
