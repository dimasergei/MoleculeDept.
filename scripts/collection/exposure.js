/* Pure opening shots. The A/B lighting plates share a locked camera.
 * Z is linear distance, near white. All three images register at 2048:1320.
 * Leave the original, sharp still in place until every resource is ready.
 */
(()=>{
 'use strict';
 const fr=document.documentElement.lang.startsWith('fr');
 const t=(en,frCA)=>fr?frCA:en;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const el=(tag,cls,text)=>{
  const node=document.createElement(tag);node.className=cls;
  if(text)node.textContent=text;
  return node;
 };
 const svg=path=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="'+path+'"/></svg>';
 const icons={
  play:svg('M7 4L20 12 7 20Z'),
  pause:svg('M8 5H10V19H8ZM15 5H17V19H15Z'),
  replay:svg('M4 4V10H10 M4.4 9A8.4 8.4 0 1 1 4 15')
 };
 function optical(canvas,plates,subject){
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,preserveDrawingBuffer:true,powerPreference:'low-power'});
  if(!gl)return;
  const program=gl.createProgram(),textures=[],buffer=gl.createBuffer();
  const destroy=()=>{
   textures.forEach(v=>gl.deleteTexture(v));gl.deleteBuffer(buffer);gl.deleteProgram(program);
  };
  const high=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision>0;
  const fragment=`
  precision mediump float;
  varying vec2 uv;
  uniform sampler2D keyLight,edgeLight,distanceMap;
  uniform float time,subject;
  vec3 sampleFilm(vec2 pt,float powerA){
   vec3 a=texture2D(keyLight,pt).rgb;
   vec3 b=texture2D(edgeLight,pt).rgb;
   return mix(b*b,a*a,powerA);
  }
  void main(){
   float stepIn=1.-smoothstep(0.,1.,time);
   vec2 pt=mix(uv,vec2(.55,.52),stepIn*.068);
   float key=smoothstep(.04,.94,time);
   float z=texture2D(distanceMap,pt).r;
   float focus=mix(.26,subject,smoothstep(0.,.57,time));
   float iris=(1.-smoothstep(.22,.72,time));
   float blur=max(0.,abs(z-focus)-.10)*iris;
   vec3 rgb=sampleFilm(pt,key);
   if(blur>.025){
    // Vogel disk around each point of confusion. Pull from the same two
    // exposures at each tap, then resolve in approximately linear light.
    vec2 offset=vec2(.0055,.00853)*blur;
    vec2 dir=vec2(1.,0.);
    for(int i=0;i<10;i++){
     dir=mat2(-.737369,.675490,-.675490,-.737369)*dir;
     rgb+=sampleFilm(pt+dir*offset*sqrt((float(i)+.5)*.1),key);
    }
    rgb/=11.;
   }
   gl_FragColor=vec4(sqrt(rgb)*(.84+.16*smoothstep(.02,.55,time)),1.);
  }`;
  try{
   const vs='attribute vec2 pos; varying vec2 uv; void main(){uv=pos*vec2(.5,-.5)+.5; gl_Position=vec4(pos,0.,1.);}';
   for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    const precision=high?'highp':'mediump';
    gl.shaderSource(shader,src.replace('varying vec2','varying '+precision+' vec2').replace('precision mediump','precision '+precision));
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
   }
   gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
   gl.useProgram(program);
   gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
   gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
   const pos=gl.getAttribLocation(program,'pos');
   gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
   const loc=name=>gl.getUniformLocation(program,name);
   ['keyLight','edgeLight','distanceMap'].forEach((name,i)=>{
    const texture=gl.createTexture();textures.push(texture);
    gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);
    for(const wrap of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,wrap,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,plates[i]);
    gl.uniform1i(loc(name),i);
   });
   gl.uniform1f(loc('subject'),subject);
   const time=loc('time');
   const area=canvas.parentNode;
   const width=Math.max(area.clientWidth,area.clientHeight*2048/1320);
   canvas.width=Math.min(2048,Math.round(width*devicePixelRatio));canvas.height=Math.round(canvas.width*1320/2048);
   gl.viewport(0,0,canvas.width,canvas.height);
   if(gl.getError()!==gl.NO_ERROR)throw Error('Plate upload unavailable');
   return {destroy,draw(value){
    gl.uniform1f(time,value);gl.drawArrays(gl.TRIANGLES,0,3);
   }};
  }catch{destroy()}
 }
 // Light table and optical close-up share a single pair of controls.
 // Keep the still mounted until every mesh is ready. The focal plane
 // stays fixed while the two smaller subjects swing out from behind.
 function gallery(root,models,first){
  const choice=el('div','px-choice');
  choice.setAttribute('role','group');choice.setAttribute('aria-label',t('Product view','Vue du produit'));
  const buttons=[t('Product','Produit'),t('Detail','Détail')].map((text,i)=>{
   const b=el('button','px-view',text);
   b.type='button';b.onclick=()=>select(i);choice.append(b);return b;
  });
  root.append(choice);
  let release,index=-1,closed=false;
  function select(i){
   if(closed||index===i)return;
   index=i;release?.();
   buttons.forEach((b,n)=>b.setAttribute('aria-pressed',String(n===i)));
   root.classList.toggle('px-table',i===0);
   release=stage(root,models[0],i===0?models:null,()=>{
    if(closed)return;
    if(index===0){
     const refocus=document.activeElement===buttons[0];
     select(1);choice.hidden=true;
     if(refocus)root.querySelector('.px-primary,.pill')?.focus({preventScroll:true});
    }
   });
  }
  select(first);
  return ()=>{closed=true;release?.();choice.remove();root.classList.remove('px-table')};
 }
 function groupScene(art,canvas,models,fail){
  const cameras=[],extras=[];
  const pair=models.length===2;
  art.dataset.count=models.length;
  function destroy(){
   for(const camera of cameras)camera.destroy();
   for(const node of extras)node.remove();
   delete art.dataset.count;
  }
  try{
   models.forEach((model,n)=>{
    const node=n?el('canvas','px-wing px-lit'):canvas;
    if(n){extras.push(node);art.append(node)}
    const side=pair?n?1:-1:n===0?0:n===1?-1:1;
    const camera=window.PureOrbit.mount(node,{...model,maxDpr:n?2:2.6,zoom:1,angle:side*16,tilt:8,onError:fail});
    if(!camera)throw Error('Model unavailable');
    cameras.push(camera);
   });
   return {destroy,draw:p=>{
    cameras.forEach((camera,n)=>{
     const side=pair?n?1:-1:n===0?0:n===1?-1:1;
     const d=(1-Math.min(1,Math.max(0,(p-.055*n)/.86)))**4;
     const node=n?extras[n-1]:canvas;
     const spray=models[n].kind==='spray';
     const pen=models[n].kind==='pen';
     const spread=pair?46:spray?42:55;
     const shift=side*spread*(1-.53*d);
     node.style.transform='translateX('+shift+'%) rotate('+(pen?42-28*d:side*d*(pair?0:9))+'deg)';
     node.style.opacity=n?Math.min(1,p*5):1;
     camera.setPose({angle:(side||-1)*(d*(pair?43:72)+(n||pair?6:0)),tilt:(pair?9:6)+d*(pair?19:12),zoom:.98-.13*d});
    });
   }};
  }catch{destroy();return null}
 }
 function stage(root,model,models,unavailable){
  const kind=root.dataset.plate,art=root.querySelector('.px-art');
  const poster=art.querySelector('img'),canvas=el('canvas','');
  const control=el('button','px-toggle');
  control.type='button';control.hidden=true;
  root.append(control);art.append(canvas);
  const object=kind==='object'||!!models;
  const abort=new AbortController(),on=(target,event,handler)=>target.addEventListener(event,handler,{signal:abort.signal});
  let active=false,playing=!motion.matches,stopped=false,scene,frame=0,time=0,last=0,loading=false;
  const duration=4300;
  function status(){
   const state=time>=duration?'replay':playing?'pause':'play';
   control.innerHTML=icons[state];
   control.setAttribute('aria-label',{
    replay:t('Replay close-up','Revoir le gros plan'),
    pause:t('Pause close-up','Suspendre le gros plan'),
    play:t('Play close-up','Lire le gros plan')
   }[state]);
  }
  function pause(){cancelAnimationFrame(frame);frame=last=0}
  function reveal(){
   canvas.classList.toggle('px-lit',object||time<duration);
  }
  function draw(){
   const u=Math.min(1,time/duration);scene.draw(u);reveal();
  }
  function tick(stamp){
   frame=0;
   if(!active||document.hidden||!playing||stopped||!scene)return;
   if(last)time=Math.min(duration,time+Math.min(stamp-last,90));
   last=stamp;draw();
   if(time>=duration){playing=false;status();return}
   frame=requestAnimationFrame(tick);
  }
  function fallback(){
   if(stopped)return;
   stopped=true;pause();control.hidden=true;
   if(models&&!abort.signal.aborted)queueMicrotask(()=>{if(!abort.signal.aborted)unavailable?.()});
   canvas.classList.remove('px-lit');scene?.destroy();scene=null;
   if(object&&poster)poster.hidden=false;
   if(object&&!poster)root.hidden=true;
  }
  function newImage(tag){
   const img=new Image();img.src='/images/studio/'+kind+'-'+tag+'.webp';return img;
  }
  async function load(){
   loading=true;
   try{
    if(models){
     scene=groupScene(art,canvas,models,()=>queueMicrotask(fallback));
    }else if(object){
     const camera=window.PureOrbit?.mount(canvas,{...model,noShadow:true,zoom:1.16,tilt:13,angle:-15,onError:()=>queueMicrotask(fallback)});
     if(camera)scene={destroy:camera.destroy,draw:p=>{
      const d=(1-p)**3;
      camera.setPose({angle:41*d-15,tilt:13+10*d,zoom:1.16+.16*d});
     }};
    }else{
     const plates=[poster,newImage('b'),newImage('z')];
     await Promise.all(plates.map(p=>p.decode()));
     if(stopped)return;
     scene=optical(canvas,plates,({glass:.79,carton:.71,pen:.65,jar:.9,blucu:.75,caps:.87,mist:.68,case:.6,glp1:.72,stack:.78})[kind]||.72);
    }
    if(!scene||stopped){fallback();return}
    if(object&&poster)poster.hidden=true;
    if(motion.matches)time=duration;
    draw();control.hidden=motion.matches;status();sync();
   }catch{fallback()}
  }
  function sync(){
   if(stopped||!active||document.hidden){pause();return}
   if(!scene&&!loading&&(object||!motion.matches&&!navigator.connection?.saveData)){load();return}
   if(scene&&playing&&!frame)frame=requestAnimationFrame(tick);
  }
  on(canvas,'webglcontextlost',fallback);
  on(control,'click',()=>{
   if(time>=duration)time=0;
   playing=!playing;pause();status();sync();
  });
  on(document,'visibilitychange',sync);
  on(motion,'change',()=>{
   pause();time=duration;playing=false;
   if(scene){draw();status();control.hidden=motion.matches}
   sync();
  });
  let observer;
  if(window.IntersectionObserver){
   observer=new IntersectionObserver(([entry])=>{active=entry.isIntersecting;sync()});
   observer.observe(root);
  }else{active=true;sync()}
  return ()=>{observer?.disconnect();abort.abort();fallback();control.remove();canvas.remove()};
 }

 const family=document.querySelector('#series .family-head.px-opening');
 if(family){
  const image=family.querySelector('.px-art img');
  const group={mist:'spray',caps:'bottle',jar:'jar'}[family.dataset.plate];
  const products=[];
  const page=family.closest('.family-main'),options=page?.querySelector('#family-options');
  if(group&&window.PureOrbit&&options){
   const matrix=JSON.parse(options.textContent);
   for(const card of Array.from(page.querySelectorAll('article[data-item]')).slice(0,3)){
    const id=card.dataset.item;
    if(!matrix[id]?.options?.[0]||!card.querySelector('h3'))continue;
    products.push({id,kind:group,size:matrix[id].options[0].size,name:card.querySelector('h3').textContent});
   }
  }
  const release=products.length?gallery(family,products,0):stage(family);
  const recover=()=>{
   release();family.classList.remove('px-opening');image.parentNode.remove();
  };
  if(image.complete&&!image.naturalWidth)recover();
  else image.addEventListener('error',recover,{once:true});
  return;
 }
 function opening(host){
  const viewer=host.closest('.pure-viewer');
  const details=viewer?viewer.querySelector('section[data-family]'):host.closest('.pd-detail');
  if(!details||!window.PureOrbit?.product)return;
  const root=el('div','px-opening');
  const copy=el('div','px-copy'),art=el('div','px-art');
  const title=el('strong','px-title'),label=el('span','px-label'),links=el('div','px-links');
  const fine=el('small','px-fine',t('For laboratory research only. Not for human or animal use.','Pour la recherche en laboratoire uniquement. Non destiné à un usage humain ou animal.'));
  art.setAttribute('aria-hidden','true');title.setAttribute('aria-hidden','true');
  function jump(text,cls,target){
   const button=el('button',cls,text);
   button.type='button';
   button.onclick=()=>{
    if(!target.hasAttribute('tabindex'))target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start',behavior:motion.matches?'instant':'smooth'});
   };
   links.append(button);return button;
  }
  const explore=jump(t('Explore','Découvrir'),'px-primary',details);
  const rotate=jump(t('See in 360°','Voir à 360°'),'px-link',host);
  rotate.insertAdjacentHTML('beforeend',svg('M9 5L16 12 9 19'));
  copy.append(label,title,links);root.append(art,copy,fine);
  details.before(root);
  let release,current;
  function update(){
   const model=window.PureOrbit.product(host.dataset);
   const {id,name,kind,size}=model;
   // A three-vial composition belongs to the GLP-1 family. Keep a single
   // vial on each corresponding product page to avoid implying pack count.
   const plate=({pen:'pen',bottle:'caps',spray:'mist',jar:'jar',organizer:'case',stack:'stack'})[kind]||
    (kind!=='vial'?'object':/^(ghk-cu|ahk-cu|glow|klow)$/.test(id)?'blucu':
     /^(bpc-tb-500|cjc-ipamorelin|tesa-ipa|semax-selank)$/.test(id)?'stack':'glass');
   const format=name.match(/ (Nasal Spray|Premixed Pen|Capsules)$/i)?.[1];
   const headline=format?name.slice(0,-format.length-1):name;
   title.textContent=headline;
   explore.setAttribute('aria-label',t('Explore ','Découvrir ')+name);
   rotate.setAttribute('aria-label',t('See in 360°','Voir à 360°')+' · '+name);
   const category=({spray:'NeuroMist',bottle:/capsules?$/i.test(name)?'BioCaps':'',pen:'Pen'})[kind]||format||({jar:t('Face Cream','Crème pour le visage'),stack:t('Stack','Ensemble'),vial:t('Vial','Flacon'),bottle:t('Bottle','Bouteille')})[kind]||'';
   const quantity=kind==='spray'?size.split('(')[0].trim():kind==='bottle'?size.replace(/^(\d+)\s+caps(?:ules)?\s*\(?/i,'$1 Caps · ').replace(/\s*(?:each|\/capsule)\)?$/i,''):size;
   label.textContent=[category,quantity].filter((item,i)=>item&&!(i&&headline.toLowerCase().includes(item.toLowerCase()))).join(' · ');
   label.hidden=!label.textContent;
   const longest=Math.max(...headline.split(/\s+/).map(s=>s.length));
   const factor=Math.min(1,11/longest,headline.length>23?.7:headline.length>14?.8:1);
   root.style.setProperty('--px-size',(6.25*factor)+'vw');
   root.style.setProperty('--px-max',Math.round(100*factor)+'px');
   root.style.setProperty('--px-small',(12*factor)+'vw');
   const key=[plate,id,size,host.dataset.image].join(':');
   if(key===current)return;
   release?.();current=key;root.hidden=false;
   root.dataset.plate=plate;
   art.replaceChildren();
   const src=plate==='object'?host.dataset.image:'/images/studio/'+plate+'-a.webp';
   if(src){
    const image=new Image();image.alt='';image.fetchPriority='high';image.src=src;
    image.onerror=()=>{if(art.contains(image)&&plate!=='object'){release?.();root.hidden=true}};
    art.append(image);
   }
   release=plate==='object'?stage(root,model):gallery(root,[{...model, size:host.dataset.size||size}],1);
  }
  update();
  const observer=new MutationObserver(update);
  observer.observe(host,{attributes:true,attributeFilter:['data-name','data-id','data-size','data-image']});
  return ()=>{observer.disconnect();release?.();root.remove()};
 }
 let active,dispose;
 function scan(){
  const slot=document.querySelector('[data-pt-ready],.pd-detail [data-pure-turntable]');
  if(slot===active)return;
  dispose?.();active=slot;dispose=slot&&opening(slot);
 }
 document.addEventListener('pure:turntable',scan);
 scan();
})();
