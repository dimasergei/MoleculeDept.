// One visible lighting pass per page. The cover underneath remains an
// ordinary responsive image for reduced motion, saving data or lost WebGL.
(()=>{
 'use strict';
 if(!window.PureReel||!window.IntersectionObserver)return;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const find=s=>document.querySelector(s);
 const gallery=find('#showcase #window'),stage=find('.pj-cover'),dialog=find('.pj-reader');
 const guide=find('.issue-optics');
 if(!gallery&&!stage&&!guide)return;
 const fr=document.documentElement.lang.startsWith('fr');
 let current=null,frame=0,last=0,queued=false;
 const seen=new Set(), tracked=new Set(), pauses=new WeakSet();
 const observed=new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(entry.isIntersecting)seen.add(entry.target);
   else seen.delete(entry.target);
  }
  refresh();
 });
 function release(){
  if(!current)return;
  cancelAnimationFrame(frame);frame=last=0;
  current.renderer?.destroy();
  current.canvas.remove();current.button?.remove();current=null;
 }
 function playback(){
  if(!current)return false;
  const {kind,box}=current;
  if(document.hidden||!seen.has(box)||pauses.has(box))return false;
  if(kind==='home')return gallery.classList.contains('running');
  if(kind==='journal')return stage.matches('.pj-auto:not(.pj-hold)')&&!dialog?.open;
  return true;
 }
 function controls(s){
  const b=s.button;
  if(!b)return;
  const hold=pauses.has(s.box);
  b.setAttribute('aria-label',fr?(hold?'Animer la couverture':'Suspendre l’animation'):(hold?'Play cover animation':'Pause cover animation'));
  b.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+(hold?'M5 2 18 10 5 18Z':'M4 2h4v16H4ZM12 2h4v16h-4Z')+'"/></svg>';
 }
 function mount(box,kind){
  const image=box.querySelector('img');
  if(!image||!image.complete||!image.naturalWidth||box.hasAttribute('data-pr-failed'))return;
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');canvas.className='pr-light';
  box.append(canvas);
  const slug=box.dataset.cover||box.parentElement.dataset.cover;
  const renderer=window.PureReel.mount(canvas,slug,image);
  if(!renderer){box.dataset.prFailed='';canvas.remove();return}
  current={canvas,box,renderer,kind,at:0,period:kind==='journal'?8000:9000};
  if(kind==='reader'||kind==='issue'){
   const b=current.button=document.createElement('button');
   b.type='button';b.className='pr-transport';b.hidden=true;
   b.onclick=()=>{
    if(pauses.has(box))pauses.delete(box);else pauses.add(box);
    controls(current);refresh();
   };
   (kind==='reader'?box:box.parentElement).append(b);
   controls(current);
  }
  canvas.addEventListener('webglcontextlost',()=>{canvas.classList.remove('pr-lit')});
  canvas.addEventListener('webglcontextrestored',refresh);
 }
 function paint(now){
  frame=0;
  const s=current;
  if(!s||document.hidden)return;
  const playing=playback();
  if(playing&&last)s.at=(s.at+Math.max(0,now-last))%s.period;
  last=playing?now:0;
  if(s.renderer.draw(s.at/s.period)){
   if(!s.canvas.classList.contains('pr-lit'))s.canvas.classList.add('pr-lit');
   if(s.button)s.button.hidden=false;
  }else{
   if(s.renderer.failed){s.box.dataset.prFailed='';release()}
   return;
  }
  if(playing)frame=requestAnimationFrame(paint);
 }
 function sync(){
  queued=false;
  if(reduced.matches||navigator.connection?.saveData){release();return}
  const reader=dialog?.open&&dialog.querySelector('.pj-reader-optics');
  const target=reader||guide||gallery?.querySelector('.slide.on .slide-optics')||stage?.querySelector('.pj-feature:not([aria-hidden="true"]) .pj-optics');
  if(target!==current?.box)release();
  if(!target)return;
  if(!seen.has(target)||document.hidden){
   cancelAnimationFrame(frame);frame=last=0;return;
  }
  if(!current)mount(target,reader?'reader':guide?'issue':gallery?'home':'journal');
  if(current&&!frame)frame=requestAnimationFrame(paint);
 }
 function refresh(){if(!queued){queued=true;queueMicrotask(sync)}}
 function scan(){
  for(const el of tracked)if(!el.isConnected){observed.unobserve(el);tracked.delete(el);seen.delete(el)}
  for(const el of document.querySelectorAll('.slide-optics,.pj-optics,.pj-reader-optics,.issue-optics')){
   if(tracked.has(el))continue;
   tracked.add(el);observed.observe(el);
   el.querySelector('img')?.addEventListener('load',refresh);
  }
  refresh();
 }
 for(const list of [gallery,stage])if(list)new MutationObserver(refresh).observe(list,{attributes:true,subtree:true,attributeFilter:['class','aria-hidden']});
 if(dialog)new MutationObserver(scan).observe(dialog,{attributes:true,attributeFilter:['open'],childList:true,subtree:true});
 document.addEventListener('visibilitychange',refresh);
 reduced.addEventListener('change',refresh);
 window.addEventListener('pagehide',release);
 window.addEventListener('pageshow',refresh);
 window.addEventListener('resize',refresh,{passive:true});
 scan();
})();
