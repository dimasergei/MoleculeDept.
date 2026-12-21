(() => {
 'use strict';
 const root=document.querySelector('.journal-page');
 if(!root)return;
 const $=s=>root.querySelector(s), all=s=>Array.from(root.querySelectorAll(s));
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
 const local=$('.pj-local'), menu=$('.pj-local button'), nav=$('#pj-nav');
 menu.hidden=false;
 const closeMenu=()=>menu.setAttribute('aria-expanded','false');
 menu.addEventListener('click',()=>menu.setAttribute('aria-expanded',String(menu.getAttribute('aria-expanded')!=='true')));
 local.addEventListener('click',e=>{if(e.target.closest('a'))closeMenu()});
 document.addEventListener('click',e=>{if(!local.contains(e.target))closeMenu()});
 document.addEventListener('focusin',e=>{if(!local.contains(e.target))closeMenu()});
 local.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&menu.getAttribute('aria-expanded')==='true'){closeMenu();menu.focus()}
 });
 const mobile=window.matchMedia('(max-width:767px)');
 mobile.addEventListener('change',closeMenu);
 function followHash(){
  const link=Array.from(nav.querySelectorAll('a')).find(a=>a.hash===location.hash);
  for(const a of nav.querySelectorAll('a')){
   if(a===link)a.setAttribute('aria-current','location');
   else a.removeAttribute('aria-current');
  }
  const post=all('#news details').find(el=>'#'+el.id===location.hash);
  if(post)post.open=true;
 }
 followHash();
 window.addEventListener('hashchange',followHash);

 const cover=$('.pj-cover'), play=$('.pj-play'), stage=$('.pj-stage');
 const stories=all('.pj-feature'),dots=all('.pj-dots button');
 const period=8000;
 cover.style.setProperty('--pj-duration',period+'ms');
 let index=0, auto=!reduced.matches, visible=true, hover=false;
 let started=0,timer,remaining=period;
 function sync(){
  if(timer!==undefined){
   window.clearTimeout(timer);
   timer=undefined;
   remaining=Math.max(0,remaining-(performance.now()-started));
  }
  const hold=document.hidden||!visible||hover;
  cover.classList.toggle('pj-auto',auto);
  cover.classList.toggle('pj-hold',hold);
  play.classList.toggle('pj-running',auto);
  play.setAttribute('aria-label',auto?'Pause featured stories':'Play featured stories');
  if(auto&&!hold){
   started=performance.now();
   timer=window.setTimeout(()=>{timer=undefined;show(index+1,false)},remaining);
  }
 }
 function setPlay(value){
  if(value===auto)return;
  auto=value;
  if(timer!==undefined){clearTimeout(timer);timer=undefined}
  remaining=period;
  sync();
 }
 function show(next,manual=true){
  if(manual)setPlay(false);
  index=(next+stories.length)%stories.length;
  stories.forEach((story,i)=>{
   if(i===index)story.removeAttribute('aria-hidden');
   else story.setAttribute('aria-hidden','true');
   story.toggleAttribute('inert',i!==index);
   dots[i].setAttribute('aria-current',String(i===index));
  });
  if(manual)cover.querySelector('[role="status"]').textContent=stories[index].querySelector('h2').textContent;
  remaining=period;
  sync();
 }
 dots.forEach((dot,i)=>dot.addEventListener('click',()=>show(i)));
 play.addEventListener('click',()=>setPlay(!auto));
 cover.addEventListener('keydown',e=>{
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
  e.preventDefault();
  show(index+(e.key==='ArrowLeft'?-1:1));
  dots[index].focus({preventScroll:true});
 });
 cover.addEventListener('focusin',e=>{if(e.target!==play)setPlay(false)});
 stage.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hover=true;sync()}});
 stage.addEventListener('pointerleave',()=>{hover=false;sync()});
 reduced.addEventListener('change',()=>setPlay(false));
 document.addEventListener('visibilitychange',sync);
 if('IntersectionObserver' in window){
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(cover);
 }
 let touch;
 stage.addEventListener('touchstart',event=>{touch=event.touches.length===1?event.touches[0]:null},{passive:true});
 stage.addEventListener('touchcancel',()=>{touch=null});
 stage.addEventListener('touchend',event=>{
  if(!touch)return;
  const end=event.changedTouches[0];
  const dx=end.clientX-touch.clientX,dy=end.clientY-touch.clientY;
  touch=null;
  if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.45)show(index+(dx<0?1:-1));
 },{passive:true});
 $('.pj-transport').hidden=false;
 sync();

 const railSizes=new Map();
 for(const rail of all('.pj-rail')){
  const arrows=rail.parentElement.querySelector('.pj-arrows');
  const [prev,next]=arrows.querySelectorAll('button');
  const refresh=()=>{
   const max=rail.scrollWidth-rail.clientWidth;
   arrows.hidden=max<=2;
   prev.disabled=rail.scrollLeft<=2;
   next.disabled=rail.scrollLeft>=max-2;
  };
  railSizes.set(rail,refresh);
  const scroll=step=>rail.scrollBy({left:step*(rail.children[1].offsetLeft-rail.children[0].offsetLeft),behavior:reduced.matches?'instant':'smooth'});
  prev.addEventListener('click',()=>scroll(-1));
  next.addEventListener('click',()=>scroll(1));
  rail.addEventListener('scroll',refresh,{passive:true});
  if('ResizeObserver' in window)new ResizeObserver(refresh).observe(rail);
  else window.addEventListener('resize',refresh);
  refresh();
 }
 const input=$('.pj-filters input'), buttons=all('.pj-filters button');
 const reset=$('.pj-reset'), count=$('.pj-count');
 const normalize=text=>text.toLowerCase().replace(/[^a-z0-9]/g,'');
 const staticRows=all('#archive li').map(el=>({el,terms:normalize(el.dataset.terms+' '+el.textContent)}));
 let rows=staticRows;
 let group='0';
 function filter(){
  const term=normalize(input.value);
  let total=0;
  for(const {el,terms} of rows){
   el.hidden=(group!=='0'&&el.dataset.kind!==group)||!terms.includes(term);
   if(!el.hidden)total++;
  }
  for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.section===group));
  count.classList.toggle('pj-empty',!total);
  count.textContent=total?total+(total===1?' article':' articles'):'No articles match your search.';
  reset.hidden=total>0;
 }
 buttons.forEach(b=>b.addEventListener('click',()=>{group=b.dataset.section;filter()}));
 input.addEventListener('input',filter);
 reset.addEventListener('click',()=>{group='0';input.value='';filter();input.focus()});
 $('.pj-filters').hidden=false;
 filter();
 window.addEventListener('pageshow',filter);
 // Static stories and their filters stay usable even when Studio is offline.
 if(typeof window.fetch!=='function')return;
 const latest=$('#latest'), rail=latest.querySelector('.pj-rail'), dialog=$('.pj-reader');
 const article=dialog.querySelector('article'), archive=$('#archive ul'), headline=document.title;
 const api='/api/customer-config?journal=feed';
 const idPattern=/^(issue|post)-[a-z0-9][a-z0-9-]{0,95}$/;
 const artNames=['silver','barcode','transit','serial','blue','cells','parcel','chart','vials','layers','prism','amber'];
 const dates=new Intl.DateTimeFormat('en-CA',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Toronto'});
 function el(tag,cls,copy){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(copy)node.textContent=copy;
  return node;
 }
 function artwork(post){
  const img=el('img');
  img.alt='';img.width=1600;img.height=1200;img.loading='lazy';
  img.src='/images/journal/'+(artNames.includes(post.art)?post.art:'prism')+'.svg';
  return img;
 }
 function postCard(post,compact){
  const link=el('a',compact?'':'pj-card'),copy=el('div');
  link.href='#'+post.id;
  const info=el('p','pj-eyebrow',post.topic+' · '+dates.format(new Date(post.publishedAt)));
  const title=el('h3','',post.title);
  if(!compact){
   copy.append(artwork(post));link.append(copy,info,title,el('p','pj-dek',post.dek));
   return link;
  }
  const item=el('li');
  item.dataset.kind='3';
  copy.append(info,title);
  link.append(artwork(post),copy,$('#archive li a svg').cloneNode(true));
  item.append(link);
  return item;
 }
 function populate(posts){
  const entries=posts.filter(p=>idPattern.test(p.id));
  latest.hidden=$('#pj-nav a[href="#latest"]').hidden=buttons[3].hidden=!entries.length;
  rail.replaceChildren(...entries.slice(0,8).map(p=>postCard(p,false)));
  railSizes.get(rail)();
  const fresh=entries.map(p=>({el:postCard(p,true),terms:normalize(p.title+' '+p.topic+' '+p.dek)}));
  for(const row of rows)if(row.el.dataset.kind==='3')row.el.remove();
  archive.prepend(...fresh.map(row=>row.el));
  rows=fresh.concat(staticRows);
  if(group==='3'&&!fresh.length)group='0';
  filter();
 }
 let lastLoad=0,loading=false;
 async function loadFeed(){
  if(loading||document.hidden||Date.now()-lastLoad<60000)return;
  loading=true;
  try{
   const res=await fetch(api,{credentials:'same-origin',cache:'no-store'});
   if(!res.ok)return;
   const payload=await res.json();
   if(!Array.isArray(payload.posts))return;
   const first=!lastLoad;
   populate(payload.posts);
   lastLoad=Date.now();
   if(first&&location.hash==='#latest'&&!latest.hidden)latest.scrollIntoView();
  }catch{/* Leave the static edition in place. */}
  finally{loading=false}
 }
 function renderArticle(post){
  const title=el('h2','',post.title);title.id='pj-reader-title';
  const image=artwork(post);image.loading='eager';
  const content=el('div','pj-read-body');
  content.append(el('p','pj-eyebrow',post.topic+' · '+dates.format(new Date(post.publishedAt))),title,el('p','pj-intro',post.dek));
  for(const s of post.sections){
   if(s.heading)content.append(el('h3','',s.heading));
   for(const paragraph of s.body.split(/\n\s*\n/))content.append(el('p','',paragraph));
  }
  if(post.link&&/^\/[a-z0-9-]+(?:[/?#][a-z0-9/?#&=,_-]*)?$/.test(post.link.href)){
   const link=el('a','pj-link',post.link.label);link.href=post.link.href;
   content.append(link);
  }
  const copy=el('button','pj-share','Copy article link');
  copy.type='button';
  copy.addEventListener('click',async()=>{
   try{
    await navigator.clipboard.writeText(location.origin+'/journal#'+post.id);
    copy.textContent='Link copied';
   }catch{
    const field=el('input','pj-share-url');field.readOnly=true;
    field.setAttribute('aria-label','Article link');field.value=location.origin+'/journal#'+post.id;
    copy.replaceWith(field);field.select();
   }
  });
  content.append(copy);
  article.replaceChildren(image,content);
  document.title=post.title+' | Pure Journal';
 }
 let request;
 async function openStory(){
  const id=location.hash.slice(1);
  request?.abort();
  if(!idPattern.test(id)){
   if(dialog.open)dialog.close();
   document.title=headline;
   return;
  }
  const controller=request=new AbortController();
  const status=el('h2','pj-loading','Loading article…');status.id='pj-reader-title';
  article.replaceChildren(status);
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  try{
   const response=await fetch(api+'&id='+encodeURIComponent(id),{signal:controller.signal,credentials:'same-origin',cache:'no-store'});
   if(!response.ok)throw Error();
   const {post}=await response.json();
   if(!controller.signal.aborted&&post.id===id)renderArticle(post);
  }catch{
   if(controller.signal.aborted)return;
   status.textContent='This article is unavailable.';
   const a=el('a','pj-share','Browse all articles');a.href='#archive';
   article.append(a);
  }
 }
 dialog.querySelector('button').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{
  request?.abort();
  if(idPattern.test(location.hash.slice(1)))history.replaceState(history.state,'',location.pathname+location.search);
  article.replaceChildren();document.title=headline;
 });
 window.addEventListener('hashchange',openStory);
 document.addEventListener('visibilitychange',loadFeed);
 window.addEventListener('pageshow',loadFeed);
 openStory();loadFeed();

})();
