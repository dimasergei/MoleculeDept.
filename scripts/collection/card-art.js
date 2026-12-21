/* Pure gift card studio. One camera, three beveled foil cards and a travelling strip light.
   Distances are measured in stage heights. Nothing moves while the hero is idle. */
(()=>{
 'use strict';
 const stages=document.querySelectorAll('.gc-art');
 if(!stages.length)return;
 const themes={
  ruby:['#710929','#d00b38','#ff453c','#ffbe8f'],
  ocean:['#061b66','#0558b7','#00b1f0','#99faff'],
  iris:['#371264','#8235c6','#dc61ff','#ffc2bc'],
  graphite:['#12151c','#393b43','#747a89','#dfded9']
 };
 const colors=name=>(Object.prototype.hasOwnProperty.call(themes,name)?themes[name]:themes.ruby)
  .flatMap(hex=>hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255));
 const vertex='attribute vec2 pos;void main(){gl_Position=vec4(pos,0.,1.);}';
 const fragment=`
 precision highp float;
 uniform vec2 viewport;
 uniform mat3 face,second,third;
 uniform vec3 shade,dye,light,foil;
 uniform vec4 motion;
 float pixel;
 const vec2 size=vec2(.447,.282);
 const vec3 camera=vec3(0.,0.,3.85);
 float bloom(float x,float spread){x/=spread;return exp2(-x*x);}
 float grain(vec2 p){
  vec3 h=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  h+=dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z)-.5;
 }
 // Signed distance to the untrimmed face with a 4 mm corner radius.
 float edge(vec2 p){
  vec2 d=abs(p)-size+.041;
  return length(max(d,0.))+min(max(d.x,d.y),0.)-.041;
 }
 // The three parallelograms of PureMark in its native 30 x 27 view box.
 float bar(vec2 p,float x,float halfHeight){
  return max(abs(p.y)-halfHeight,(abs(p.x+p.y/3.-x)-3.)*.9486833);
 }
 float logo(vec2 q){
  vec2 p=q/.00885;
  return min(min(bar(p,-9.5,7.5),bar(p,-.5,13.5)),bar(p,8.5,10.5))*.00885;
 }
 // Intersect a camera ray with a plane, then express it in the card's own basis.
 vec2 local(mat3 plate,vec3 ray){
  vec3 n=cross(plate[1],plate[2]);
  float z=dot(plate[0]-camera,n)/dot(ray,n);
  vec3 d=camera+z*ray-plate[0];
  return vec2(dot(d,plate[1]),dot(d,plate[2]));
 }
 vec3 finish(vec2 p,vec3 eye,mat3 plate,float layer){
  vec3 normal=cross(plate[1],plate[2]);
  vec3 reflected=reflect(-eye,normal);
  float lightX=motion.x-.36*reflected.x-.17*reflected.y;
  float sheen=p.x+.46*p.y-lightX;
  float rough=grain(floor(p*3600.));
  float r=length((p-vec2(.526,-.474))*vec2(.96,1.09));
  float s=length((p-vec2(-.61,.482))*vec2(.78,1.));
  float depth=.44-.47*p.x+.22*p.y;
  // Two wide laser-etched curves. Narrow highlights follow the engraved edges.
  float a=r-.613;
  float b=s-.582;
  float glint=.48+.52*bloom(sheen,.27);
  vec3 c=mix(shade,dye,smoothstep(-.05,.58,depth));
  c=mix(c,light,.58*bloom(a-.177,.332)+.19*bloom(b+.19,.29));
  c*=1.-.21*bloom(a-.04,.18)-.26*bloom(b-.083,.226);
  c=mix(c,light,.64*bloom(a+.062,.105));
  c=mix(c,foil,glint*(.54*bloom(a+.021,.04)+.25*bloom(a+.004,.009)));
  c+=foil*glint*.18*bloom(a,.0016+pixel);
  c=mix(c,light,.58*bloom(b+.058,.10));
  c=mix(c,foil,.36*glint*bloom(b+.02,.029));
  c+=foil*glint*.28*bloom(b,.001+pixel);
  c=mix(c,shade,.48*step(.5,layer)*(1.-step(1.5,layer)));
  c=mix(c,foil,.48*step(1.5,layer));
  // Satin varnish, broad key and a narrow secondary reflection.
  c+=vec3(1.,.94,.87)*(.121*bloom(sheen,.19)+.055*bloom(sheen-.23,.029));
  c+=vec3(.087,.125,.18)*bloom(sheen+.51,.095);
  c+=rough*.037;
  // Recessed satin inlay. No rasterised type or logo texture.
  float l=logo(p);
  float gloss=bloom(sheen+.01,.094);
  c*=1.-.22*bloom(l-.0018,.0025+pixel);
  vec3 stamp=vec3(.94,.94,.953)+.044*gloss+.044*bloom(sheen-.235,.13)-.09*bloom(sheen+.133,.071);
  stamp+=.055*bloom(l+.0012,.0012)+rough*.011;
  c=mix(c,stamp,1.-smoothstep(-pixel*.68,pixel*.68,l));
  // Diamond-cut rim reflecting the upper softbox.
  float d=-edge(p);
  vec2 grad=sign(p)*max(abs(p)-size+.041,0.);
  grad/=max(.0001,length(grad));
  float key=.5-.34*grad.y-.154*grad.x;
  float flash=bloom(sheen-.008,.113);
  c*=1.-.42*(1.-key)*bloom(d,.006);
  c=mix(c,vec3(1.),clamp((.75*key+.21*flash)*bloom(d-.0022,.00135+pixel*.24),0.,1.));
  return c;
 }
 // All output to the page is premultiplied alpha.
 vec4 over(vec4 bg,vec3 rgb,float opacity){
  return vec4(rgb,1.)*opacity+bg*(1.-opacity);
 }
 float shadow(vec2 q,float spread){
  float d=max(0.,edge(q));
  return .68*bloom(d,spread)+.32*bloom(d,3.2*spread);
 }
 vec4 sheet(vec4 bg,vec3 ray,mat3 plate,vec2 q,float layer,float occlusion){
  float d=edge(q);
  vec2 lower=q-vec2(.0006,.0056);
  float side=edge(lower);
  if(min(d,side)>pixel)return bg;
  float aa=.66*pixel;
  vec3 c=finish(q,-normalize(ray),plate,layer);
  vec3 rim=mix(shade*.73,dye,.54)+bloom(side+.002,.0008+pixel*.33)*.12;
  vec3 rgb=mix(c,rim,smoothstep(-aa,aa,d));
  return over(bg,rgb*(1.-occlusion),1.-smoothstep(-aa,aa,min(d,side)));
 }
 void main(){
  float units=min(viewport.x/1.4,viewport.y);
  pixel=1./units;
  vec2 p=(gl_FragCoord.xy-.5*viewport)/units;
  p.y=-p.y;
  vec3 ray=vec3(p,-camera.z);
  vec2 a=local(face,ray);
  // Skip shadow evaluation and both occluded cards under the opaque front face.
  if(edge(a)<-pixel){
   gl_FragColor=vec4(finish(a,-normalize(ray),face,0.),1.);
   return;
  }
  vec2 b=local(second,ray),c=local(third,ray);
  vec2 k=vec2(.009+.02*motion.y,.011+.01*motion.z);
  float h=.42*shadow(a-k,.015);
  float g=.43*shadow(b-k,.015)+.20*shadow(a-2.*k,.035);
  float farShadow=.11*shadow(a-k*3.,.047)+.094*shadow(b-k*2.,.041)+.13*shadow(c-k*2.,.035);
  farShadow*=.33+.67*smoothstep(-.347,.24,p.y);
  farShadow*=1.-smoothstep(.406,.498,abs(p.y));
  farShadow*=1.-smoothstep(.557,.693,abs(p.x));
  vec4 color=vec4(vec3(.081,.055,.102)*farShadow,farShadow);
  color=sheet(color,ray,third,c,2.,g);
  color=sheet(color,ray,second,b,1.,h);
  color=sheet(color,ray,face,a,0.,0.);
  gl_FragColor=color;
 }
 `;
 const ease=p=>p*p*p*(10+p*(-15+6*p));
 const clamp=x=>Math.min(1,Math.max(0,x));
 // Column major, with the first column representing the origin, then x and y axes.
 function placement(i,t,x,y,pulse){
  const fan=ease(clamp((t-.066*i)/.79));
  const move=1-ease(clamp(t/.97));
  const yaw=-.12+.41*move+x*.135+.045*pulse;
  const pitch=-.105+.24*move-y*.102;
  const roll=-.17*move+(.135-.235*i)*fan-.035*pulse;
  const c=Math.cos(roll),s=Math.sin(roll),cx=Math.cos(pitch),sx=Math.sin(pitch),cy=Math.cos(yaw),sy=Math.sin(yaw);
  const h=(1-i)*.071-.036+(.013*pulse)*(1-i);
  const dx=(1-i)*.056*fan+.017;
  const dy=(1-i)*.05*fan+.012+.03*move;
  return [cy*dx+sy*(sx*dy+cx*h),cx*dy-sx*h,-sy*dx+cy*(sx*dy+cx*h)-.27*move,
   cy*c+sy*sx*s,cx*s,-sy*c+cy*sx*s,
   -cy*s+sy*sx*c,cx*c,sy*s+cy*sx*c];
 }
 function studio(host){
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,
    depth:false,stencil:false,powerPreference:'low-power',preserveDrawingBuffer:true});
  if(!gl)return;
  function camera(){
   const program=gl.createProgram();
   if(!program)return null;
   for(const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(kind);
    if(!shader)return null;
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
   }
   gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    gl.deleteProgram(program);
    return null;
   }
   gl.useProgram(program);
   // One oversized triangle, no seam across the middle of the card.
   gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
   gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
   const position=gl.getAttribLocation(program,'pos');
   gl.enableVertexAttribArray(position);
   gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
   const params={};
   for(const name of ['viewport','face','second','third','shade','dye','light','foil','motion']){
    params[name]=gl.getUniformLocation(program,name);
   }
   return params;
  }
  let u=camera();
  if(!u)return;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  let t=reduced.matches?1:0,swap=1;
  let selected=host.dataset.design,ink=colors(selected),from=ink,to=ink;
  let x=0,y=0,tx=0,ty=0,prev=null,frame=0,onscreen=true;
  function request(){
   if(frame||!u||document.hidden||!onscreen)return;
   frame=requestAnimationFrame(draw);
  }
  function draw(now){
   frame=0;
   if(!u||document.hidden||!onscreen)return;
   const w=host.clientWidth,h=host.clientHeight;
   if(!w||!h)return;
   const ratio=Math.min(2.5,window.devicePixelRatio||1,Math.sqrt(1850000/(w*h)));
   const width=Math.round(w*ratio),height=Math.round(h*ratio);
   if(canvas.width!==width)canvas.width=width;
   if(canvas.height!==height)canvas.height=height;
   const dt=prev===null?0:Math.min(80,now-prev);
   prev=now;
   if(reduced.matches){
    t=swap=1;
    x=y=tx=ty=0;
   }
   t=clamp(t+dt/1420);
   swap=clamp(swap+dt/640);
   const lift=Math.sin(swap*Math.PI)**2;
   const spring=v=>Math.abs(v)<.001?0:v*Math.exp(-dt/104);
   x=tx+spring(x-tx);
   y=ty+spring(y-ty);
   ink=swap===1?to:from.map((v,i)=>v+(to[i]-v)*ease(swap));
   gl.viewport(0,0,width,height);
   gl.uniform2f(u.viewport,width,height);
   gl.uniform4f(u.motion,-.773+.834*ease(t)+.18*x+.09*y+.32*lift,x,y,lift);
   gl.uniformMatrix3fv(u.face,false,placement(0,t,x,y,lift));
   gl.uniformMatrix3fv(u.second,false,placement(1,t,x,y,lift));
   gl.uniformMatrix3fv(u.third,false,placement(2,t,x,y,lift));
   gl.uniform3fv(u.shade,ink.slice(0,3));
   gl.uniform3fv(u.dye,ink.slice(3,6));
   gl.uniform3fv(u.light,ink.slice(6,9));
   gl.uniform3fv(u.foil,ink.slice(9,12));
   gl.drawArrays(gl.TRIANGLES,0,3);
   if(!canvas.parentNode)host.appendChild(canvas);
   host.classList.add('gc-rendered');
   if(swap===1&&t===1)canvas.dataset.finish=selected;
   if(t<1||swap<1||x!==tx||y!==ty)request();
   else prev=null;
  }
  function reset(){tx=ty=0;request();}
  function pause(){
   prev=null;
   if(!document.hidden&&onscreen)request();
   else {
    tx=ty=0;
    cancelAnimationFrame(frame);
    frame=0;
   }
  }
  host.addEventListener('pointermove',event=>{
   if(event.pointerType!=='mouse'||reduced.matches)return;
   const rect=host.getBoundingClientRect();
   tx=2*clamp((event.clientX-rect.left)/rect.width)-1;
   ty=2*clamp((event.clientY-rect.top)/rect.height)-1;
   request();
  },{passive:true});
  host.addEventListener('pointerleave',reset);
  host.addEventListener('pointercancel',reset);
  if(reduced.addEventListener)reduced.addEventListener('change',reset);
  else reduced.addListener(reset);
  function switchFinish(){
   if(selected===host.dataset.design)return;
   selected=host.dataset.design;
   from=ink;
   to=colors(selected);
   swap=0;
   prev=null;
   cancelAnimationFrame(frame);
   frame=0;
   request();
  }
  host.addEventListener('pure-gift-design',switchFinish);
  new MutationObserver(switchFinish).observe(host,{attributes:true,attributeFilter:['data-design']});
  if('ResizeObserver' in window)new ResizeObserver(request).observe(host);
  else window.addEventListener('resize',request,{passive:true});
  if('IntersectionObserver' in window){
   new IntersectionObserver(([entry])=>{
    onscreen=entry.isIntersecting;
    pause();
   }).observe(host);
  }
  document.addEventListener('visibilitychange',pause);
  canvas.addEventListener('webglcontextlost',event=>{
   event.preventDefault();
   u=null;
   host.classList.remove('gc-rendered');
  });
  canvas.addEventListener('webglcontextrestored',()=>{
   u=camera();
   request();
  });
  request();
 }
 stages.forEach(host=>{
  // Use a full resolution render of this exact plate when the GPU is
  // unavailable, and as a resting frame when the camera comes to rest.
  const still=new Image();
  still.alt='';still.decoding='async';still.className='gc-still';
  let id,serial=0;
  function loadPlate(){
   const selected=host.dataset.design;
   if(!Object.prototype.hasOwnProperty.call(themes,selected))return;
   const version=++serial;
   clearTimeout(id);still.classList.remove('gc-rest');
   const next=new Image();
   next.onload=()=>{
    if(serial!==version)return;
    still.src=next.src;
    if(!still.parentNode)host.appendChild(still);
    id=setTimeout(()=>still.classList.add('gc-rest'),version===1?1750:720);
   };
   next.src='/images/studio/gift-'+selected+'.jpg';
  }
  host.addEventListener('pure-gift-design',loadPlate);
  if(host.closest('.gc-showcase'))loadPlate();
  try{studio(host);}catch{}
 });
})();
