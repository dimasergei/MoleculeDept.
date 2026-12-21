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
  const link=Array.from(nav.links||nav.querySelectorAll('a')).find(a=>a.hash===location.hash);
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

 for(const rail of all('.pj-rail')){
  const arrows=rail.parentElement.querySelector('.pj-arrows');
  const [prev,next]=arrows.querySelectorAll('button');
  const refresh=()=>{
   const max=rail.scrollWidth-rail.clientWidth;
   arrows.hidden=max<=2;
   prev.disabled=rail.scrollLeft<=2;
   next.disabled=rail.scrollLeft>=max-2;
  };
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
 const rows=all('#archive li').map(el=>({el,terms:normalize(el.dataset.terms+' '+el.textContent)}));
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
})();
