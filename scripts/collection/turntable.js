// Standalone on pack pages. React owns the host attributes on the product viewer.
(() => {
 'use strict';
 const fr=document.documentElement.lang.startsWith('fr');
 const t=(en,french)=>fr?french:en;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const clamp=n=>Math.min(1,Math.max(0,n));
 const smooth=t=>t*t*(3-2*t);
 // Integrated ease on the lead-in and landing. Hold a constant angular
 // velocity through the middle so the rear label gets time in focus.
 function arc(p){
  const ramp=.22,u=Math.min(p,1-p),v=u/ramp;
  const s=(u<ramp?ramp*v*v*v*(1-v*.5):u-ramp*.5)/(1-ramp);
  return p<.5?s:1-s;
 }
 const svg=path=>'<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">'+path+'</svg>';
 const icons={
  start:svg('<path d="M6 4.8a1.5 1.5 0 0 1 2.3-1.3l12 7.2a1.5 1.5 0 0 1 0 2.6l-12 7.2A1.5 1.5 0 0 1 6 19.2Z"/>'),
  stop:svg('<rect x="5" y="4" width="5" height="16" rx="1.6"/><rect x="14" y="4" width="5" height="16" rx="1.6"/>'),
  reset:svg('<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 4v6h6M4.5 9a8 8 0 1 1 .5 7"/>'),
  down:svg('<path d="m5 9 7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>')
 };
 function create(host){
  const viewer=host.closest('.pure-viewer'), scroll=viewer||window;
  const nav=viewer?.querySelector('nav[aria-label="Product navigation"]')||document.querySelector('.pd-local');
  const controller=new AbortController();
  const listen=(el,key,handler)=>el?.addEventListener(key,handler,{passive:true,signal:controller.signal});
  const screen=document.createElement('div');
  screen.className='pt-screen';
  screen.innerHTML='<div class="pt-light"></div><div class="pt-product"><h2></h2><p></p></div>'+
   '<button type="button" class="pt-next" aria-label="'+t('Next section','Section suivante')+'">'+icons.down+'</button>'+
   '<div class="pt-lens"><canvas aria-hidden="true"></canvas><div class="pt-still" aria-hidden="true"></div></div>'+
   '<div class="pt-control"><div class="pt-bar"><button type="button" class="pt-play"></button><input type="range" min="0" max="360" step="1" value="0" aria-label="'+t('Rotate product','Faire tourner le produit')+'"><span aria-hidden="true"></span>'+
   '<button type="button" class="pt-zero" aria-label="'+t('Reset view','Réinitialiser la vue')+'">'+icons.reset+'</button></div><p></p></div>';
  host.replaceChildren(screen);
  const get=s=>screen.querySelector(s), canvas=get('canvas'), range=get('input'), play=get('.pt-play'), zero=get('.pt-zero');
  const still=get('.pt-still'), hint=get('.pt-control p'), bar=get('.pt-bar');
  let renderer, attempted=false, visible=false, manual=false, pointer=null, frame=0, playing=false, angle=0, tilt=5, zoom=1, side=1;
  let run=null,lastTick=null,lastDegree=-1;
  const meter=get('.pt-bar span');
  function showImage(){
   let image;
   if(host.dataset.image){
    image=new Image();image.alt='';image.src=host.dataset.image;
   }else image=(viewer?.querySelector('[data-product-gallery] .pure-catalog-photo')||document.querySelector('.pd-gallery .pd-media'))?.cloneNode(true);
   if(image){
    for(const node of [image,...image.querySelectorAll('*')])node.removeAttribute('id');
    image.style.transform='none';
    still.replaceChildren(image);
   }
  }
  function display(model){
   screen.dataset.view=model?'model':'image';
   bar.hidden=!model;
   if(!model){pause();showImage()}
   else still.replaceChildren();
   hint.textContent=model?t('Illustrative 3D model · Drag to rotate','Modèle 3D illustratif · Faites glisser pour tourner'):t('Product image · 3D unavailable','Image du produit · 3D indisponible');
  }
  function details(){
   const {id,name,size,code}=host.dataset;
   return {id,name,size:size||'',code,angle,tilt,zoom,onError:()=>display(false),onRestore:()=>display(true)};
  }
  function change(){
   const {id,name,size}=details();
   const key=[...id].reduce((v,c)=>(v*31+c.charCodeAt(0))%65521,0);
   side=key%2?-1:1;
   const hue=/ghk-cu|glow|klow/.test(id)?207:/capsules|pen$/.test(id)?31:/mist|nasal/.test(id)?192:/bpc-|tb-500/.test(id)?12:/glutide|tirzepatide|retatrutide/.test(id)?244:198+key%45;
   screen.style.setProperty('--pt-tint',String(hue));
   get('h2').textContent=name;
   if(name.length>31)screen.classList.add('pt-long');else screen.classList.remove('pt-long');
   get('.pt-product p').textContent=size.replace(/(\d)\s*(mg|ml|iu|mcg)\b/gi,
    (_,n,unit)=>n+' '+({ml:'mL',iu:'IU'}[unit.toLowerCase()]||unit.toLowerCase()));
   if(renderer)renderer.update(details());
   if(screen.dataset.view==='image')showImage();
   schedule();
  }
  function pose(a=angle,t=tilt,z=zoom){
   angle=a;tilt=t;zoom=z;
   const n=Math.round(a>0&&a%360===0?360:(a%360+360)%360);
   if(n!==lastDegree){
    lastDegree=n;
    const degrees=n+'°';
    meter.textContent=degrees;
    range.value=String(n);
    range.setAttribute('aria-valuetext',degrees);
    range.style.setProperty('--at',n/3.6+'%');
   }
   const light=22*Math.sin(a*Math.PI/180);
   screen.style.setProperty('--pt-beam',light.toFixed(2)+'%');
   renderer?.setPose({angle,tilt,zoom});
  }
  function pause(hold=false){
   playing=false;lastTick=null;
   if(!hold)run=null;
   play.innerHTML=icons.start;
   play.setAttribute('aria-label',run?t('Resume rotation','Reprendre la rotation'):t('Play one rotation','Faire un tour'));
  }
  function render(time){
   frame=0;
   if(!visible)return;
   if(!attempted){
    attempted=true;
    renderer=window.PureOrbit?.mount(canvas,details());
    display(!!renderer);
   }
   if(!renderer||bar.hidden||document.hidden)return;
   if(playing){
    if(lastTick!==null)run.elapsed+=Math.max(0,Math.min(90,time-lastTick));
    lastTick=time;
    const p=run.elapsed>6399.99?1:run.elapsed/6400;
    const sweep=arc(p),lift=Math.sin(Math.PI*sweep)**2;
    const join=1-smooth(clamp(p/.28));
    pose(run.from+360*sweep,5+join*(run.tilt-5)+7*lift,1+join*(run.zoom-1)+.065*lift);
    if(p<1)schedule();else pause();
   }else if(!manual){
    if(motion.matches||!screen.offsetHeight){pose(0,5,1);return}
    // Arrive from a detail shot, settle on the front label, then complete
    // a turn as the page advances. A drag always takes over from the camera.
    const {top,height}=host.getBoundingClientRect(), h=screen.offsetHeight;
    const edge=parseFloat(getComputedStyle(screen).top)||0;
    const entry=smooth(clamp((top-edge)/Math.max(1,h*.88)));
    const pass=height<=h?0:arc(clamp((edge-top)/(height-h)));
    const lift=Math.sin(Math.PI*pass)**2;
    pose(360*pass-side*entry*106,5+16*entry+7*lift,1+.075*entry+.065*lift);
   }
  }
  function schedule(){if(visible&&!frame)frame=requestAnimationFrame(render)}
  function resize(){
   if(nav){
    const offset=Math.ceil((parseFloat(getComputedStyle(nav).top)||0)+nav.offsetHeight);
    if(offset>30)host.style.setProperty('--pt-top',offset+'px');
   }
   schedule();
  }
  function take(){manual=true;if(playing||run)pause()}
  listen(get('.pt-next'),'click',()=>{
   const next=host.nextElementSibling;
   if(!next)return;
   if(!next.hasAttribute('tabindex'))next.tabIndex=-1;
   next.focus({preventScroll:true});next.scrollIntoView({block:'start',behavior:motion.matches?'instant':'smooth'});
  });
  listen(play,'click',()=>{
   if(playing){pause(true);return}
   manual=playing=true;pointer=null;
   if(!run)run={from:(angle%360+360)%360,tilt,zoom,elapsed:0};
   lastTick=null;
   play.innerHTML=icons.stop;play.setAttribute('aria-label',t('Pause rotation','Suspendre la rotation'));schedule();
  });
  listen(zero,'click',()=>{take();pose(0,5,1)});
  listen(range,'input',()=>{take();pose(Number(range.value))});
  listen(canvas,'pointerdown',e=>{
   if(e.button!==0||!e.isPrimary||!renderer)return;
   take();pointer={x:e.clientX,angle,id:e.pointerId};
   canvas.setPointerCapture(e.pointerId);
  });
  listen(canvas,'pointermove',e=>{
   if(e.pointerId!==pointer?.id)return;
   pose(pointer.angle+(e.clientX-pointer.x)*360/Math.max(1,Math.min(620,canvas.clientWidth*.9)));
  });
  listen(canvas,'lostpointercapture',()=>{pointer=null});
  function sync(){
   // A hash jump may cross the observer's entire margin before the first
   // callback. Use the current bounds, never a stale queued entry.
   const bounds=host.getBoundingClientRect();
   const near=bounds.bottom>-100&&bounds.top<(viewer?.clientHeight||window.innerHeight)+100;
   if(near){
    if(!visible){visible=true;resize()}
    if(!manual||!attempted)schedule();
   }else if(visible){
    visible=false;pause();pointer=null;manual=false;
   }
  }
  listen(scroll,'scroll',sync);
  listen(window,'pageshow',sync);
  listen(window,'resize',()=>{resize();sync()});
  listen(document,'visibilitychange',()=>{if(document.hidden)pause(true);else{sync();schedule()}});
  listen(motion,'change',()=>{pause();manual=false;resize()});
  const updates=new MutationObserver(change);
  updates.observe(host,{attributes:true,attributeFilter:['data-size','data-id','data-name','data-image','data-code']});
  pause();change();resize();
  let watch;
  if(window.IntersectionObserver){
   watch=new IntersectionObserver(sync,{root:viewer,rootMargin:'100px 0px'});
   watch.observe(host);
  }
  sync();
  // The static pack template creates the anchor after HTML parsing. Align
  // incoming links once, without overriding restored history positions.
  if(location.hash==='#view-360'&&performance.getEntriesByType?.('navigation')[0]?.type!=='back_forward'){
   requestAnimationFrame(()=>{
    if(host.isConnected&&location.hash==='#view-360'){host.scrollIntoView({block:'start',behavior:'instant'});sync()}
   });
  }
  return ()=>{controller.abort();updates.disconnect();watch?.disconnect();cancelAnimationFrame(frame);renderer?.destroy()};
 }
 let active,dispose;
 function scan(){
  const slot=document.querySelector('[data-pure-turntable]');
  if(slot===active)return;
  dispose?.();active=slot;dispose=slot&&create(slot);
 }
 // The viewer sends a ready event after hydration. Static pack pages can mount immediately.
 document.addEventListener('pure:turntable',scan);
 if(document.querySelector('.pd-detail [data-pure-turntable], [data-pt-ready]'))scan();
})();
