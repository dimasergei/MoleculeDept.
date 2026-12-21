// Pure family films. One normalized timeline drives the virtual camera,
// product turntable, light, foreground, captions and native seek control.
(() => {
 'use strict';
 const main=document.querySelector('#series main.family-main');
 if(!main||main.querySelector('.family-cinema'))return;
 const family=main.dataset.family;
 // The first item is the featured object. Other items use the same package
 // photography, label outlines and source files as their corresponding cards.
 const films={
  Shop:{set:'silk',palette:['#fbf7f7','#ffe2d8','#ef765d','#874ab9'],items:['ghk-cu','semax-nasal-spray','bpc-157-capsules'],kind:'vial',angle:-18,
   shots:[['Pure.','A closer look at the collection.'],['The vial.','GHK-Cu, in glass.'],['Beyond the vial.','Explore sprays and capsules alongside the vial collection.']]},
  Peptides:{set:'pearls',palette:['#f4f8fc','#d8e1ee','#637e99','#3a4b60'],items:['mots-c','ghk-cu','bpc-157'],kind:'vial',angle:10,
   shots:[['Peptides.','A family of individual compounds and blends.'],['MOTS-c.','Look for the amount printed below the name.'],['Three labels.','GHK-Cu, MOTS-c and BPC-157.']]},
  'GLP-1':{set:'lens',palette:['#f6f5fe','#e4ddff','#8f80ef','#658ed8'],items:['semaglutide','retatrutide','tirzepatide'],kind:'vial',angle:-12,
   shots:[['GLP-1.','Three compounds in the vial collection.'],['Semaglutide.','Check the amount per vial on the label.'],['Side by side.','Retatrutide, Semaglutide and Tirzepatide.']]},
  BluCu:{set:'crystal',palette:['#f2fbff','#c0e4ff','#239cff','#00559a'],items:['ghk-cu','glow','klow'],kind:'vial',angle:19,
   shots:[['BluCu.','The copper collection.'],['GHK-Cu.','An individual compound, in two labeled sizes.'],['One to four.','GHK-Cu, the three-component Glow blend and the four-component KLOW blend.']]},
  CoreStack:{set:'eclipse',palette:['#100e12','#35202b','#f0814d','#a85583'],items:['bpc-tb-500','glow','klow'],kind:'vial',angle:-15,
   shots:[['CoreStack.','The blends collection.'],['Wolverine.','BPC-157 and TB-500 share a vial.'],['Read the blend.','Compare the component labels for Glow, Wolverine and KLOW.']]},
  NeuroMist:{set:'droplets',palette:['#eef9ff','#c6e8fa','#65afda','#2994c4'],items:['semax-nasal-spray','selank-nasal-spray','glow-nasal-spray'],kind:'spray',angle:8,
   shots:[['NeuroMist.','The spray collection.'],['Semax.','Check the labeled amount per bottle.'],['By the bottle.','Selank, Semax and Glow in spray format.']]},
  BioCaps:{set:'amber',palette:['#fffbf1','#ffebd8','#e7a358','#bb7138'],items:['bpc-157-capsules','kpv-capsules','bpc-157-kpv-capsules'],kind:'bottle',angle:-9,
   shots:[['BioCaps.','The capsule collection.'],['BPC-157.','Look for the capsule count on each bottle.'],['Count the pack.','Compare individual and combined formulas by bottle count.']]},
  HydraVeil:{set:'water',palette:['#f5ffff','#c6e9e7','#42b5be','#178183'],items:['ghk-cu-face-cream','ghk-cu-face-cream-snap-8'],kind:'jar',angle:6,
   shots:[['HydraVeil.','Two formulas in the cream collection.'],['HydraVeil.','GHK-Cu and hyaluronic acid.'],['HydraVeil⁸.','The formula with Snap-8.']]},
  Accessories:{set:'glass',palette:['#f5f8f9','#dce6e8','#739697','#41596b'],items:['vial-organizer','insulated-travel-pouch'],kind:'',angle:-7,
   shots:[['Accessories.','Laboratory storage, up close.'],['Ten slots.','A clear case for 3 mL vials.'],['Two cases.','Compare the clear organizer with the nine-slot travel case.']]},
  Pen:{set:'metal',palette:['#f8f7f5','#e0dcd7','#a49581','#58586b'],items:['semax-pen','retatrutide-pen','tirzepatide-pen'],kind:'pen',angle:27,
   shots:[['Pen.','The premixed collection.'],['Semax.','A closer look at the pen format.'],['In the box.','Compare the printed quantities and pen counts.']]}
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
  <canvas class="fc-back" width="1" height="1" aria-hidden="true"></canvas>
  <div class="fc-light" aria-hidden="true"></div>
  <div class="fc-world" aria-hidden="true"></div>
  <div class="fc-sweep" aria-hidden="true"></div>
  <div class="fc-front" aria-hidden="true"></div>
  <div class="fc-banner"><span><svg aria-hidden="true" viewBox="0 0 30 27"><use href="#PureMark"/></svg>Pure</span><a href="#lineup">Skip to lineup ${icons.down}</a></div>
  <div class="fc-copy"><h2></h2><p></p></div>
  <div class="fc-controls" role="group" aria-label="Film controls">
   <button type="button" class="fc-play" aria-label="Play film">${icons.play}</button>
   <button type="button" class="fc-replay" aria-label="Replay film">${icons.restart}</button>
   <input type="range" min="0" max="1200" step="1" value="0" aria-label="Film position">
   <span class="fc-time" aria-hidden="true">0:00</span>
   <button type="button" class="fc-scroll" aria-label="Animate with scroll" aria-pressed="false">Scroll</button>
   <button type="button" class="fc-full" aria-label="Enter full screen">${icons.expand}</button>
  </div>
  <small class="fc-note">Illustrative packaging</small>
 </div>`;
 const get=s=>scene.querySelector(s);
 const screen=get('.fc-screen'),sky=get('.fc-back'),copy=get('.fc-copy'),world=get('.fc-world'),light=get('.fc-light');
 const play=get('.fc-play'),replay=get('.fc-replay'),bar=get('input'),follow=get('.fc-scroll'),full=get('.fc-full');
 const overlay=get('.fc-front'),sweep=get('.fc-sweep'),note=get('.fc-note');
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
  pearls:  [ 89, 13, -6, 4, .79],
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
 const matrix=JSON.parse(main.querySelector('#family-options').textContent);
 let report='';
 actors.forEach((actor,i)=>{
  const canvas=document.createElement('canvas');
  canvas.className='fc-model';canvas.hidden=true;actor.wrapper.append(canvas);
  actor.canvas=canvas;actor.model=null;actor.tried=false;
  actor.kind=film.set==='silk'?['vial','spray','bottle'][i]:film.kind;
  canvas.addEventListener('webglcontextlost',()=>dropActor(actor));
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
    noShadow:!!ctx&&['vial','jar','spray','bottle'].includes(actor.kind)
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
 function ease(a,b,t){const x=clamp((t-a)/(b-a));return x*x*(3-2*x)}
 const pi=Math.PI,tau=pi*2;
 const noise=n=>{const x=Math.sin(n*27.757+4.12)*7325.33;return x-Math.floor(x)};
 const alpha=(color,k)=>color+Math.round(clamp(k)*255).toString(16).padStart(2,'0');
 let w=0,h=0,dpr=1,tall=false;
 let ctx=null;
 try{ctx=sky.getContext('2d',{alpha:true})}catch{}
 const [paper,glow,hue,edge]=film.palette;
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
 function pearl(x,y,r,color){
  const g=ctx.createRadialGradient(x-r*.35,y-r*.45,0,x,y,r);
  ellipse(x,y,r,r,gradient(g,['#fff',alpha('#ffffff',.78),alpha(color,.14),alpha(color,.35),alpha('#ffffff',.86),alpha(edge,.42)]));
  ellipse(x-r*.33,y-r*.54,r*.22,r*.09,'#ffffffc4',-.46);
 }
 function beam(x,y,r,angle,colors){
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);
  const g=gradient(ctx.createLinearGradient(-r,0,r,0),colors);
  ctx.fillStyle=g;ctx.fillRect(-r,-w-h,2*r,(w+h)*2);ctx.restore();
 }
 // Softbox reflections and geometry travel at a different speed from the
 // camera. All noise is indexed by object so a reverse scrub is deterministic.
 function backdrop(t,cx,cy,unit){
  if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  const travel=t*1.55,u=unit;
  ctx.save();ctx.translate(cx,cy);
  switch(film.set){
   case 'silk':{
    // Fold each ribbon along a continuous edge. Start outside the frame
    // on ultrawide displays as well as phones. No per-strand shimmer.
    for(let layer=0;layer<3;layer++){
     const phase=travel+layer*.43, color=[hue,'#ee9045',edge][layer];
     const span=Math.max(cx,w-cx)+u*.25;
     const g=gradient(ctx.createLinearGradient(-cx,0,w-cx,0),[alpha(color,0),alpha(color,.07),alpha(color,.43),'#ffffffcc',alpha(color,.64),alpha(color,.21)]);
     const samples=120;
     const point=(i,sign)=>{
      const x=(i/samples*2-1)*span,a=x/(u*.59);
      const fold=Math.sin(a*1.38+phase)*(.08+layer*.014);
      return [x,u*(Math.sin(a+phase)*.36+Math.cos(a*2+phase)*.14+sign*fold+layer*.13-.15)];
     };
     ctx.beginPath();ctx.moveTo(...point(0,-1));
     for(let i=1;i<=samples;i++)ctx.lineTo(...point(i,-1));
     for(let i=samples;i>=0;i--)ctx.lineTo(...point(i,1));
     ctx.closePath();ctx.fillStyle=g;ctx.fill();
     ctx.strokeStyle='#ffffff85';ctx.lineWidth=u*.0016;ctx.stroke();
    }
    break;
   }
   case 'pearls':{
    ctx.rotate(-.62+t*.18);
    for(let strand=0;strand<2;strand++){
     let last=null;
     for(let i=-13;i<=13;i++){
      const a=i*.36+travel*1.82+strand*pi,z=Math.cos(a);
      const x=u*i*.105,y=u*Math.sin(a)*.36;
      ctx.globalAlpha=.37+.11*z;
      if(last){ctx.beginPath();ctx.moveTo(...last);ctx.lineTo(x,y);ctx.strokeStyle=alpha(hue,.55);ctx.lineWidth=u*.011;ctx.stroke()}
      pearl(x,y,u*(.038+.009*z),hue);last=[x,y];
     }
    }
    break;
   }
   case 'lens':{
    for(let i=0;i<3;i++){
     ctx.save();ctx.rotate((i-1)*.6+t*.56-.3);
     const r=u*(.42+.065*i+.1*(1-t));
     ctx.scale(1,.36+i*.08);
     const glass=gradient(ctx.createLinearGradient(-r,0,r,0),[edge,'#ffffffa0',alpha(hue,.16),'#fff',alpha(edge,.6),'#ffffffcf',hue]);
     ctx.beginPath();ctx.arc(0,0,r,0,tau);
     ctx.lineWidth=u*.04;ctx.strokeStyle=glass;ctx.stroke();
     ctx.beginPath();ctx.arc(0,0,r+u*.016,0,tau);
     ctx.lineWidth=u*.004;ctx.strokeStyle='#ffffffce';ctx.stroke();ctx.restore();
    }
    break;
   }
   case 'crystal':{
    for(let i=0;i<30;i++){
     const a=i*2.4+travel*.29,d=(.37+noise(i)*.48)*u;
     const r=(.03+.15*noise(i+31))*u;
     ctx.save();ctx.translate(d*Math.cos(a),d*Math.sin(a));ctx.rotate(a+travel*(noise(i+4)-.5));
     const color=i%2?hue:edge;
     const points=[[0,-r*1.5],[r*.7,-r*.32],[r*.45,r*.75],[-r*.31,r],[-r*.9,-r*.1]];
     for(let j=0;j<points.length;j++){
      const end=points[(j+1)%5];
      const g=gradient(ctx.createLinearGradient(0,0,...end),[alpha(color,.09+.44*noise(i*8+j)),alpha('#ffffff',.69)]);
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(...points[j]);ctx.lineTo(...end);ctx.closePath();
      ctx.fillStyle=g;ctx.fill();ctx.lineWidth=.65;ctx.strokeStyle='#ffffff96';ctx.stroke();
     }
     ctx.restore();
    }
    break;
   }
   case 'eclipse':{
    const d=u*(.39+.12*Math.sin(pi*t));
    const halo=gradient(ctx.createRadialGradient(0,0,d*.94,0,0,d*1.6),['#0000',alpha(edge,.42),alpha(hue,.20),alpha(hue,0)]);
    ellipse(0,0,d*1.6,d*1.6,halo);
    ctx.rotate(travel*1.85);
    const rim=gradient(ctx.createLinearGradient(-d,0,d,0),['#ffdbb3',hue,alpha(edge,.5),alpha(hue,0)]);
    for(const [size,opacity] of [[.05,.06],[.016,.21],[.005,.85],[.0017,1]]){
     ctx.globalAlpha=opacity;ctx.beginPath();ctx.arc(0,0,d,0,tau);ctx.strokeStyle=rim;ctx.lineWidth=Math.max(1,u*size);ctx.stroke();
    }
    const flare=gradient(ctx.createRadialGradient(-d,0,0,-d,0,d*.22),['#fff4df',alpha(hue,.33),alpha(hue,0)]);
    ellipse(-d,0,d*.22,d*.22,flare);
    break;
   }
   case 'droplets':
   case 'amber':{
    const amber=film.set==='amber';
    const count=amber?16:135;
    for(let i=0;i<count;i++){
     const k=noise(11+i),depth=noise(i+120);
     const x=(noise(i+273)-.5)*u*2.1;
     const y=u*((k-.5)*1.55-travel*.18*depth+(amber?Math.sin(x/u*3+travel)*.12:Math.abs(x/u)*.36));
     ctx.globalAlpha=.2+.45*depth;
     const r=u*(amber?.04+depth*.095:.002+Math.pow(depth,7)*.03);
     if(amber){
      ctx.save();ctx.translate(x,y);ctx.rotate(i*.46+travel*.32);ctx.scale(.57,1.16);pearl(0,0,r,hue);ctx.restore();
     }else pearl(x,y,r,hue);
    }
    break;
   }
   case 'water':{
    // Refracted light on a shallow plane. Each crest has a soft trough,
    // a narrow specular edge and a longer highlight facing the light.
    ctx.translate(0,u*.28);ctx.scale(1,.37);
    ctx.rotate(.045*Math.sin(travel));
    for(let i=-2;i<12;i++){
     const r=(.19+i*.158+travel*.24)*u;
     if(r<.09*u)continue;
     ctx.globalAlpha=ease(.09,.45,r/u)*(1-ease(.9,1.9,r/u));
     const g=ctx.createRadialGradient(0,0,r-.07*u,0,0,r+.075*u);
     g.addColorStop(0,alpha(hue,0));g.addColorStop(.31,alpha(hue,.08));
     g.addColorStop(.44,alpha(edge,.27));g.addColorStop(.49,alpha(edge,.08));
     g.addColorStop(.52,'#fffffffa');g.addColorStop(.61,'#ffffff80');
     g.addColorStop(.87,'#ffffff1f');g.addColorStop(1,'#fff0');
     ellipse(0,0,r+.075*u,r+.075*u,g);
    }
    ctx.globalAlpha=1;
    beam(0,0,u*1.6,-.48,['#ffffff00','#ffffffd0','#fff0','#ffffff69','#fff0']);
    break;
   }
   case 'glass':{
    ctx.rotate(-.22+t*.14);
    for(let i=-4;i<=4;i++){
     const x=u*(.26*i+.25*t);
     beam(x,0,u*.13,0,[alpha(edge,.36),'#ffffffc4',alpha(hue,.11),alpha(hue,.16),'#ffffff4d']);
    }
    beam(0,u*.33,u*.42,pi/2,[alpha(edge,0),'#ffffffbf',alpha(hue,.26),'#ffffff73',alpha(edge,0)]);
    break;
   }
   case 'metal':{
    ctx.rotate(-.73+t*.21);
    for(let i=-5;i<=5;i++){
     const x=(i*.33+travel*.24)*u;
     beam(x,0,u*.165,.04,[alpha(edge,.42),alpha(hue,.2),'#ffffffd0',alpha(hue,.26),alpha(edge,.16),alpha('#ffffff',.65)]);
    }
    break;
   }
  }
  ctx.restore();
 }
 const floaters=[];
 for(let i=0;i<5;i++){
  const node=document.createElement('i');overlay.append(node);floaters.push(node);
 }
 let beat=-1,mode=motion.matches?'pause':'scroll',progress=motion.matches?1:0;
 let visible=false,frame=0,last=0,rendered=-1;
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
  const transition=Math.min(Math.abs(t-.305),Math.abs(t-.625));
  const caption=ease(0,.045,transition);
  copy.style.opacity=.12+.88*caption;
  copy.style.transform='translateY('+(1-caption)*9+'px)';
  const close=ease(.05,.35,t)*(1-ease(.42,.7,t));
  const group=ease(.48,.88,t),settle=ease(.56,.95,t);
  const broad=['glass','water','metal'].includes(film.set);
  const u=Math.min(w*(tall?.87:.53),h*(tall?.444:h<520?.635:.76));
  const cx=w*(tall?.5:.698),cy=h*(tall?.574:h<520?.435:.486);
  const count=actors.length;
  backdrop(t,cx,cy,u);
  light.style.transform='translate3d('+((t-.5)*35)+'%,0,0) rotate('+(-15+28*t)+'deg)';
  // One moving softbox bridges the slow front view and the wider group.
  const cut=ease(.49,.708,t);
  sweep.style.opacity=.33*Math.sin(cut*pi);
  sweep.style.transform='translate3d('+(cx+u*(cut-.5)*1.72)+'px,'+cy+'px,0) translate(-50%,-50%) rotate(17deg)';
  sweep.style.width=u*.72+'px';sweep.style.height=u*1.45+'px';
  for(let i=0;i<floaters.length;i++){
   const k=noise(i+11),spin=noise(i)*tau+(t-.5)*(.44+k*.68);
   const x=cx+Math.cos(spin)*(.65+k*.38)*u;
   const y=cy+Math.sin(spin)*(.58+k*.34)*u;
   floaters[i].style.transform='translate3d('+x+'px,'+y+'px,0) rotate('+(spin*57)+'deg) scale('+(k+.5)+')';
  }
  const metal=film.set==='metal',glass=film.set==='glass',jar=film.set==='water';
  const end=metal?.72:glass?.64:jar?.605:film.kind==='bottle'?.59:.691;
  const focusSize=u*mix(mix(wide,1.03,close),end,group);
  let drawn=0;
  actors.forEach((actor,i)=>{
   const {wrapper,kind}=actor;
   const hero=i===0;
   // Two items straddle the optical axis. With three the lead stays
   // centered and the supporting objects arrive on opposite sides.
   const side=count===2?[-1,1][i]:[0,-1,1][i];
   const arrive=hero?1:ease(.483+i*.046,.755+i*.067,t);
   const flank=count===2?.537:kind==='bottle'?.483:metal?.517:.537;
   // Settle from depth instead of scaling a still up from zero.
   const scale=hero?focusSize:u*flank*(.82+.18*arrive);
   const spread=count===2?.266:kind==='bottle'?.347:metal?.178:.327;
   const x=cx+side*u*spread*(hero?group:(1+.65*(1-arrive)));
   const offset=metal?(hero?0:side*.29):count===2?side*.052:hero?0:.037;
   const y=cy+u*(offset*group+(metal?side*.09:.086)*(1-arrive)+.028*Math.sin(t*tau+i*.42)*(1-settle));
   const roll=jar?0:hero?mix(film.angle,0,ease(.01,.69,t)):side*(1-arrive)*(broad?8:16);
   // Allocate once at maximum display size. Only the composite transform
   // changes on playback. The supporting models never need a lead buffer.
   const sideLength=Math.ceil((hero?1.05:flank)*u);
   if(actor.dimension!==sideLength){
    wrapper.style.width=wrapper.style.height=sideLength+'px';
    actor.dimension=sideLength;
   }
   wrapper.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%) rotate('+roll+'deg) scale('+(scale/sideLength)+')';
   const opacity=hero?1:ease(0,jar?.27:.62,arrive);
   wrapper.style.opacity=opacity;

   if(hero||t>.31+i*.071)mountActor(actor,i);
   if(!hero&&!arrive)return;
   if(actor.model&&!motion.matches){
    const angle=hero?mix(mix(opening,readAngle,ease(0,.405,t)),glass?-14:0,ease(.41,.91,t)):
     side*mix(broad?45:66,glass?16:3,arrive);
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
   if(!actor.model&&film.set!=='eclipse'&&ctx&&scale>1){
    ctx.save();ctx.translate(x,y);ctx.globalAlpha=arrive;
    const glow=gradient(ctx.createRadialGradient(0,0,.5*scale,0,0,.79*scale),['#fff','#ffffffc4','#ffffff40','#fff0']);
    ellipse(0,0,.79*scale,.79*scale,glow);ctx.restore();
   }
  });
  const next=drawn>1?'Illustrative 3D models':drawn?'Illustrative 3D model':'Illustrative packaging';
  if(report!==next)note.textContent=report=next;
  bar.value=Math.round(t*1200);
  bar.style.setProperty('--position',t*100+'%');
  bar.setAttribute('aria-valuetext',time(t)+' of 0:12');
  get('.fc-time').textContent=time(t);
 }
 function control(){
  const playing=mode==='play';
  const what=playing?'pause':progress>=1?'restart':'play';
  if(play.dataset.action!==what){
   play.dataset.action=what;
   play.setAttribute('aria-label',playing?'Pause film':what==='restart'?'Replay film':'Play film');
   play.innerHTML=icons[what];
  }
  replay.hidden=what==='restart';
  follow.setAttribute('aria-pressed',String(mode==='scroll'));
  follow.title=mode==='scroll'?'Pause scroll animation':'Animate with scroll';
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
  last=0;mode=next;control();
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
   if(last)progress=clamp(progress+(now-last)/12000);
   last=now;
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
  last=0;refresh();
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
  if(motion.matches){change('pause');progress=1;removeModel()}
  else for(const actor of actors)actor.tried=false;
  refresh();
 });
 if('ResizeObserver' in window)new ResizeObserver(()=>{for(const actor of actors)actor.model?.resize?.();refresh()}).observe(screen);
 window.addEventListener('resize',refresh,{passive:true});
 window.addEventListener('pageshow',refresh);
 window.addEventListener('pagehide',()=>{removeModel();rendered=-1});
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
