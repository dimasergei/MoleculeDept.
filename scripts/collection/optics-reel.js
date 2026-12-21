/* Directional light studies for the photographic spreads. The caller owns
   the 9-second clock, visibility and motion preferences. Each plate retains
   its own coordinates even when cropped for a portrait presentation. */
(() => {
 'use strict';
 const vertex='attribute vec2 v;void main(){gl_Position=vec4(v,0.,1.);}';
 const optics=`
 precision highp float;
 uniform sampler2D plate;
 uniform vec2 viewport;
 uniform vec4 crop;
 uniform float phase;
 const float tau=6.2831853072;
 const vec3 white=vec3(1.);
 float a,s,c,e;
 float sq(float x){return x*x;}
 float bell(float x,float width){return exp2(-sq(x/width));}
 float cut(float x,float lo,float hi,float w){
  return smoothstep(lo-w,lo+w,x)*(1.-smoothstep(hi-w,hi+w,x));
 }
 float luma(vec3 x){return dot(x,vec3(.23,.70,.07));}
 vec3 expose(vec3 film,vec3 source){
  // The brighter the emulsion, the smaller the remaining highlight headroom.
  return film+(1.-film)*(1.-exp2(-max(source,vec3(0.))));
 }
 vec3 samplePlate(vec2 uv){vec3 f=texture2D(plate,uv).rgb;return f*f;}
 vec2 local(vec2 p,vec2 axis){
  return vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
 }
 float glint(vec2 p,float r){
  return bell(length(p),r)*.8+bell(length(p),r*3.)*.115;
 }
 // Half-vector of a strip light reflected by a cylindrical surface.
 float strip(float x,float angle,float size){
  float cosine=sqrt(max(.0,1.-x*x));
  float d=x*cos(angle)-cosine*sin(angle);
  return bell(d,size)*cut(x,-.975,.975,.05);
 }
 float rangeGate(float d,float size){return 1.-smoothstep(.6*size,size,abs(d));}
 `;

 const plates={
  // Trace the entrance ray, the two bevels, four outgoing rays, and their
  // contact-plane reflections separately. Dispersion fans out after exit.
  'reading-coa':`
  vec3 study(vec2 p,vec3 f){
   vec2 tip=vec2(573.,206.),q=p-tip;
   vec3 blue=vec3(.69,.86,1.),warm=vec3(1.,.88,.71);
   float u=dot(p-vec2(510.,160.),vec2(.934,-.357));
   vec3 light=blue*(.29+.26*s)*bell(u,7.)*cut(p.y,-60.,149.,14.);
   float d=p.x-491.-97.*s;
   float nearEdge=p.x-520.+.566*(p.y-115.);
   float farEdge=p.x-521.-.558*(p.y-115.);
   float bevel=bell(nearEdge-8.,7.)+bell(farEdge+4.,6.);
   float gate=cut(p.y,114.,335.,5.);
   float face=(.35+.65*bell(p.y-233.,92.))*gate;
   light+=blue*bevel*face*bell(d,53.)*.66;
   light+=mix(warm,blue,.5+.5*c)*glint(p-vec2(505.,158.),7.+3.*c)*(.55+.5*c);
   light+=blue*glint(q,8.+3.*s)*(.49+.44*s);
   if(q.x>0.){
    vec3 rays=vec3(0.);
    for(int i=0;i<4;i++){
     float j=float(i),slope=-.226+.178*j+.017*j*j;
     float r=q.y-q.x*slope;
     float t=.5+.5*sin(a-j*.68);
     float radius=1.9+.024*q.x;
     float spread=q.x*(.009+.013*t);
     vec3 fringe=vec3(bell(r-spread,radius),bell(r,radius),bell(r+spread,radius));
     rays+=(.065+.58*t*t)*fringe+.07*bell(r,radius*2.5)*t;
    }
    light+=rays*smoothstep(0.,35.,q.x);
   }
   float y=p.y-341.;
   float reflection=bell(p.x-640.+y*.61-y*.11*s,8.+.32*abs(y));
   float floorCut=smoothstep(335.,360.,p.y);
   light+=blue*reflection*floorCut*(.16+.14*cos(a-.8));
   light+=warm*glint(p-vec2(588.,316.),9.)*(.23+.22*sin(a-1.));
   return expose(f*(.72+.24*c+.42*bell(d,64.)),light);
  }`,

  // Perspective water surface. The shallow wavefront propagates across
  // the table, with a smaller inverted image inside the hanging lens.
  'cellular-longevity':`
  vec3 study(vec2 p,vec3 f){
   vec2 d=p-vec2(521.,245.);
   float r=length(d)/69.;
   vec3 blue=vec3(.055,.65,1.);
   vec3 light=vec3(0.);
   if(p.y>287.){
    float y=p.y-342.;
    vec2 pool=vec2(d.x,6.1*y)/(1.+.0055*y);
    float z=length(pool);
    float trough=z*.054-2.*a+sin(z*.018-a)*.63;
    float crest=bell(sin(trough*.5),.25);
    float caustic=bell(sin(trough*.5),.072);
    float fall=smoothstep(294.,337.,p.y)*smoothstep(48.,105.,z);
    float falloff=bell(z-160.,175.);
    float incoming=bell(d.x+33.*s,21.+.014*z);
    f*=1.+fall*.28*cos(trough);
    light+=blue*fall*(.15*incoming+.088*crest+.28*caustic*falloff)*(.53+1.38*luma(f));
   }
   if(r<1.03){
    float z=sqrt(max(0.,1.-r*r));
    vec3 normal=vec3(d/69.,z);
    vec3 ray=refract(vec3(0.,0.,-1.),normal,.751);
    vec2 v=normal.xy+ray.xy*(1.8+z);
    float fold=sin(9.*v.y+.83*sin(8.*v.x+a)+a);
    float sparkle=pow(max(dot(normal,normalize(vec3(-.52+.23*s,-.61,.54))),0.),110.);
    light+=(.62*white*sparkle+blue*bell(fold,.13)*.15)*rangeGate(r,1.02);
   }
   light+=white*(.28+.26*c)*glint(p-vec2(485.,190.),10.);
   light+=white*(.21+.18*s)*glint(p-vec2(556.,294.),8.);
   float pipe=bell(p.x+.74*p.y-647.-35.*c,24.);
   light+=vec3(.6,.84,1.)*pipe*smoothstep(.1,.65,luma(f))*.52;
   return expose(f,light);
  }`,

  // Ice, the satin barrel and its chrome gasket respond at three depths.
  'cold-chain':`
  vec3 study(vec2 p,vec3 f){
   vec2 d=local(p-vec2(514.,231.),vec2(.651,-.759));
   float x=d.y/69.;
   float tube=cut(x,-1.,1.,.1)*cut(d.x,-245.,256.,12.);
   float roll=-.45+.57*s;
   float edge=strip(x,roll,.21);
   float ice=bell(d.y+160.-250.*sin(a+.7)-d.x*.28,112.);
   float sweep=bell(d.x-199.*sin(a-1.),91.);
   float energy=luma(f);
   float w=bell(d.x-188.,7.);
   vec3 glow=vec3(.64,.85,1.)*tube*edge*(.058+sweep*.085+w*.5);
   glow+=vec3(.57,.89,1.)*(1.-tube)*ice*(.03+energy*.65);
   glow+=vec3(.8,.92,1.)*sweep*energy*energy*.58;
   return expose(f*(.80+.32*ice+.19*sweep),glow);
  }`,

  // The amber cylinders concentrate a window light on the lower step.
  'recovery-protocol':`
  vec3 vial(vec2 d,float roll){
   float tube=cut(d.x,-44.,44.,3.)*cut(d.y,-174.,10.,12.);
   float steel=strip(d.x/43.,roll,.148)*tube;
   float meniscus=bell(d.y+42.,5.)+bell(d.y-3.,4.);
   float z=-d.x;
   float y=d.y-z*(.24+.032*roll);
   float table=cut(z,36.,159.,20.)*rangeGate(y,25.);
   float rays=bell(y,2.8)+bell(y,9.)*.49;
   float focus=bell(z-87.-22.*roll,36.);
   vec3 amber=vec3(1.,.39,.035);
   return steel*(vec3(.27,.19,.1)+meniscus*amber*.63)
      +amber*table*focus*rays*(.89+.5*roll);
  }
  vec3 study(vec2 p,vec3 f){
   float sun=bell(p.x+.44*p.y-689.-251.*s,209.);
   vec3 glow=vial(p-vec2(526.,272.),-.22+.69*sin(a-.7));
   float occlusion=cut(p.x,482.,570.,3.)*cut(p.y,95.,275.,9.);
   glow+=vial(p-vec2(595.,235.),.17+.59*s)*(1.-occlusion)*.74;
   glow+=vec3(.19,.086,.026)*sun*smoothstep(.13,.75,luma(f));
   return expose(f*(.81+.36*sun),glow);
  }`,

  // A light card rack across the specular cone. The photographed water
  // itself carries the fine spray pattern, down to the smallest drops.
  'focus-stack':`
  vec3 study(vec2 p,vec3 f){
   float x=p.x-540.,h=158.-p.y;
   float cone=bell(x/(12.+max(h,0.)),.44)*smoothstep(-2.,18.,h);
   float key=bell(h-79.-81.*s,43.);
   float skim=bell(x-100.*c,.29*abs(h)+30.);
   float bright=smoothstep(.26,.74,luma(f));
   float spray=cone*(.35+.29*cos(h*.071-2.*a));
   vec3 whiteLight=vec3(.83,.94,1.);
   vec3 light=whiteLight*(.37*spray*key+.36*skim*bright);
   float bottle=smoothstep(152.,182.,p.y)*smoothstep(.3,.48,luma(f));
   light+=bottle*vec3(.95,.83,.69)*bell(x+24.-68.*s,20.)*.34;
   return expose(f*(.88+.14*skim+cone*(.38*key-.12)),light);
  }`,

  // Two satin-metal studies. The reflected strip tracks around the barrel
  // as it travels across the underlying fluted aluminium in the first.
  'metabolic-architecture':`
  vec3 study(vec2 p,vec3 f){
   vec2 d=local(p-vec2(251.,404.),vec2(.793,-.609));
   float x=d.y/(14.+.021*d.x);
   float pen=cut(d.x,0.,598.,6.)*cut(x,-1.,1.,.075);
   float travel=bell(d.x-298.-281.*sin(a-.4),117.);
   float rolled=strip(x,-.44+.42*s,.21);
   float slit=bell(d.y+89.-215.*s-.17*d.x,59.);
   float lit=smoothstep(.14,.7,luma(f));
   vec3 halo=vec3(.81,.91,1.)*slit*lit*(1.-pen)*.36;
   halo+=vec3(1.,.98,.94)*pen*(rolled*.99+lit*.32)*(.41+travel*.78);
   return expose(f*(.77+.18*slit+.25*travel),halo);
  }`,
  'micro-dosing':`
  vec3 study(vec2 p,vec3 f){
   vec2 d=local(p-vec2(571.,212.),vec2(.943,.333));
   float x=d.x/155.;
   float bright=luma(f);
   float roll=-.14+.74*s;
   float wide=strip(x,roll,.19);
   float narrow=strip(x,roll+.1,.043);
   float band=cut(d.y+x*x*22.,-56.,61.,8.);
   float steel=mix(.39,.88,band);
   float window=bell(d.x+31.,27.)*smoothstep(73.,190.,d.y);
   vec3 frosty=vec3(.74,.84,1.);
   vec3 light=frosty*steel*(wide*.44+narrow*.83)*(.043+1.66*bright);
   light+=window*vec3(.62,.8,1.)*bell(d.y-171.-88.*c,13.)*.22;
   float edge=bell(d.x-153.+4.*s,3.5)*cut(d.y,-201.,168.,49.);
   light+=vec3(.56,.003,.002)*edge*(.47+.41*sin(a-.5));
   return expose(f*(.74+.27*wide+.18*band),light);
  }`,

  // Late light passes through a defocused branch above the linen.
  'gut-inflammation':`
  float leaf(vec2 p,float angle,float scale){
   vec2 r=local(p,vec2(cos(angle),sin(angle)));
   return 1.-smoothstep(.38,1.35,length(r/vec2(65.,19.)/scale));
  }
  vec3 study(vec2 p,vec3 f){
   float d=bell((p.x-564.)/124.,1.)*bell((p.y-191.)/140.,1.);
   vec2 localP=p+vec2(21.*s+8.*cos(2.*a),12.*c)*(1.-.52*d);
   float upper=leaf(localP-vec2(529.,99.),-.67+.13*s,1.52);
   upper+=leaf(localP-vec2(604.,62.),.32+.14*c,1.);
   upper+=leaf(localP-vec2(729.,149.),1.1-.1*s,1.82);
   float soft=leaf(localP-vec2(365.,257.),-1.1+.09*c,2.7);
   soft+=leaf(localP-vec2(692.,393.),-.84+.1*s,2.9);
   float sun=bell(p.x+.38*p.y-573.+173.*s,151.);
   float shade=min(1.,upper+.87*soft);
   vec3 light=vec3(1.,.69,.32)*sun*smoothstep(.10,.54,luma(f))*.26;
   return expose(f*(.86+.24*sun),light)*(1.-shade*.32);
  }`,

  // Three frosted shoulders, silver caps, grosgrain box and silk ribbon.
  'winter-edit':`
  vec3 study(vec2 p,vec3 f){
   vec2 d=local(p-vec2(543.,215.),vec2(.983,-.182));
   float lum=luma(f);
   vec3 light=vec3(0.);
   for(int i=0;i<3;i++){
    float j=float(i)-1.;
    float x=(d.x-j*89.-d.y*.118)/30.;
    float mask=cut(d.y,-80.,52.,7.);
    float roll=-.19+.55*sin(a-j*.66);
    float cap=bell(d.y+65.,10.);
    float glint=strip(x,roll,.22)*cap+strip(x,roll,.52)*.12;
    light+=mask*vec3(1.,.91,.77)*glint*(.16+lum*.77);
   }
   float pen=bell(d.y-76.,8.)*cut(d.x,-107.,143.,16.);
   light+=vec3(1.,.93,.78)*pen*bell(d.x-135.*s,24.)*.47*smoothstep(.008,.6,lum);
   float silk=bell(p.y+.5*p.x-523.-237.*cos(a-.2),107.);
   float fabric=smoothstep(.004,.10,f.g-f.r);
   light+=vec3(.10,.54,.34)*silk*fabric*.49;
   return expose(f*(.87+.37*silk),light);
  }`
 };
 // The short essays use the same studio with separate, measured light cues.
 // Values are focal point, dolly travel, azimuth and light temperature.
 const cues={
  'reading-coa':[.68,.50,.057],
  'cellular-longevity':[.64,.48,.060],
  'focus-stack':[.69,.42,.068],
  'cold-chain':[.61,.48,.055],
  'recovery-protocol':[.67,.54,.062],
  'gut-inflammation':[.70,.40,.043],
  'metabolic-architecture':[.59,.54,.050],
  'micro-dosing':[.71,.49,.065],
  'winter-edit':[.68,.48,.052],
  silver: [.54,.51,.057,-.55,-.38],
  barcode:[.62,.45,.046, .12,-.13],
  transit:[.50,.40,.052,1.17, .42],
  serial: [.46,.51,.045,-.76, .17],
  blue:   [.61,.47,.066, .76,-.64],
  cells:  [.52,.49,.068,-.92,-.47],
  parcel: [.63,.41,.049, .48, .55],
  chart:  [.52,.46,.042,-.31,-.25],
  vials:  [.58,.43,.050,-.73, .32],
  layers: [.47,.52,.055, .60,-.21],
  prism:  [.56,.52,.061, .36,-.25],
  amber:  [.61,.45,.058,1.02, .72]
 };
 const names=['a-case-for-nine','fifteen-reports-one-code','the-first-day-in-transit',
  'the-last-six-characters','two-letters-after-ghk','the-cell-that-wanted-a-number',
  'the-address-on-the-box','a-chart-without-its-caption','two-vials-one-frame',
  'the-fourth-line','the-comma-and-the-decimal','the-two-copies-of-final'];
 const keys=['silver','barcode','transit','serial','blue','cells','parcel','chart','vials','layers','prism','amber'];
 const softbox=`
 uniform vec2 lamp;
 vec3 study(vec2 p,vec3 f){
  vec2 q=(p-vec2(400.,225.))*vec2(1.,1.33);
  vec2 v=local(q,vec2(cos(lamp.x),sin(lamp.x)));
  float d=v.x-(.13+.045*s)*v.y-302.*sin(a+.35*lamp.y);
  float key=bell(d,151.);
  float rim=bell(d+42.,22.);
  float l=luma(f);
  vec3 card=vec3(.87,.90,.94)+lamp.y*vec3(.21,.018,-.29);
  vec3 bounce=card*(.3*key+.23*rim)*smoothstep(.08,.7,l);
  return expose(f*(.83+.28*key+.11*bell(d+288.,139.)),bounce);
 }`;
 const print=`
 uniform vec3 camera;
 void main(){
  a=phase*tau;
  c=cos(a);s=sin(a);e=.5-.5*c;
  vec2 ndc=gl_FragCoord.xy/viewport;
  vec2 frame=vec2(ndc.x,1.-ndc.y)*crop.xy+crop.zw;
  // Intersect with a fixed focal plane. Move the nodal point in a
  // shallow arc about the subject. The plate stays planar to the edges.
  vec3 ray=vec3(frame-camera.xy,1.);
  vec3 origin=vec3(camera.xy+e*vec2(s*.012,sin(2.*a)*.006),camera.z*e);
  vec2 uv=origin.xy+ray.xy*(1.-origin.z)/ray.z;
  vec3 f=samplePlate(uv);
  vec3 result=study(uv*vec2(800.,450.),f);
  // At the loop seam the original still and the film coincide.
  float fade=smoothstep(.0,.17,e);
  gl_FragColor=vec4(sqrt(clamp(mix(f,result,fade),.0,1.)),1.);
 }`;

 const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
 function mount(canvas,slug,image){
  if(!canvas||!image||!canvas.getContext)return null;
  const key=keys[names.indexOf(slug)]||slug;
  const cue=Object.prototype.hasOwnProperty.call(cues,key)?cues[key]:[.5,.5,.05,.34,-.25];
  const study=Object.prototype.hasOwnProperty.call(plates,key)?plates[key]:softbox;
  let gl,program,buffer,texture,clock,view,frame,edge;
  let disposed=false,failed=false,lost=false,ready=false,prior=-1,time=0;
  let cssW=0,cssH=0,density=0;
  function release(){
   if(gl&&!lost){
    if(texture)gl.deleteTexture(texture);
    if(buffer)gl.deleteBuffer(buffer);
    gl.useProgram(null);
    if(program)gl.deleteProgram(program);
   }
   texture=buffer=program=null;
   ready=false;
  }
  function compile(type,source){
   const shader=gl.createShader(type);
   gl.shaderSource(shader,source);
   gl.compileShader(shader);
   gl.attachShader(program,shader);
   gl.deleteShader(shader);
  }
  function initialize(){
   const options={alpha:true,antialias:false,depth:false,stencil:false,powerPreference:'low-power'};
   gl=canvas.getContext('webgl2',options)||canvas.getContext('webgl',options);
   if(!gl||!gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision)return false;
   edge=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE));
   program=gl.createProgram();
   compile(gl.VERTEX_SHADER,vertex);
   compile(gl.FRAGMENT_SHADER,optics+study+print);
   gl.linkProgram(program);
   if(!gl.getProgramParameter(program,gl.LINK_STATUS))return false;
   gl.useProgram(program);
   buffer=gl.createBuffer();
   gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
   gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
   const location=gl.getAttribLocation(program,'v');
   gl.enableVertexAttribArray(location);
   gl.vertexAttribPointer(location,2,gl.FLOAT,false,0,0);
   const uniform=k=>gl.getUniformLocation(program,k);
   view=uniform('viewport');clock=uniform('phase');frame=uniform('crop');
   gl.uniform3f(uniform('camera'),cue[0],cue[1],cue[2]);
   if(study===softbox)gl.uniform2f(uniform('lamp'),cue[3],cue[4]);
   gl.uniform1i(uniform('plate'),0);
   return true;
  }
  function fail(){
   if(lost||disposed)return false;
   failed=true;
   release();
   // An empty transparent backing store reveals the original still.
   canvas.width=1;canvas.height=1;
   return false;
  }
  function upload(){
   if(image.complete===false)return false;
   if(!image.naturalWidth||!image.naturalHeight)return fail();
   if(Math.max(image.naturalWidth,image.naturalHeight)>edge)return fail();
   texture=gl.createTexture();
   const target=gl.TEXTURE_2D;
   gl.bindTexture(target,texture);
   gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
   gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
   gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
   // Mip levels keep fine knurling and silk weave stable during the
   // moving crop. WebGL 1 cannot mipmap these non-power-of-two plates.
   if(gl.texStorage2D&&gl.generateMipmap){
    gl.generateMipmap(target);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   }
   if(gl.getError()!==gl.NO_ERROR)return fail();
   ready=true;
   return true;
  }
  function resize(w,h,r){
   cssW=w;cssH=h;density=r;
   const ratio=Math.min(Math.max(r,1.35),2.5,2688/w,2260/h,edge/w,edge/h,Math.sqrt(3180000/(w*h)));
   canvas.width=Math.max(1,Math.round(w*ratio));
   canvas.height=Math.max(1,Math.round(h*ratio));
   gl.viewport(0,0,canvas.width,canvas.height);
   gl.uniform2f(view,canvas.width,canvas.height);
   const style=getComputedStyle(image);
   const [x,y]=(style.objectPosition||'50% 50%').split(/\s+/);
   const place=n=>n?.endsWith('%')?clamp(parseFloat(n)/100,0,1):.5;
   const iw=image.naturalWidth,ih=image.naturalHeight;
   const scale=Math.max(w/iw,h/ih);
   const sw=w/(iw*scale),sh=h/(ih*scale);
   gl.uniform4f(frame,sw,sh,(1.-sw)*place(x),(1.-sh)*place(y));
  }
  function draw(progress){
   if(disposed||failed||lost)return false;
   time=Number.isFinite(progress)?clamp(progress,0,1):0;
   const w=canvas.clientWidth,h=canvas.clientHeight,r=window.devicePixelRatio||1;
   if(!w||!h)return false;
   try{
    if(!ready&&!upload())return false;
    if(w!==cssW||h!==cssH||r!==density)resize(w,h,r);
    else if(prior===time)return true;
    prior=time;
    gl.uniform1f(clock,time);
    gl.drawArrays(gl.TRIANGLES,0,3);
    return true;
   }catch{return fail()}
  }
  function interrupt(event){
   event.preventDefault();
   lost=true;release();prior=-1;
  }
  function restore(){
   if(disposed||failed)return;
   lost=false;cssW=cssH=0;
   try{if(initialize())draw(time);else fail()}catch{fail()}
  }
  function destroy(){
   if(disposed)return;
   disposed=true;
   canvas.removeEventListener('webglcontextlost',interrupt);
   canvas.removeEventListener('webglcontextrestored',restore);
   release();
   canvas.width=canvas.height=1;
   gl=null;
  }
  try{
   if(!initialize()){release();return null}
  }catch{release();return null}
  canvas.addEventListener('webglcontextlost',interrupt);
  canvas.addEventListener('webglcontextrestored',restore);
  return {draw,destroy,get failed(){return failed}};
 }
 window.PureReel={mount};
})();
