(()=>{
 'use strict';
 const page=document.querySelector('#series .pp-page');
 if(!page)return;
 const demo=page.querySelector('.pp-demo'),total=demo.querySelector('#pp-total');
 const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:2});
 const dollarsAndCents=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 function estimate(){
  const amount=Number(total.value),bps=Number(demo.querySelector('input:checked').value);
  demo.querySelector('#pp-amount').textContent=usd.format(amount);
  total.setAttribute('aria-valuetext',usd.format(amount)+' USD');
  total.style.setProperty('--filled',100*(amount-total.min)/(total.max-total.min)+'%');
  demo.querySelector('#pp-rate').textContent=bps/100+'%';
  const cents=Math.round(amount*bps/100);
  demo.querySelector('output').value=(cents%100?dollarsAndCents:usd).format(cents/100);
 }
 demo.addEventListener('input',estimate);
 estimate();demo.hidden=false;

 // Three sheared prisms, cut to the proportions of the Pure mark. Each camera
 // ray meets the front and rear facets analytically, without a mesh loader.
 const vert=`attribute vec2 pos;
 void main(){gl_Position=vec4(pos,0.,1.);}`;
 const frag=`precision highp float;
 uniform vec2 viewport;
 uniform vec4 motion;
 float nearHit=1000.;
 vec3 ink=vec3(0.);
 float mask=0.;
 float band(float x,float center,float width,float falloff){
  return 1.-smoothstep(width,width+falloff,abs(x-center));
 }
 vec3 cutNormal(vec3 p,vec3 halfSize){
  vec3 n=sign(p)*max(vec3(.0),abs(p)-halfSize+.135);
  n.y-=n.x/3.;
  return normalize(n);
 }
 vec3 cutSpace(vec3 p){return vec3(p.x-p.y/3.,p.yz);}
 void prism(vec3 eye,vec3 ray,vec3 center,float height,float slot){
  vec3 box=vec3(3.,height,2.2);
  vec3 ro=cutSpace(eye-center),rd=cutSpace(ray);
  vec3 inv=sign(rd)/max(abs(rd),vec3(.00001));
  vec3 a=(-box-ro)*inv,b=(box-ro)*inv,q=min(a,b);
  float hit=max(max(q.x,q.y),q.z);
  vec3 farPlane=max(a,b);
  float leave=min(min(farPlane.x,farPlane.y),farPlane.z);
  if(hit>leave||hit>=nearHit)return;
  nearHit=hit;
  vec3 p=ro+rd*hit,n=cutNormal(p,box);
  vec3 trans=cutSpace(refract(ray,n,.665));
  vec3 lengths=(sign(trans)*box-p)/trans;
  float depth=min(min(lengths.x,lengths.y),lengths.z);
  vec3 back=p+trans*depth,nb=cutNormal(back,box);
  vec3 l=reflect(ray,n);
  vec3 rear=reflect(vec3(trans.x+trans.y/3.,trans.yz),nb);
  float side=abs(nb.x),face=abs(n.z),top=max(0.,n.y);
  float y=(p.y-.28*p.x)/height;
  float sweep=motion.w;
  float u=.035*p.x+.55*y+.15*slot+.1*sweep;
  vec3 sapphire=vec3(.012,.046,.215),blue=vec3(.018,.34,.855),ice=vec3(.48,.78,.98);
  vec3 body=mix(sapphire,blue,smoothstep(-.47,.2,u));
  body=mix(body,ice,smoothstep(.07,.63,u));
  body+=vec3(.085,.09,.25)*smoothstep(.25,.8,-u);
  body*=1.-.42*side;
  body+=vec3(.1,.24,.41)*side*band(y,-.16,.09,.74);
  body=mix(body,blue*.19+ice*.15*band(y,.08,.04,.71),1.-face);
  body+=vec3(.1,.29,.55)*(1.-face)*band(y,-.3,.02,.67);
  body=mix(body,ice,top*.72);
  // Rear polish, broad studio softboxes, a narrow travelling strip and edge light.
  float v=rear.y*.41+rear.x*.44+u;
  body+=vec3(.27,.29,.26)*band(v,.37,.012,.19);
  body+=vec3(.1,.2,.29)*band(v,-.51,.01,.035);
  float rim=1.-smoothstep(.0,.6,3.-abs(p.x));
  float core=1.-smoothstep(.0,.23,3.-abs(back.x));
  body+=rim*vec3(.015,.115,.18)+core*vec3(.07,.27,.37);
  body*=.83+.17*band(p.x,.1,.2,2.7);
  float h=l.x*.57+l.y*.43+.12*y+.06*p.x+.28*sweep;
  float key=band(h,-.47,.07,.14)*.16+band(h,-.535,.003,.02)*.2;
  key+=band(h,.28,.055,.2)*.12;
  float fresnel=pow(1.-clamp(dot(n,-ray),0.,1.),4.);
  body=mix(body,vec3(.81,.92,1.),fresnel*.58);
  
  float glint=band(p.y-.22*p.x+slot,7.,.025,.8);
  body+=key*vec3(.89,.95,1.)+glint*vec3(.03,.09,.17);
  body+=band(.15*p.x+y,1.12,.01,.34)*vec3(.085,.12,.14)*face;
  body+=band(.06*p.x+.73*y,-.61,.03,.34)*vec3(.055,.35,.36)*(1.-face);
  body*=1.-.27*band(.05*p.x+.58*y,-.34,.062,.12)*face;
  body=mix(body,vec3(.05,.24,.61),.41*(1.-face)*band(p.z,1.8,.045,.33));
  body+=vec3(.19,.36,.45)*band(p.z,-1.82,.01,.13)*(1.-face);
  body+=vec3(.055,.17,.23)*band(p.z,1.6,.01,.18)*(1.-face);
  body*=1.-.32*band(p.x,-2.7,.025,.14)*face;
  body*=1.-.12*band(p.x,2.61,.07,.14)*face;
  body+=vec3(.037,.08,.12)*band(p.x,-2.47,.025,.13)*face;
  body+=vec3(.087,.21,.29)*band(p.x,2.27,.01,.13)*face;
  body+=vec3(.02,.07,.11)*band(p.x,1.92,.04,.17)*face;
  body*=1.-.32*band(p.y,height-.28,.07,.15)*face;
  body+=vec3(.08,.21,.35)*band(p.y,-height+.39,.06,.11)*face;
  vec3 edge=box-abs(p);
  float bevel=min(min(edge.x+edge.z,edge.y+edge.z),edge.x+edge.y);
  body+=vec3(.87,.94,1.)*(1.-smoothstep(.015,.15,bevel))*(.27+.65*abs(l.y)+.5*abs(l.x));
  body+=vec3(.23,.28,.33)*band(p.y-.41*p.x+slot*3.,sweep*19.,.08,1.6);
  mask=smoothstep(0.,.13,leave-hit);
  ink=clamp(body,0.,1.);
 }
 mat2 turn(float x){float s=sin(x),c=cos(x);return mat2(c,s,-s,c);}
 void main(){
  vec2 uv=(gl_FragCoord.xy-.5*viewport)*42./viewport.x;
  vec3 eye=vec3(0.,0.,106.),ray=normalize(vec3(uv,-106.));
  eye.zy=turn(motion.y)*eye.zy;ray.zy=turn(motion.y)*ray.zy;
  eye.zx=turn(motion.x)*eye.zx;ray.zx=turn(motion.x)*ray.zx;
  float t=motion.z;
  prism(eye,ray,vec3(-9.5-1.9*t,-4.5*t,1.5*t),7.5,-1.);
  prism(eye,ray,vec3(-.5+.8*t,2.4*t,-4.*t),13.5,0.);
  prism(eye,ray,vec3(8.5+t,3.*t,1.5*t),10.5,1.);
  vec2 floorUV=(uv+vec2(1.5,15.1))/vec2(8.,.88);
  float shade=(.128-.07*t)*exp(-dot(floorUV,floorUV));
  gl_FragColor=mix(vec4(vec3(.03,.16,.43)*shade,shade),vec4(ink,1.),mask);
 }`;

 const art=page.querySelector('.pp-crystal'),canvas=art.querySelector('canvas');
 if(!window.WebGLRenderingContext)return;
 const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false});
 if(!gl)return;
 const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
 let program,viewport,motion;
 function compile(type,src){
  const shader=gl.createShader(type);
  gl.shaderSource(shader,src);gl.compileShader(shader);
  gl.attachShader(program,shader);gl.deleteShader(shader);
 }
 function init(){
  program=gl.createProgram();
  compile(gl.VERTEX_SHADER,vert);compile(gl.FRAGMENT_SHADER,frag);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))return false;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const pos=gl.getAttribLocation(program,'pos');
  gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
  viewport=gl.getUniformLocation(program,'viewport');motion=gl.getUniformLocation(program,'motion');
  return true;
 }
 if(!init())return;
 let frame=0,visible=true,ready=true,elapsed=0,last=0,x=0,y=0,tx=0,ty=0;
 const duration=2200;
 function request(){
  if(!frame&&ready&&visible&&!document.hidden)frame=requestAnimationFrame(draw);
 }
 function draw(now){
  frame=0;
  if(!ready||!visible||document.hidden){last=0;return}
  const dt=last?Math.min(now-last,80):16;
  last=now;
  if(reduce.matches){elapsed=duration;tx=ty=x=y=0}
  elapsed=Math.min(duration,elapsed+dt);
  const t=elapsed/duration,slide=(1-t)**4,sweep=t*t*(3-2*t);
  const follow=1-Math.exp(-dt/110);
  x+=follow*(tx-x);y+=follow*(ty-y);
  const moving=elapsed<duration||Math.abs(tx-x)+Math.abs(ty-y)>.002;
  // Use a higher sampling density on the resting frame. No idle render loop.
  const w=art.clientWidth,h=art.clientHeight;
  if(!w||!h)return;
  const width=Math.min(moving?960:1680,Math.ceil(w*(moving?Math.min(1.7,devicePixelRatio):Math.max(2.5,devicePixelRatio))));
  const height=Math.round(width*h/w);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
  gl.viewport(0,0,width,height);
  gl.uniform2f(viewport,width,height);
  gl.uniform4f(motion,.34+.24*slide+.14*x,.19+.12*slide-.085*y,slide,2*sweep-1+.08*x);
  gl.drawArrays(gl.TRIANGLES,0,3);
  if(canvas.hidden){canvas.hidden=false;art.querySelector('svg').setAttribute('hidden','')}
  if(moving)request();else last=0;
 }
 art.addEventListener('pointermove',e=>{
  if(reduce.matches||e.pointerType!=='mouse')return;
  const box=art.getBoundingClientRect();
  tx=2*(e.clientX-box.left)/box.width-1;ty=2*(e.clientY-box.top)/box.height-1;request();
 });
 art.addEventListener('pointerleave',()=>{tx=ty=0;request()});
 canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault();ready=false;canvas.hidden=true;art.querySelector('svg').removeAttribute('hidden');
 });
 canvas.addEventListener('webglcontextrestored',()=>{ready=init();request()});
 if(window.IntersectionObserver)new IntersectionObserver(([entry])=>{
  visible=entry.isIntersecting;last=0;request();
 }).observe(art);
 if(window.ResizeObserver)new ResizeObserver(request).observe(art);
 else window.addEventListener('resize',request);
 reduce.addEventListener?.('change',request);
 document.addEventListener('visibilitychange',request);
 request();
})();
