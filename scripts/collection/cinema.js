// Pure family films. One normalized timeline drives the virtual camera,
// product turntable, light, atmosphere, captions and native seek control.
(() => {
 'use strict';
 const main=document.querySelector('#series main.family-main');
 if(!main||main.querySelector('.family-cinema'))return;
 const family=main.dataset.family;
 // The first item is the featured object. Other items use the same package
 // photography, label outlines and source files as their corresponding cards.
 const films={
  Shop:{set:'silk',palette:['#fbf7f7','#ffe2d8','#ef765d','#874ab9'],items:['ghk-cu','semax-nasal-spray','bpc-157-capsules'],kind:'vial',angle:-18,
   shots:[['Pure.','One collection, three formats.'],['GHK-Cu.','Copper blue, seen through glass.'],['Three formats.','NeuroMist, GHK-Cu and BioCaps.']]},
  Peptides:{set:'refraction',palette:['#f9fafb','#d6e5f0','#637e99','#3a4b60'],items:['mots-c','ghk-cu','bpc-157'],kind:'vial',angle:0,
   shots:[['Peptides.','Individual compounds and blends.'],['MOTS-c.','Three vial sizes. One compound.'],['In glass.','GHK-Cu, MOTS-c and BPC-157.']]},
  'GLP-1':{set:'lens',palette:['#f6f5fe','#e4ddff','#8f80ef','#658ed8'],items:['semaglutide','retatrutide','tirzepatide'],kind:'vial',angle:-12,
   shots:[['GLP-1.','Three compounds in individual vials.'],['Semaglutide.','Vials of 10, 20 and 30 mg.'],['Side by side.','Retatrutide, Semaglutide and Tirzepatide.']]},
  BluCu:{set:'crystal',palette:['#f2fbff','#c0e4ff','#239cff','#00559a'],items:['ghk-cu','glow','klow'],kind:'vial',angle:19,
   shots:[['BluCu.','The copper collection.'],['GHK-Cu.','A single compound in 50 and 100 mg vials.'],['In the blend.','Glow has three components. KLOW adds a fourth.']]},
  CoreStack:{set:'eclipse',palette:['#100e12','#35202b','#f0814d','#a85583'],items:['bpc-tb-500','glow','klow'],kind:'vial',angle:-15,
   shots:[['CoreStack.','The blends collection.'],['Wolverine.','BPC-157 and TB-500 share a vial.'],['The blends.','Glow, Wolverine and KLOW.']]},
  NeuroMist:{set:'droplets',palette:['#eef9ff','#c6e8fa','#65afda','#2994c4'],items:['semax-nasal-spray','selank-nasal-spray','glow-nasal-spray'],kind:'spray',angle:8,
   shots:[['NeuroMist.','The spray collection.'],['Semax.','30 mg per bottle.'],['Three sprays.','Selank, Semax and Glow.']]},
  BioCaps:{set:'amber',palette:['#fffbf1','#ffebd8','#e7a358','#bb7138'],items:['bpc-157-capsules','kpv-capsules','bpc-157-kpv-capsules'],kind:'bottle',angle:-9,
   shots:[['BioCaps.','The capsule collection.'],['BPC-157.','500 mcg per capsule.'],['Together.','BPC-157 and KPV in one capsule.']]},
  HydraVeil:{set:'water',palette:['#f5ffff','#c6e9e7','#42b5be','#178183'],items:['ghk-cu-face-cream','ghk-cu-face-cream-snap-8'],kind:'jar',angle:6,
   shots:[['HydraVeil.','Two formulas. One collection.'],['Original.','GHK-Cu and hyaluronic acid.'],['HydraVeil⁸.','The formula with Snap-8.']]},
  Accessories:{set:'glass',palette:['#f5f8f9','#dce6e8','#739697','#41596b'],items:['vial-organizer','insulated-travel-pouch'],kind:'',angle:-7,
   shots:[['Accessories.','Laboratory storage, up close.'],['Ten slots.','A clear case for 3 mL vials.'],['Two cases.','Ten slots on the shelf. Nine on the move.']]},
  Pen:{set:'metal',palette:['#f8f7f5','#e0dcd7','#a49581','#58586b'],items:['semax-pen','retatrutide-pen','tirzepatide-pen'],kind:'pen',angle:27,
   shots:[['Pen.','The premixed collection.'],['Semax.','A closer look at the clear window.'],['Three pens.','Retatrutide, Semax and Tirzepatide.']]}
 };
 const film=films[family];
 const anchor=main.querySelector('.family-shortcuts');
 if(!film||!anchor)return;
 const cards=film.items.map(id=>main.querySelector('article[data-item="'+id+'"]'));
 if(cards.some(c=>!c?.querySelector('.pure-catalog-photo')))return;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const scene=document.createElement('section');
 scene.id='family-film';scene.className='family-cinema';
 scene.setAttribute('aria-label',family+' product film');
 scene.dataset.set=film.set;
 ['--fc-paper','--fc-glow','--fc-hue','--fc-edge'].forEach((key,i)=>scene.style.setProperty(key,film.palette[i]));
 const svg=path=>'<svg width="24" height="24" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
 const icons={
  play:svg('<path d="M7 4 20 12 7 20Z" fill="currentColor" stroke-width="1"/>'),
  pause:svg('<path d="M8 5V19M16 5V19" stroke-width="4"/>'),
  restart:svg('<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>'),
  expand:svg('<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>'),
  shrink:svg('<path d="M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5"/>'),
  down:svg('<path d="M6 10l6 6 6-6"/>')
 };
 scene.innerHTML=`
 <div class="fc-screen">
  <canvas class="fc-atmosphere" width="1" height="1" aria-hidden="true"></canvas>
  <canvas class="fc-back" width="1" height="1" aria-hidden="true"></canvas>
  <div class="fc-world" aria-hidden="true"></div>
  <div class="fc-sweep" aria-hidden="true"></div>
  <div class="fc-banner">
   <button type="button" class="fc-replay" aria-label="Replay film" hidden>${icons.restart}Replay</button>
   <a href="#lineup">Skip to lineup ${icons.down}</a>
  </div>
  <div class="fc-copy"><h2></h2><p></p></div>
  <div class="fc-controls" role="group" aria-label="Film controls">
   <button type="button" class="fc-play" aria-label="Play film">${icons.play}</button>
   <input type="range" min="0" max="1200" step="1" value="0" aria-label="Film position">
   <span class="fc-time" aria-hidden="true">0:00</span>
   <button type="button" class="fc-scroll" aria-label="Animate with scroll" aria-pressed="false">Scroll</button>
   <button type="button" class="fc-full" aria-label="Enter full screen">${icons.expand}</button>
  </div>
  <small class="fc-note">Illustrative packaging</small>
 </div>`;
 const get=s=>scene.querySelector(s);
 const screen=get('.fc-screen'),sky=get('.fc-back'),copy=get('.fc-copy'),world=get('.fc-world');
 const play=get('.fc-play'),replay=get('.fc-replay'),bar=get('input'),follow=get('.fc-scroll'),full=get('.fc-full');
 const sweep=get('.fc-sweep'),note=get('.fc-note'),readout=get('.fc-time');
 const actors=cards.map(card=>{
  const wrapper=document.createElement('div');wrapper.className='fc-actor';
  const image=card.querySelector('.pure-catalog-photo').cloneNode(true);
  image.querySelectorAll('img').forEach(img=>{img.loading='lazy';img.decoding='async'});
  
  world.append(wrapper);wrapper.append(image);
  return {wrapper,image};
 });
 // Keep every label on its own mesh through the cut. Stagger setup just
 // before the side objects enter. A missing GPU leaves the catalog still.
 const camera={
  // Opening yaw, elevation, angle at the label, closing elevation, dolly.
  silk:    [-78, 22,  7, 6, .87],
  refraction:[ 41, 10, -3, 4, .83],
  lens:    [-99, 19,  6, 6, .94],
  crystal: [ 66, -9, -7, 5, .82],
  eclipse: [-116,27,  6, 4, .95],
  droplets:[ 70, 12, -6, 6, .79],
  amber:   [-82, 29,  8, 8, .82],
  water:   [-61, 36,  5, 9, .98],
  glass:   [ 51, 28,-12,19, .94],
  metal:   [-67, 16,  8, 8, .96]
 }[film.set];
 const [opening,elevation,readAngle,landing,wide]=camera;
 const studio=film.set==='refraction';
 const matrix=JSON.parse(main.querySelector('#family-options').textContent);
 let report='';
 actors.forEach((actor,i)=>{
  const canvas=document.createElement('canvas');
  canvas.className='fc-model';canvas.hidden=true;actor.wrapper.append(canvas);
  actor.canvas=canvas;actor.model=null;actor.tried=false;
  actor.kind=film.set==='silk'?['vial','spray','bottle'][i]:film.kind;
  canvas.addEventListener('webglcontextlost',event=>{
   event.preventDefault();
   dropActor(actor);
  });
  canvas.addEventListener('webglcontextrestored',()=>{
   actor.tried=false;rendered=-1;refresh();
  });
 });
 function dropActor(actor){
  actor.model?.destroy?.();actor.model=null;actor.canvas.hidden=true;
  actor.wrapper.classList.remove('fc-turntable');
  actor.tried=true;rendered=-1;refresh();
 }
 function mountActor(actor,i){
  if(actor.tried||!window.PureOrbit||motion.matches)return;
  actor.tried=true;actor.lastA=actor.lastT=null;
  try{
   const id=film.items[i],size=matrix[id].options[0].size;
   actor.canvas.hidden=false;
   actor.model=window.PureOrbit.mount(actor.canvas,{
    id,name:cards[i].querySelector('h3').textContent,size,kind:actor.kind,
    maxDpr:i?2:3,
    noShadow:!!ctx&&['vial','jar','spray','bottle','pen'].includes(actor.kind)
   });
   if(actor.model)actor.wrapper.classList.add('fc-turntable');
   else actor.canvas.hidden=true;
  }catch{dropActor(actor)}
 }
 function removeModel(){
  for(const actor of actors){
   actor.model?.destroy?.();actor.model=null;actor.canvas.hidden=true;
   actor.wrapper.classList.remove('fc-turntable');actor.tried=false;
  }
  note.textContent=report='Illustrative packaging';
 }
 anchor.after(scene);
 const clamp=x=>Math.min(1,Math.max(0,x));
 const mix=(a,b,t)=>a+(b-a)*t;
 // The first and second derivatives are zero at the ends of every move.
 function ease(a,b,t){const x=clamp((t-a)/(b-a));return x*x*x*(10+x*(6*x-15))}
 const pi=Math.PI,tau=pi*2;
 const alpha=(color,k)=>color+Math.round(clamp(k)*255).toString(16).padStart(2,'0');
 let w=0,h=0,dpr=1,tall=false;
 let ctx=null;
 try{ctx=sky.getContext('2d',{alpha:true})}catch{}
 function gradient(g,stops){
  stops.forEach((color,i)=>g.addColorStop(i/(stops.length-1),color));return g;
 }
 function ellipse(x,y,rx,ry,paint,rotation=0){
  ctx.beginPath();ctx.ellipse(x,y,rx,ry,rotation,0,tau);ctx.fillStyle=paint;ctx.fill();
 }
 // Draw on the entire set, not the cropped product buffers. Each foot
 // has a short contact falloff and an independent, softer cast shadow.
 // The pass is behind every object, including the incoming second jar.
 function ground(actor,x,y,span,roll,visibility){
  if(!ctx||!actor.model?.footprint)return;
  const f=actor.model.footprint();
  if(!f)return;
  const rx=span*f.rx,ry=span*f.ry;
  if(rx<1||ry<.1)return;
  ctx.save();
  ctx.translate(x,y);ctx.rotate(roll*pi/180);ctx.translate(0,f.y*span);
  ctx.globalAlpha=visibility*ease(0,.042,ry/rx);
  const tone=film.set==='water'?'#062a35':'#060811';
  function shade(x,y,w,h,colors){
   ctx.save();ctx.translate(x,y);ctx.scale(w,h);
   const g=ctx.createRadialGradient(0,0,0,0,0,1);
   for(const [r,a] of colors)g.addColorStop(r,alpha(tone,a));
   ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
  }
  shade(rx*.19,-rx*.041,rx*1.64,ry*1.34+rx*.14,
    [[0,.29],[.42,.2],[.73,.051],[1,0]]);
  shade(0,0,rx*1.23,ry*1.10+rx*.054,
    [[0,.43],[.69,.35],[.82,.18],[.924,.03],[1,0]]);
  shade(0,0,rx*1.08,ry+rx*.022,
    [[0,.48],[.84,.39],[.955,.11],[1,0]]);
  ctx.restore();
 }
 let atmosphere;
 function backdrop(t){
  if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h)}
  if(atmosphere===undefined&&window.PureAtmosphere){
   try{atmosphere=window.PureAtmosphere.mount(get('.fc-atmosphere'),family)}catch{atmosphere=null}
  }
  try{atmosphere?.draw(t,w,h)}catch{atmosphere?.destroy();atmosphere=null}
 }
 let beat=-1,mode=motion.matches?'pause':'scroll',progress=motion.matches?1:0;
 let visible=false,frame=0,origin=null,rendered=-1;
 const time=t=>'0:'+String(Math.floor(t*12)).padStart(2,'0');
 function measure(){
  const width=screen.clientWidth,height=screen.clientHeight;
  if(!width||!height)return false;
  if(w===width&&h===height)return true;
  rendered=-1;
  w=width;h=height;tall=w/h<1.03;
  screen.classList.toggle('fc-tall',tall);
  // Match Retina pixels without allocating an unbounded backing store.
  dpr=Math.min(Math.max(1.5,window.devicePixelRatio||1),tall?3:2,
   3840/w,3200/h,Math.sqrt(3920000/(w*h)));
  sky.width=Math.round(w*dpr);sky.height=Math.round(h*dpr);
  return true;
 }
 function draw(t){
  if(!measure()||rendered===t)return;
  rendered=t;
  const phase=t<.305?0:t<.625?1:2;
  if(beat!==phase){
   beat=phase;
   const [title,body]=film.shots[beat];
   copy.querySelector('h2').textContent=title;copy.querySelector('p').textContent=body;
  }
  // Change text only in the dark part of the dissolve. Text exits and
  // enters on the same vertical axis, including when seeking backwards.
  const distance=t-(t<.465?.305:.625);
  const caption=ease(.002,distance<0?.03:.044,Math.abs(distance));
  copy.style.opacity=caption;
  copy.style.transform='translateY('+Math.sign(distance)*(1-caption)*11+'px)';
  const count=actors.length,pair=count===2;
  const close=ease(.008,.37,t)*(1-ease(.42,.72,t));
  const group=pair?ease(.419,.735,t):ease(.428,.796,t);
  const settle=ease(.47,.836,t);
  const broad=['glass','water','metal'].includes(film.set);
  const u=Math.min(w*(tall?.87:.53),h*(tall?.444:h<520?.635:.76));
  // Reserve room for both the scrubber and the contact shadow on short
  // displays, including desktop windows just above the compact breakpoint.
  const controls=window.innerHeight<=530?59:56+Math.min(74,Math.max(38,h*.06));
  const cx=w*(tall?.5:.698);
  const cy=Math.min(h*(tall?.574:h<520?.435:.486),h-controls-u*.481-12);
  backdrop(t);
  // One moving softbox bridges the slow front view and the wider group.
  const cut=ease(.463,.689,t);
  sweep.style.opacity=studio?0:.125*Math.sin(cut*pi);
  sweep.style.transform='translate3d('+(cx+u*(cut-.5)*1.72)+'px,'+cy+'px,0) translate(-50%,-50%) rotate(17deg)';
  sweep.style.width=u*.72+'px';sweep.style.height=u*1.45+'px';
  const metal=film.set==='metal',glass=film.set==='glass',jar=film.set==='water';
  const end=metal?.91:glass?.64:jar?.605:film.kind==='bottle'?.59:.691;
  const focusSize=u*mix(mix(wide,1.03,close),end,group);
  let drawn=0;
  actors.forEach((actor,i)=>{
   const {wrapper,kind}=actor;
   const hero=i===0;
   // Two items straddle the optical axis. With three the lead stays
   // centered and the supporting objects arrive on opposite sides.
   const side=pair?[-1,1][i]:[0,-1,1][i];
   // Reserve the space before revealing a second jar or case. Let the
   // supporting objects approach from depth inside the portrait safe area.
   const enter=pair?.607:.54+(i-1)*.054;
   const arrive=hero?1:ease(enter,enter+(pair?.301:.332),t);
   const flank=pair?.537:kind==='bottle'?.483:metal?.72:.537;
   const scale=hero?focusSize:u*flank*mix(.64,1,arrive);
   const spread=pair?.27:kind==='bottle'?.349:metal?.18:.327;
   const x=cx+side*u*spread*(hero?group:mix(1.077,1,arrive));
   const offset=metal?(hero?0:side*.05):pair?side*.024:hero?0:.037;
   const rise=studio?(hero?0:-.044*(1-arrive)):hero?.021*Math.sin(t*tau)*(1-settle):-.078*(1-arrive);
   const y=cy+u*(offset*group+rise);
   const roll=jar||studio?0:hero?mix(film.angle,0,ease(.007,.622,t)):side*(1-arrive)*(broad?6:12);
   // Allocate once at maximum display size. Only the composite transform
   // changes on playback. The supporting models never need a lead buffer.
   const sideLength=Math.ceil((hero?1.05:flank)*u);
   if(actor.dimension!==sideLength){
    wrapper.style.width=wrapper.style.height=sideLength+'px';
    actor.dimension=sideLength;
   }
   wrapper.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%) rotate('+roll+'deg) scale('+(scale/sideLength)+')';
   const opacity=hero?1:ease(enter+.003,enter+.139,t);
   wrapper.style.opacity=opacity;

   if(hero||t>.31+i*.071)mountActor(actor,i);
   if(!hero&&!arrive)return;
   if(actor.model&&!motion.matches){
    const angle=hero?mix(mix(opening,readAngle,ease(0,.398,t)),glass?-14:0,ease(.381,.901,t)):
     side*mix(studio?23:broad?45:66,glass?16:3,arrive);
    const tilt=hero?mix(mix(elevation,jar?7:glass?17:4,ease(.012,.39,t)),landing,ease(.435,.904,t)):
      mix(landing+9,landing,arrive);
    try{
     if(actor.lastA!==angle||actor.lastT!==tilt){
      actor.model.setPose({angle,tilt,zoom:1});actor.lastA=angle;actor.lastT=tilt;
     }
     ground(actor,x,y,scale,roll,opacity);
     drawn++;
    }catch{dropActor(actor)}
   }
   if(!actor.model&&!studio&&film.set!=='eclipse'&&ctx&&scale>1){
    ctx.save();ctx.translate(x,y);ctx.globalAlpha=opacity;
    const glow=gradient(ctx.createRadialGradient(0,0,.5*scale,0,0,.79*scale),['#fff','#ffffffc4','#ffffff40','#fff0']);
    ellipse(0,0,.79*scale,.79*scale,glow);ctx.restore();
   }
  });
  const next=drawn?'Illustrative 3D rendering':'Illustrative packaging';
  if(report!==next)note.textContent=report=next;
  bar.value=Math.round(t*1200);
  bar.style.setProperty('--position',t*100+'%');
  const stamp=time(t);
  if(readout.textContent!==stamp||!bar.hasAttribute('aria-valuetext')){
   bar.setAttribute('aria-valuetext',stamp+' of 0:12');
   readout.textContent=stamp;
  }
 }
 function control(){
  const playing=mode==='play';
  const what=playing?'pause':progress>=1?'restart':'play';
  if(play.dataset.action!==what){
   play.dataset.action=what;
   play.setAttribute('aria-label',playing?'Pause film':what==='restart'?'Replay film':'Play film');
   play.innerHTML=icons[what];
  }
  const hideReplay=what==='restart'||progress<=.004;
  if(hideReplay&&document.activeElement===replay)play.focus({preventScroll:true});
  if(replay.hidden!==hideReplay)replay.hidden=hideReplay;
  const linked=mode==='scroll';
  if(follow.getAttribute('aria-pressed')!==String(linked)||!follow.title){
   follow.setAttribute('aria-pressed',String(linked));
   follow.title=linked?'Pause scroll animation':'Animate with scroll';
  }
 }
 function change(next){
  if(mode===next)return;
  if(mode==='scroll'){
   // Preserve the frame's viewport position when switching to timed play.
   // Remove the unused portion of the pinned distance below the current frame.
   const top=scene.getBoundingClientRect().top;
   const offset=Math.max(0,Math.min(scene.offsetHeight-screen.offsetHeight,screen.getBoundingClientRect().top-top));
   scene.style.setProperty('--fc-run',offset+'px');
  }else if(next==='scroll')scene.style.removeProperty('--fc-run');
  origin=null;mode=next;control();
 }
 function refresh(){
  if(!frame&&!document.hidden)frame=requestAnimationFrame(tick);
 }
 function tick(now){
  frame=0;
  if(document.hidden)return;
  const bounds=scene.getBoundingClientRect();
  visible=bounds.bottom>0&&bounds.top<window.innerHeight;
  if(!visible){if(mode==='play')change('pause');return}
  if(mode==='scroll'){
   const distance=scene.offsetHeight-screen.offsetHeight;
   const inset=parseFloat(getComputedStyle(screen).top)||0;
   if(distance>0)progress=clamp((inset-bounds.top)/distance);
  }else if(mode==='play'){
   // Use an absolute clock. A valid first timestamp may be zero, and
   // summing frame deltas can miss the final pose by a fraction of a tick.
   if(origin===null)origin=now-progress*12000;
   progress=clamp((now-origin)/12000);
   if(progress>=1)change('pause');
  }
  draw(progress);control();
  if(mode==='play'&&!frame)frame=requestAnimationFrame(tick);
 }
 function centerFrame(){
  if(!fullscreen()){
   const gap=screen.getBoundingClientRect().top-(parseFloat(getComputedStyle(screen).top)||0);
   if(Math.abs(gap)>1)window.scrollBy({top:gap,behavior:'instant'});
  }
 }
 function start(rewind){
  if(rewind||progress>=1)progress=0;
  change('play');
  centerFrame();
  origin=null;refresh();
 }
 play.onclick=()=>mode==='play'?change('pause'):start(false);
 replay.onclick=()=>start(true);
 bar.oninput=()=>{change('pause');progress=Number(bar.value)/1200;refresh()};
 // Focus navigation may center the slider after the input event, moving
 // the composition. Realign after the native keyboard action has settled.
 bar.addEventListener('keyup',event=>{
  if(/^(Arrow|Home|End|Page)/.test(event.key))requestAnimationFrame(()=>{
   if(document.activeElement===bar&&mode==='pause')centerFrame();
  });
 });
 follow.onclick=()=>{change(mode==='scroll'?'pause':'scroll');refresh()};
 const fullscreen=()=>document.fullscreenElement===screen;
 full.hidden=!screen.requestFullscreen||!document.fullscreenEnabled;
 full.onclick=async()=>{
  try{
   if(fullscreen())await document.exitFullscreen();
   else{change('pause');await screen.requestFullscreen()}
  }catch{full.hidden=true}
 };
 document.addEventListener('fullscreenchange',()=>{
  full.innerHTML=fullscreen()?icons.shrink:icons.expand;
  full.setAttribute('aria-label',fullscreen()?'Exit full screen':'Enter full screen');
  follow.disabled=fullscreen();
  refresh();
 });
 get('.fc-banner a').onclick=()=>{
  if(fullscreen())document.exitFullscreen().catch(()=>{});
  if(mode==='play')change('pause');
 };
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
   if(mode==='play')change('pause');
   cancelAnimationFrame(frame);frame=0;
  }else refresh();
 });
 const modal=main.querySelector('.family-modal');
 if(modal)new MutationObserver(()=>{if(modal.open&&mode==='play')change('pause')}).observe(modal,{attributeFilter:['open']});
 motion.addEventListener('change',()=>{
  follow.hidden=motion.matches; rendered=-1;
  if(motion.matches){
   change('pause');scene.style.setProperty('--fc-run','0px');
   progress=1;removeModel();
  }
  else for(const actor of actors)actor.tried=false;
  refresh();
 });
 if('ResizeObserver' in window)new ResizeObserver(()=>{for(const actor of actors)actor.model?.resize?.();refresh()}).observe(screen);
 window.addEventListener('resize',refresh,{passive:true});
 window.addEventListener('pageshow',refresh);
 window.addEventListener('pagehide',()=>{removeModel();atmosphere?.destroy();atmosphere=undefined;rendered=-1});
 if('IntersectionObserver' in window){
  new IntersectionObserver(([entry])=>{
   visible=entry.isIntersecting;
   if(visible)refresh();
   else if(mode==='play')change('pause');
  }).observe(scene);
 }else visible=true;
 window.addEventListener('scroll',()=>{if(visible&&mode==='scroll')refresh()},{passive:true});
 follow.hidden=motion.matches;
 if(motion.matches)scene.style.setProperty('--fc-run','0px');
 control();refresh();
})();
