/* Physical material studies behind the ten family turntables.
 * One full-screen triangle, no external textures, and no independent clock.
 * Coordinates follow the optical center and view width of the packaging.
 * All domains are continuous so scrubbing in either direction retraces a shot.
 */
(()=>{
 'use strict';
 const vertex='attribute vec2 v;void main(){gl_Position=vec4(v,0.,1.);}';
 const studio=`
 precision highp float;
 uniform vec2 viewport;
 uniform float phase,noteLine;
 float pixel;
 float gauss(float x){return exp2(-x*x);}
 float gleam(float d,float softness){return gauss(d/max(softness,pixel));}
 float fall(float x,float a,float b){return 1.-smoothstep(a,b,x);}
 float box(float x,float lo,float hi,float softness){
  return smoothstep(lo-softness,lo+softness,x)*fall(x,hi-softness,hi+softness);
 }
 float sq(float x){return x*x;}
 mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
 float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
 }
 float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
 }
 const vec3 white=vec3(1.);
 `;
 const scenes={
 // Translucent pearlescent film. Three curved, overlapping layers with
 // moving warm and violet cards reflecting at grazing incidence.
 Shop:`
 const vec3 paper=vec3(1.,.975,.967);
 vec3 fold(vec3 c,vec2 q,float f,float k,float a,float depth,vec3 shade,vec3 rim){
  float axis=q.y+f;
  float x=q.x+.13*sin(k+q.y*2.);
  float d=axis-.17*sin(x*3.+k)-x*x*a;
  float light=.5+.5*cos(x*3.4+k*.82);
  float thin=.65+.35*light;
  float u=d/thin;
  vec3 color=mix(shade,rim,smoothstep(-.1,.4,u));
  color=mix(color,white,.089+.485*light*gleam(u-.28,.36));
  color*=1.-.27*gleam(u-.024,.06)*(1.-light);
  color+=vec3(.38,.34,.33)*gleam(u-.117,.047);
  color+=vec3(.35,.31,.24)*gleam(u-.05,.008);
  color+=vec3(.7,.8,.95)*gleam(u,.003+depth*.3);
  color+=vec3(.28,.15,.20)*gleam(u-.33+.10*light,.053);
  color*=.946-.076*gleam(u-.18,.013);
  c=mix(c,shade,.29*gleam(u+.018,.145+depth));
  return mix(c,color,smoothstep(-depth-pixel,pixel+depth,d)*(.74+.22*light));
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.48-.35*t)*p;
  float a=t*2.4-.7;
  vec3 c=mix(paper,vec3(1.,.714,.566),.74*gleam(q.y+.6,.53));
  c=fold(c,q,.53,a+1.9,-.23,.026,vec3(1.,.56,.275),vec3(.972,.4,.475));
  c=fold(c,q,.30,a-.8,-.36,.007,vec3(.934,.235,.42),vec3(.328,.197,.814));
  c=fold(c,q,.02,a-.9,-.205,.001,vec3(.44,.17,.76),vec3(.927,.42,.684));
  c=fold(c,q,-.14,a-.65,-.14,.004,vec3(1.,.454,.269),vec3(.998,.762,.62));
  return mix(c,paper,.56*smoothstep(.22,.8,q.y));
 }
 `,
 // The shoulder of one large optical glass cylinder is just outside
 // the focus plane. Reflected strip lights follow its curved surface.
 Peptides:`
 const vec3 paper=vec3(.975,.979,.986);
 const vec3 steel=vec3(.255,.358,.465);
 const vec3 ice=vec3(.668,.814,.924);
 vec3 edgeLight(vec2 p,float d,float soft,float key,float bend){
  float u=max(d,0.);
  float n=sqrt(u*(2.+u))/(1.+u);
  float reflection=2.*n*n-1.;
  float caustic=gleam(reflection+.76-.095*key,.068+soft*5.);
  float strip=gleam(reflection+.34-.23*key,.38);
  float flag=gleam(reflection+.915+.02*key,.114+soft*4.);
  vec3 surface=mix(vec3(.62,.72,.81),paper,.24+.72*strip);
  surface=mix(surface,steel,flag*.65);
  surface+=vec3(.28,.32,.35)*caustic;
  surface+=vec3(.17,.14,.11)*gleam(d-.009,soft+.008);
  surface-=vec3(.23,.22,.19)*gleam(d-.024,soft+.009);
  surface+=vec3(.41,.36,.29)*gleam(d-.043,soft+.004)*bend;
  surface+=vec3(.31,.31,.28)*gleam(d,soft+.002);
  return mix(surface,paper,.08+.65*smoothstep(.1,.8,p.y));
 }
 vec3 film(vec2 p,float t){
  float dolly=smoothstep(.0,.48,t)*fall(t,.49,.99);
  float slide=smoothstep(0.,1.,t);
  float key=sin(t*4.65-.88);
  // The paired contours are the inside and outside walls of the
  // same glass. Keep their lower edges in the soft cyclorama.
  vec2 q=rot(.49-.34*slide)*p;
  float arc=.431+.044*slide-.185*dolly+.29*q.y*q.y;
  float d=q.x-arc;
  float soft=.002+.003*dolly+.020*sq(q.y+.27);
  float streak=gleam(q.x+.66-.36*key+.046*q.y,.17+.21*slide);
  vec3 c=mix(paper,ice,.62*gleam(q.x-.42,.96)*(.64-.34*p.y));
  c-=vec3(.266,.212,.158)*gleam(d+.027,.24);
  c+=vec3(.12,.129,.125)*gleam(d+.084,.094);
  c-=vec3(.087,.078,.056)*streak;
  c+=.125*gleam(q.x+.42-.34*key,.153);
  vec3 rim=edgeLight(p,d,soft,key,.72+.27*cos(5.*q.y+3.*t));
  c=mix(c,rim,smoothstep(-soft,soft,d));
  // One transmitted ribbon of light tracks across the curved wall
  // and spreads out when it reaches the satin floor.
  float x=q.x+.44+.15*q.y*q.y+.3*key;
  c=mix(c,steel,.33*gleam(x,.125));
  c+=vec3(.13,.14,.15)*gleam(x+.084,.033+.075*abs(q.y-.04));
  float inner=x+.067+.039*sq(q.y-.24);
  float blur=.004+.024*abs(q.y-.35)+.018*(1.-dolly);
  c-=vec3(.15,.127,.102)*gleam(inner,blur*2.);
  c+=vec3(.21,.225,.235)*gleam(inner-.034,blur+.003);
  c+=vec3(.182,.17,.149)*gleam(inner-.077,blur+.001);
  c+=vec3(.228,.235,.24)*gleam(d+.015,.002+soft);
  float horizon=.237-.042*dolly;
  vec3 floorTint=mix(paper,ice,.43*gleam(p.y-horizon,.4));
  floorTint+=.108*gleam(p.x-.6+.54*slide,.43);
  floorTint-=vec3(.146,.112,.086)*gleam(p.y-.49-.08*p.x,.084);
  floorTint+=.112*gleam(p.y-.53-.05*p.x,.047);
  c=mix(c,floorTint,smoothstep(horizon-.14,horizon+.21,p.y));
  return c;
 }
 `,
 'GLP-1':`
 const vec3 paper=vec3(.966,.957,1.);
 vec3 optic(vec3 c,vec2 q,float a,float fl){
  q=rot(a)*q;
  q.x*=1.28;
  float l=length(q);
  float d=.588-l;
  float t=atan(q.x,q.y+.00001);
  float key=sin(t*2.+fl);
  float caustic=.5+.5*cos(3.*t+fl-.8);
  vec3 body=mix(vec3(.292,.144,.83),vec3(.6,.792,1.),.5+.5*key);
  c*=1.-vec3(.16,.21,.04)*gleam(d+.05,.092);
  vec3 lens=mix(body,vec3(.941,.921,.999),smoothstep(.014,.504,d));
  lens=mix(lens,vec3(.804,.716,.953),.44*caustic);
  lens+=vec3(.347,.302,.376)*gleam(d-.061,.025)*(.55+.45*key);
  lens-=vec3(.22,.26,.13)*gleam(d-.012,.013);
  lens+=vec3(.56,.49,.22)*gleam(d-.027,.005)*caustic;
  lens+=vec3(.27,.27,.41)*gleam(d-.032,.007)*caustic;
  lens+=.65*gleam(d,.004);
  lens+=vec3(.31,.33,.31)*gleam(d-(.09+.04*key),.076)*caustic;
  lens+=.22*gleam(d-.025,.017)*smoothstep(.3,.7,key);
  lens+=vec3(.2,.17,.10)*gleam(q.x+q.y*.66-.127,.12)*smoothstep(.02,.2,d);
  lens=mix(vec3(.935,.88,.951),lens,smoothstep(.016,.284,l));
  return mix(c,lens,.92*smoothstep(-pixel,pixel,d));
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.25-t*.6)*p;
  vec3 c=mix(paper,vec3(.743,.646,.99),.67*gleam(q.y+.3,.65));
  c=optic(c,q+vec2(.47,.25),-.39+t*.48,2.+3.*t);
  c=optic(c,q-vec2(.46,.17),.58-t*.23,1.3+t*1.45);
  c=optic(c,q,.24-.69*t,t*2.45);
  return c;
 }
 `,
 // A cut sapphire. Each band is one broad prism with a beveled leading
 // face, secondary reflection, reflected negative fill and cool rim.
 BluCu:`
 const vec3 paper=vec3(.924,.975,1.);
 vec3 sapphire(vec3 c,vec2 q,float a,float v,float x,float light){
  vec2 z=rot(a)*q+vec2(x,0.);
  float d=z.x/v;
  float y=z.y+light;
  float lightbox=gleam(y-.04,.49);
  float f=max(pixel/v, .003);
  float edge=gleam(d-.032,.022)+gleam(d-.958,.024);
  vec3 azure=mix(vec3(.004,.075,.286),vec3(.019,.364,.904),lightbox);
  vec3 blue=mix(azure,vec3(.14,.856,1.),.76*gleam(y-.058*d,.24));
  vec3 face=mix(blue,vec3(.564,.958,1.),.44*gleam(d+.19*y-.12,.36));
  face*=1.-.66*gleam(d+.36*y-.73,.31);
  face+=vec3(.042,.42,.69)*gleam(y+.42*d-.36,.18);
  face+=vec3(.33,.43,.41)*edge*lightbox;
  face+=vec3(.46,.76,.9)*gleam(d-.07,.01)*lightbox;
  face+=vec3(.5,.77,.93)*gleam(d-.835,.012)*(.5+.5*cos(y*4.));
  face*=1.-vec3(.63,.32,.12)*smoothstep(.09,.135,d);
  face+=vec3(.66,.84,1.)*gleam(d-.055,f)*(.003/f);
  face+=vec3(.62,.82,1.)*gleam(d-.953,max(.006,f))*min(1.,.006/f);
  face+=vec3(.38,.46,.55)*gleam(y+d*.54-.15,.041)*lightbox;
  float diagonal=y-.36*d;
  face=mix(face,vec3(.314,.763,1.),.46*smoothstep(.05,.055,diagonal));
  face+=vec3(.52,.61,.65)*gleam(diagonal-.05,.013);
  return mix(c,face,box(d,0.,1.,1.2*pixel/v)*.902);
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.64-.23*t)*p;
  q*=.92-.167*sin(t*3.14);
  float a=t*1.25-.66;
  vec3 c=mix(paper,vec3(.31,.725,.989),.83*gleam(q.x,.84));
  c=sapphire(c,q,-.32,.79,.88,a);
  c=sapphire(c,q,-.02,.39,.43,.62+a*.64);
  c=sapphire(c,q,.02,.81,.06,-a);
  c=sapphire(c,q,.42,.36,-.29,-a+.33);
  c=sapphire(c,q,-.13,.24,.64,.39-a*.92);
  c=sapphire(c,q,.054,.28,-.34,a-.11);
  return c;
 }
 `,
 // A burnished copper limb around a deep graphite disc. The key light
 // catches the turned edges one by one as the camera crosses the axis.
 CoreStack:`
 const vec3 paper=vec3(.038,.034,.047);
 vec3 limb(vec3 c,vec2 q,float radius,float t,float tone){
  q.y*=1.08;
  float d=length(q)-radius;
  float x=atan(q.x,-q.y);
  float glint=pow(.5+.5*sin(2.*x+t),6.);
  float l=.56+.44*cos(3.*x+t*.65);
  vec3 alloy=mix(vec3(1.,.331,.068),vec3(.612,.159,.61),tone);
  c+=alloy*.55*gleam(d,.126)*l;
  vec3 body=mix(vec3(.037,.028,.037),alloy,.16*sqrt(max(l,0.))*gleam(d,.19));
  c=mix(c,body,fall(d,-.01,.003));
  c+=alloy*(.44+.66*l)*gleam(d,.015);
  c+=vec3(1.,.54,.23)*gleam(d,.003)*l;
  c+=alloy*.69*gleam(d+.048,.023)*l;
  c+=alloy*.36*gleam(d+.074,.003)*l;
  c+=alloy*.21*gleam(d+.130,.015)*l;
  c+=vec3(.86,.68,.52)*gleam(d+.036,.003)*glint;
  c+=vec3(1.,.65,.29)*glint*gleam(d,.052);
  c+=vec3(.92,.41,.219)*glint*gleam(d,.146)*.37;
  return c;
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.47-.37*t)*p;
  q.x*=.92-.16*sin(3.14*t);
  vec3 c=vec3(.125,.041,.089);
  c+=vec3(.37,.112,.029)*gleam(length(q+vec2(.33,.42)),.79);
  c=limb(c,q+vec2(.083,.026),.88,t*4.1+.14,.56);
  c=limb(c,q-vec2(.028,.063),.683,t*3.53-.36,.73);
  c=limb(c,q,.482,t*3.66+.32,.11);
  c+=vec3(.15,.075,.054)*gleam(q.x+.5*q.y-.21+.51*t,.28);
  return c;
 }
 `,
 // The mist is a continuous field of vapor advected into a curved jet
 // with suspended microdroplets at three distances from the focal plane.
 NeuroMist:`
 const vec3 paper=vec3(.937,.978,1.);
 float curl(vec2 z){
  float v=.55*noise(z);
  z=rot(.872)*z*2.22+6.;
  v+=.246*noise(z);
  z=rot(1.462)*z*2.13;
  v+=.143*noise(z);
  return v+.061*noise(z*2.86);
 }
 float spray(vec2 st,float f,float scale,float b){
  vec2 local=st*scale;
  vec2 cell=floor(local);
  float seed=hash(cell+f);
  vec2 d=fract(local)-vec2(.21+.58*seed,.21+.58*hash(cell-f));
  float s=.016+.132*sq(seed);
  float r=length(d);
  float e=max(pixel*scale*.67,b);
  float drop=sq(s)/(sq(s)+sq(e));
  return drop*fall(r,s-e,s+e)*smoothstep(.54,.98,seed);
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.69+.15*sin(t*3.14))*p;
  float y=q.y-.122*sin(3.3*q.x+t*2.8)+.262*q.x*q.x;
  vec2 z=vec2(q.x-t*.78,y-t*.07);
  float v=curl(z*vec2(2.3,4.56));
  float w=curl(z*vec2(4.4,8.)+vec2(4.*v,2.7*v));
  float plume=(.32+.31*w+.25*v)*gleam(y-.027+.23*(v-.5),.245+.19*v);
  float stream=gleam(y-.047+.18*(w-.5),.071+v*.18);
  float scatter=spray(z*.77,1.74,16.,.113)*.71+spray(z,7.48,41.,.008)*.72+spray(z*1.25,4.12,76.,.05);
  vec3 c=mix(vec3(.734,.908,.988),vec3(.062,.315,.598),.953*gleam(q.y+.35,.74));
  c+=vec3(.145,.117,.104)*gleam(q.y+.63-.29*t,.29);
  c=mix(c,paper,plume*.71+stream*.28);
  c=mix(c,white,.5*stream*sq(w)+v*.48*gleam(y,.17));
  c+=scatter*vec3(.96,1.,1.)*gleam(y+.23,.45);
  c+=gleam(q.x+.33-.42*t,.247)*vec3(.087,.079,.074);
  return c;
 }
 `,
 BioCaps:`
 const vec3 paper=vec3(1.,.975,.938);
 vec3 gel(vec3 c,vec2 q,float a,float radius,float axial,float softness,float seed){
  vec2 w=rot(a)*q/radius;
  vec2 normal=vec2(w.x,w.y-clamp(w.y,-axial,axial));
  float dist=length(normal),d=1.-dist;
  float e=softness+pixel/radius;
  float caustic=gleam(d+.02,.20)*(.6+.4*cos(seed+2.5*w.y));
  c-=caustic*vec3(.03,.23,.31);
  if(d< -e)return c;
  float z=sqrt(max(0.,1.-dot(normal,normal)));
  float key=.5+.5*sin(w.y+seed);
  vec3 gold=mix(vec3(.694,.213,.015),vec3(1.,.60,.066),key);
  vec3 material=mix(gold,vec3(1.,.935,.710),smoothstep(.15,.985,z));
  material=mix(material,vec3(.832,.238,.006),.66*gleam(w.x-.723,.27+softness));
  material-=vec3(.164,.272,.051)*gleam(d-.065,.056+softness);
  material+=vec3(.249,.364,.296)*gleam(d-.23,.106+softness)*(.89+normal.y*.73);
  float strip=box(normal.x,-.89,-.725,.032+softness)*box(w.y,-1.48,.57,.21+softness);
  material+=vec3(.14,.26,.346)*strip;
  material+=vec3(.264,.384,.49)*gleam(normal.x+.64,.016+softness)*box(w.y,-1.2,.17,.114+softness);
  material+=vec3(.32,.46,.56)*gleam(d-.023,.012+softness)*key;
  material+=vec3(.26,.49,.26)*gleam(d-.046,.022+softness)*(.48+normal.x*.42);
  material+=vec3(.35,.46,.64)*gleam(dot(normal,vec2(.68,.73))+.83,.121+softness)*smoothstep(.11,.66,-normal.y);
  return mix(c,material,.927*smoothstep(-e,e,d));
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.68-.22*t)*p;
  q*=1.-.10*sin(3.14*t);
  vec3 c=mix(vec3(1.,.788,.425),paper,smoothstep(-.43,.69,q.x));
  c=gel(c,q-vec2(.54,.52-.17*t),-.15,.34,.91,.135,.67+t);
  c=gel(c,q+vec2(.48,-.45+t*.22),-.12,.365,.69,.014,1.86+t);
  c=gel(c,q-vec2(.161,-.47+t*.18),-.13,.329,.76,.002,.25+2.*t);
  c=gel(c,q+vec2(.61,.699-t*.17),-.19,.207,.91,.023,-.84+t);
  return c;
 }
 `,
 // A submerged light field. Reflections and projected caustics are
 // intentionally out of phase so water reads as a volume, not a pattern.
 HydraVeil:`
 const vec3 paper=vec3(.95,.994,.992);
 vec3 film(vec2 p,float t){
  vec2 q=rot(-.13+.15*t)*p;
  q.y*=1.29;
  float s=2.94*t;
  vec2 a=q*4.1+vec2(.19*s,-.21*s);
  a+=.434*sin(a.yx*1.21+vec2(s,.59*s));
  vec2 b=rot(.88)*a*1.49;
  b+=.32*sin(b.yx*1.66-vec2(.5*s,.84*s));
  vec2 c=rot(.67)*b*1.67;
  c+=.45*cos(c.yx+vec2(.33*s,.56*s));
  float body=.44*sin(a.x)+.36*cos(a.y)+.19*sin(b.x+b.y)+.11*sin(c.y);
  float bend=.73*sin(b.y)+.38*cos(b.x)+.22*sin(c.x-c.y);
  float curve=.62*sin(c.x)+.29*cos(c.y)+.12*cos(2.87*b.y);
  float r=length(vec2(p.x,p.y*2.18-.72));
  float rim=smoothstep(.27,.6,r)*fall(r,.92,1.43);
  float drift=cos(15.*r-s*1.56+body*1.53+.56*bend);
  float crest=gleam(curve+.73*bend+.51,.086)*(.38+.52*abs(bend));
  float caustic=gleam(bend+.8*body+.339,.074)*(.68+.32*curve);
  float beam=gleam(body*.52+curve+.91,.27)*.53;
  vec3 color=mix(vec3(.368,.786,.799),vec3(.929,.979,.984),.481+.31*body+.145*bend+.11*curve);
  color-=vec3(.144,.069,.04)*drift*rim;
  color=mix(color,white,.46*crest+.47*caustic+.69*beam);
  color+=vec3(.101,.079,.078)*gleam(drift+.97,.093)*rim;
  color=mix(color,paper,.47*gleam(p.y+.56,.46));
  return color;
 }
 `,
 Accessories:`
 const vec3 paper=vec3(.96,.979,.978);
 vec3 facet(vec3 c,vec2 p,float radius,float angle,float f,float t){
  vec2 q=rot(angle)*p;
  q.y*=.72;
  vec2 k=abs(q)-vec2(.47,.256);
  float d=radius-length(max(k,0.))-min(max(k.x,k.y),0.);
  float tilt=.5+.5*sin(q.x*4.3-t*2.9+q.y);
  vec3 metal=mix(vec3(.24,.364,.418),vec3(.827,.924,.903),tilt);
  vec3 tint=mix(vec3(.595,.737,.776),vec3(.88,.98,.956),smoothstep(.03,.5,d));
  tint+=vec3(.19,.142,.138)*gleam(q.x-q.y*.34-.37*t+.22,.216);
  vec3 face=mix(metal,tint,smoothstep(.023+f,.089+f,d));
  face-=vec3(.148,.14,.148)*gleam(d-.012,.017+f);
  face+=vec3(.58,.651,.676)*gleam(d,.008+f);
  face+=vec3(.421,.47,.51)*gleam(d-.033,.005+f)*(.5+.5*tilt);
  face+=vec3(.29,.36,.36)*gleam(d-.063,.009+f)*(1.-tilt);
  c-=vec3(.24,.22,.21)*gleam(d+.023,.068+f);
  return mix(c,face,.81*smoothstep(-pixel-f,pixel+f,d));
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.812-t*.27)*p;
  vec3 c=mix(paper,vec3(.32,.52,.565),.86*gleam(q.x-.21,.61));
  c=facet(c,q,.21,-.42,.031,t);
  c=facet(c,q+vec2(.10,.24*t-.1),.17,.13,.009,t);
  c=facet(c,q-vec2(.22,.08-.22*t),.134,.098,.002,t);
  return c;
 }
 `,
 // Polished satin titanium with a moving key, dark flags, fine lathe
 // grooves and a warm reflector along the two outer radii.
 Pen:`
 const vec3 paper=vec3(.977,.973,.965);
 vec3 sleeve(vec3 c,vec2 q,float w,float b,float a,float t){
  float d=q.x/w;
  float y=q.y;
  float v=d+(.245*sin(y*1.42+t*2.47+a)+.07*q.y);
  float u=abs(d);
  float cut=1.-u;
  c*=1.-.38*gleam(cut+.01,.23);
  vec3 body=mix(vec3(.275,.285,.324),vec3(.85,.831,.80),.5+.5*cos(v*4.31));
  body+=vec3(.19,.22,.27)*gleam(v+.49,.216);
  body+=vec3(.24,.212,.168)*gleam(v+.255,.062);
  body-=vec3(.19,.18,.175)*gleam(v-.606,.21);
  body+=vec3(.22,.211,.19)*gleam(v-.85,.17);
  body=mix(body,vec3(.095,.089,.096),.64*gleam(cut-.091,.044+b));
  body+=vec3(.71,.66,.592)*gleam(cut-.03,.021+b);
  body+=vec3(.402,.481,.618)*gleam(cut-.194,.019+b);
  float finish=hash(floor(q*vec2(170.,1880.)));
  body+=.009*(finish-.5);
  return mix(c,body,smoothstep(-pixel/w-b,pixel/w+b,cut));
 }
 vec3 film(vec2 p,float t){
  vec2 q=rot(.38-.185*t)*p;
  q*=.97-.149*sin(3.14*t);
  vec3 c=mix(paper,vec3(.316,.315,.354),.79*gleam(q.x-.26,.66));
  c=sleeve(c,q+vec2(.585,0.),.284,.036,1.42,t);
  c=sleeve(c,q-vec2(.53,0.),.326,.003,.72,t);
  c=sleeve(c,q,.264,.015,-.53,t);
  return mix(c,paper,.77*gleam(q.x,.302));
 }
 `
 };
 const finish=`
 void main(){
  vec2 uv=gl_FragCoord.xy/viewport;
  uv.y=1.-uv.y;
  bool portrait=viewport.x<1.03*viewport.y;
  float unit=portrait?min(viewport.x*.87,viewport.y*.444):min(viewport.x*.53,viewport.y*.76);
  vec2 axis=portrait?vec2(.5,.574):vec2(.698,.486);
  vec2 p=(uv-axis)*viewport/unit;
  float t=phase*.45+.55*smoothstep(0.,1.,phase);
  float push=smoothstep(.02,.39,t)*fall(t,.46,.955);
  float zoom=1.-.172*push;
  pixel=zoom/unit;
  p=p*zoom+vec2(.091*sin(t*4.),.063*cos(t*3.14));
  float area=uv.x+.29*sq(uv.y-.49);
  float mask=portrait?smoothstep(.283,.481,uv.y+.034*sq(uv.x-.5)):smoothstep(.306,.606,area);
  float quiet=length((uv-vec2(.915,.047))*vec2(.928,1.11));
  mask*=.237+.763*smoothstep(.063,.343,quiet);
  // On short landscape screens the note moves above playback controls.
  float pad=portrait?.502:.245;
  mask*=1.-.891*gleam(uv.x-.5,pad)*gleam(min(0.,uv.y-noteLine),.104);
  vec3 color=paper;
  if(mask>.001){
   color=film(p,t);
   float feather=gleam(length(p),.408);
   color=mix(color,paper,.205*feather);
   // A shoulder keeps hot highlights from clipping while retaining
   // both the color of the glass and margins for the film titles.
   vec3 headroom=max(color-.814,vec3(0.));
   color=min(color,vec3(.814))+.194*(1.-exp2(-headroom*7.46));
   color=mix(paper,color,mask);
  }
  float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  gl_FragColor=vec4(color+(dither-.5)*.005,1.);
 }
 `;
 const source=family=>studio+scenes[family]+finish;
 // Low-power fallback for browsers without fragment processing. A
 // continuous softbox drifts across a broad, elliptical light field.
 const inks={
  Shop:['#fff9f7','#efa483','#aa68cc'],Peptides:['#f9fafb','#d6e5f0','#9fb6c9'],
  'GLP-1':['#f7f3ff','#d2c7fd','#9179eb'],BluCu:['#ecf9ff','#84d6fa','#206dd8'],
  CoreStack:['#0a090e','#4b1a2d','#cf562c'],NeuroMist:['#eff9ff','#acd5ef','#5a9dc8'],
  BioCaps:['#fff9ef','#ffdda3','#e6843d'],HydraVeil:['#f2fefd','#aee1df','#59bdbb'],
  Accessories:['#f5faf9','#bfd7d9','#54818d'],Pen:['#faf8f6','#dbd7d3','#858691']
 };
 function wash(ctx,family,w,h,t){
  const [base,fill,edge]=inks[family];
  const narrow=w/h<1.03;
  const size=Math.min(w*(narrow?.87:.53),h*(narrow?.444:.76));
  ctx.fillStyle=base;ctx.fillRect(0,0,w,h);
  if(family==='Peptides'){
   // No WebGL. Keep the same soft strip light and a quiet caption area.
   const x=w*(narrow?.5:.698),y=h*(narrow?.574:.486);
   const a=.49-.34*t*t*(3-2*t),dx=Math.cos(a)*size,dy=Math.sin(a)*size;
   const shift=.16*Math.sin(4.65*t-.88);
   const g=ctx.createLinearGradient(x-dx,y-dy,x+dx,y+dy);
   for(const [at,tint] of [[0,base],[.21-shift,base],[.31-shift,fill],[.46-shift,base],
    [.69-shift*.25,fill],[.735-shift*.25,edge],[.75-shift*.25,'white'],[1,base]]){
    g.addColorStop(at,tint);
   }
   ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
   const shade=ctx.createLinearGradient(0,0,narrow?0:w,narrow?h:0);
   shade.addColorStop(.27,base);shade.addColorStop(.53,'transparent');
   ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
   return;
  }
  ctx.save();
  ctx.translate(w*(narrow?.5:.698),h*(narrow?.574:.486));
  ctx.rotate(-.41+.55*t);ctx.scale(size*1.22,size*.84);
  const x=.13*Math.sin(6.28*t);
  const g=ctx.createRadialGradient(x,0,0,x,0,1);
  g.addColorStop(0,base);g.addColorStop(.28,fill);
  g.addColorStop(.43,edge);g.addColorStop(.54,fill);
  g.addColorStop(.84,base);g.addColorStop(1,base);
  ctx.fillStyle=g;ctx.fillRect(-1.3,-1.1,2.6,2.2);
  ctx.restore();
 }
 function mount(canvas,family){
  if(!canvas||!Object.prototype.hasOwnProperty.call(scenes,family))return null;
  let gl,ctx,program,buffer,view,position,noteLine;
  let time=0,prior=-1,prevW=0,prevH=0,lost=false,disposed=false,attempted=false;
  function release(){
   if(gl&&!lost){
    if(buffer)gl.deleteBuffer(buffer);
    if(program)gl.deleteProgram(program);
   }
   buffer=program=view=position=noteLine=null;
  }
  function compile(type,code){
   const id=gl.createShader(type);
   gl.shaderSource(id,code);gl.compileShader(id);
   const valid=gl.getShaderParameter(id,gl.COMPILE_STATUS);
   if(valid)gl.attachShader(program,id);
   gl.deleteShader(id);
   if(!valid)throw Error('Backdrop shader unavailable');
  }
  function init(){
   attempted=true;
   try{
    gl=canvas.getContext('webgl',{alpha:true,antialias:false,depth:false,stencil:false,powerPreference:'low-power'});
   }catch{gl=null}
   if(!gl||!gl.createProgram){
    gl=null;
    try{ctx=canvas.getContext('2d')}catch{}
    return;
   }
   try{
    program=gl.createProgram();
    compile(gl.VERTEX_SHADER,vertex);
    compile(gl.FRAGMENT_SHADER,source(family));
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Backdrop program unavailable');
    gl.useProgram(program);
    buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    const coord=gl.getAttribLocation(program,'v');
    gl.enableVertexAttribArray(coord);
    gl.vertexAttribPointer(coord,2,gl.FLOAT,false,0,0);
    position=gl.getUniformLocation(program,'phase');
    view=gl.getUniformLocation(program,'viewport');
    noteLine=gl.getUniformLocation(program,'noteLine');
   }catch{
    // A blank transparent canvas leaves the CSS color field visible.
    release();
   }
  }
  function draw(progress,width,height){
   if(disposed||lost)return;
   const cw=width||canvas.clientWidth,ch=height||canvas.clientHeight;
   if(!cw||!ch)return;
   time=Number.isFinite(progress)?Math.max(0,Math.min(1,progress)):0;
   if(time===prior&&cw===prevW&&ch===prevH)return;
   if(!attempted)init();
   if(!program&&!ctx)return;
   if(cw!==prevW||ch!==prevH){
    // The lens plate stays slightly softer than the foreground labels.
    // Do not allocate a full 3x phone buffer for the out-of-focus pass.
    const scale=Math.min(window.devicePixelRatio||1,2.25,2680/cw,2380/ch,
     Math.sqrt((ctx?840000:2020000)/(cw*ch)));
    canvas.width=Math.max(1,Math.round(cw*scale));
    canvas.height=Math.max(1,Math.round(ch*scale));
    prevW=cw;prevH=ch;
    if(program){
     gl.viewport(0,0,canvas.width,canvas.height);
     gl.uniform2f(view,canvas.width,canvas.height);
     gl.uniform1f(noteLine,ch<=530?1-68/ch:.96);
    }
   }
   prior=time;
   if(ctx){wash(ctx,family,canvas.width,canvas.height,time);return}
   gl.uniform1f(position,time);gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function interrupt(event){
   event.preventDefault();
   lost=true;release();prior=-1;
  }
  function restore(){
   if(disposed)return;
   lost=false;attempted=false;
   const w=prevW,h=prevH;prevW=prevH=0;
   draw(time,w,h);
  }
  canvas.addEventListener('webglcontextlost',interrupt);
  canvas.addEventListener('webglcontextrestored',restore);
  function destroy(){
   if(disposed)return;
   disposed=true;
   canvas.removeEventListener('webglcontextlost',interrupt);
   canvas.removeEventListener('webglcontextrestored',restore);
   release();ctx=gl=null;
  }
  return {draw,destroy};
 }
 window.PureAtmosphere={mount};
})();
