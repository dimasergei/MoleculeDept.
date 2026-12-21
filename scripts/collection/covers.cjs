'use strict';
// Pure Journal. Original optical studies, drawn in millimetre-like units.
// Keep the diagrams and contours as vectors in the viewer and the CMS.
const fs=require('node:fs'), path=require('node:path');
const times=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
const paint=c=>c.startsWith('#')||c==='none'?c:'url(#'+c+')';
const R=(x,y,w,h,r,c,a='')=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+paint(c)+'" '+a+'/>';
const C=(x,y,r,c,a='')=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+paint(c)+'" '+a+'/>';
const P=(d,c,a='')=>'<path d="'+d+'" fill="'+paint(c)+'" '+a+'/>';
const G=(t,s,a='')=>'<g transform="'+t+'" '+a+'>'+s+'</g>';
const ref=(id,t='')=>'<use xlink:href="#'+id+'" transform="'+t+'"/>';
const grad=(id,palette,angle=90)=>{
 const radial=angle==='r',type=radial?'radialGradient':'linearGradient';
 const cols=palette.split(' ');
 return '<'+type+' id="'+id+'" '+(radial?'cx=".34" cy=".24" r=".84"':'x2="1" y2="0" gradientTransform="rotate('+angle+' .5 .5)"')+'>'+
  cols.map((c,i)=>'<stop offset="'+(i/(cols.length-1)).toFixed(4)+'" stop-color="#'+c+'"/>').join('')+'</'+type+'>';
};
const blur=(name,n)=>'<filter id="'+name+'" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="'+n+'"/></filter>';
const shadow=(body,t='translate(18 54)',opacity=.4,filter='long')=>G(t,body,'filter="url(#'+filter+')" opacity="'+opacity+'"');
const stroke=(c,w)=>'stroke="'+paint(c)+'" stroke-width="'+w+'"';
const common=[
 grad('pearl','ffffff f7f8fa dce0e6 bec5ce a9b0ba',53),
 grad('steel','2f3741 5c6670 f3f7fa a6acb4 d9dfe5 fdfdfd 646975 1f2631',-21),
 grad('light','ffffff f7f9fb e7eaef d2d6dd','r'),
 grad('side','363c47 828a95 e8eef4 ffffff 969eab 555b67 757f8c',2),
 grad('ink','3c414c 15181f 090b0e 1d2026 101218',36),
 grad('night','464951 272a34 121317 08080b','r'),
 grad('sea','d1eeff 579fff 1159ed 183bd3 171678',66),
 grad('gold','fff7cc ffa657 f9692e c23014 92102d',38),
 grad('bore','030407 090a10 0d1017 2e343d 59606e',67),
 grad('edge','565d6b 939aa6 d8dce1 ffffff',62),
 grad('shine','fbffff fffcf5 e4e9ed c8ccd3 a0a7b1','r'),
 grad('pool','bee8ff 358cf4 1546df 080276','r'),
 grad('cap','0f1116 222630 3d4149 2c2e36 1c1e23 121418 07090a',-31),
 blur('long',36),blur('short',10),blur('soft',3),
 '<pattern id="brush" width="2" height="3" patternUnits="userSpaceOnUse"><path d="M0 0H2" stroke="#202733" stroke-width=".6" opacity=".14"/></pattern>',
 '<g id="mark">'+P('M5 6H11L6 21H0ZM16 0H22L13 27H7ZM24 3H30L23 24H17Z','#fff')+'</g>'
].join('');
const art={};
function plate(key,paper,objects,defs=''){
 art[key]='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1600 1200" width="1600" height="1200"><defs>'+common+defs+'</defs>'+R(0,0,1600,1200,0,paper)+objects+'</svg>';
}
// Six narrow openings and three wide openings. Chamfer and recess are
// separate paths so each opening keeps its edge when enlarged.
const well=(x,y,r)=>C(x,y,r+8,'edge')+C(x,y,r+4,'steel')+C(x,y,r,'bore')+
 C(x+4,y+8,r-10,'#080a10')+C(x+6,y+14,r-17,'night')+C(x+5,y+13,r-17,'#000','opacity=".57"');
const back=R(-606,-394,1212,788,138,'#0c121d');
plate('silver','light', G('translate(798 578) rotate(-12)',
 shadow(back,'translate(38 84)',.54)+shadow(back,'translate(8 44)',.69,'short')+
 R(-606,-360,1212,792,138,'side')+R(-606,-394,1212,791,138,'pearl',stroke('edge',5))+
 R(-601,-390,1202,782,134,'brush',stroke('#fff',2))+
 times(3,i=>well(-420,-225+i*225,84)+well(-198,-225+i*225,84))+
 well(114,-176,144)+well(114,176,144)+well(406,0,144)+
 ref('mark','translate(367 223) scale(2.35)')));
// Fifteen distinct documents, one repeating lot mark.
const tag=R(-385,-64,770,128,42,'#06101b');
plate('barcode','night',G('translate(791 596) rotate(-24)',times(15,i=>{
 const y=(i-7)*60,x=Math.sin(i*.49)*166;
 return G('translate('+x.toFixed(2)+' '+y+')',shadow(tag,'translate(0 -12)',.48,'short')+
 R(-385,-64,770,128,42,i===8?'sea':'side',stroke('#eaf2ff',1.4))+
 times(36,k=>R(-266+k*15,-57,2+((7*k)%11),41,1,'#0c1423','opacity=".8"')));
})));
// Three moments along the same route.
const needle=(x,y,r)=>shadow(C(x,y,r,'#082864'),'translate(12 28)',.38,'short')+
 C(x,y,r+4,'edge')+C(x,y,r,'steel')+C(x,y,r-15,'ink')+C(x,y,r-23,'shine');
plate('transit','pool',G('translate(796 604) rotate(-26)',
 times(120,i=>G('rotate('+(i*3)+')',R(-2,-495,4,i%5?27:62,2,'#fff','opacity=".72"')))+
 C(0,0,409,'none',stroke('#abddff',2))+
 R(-1040,-7,2080,14,7,'side')+needle(-423,0,72)+needle(423,0,72)+needle(0,0,151)+
 P('M-27 5L-4-377L27 5L0 62Z','gold')+C(0,0,25,'steel')+C(0,0,10,'ink')));
// Six outlines from the example N-112A. Type is fixed in the artwork.
const glyphs=['M0 172V0H34L112 114V0H148V172H115L36 58V172Z','M24 77H124V105H24Z',
 'M14 44L72 0H105V172H66V43L29 72Z','M14 44L72 0H105V172H66V43L29 72Z',
 'M8 55Q13 -1 78 -1Q138 0 138 51Q138 82 100 111L61 140H139V172H9V145L77 87Q102 68 102 52Q102 30 77 30Q50 30 47 55Z',
 'M-4 172L54 0H99L158 172H117L106 136H47L35 172ZM56 105H96L76 39Z'];
plate('serial','pearl',G('translate(810 600) rotate(-12)',
 shadow(R(-1280,-260,2560,520,38,'#181928'))+R(-1280,-260,2560,520,38,'ink')+
 times(6,i=>G('translate('+(-624+208*i)+' -86)',P(glyphs[i],i===5?'gold':'shine','fill-rule="evenodd"')))+
 times(2,i=>R(-1260,i?229:-231,2520,2,0,'#e4eaff','opacity=".32"'))));
// Two sculpted letterforms, with the chromatic split at the bevel.
const cu='M-34-81H-181C-197-153-247-191-321-191C-432-191-493-109-493 0C-493 112-430 195-321 195C-250 195-196 155-181 88H-34C-60 242-177 327-326 327C-512 327-645 184-645 0C-645-187-510-323-326-323C-174-323-52-237-34-81ZM40-145H181V114Q181 204 271 204Q377 204 377 75V-145H524V309H386V243Q334 325 227 325Q40 325 40 128Z';
plate('blue','deep',G('translate(854 590) rotate(-10)',
 shadow(P(cu,'#001039'),'translate(27 74)',.84)+
 times(14,i=>G('translate(0 '+(39-i*3)+')',P(cu,'ocean')))+P(cu,'ice',stroke('#ecffff',3))),
 grad('deep','0a112a 06237d 254cdb 4874ff 8bc3ff',51)+grad('ocean','0a2ea0 68d8ff 1432a6 212548 759fff 1447c4',0)+grad('ice','fbffff 83dbff b8c9ff ffffff 6ac9ff',71));
// A single empty cell.
plate('cells','ink',G('translate(800 600) rotate(-21)',times(35,i=>{
 const x=(i%5-2)*395,y=(Math.floor(i/5)-3)*214;
 return G('translate('+x+' '+y+')',i===17?R(-180,-92,360,184,28,'bore',stroke('#6ef3bd',5)):
 R(-189,-99,378,198,30,'side')+R(-189,-117,378,198,30,'shine',stroke('#fff',2))+R(-184,-113,368,190,29,'brush'));
})));
// Three faces, three addresses. Orthographic projection of a packing box.
const face='M0-506L531-211V247L0 540L-531 247V-211Z';
plate('parcel','sand',G('translate(812 576)',shadow(P(face,'#522007'),'translate(28 77)',.57)+
 P('M0-506L531-211L0 83L-531-211Z','top')+P('M0 83L531-211V247L0 540Z','right')+P('M0 83L-531-211V247L0 540Z','left')+
 G('matrix(1 -.55 1 .55 92 -201)',R(-143,-92,286,184,9,'light'))+
 G('matrix(1 .55 0 1 -321 42)',R(-122,-76,244,152,8,'light'))+
 G('matrix(1 -.55 0 1 302 178)',R(-122,-76,244,152,8,'light'))),
 grad('sand','ffe5d3 fdb09b fc8853','r')+grad('top','fff1d3 f7b779',24)+grad('right','c44723 913113',75)+grad('left','ffb748 f16c1e',65));
// The heights retain the 96:104 ratio in the article.
const bar=(x,h,c)=>G('translate('+x+' 950)',shadow(R(-158,-h,316,h,64,'#293858'),'translate(16 24)',.37,'short')+R(-158,-h,316,h,64,c,stroke('#fff',3))+R(-146,-h+9,18,h-50,9,'#fff','opacity=".29"'));
plate('chart','light',times(11,i=>R(0,200+i*75,1600,2,1,'#838d99','opacity=".26"'))+bar(593,672,'sea')+bar(1007,728,'gold')+R(267,1024,1066,24,12,'side'));
// Two black vial caps seen along the optical axis.
const cap=(x,y,s)=>G('translate('+x+' '+y+') scale('+s+')',
 shadow(C(0,0,292,'#071019'),'translate(73 55)',.62)+C(0,0,302,'edge')+C(0,0,298,'steel')+C(0,0,269,'ink')+
 C(0,0,250,'side')+C(0,0,240,'cap')+C(0,0,221,'ink')+C(0,0,218,'cap')+
 C(0,0,204,'none',stroke('#44454a',1))+ref('mark','translate(-60 -54) scale(4)'));
plate('vials','pearl',cap(445,781,.955)+cap(1050,473,1.28));
// Four rows with the last one separated in blue.
plate('layers','night',G('translate(800 590) rotate(-21)',times(4,i=>G('translate(0 '+((i-1.5)*185)+')',
 shadow(R(-545,-70,1090,140,70,'#000'),'translate(0 49)',.83,'short')+
 R(-545,-70,1090,140,70,i===3?'aqua':'alloy')+R(-534,-68,1068,136,68,'brush')))),
 grad('aqua','dcf9ff 4ecbff 1e7afc 074ab4 032256 0d8aea')+grad('alloy','676b70 e0e5e9 ffffff bdbfc2 686c73 2d3037 747883'));
// Dot and comma, with one identical bowl.
const comma='M-170 0A170 170 0 1 1 170 0C170 195 76 306-112 358L-134 260Q12 215 22 152C-76 183-170 116-170 0Z';
plate('prism','violet',G('translate(837 540)',shadow(C(-282,0,170,'#201040')+G('translate(282 0)',P(comma,'#201040')),'translate(36 78)',.57)+C(-282,20,170,'steel')+C(-282,0,170,'shine')+
 G('translate(282 20)',P(comma,'steel'))+G('translate(282 0)',P(comma,'shine',stroke('#fff',3)))),grad('violet','fff9ff efdeff cbacff 8464da 3b20a2',55));
// Two records in offset register.
const sheet=(r,y,c)=>G('rotate('+r+') translate(0 '+y+')',shadow(R(-342,-431,684,862,54,'#080910'),'translate(11 46)',.55)+R(-342,-431,684,862,54,c,stroke('#fff',2))+
 R(-335,-427,670,854,49,'brush')+ref('mark','translate(-245 -320) scale(3)')+times(6,i=>R(-239,17+i*52,i===5?274:473,10,5,'#fff','opacity=".8"')));
plate('amber','night',G('translate(831 608)',sheet(-22,-10,'steel')+sheet(11,0,'gold')));
module.exports=function writeCovers(dest){
 fs.mkdirSync(dest,{recursive:true});
 for(const [key,svg] of Object.entries(art))fs.writeFileSync(path.join(dest,key+'.svg'),svg);
};
