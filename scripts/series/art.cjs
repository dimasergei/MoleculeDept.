'use strict';
const {cylinder}=require('./print.cjs');
const {catalogInk}=require('../../nextzy-app/lib/ink.js');

const svg=(vb,items,cls='')=>'<svg aria-hidden="true" class="art '+cls+'" preserveAspectRatio="'+(cls==='family'||cls==='jar'?'xMidYMid':'xMidYMax')+' meet" viewBox="'+vb+'" xmlns="http://www.w3.org/2000/svg">'+items+'</svg>';
const use=(id,x=0,y=0,s=1,r=0)=>'<use href="#'+id+'" transform="translate('+x+' '+y+') rotate('+r+') scale('+s+')"/>';
const pos=(x,y,s,r,art,cls='')=>'<g class="'+cls+'" transform="translate('+x+' '+y+') rotate('+r+') scale('+s+')">'+art+'</g>';
const shadow=(x,y,w,h,fill='ground')=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+w+'" ry="'+h+'" fill="url(#'+fill+')"/>';
const contact=(x,y,w)=>shadow(x,y+2,1.55*w,.145*w,'reflection')+shadow(x,y,w,.092*w);
const filterArt=(id,art)=>'<g filter="url(#'+id+')">'+art+'</g>';
const clip=(id,art)=>'<g clip-path="url(#'+id+')">'+art+'</g>';
function vial(name,amount,blue=false){
 const water=name==='Recon', img=water?'recon':'blank';
 const width=water?182:210;
 const left=235-width/2, x=left+width*.097, y=water?342:335, fs=Math.min(width*.15,width*1.36/name.length);
 const {line,logo}=cylinder(left,width,width*.043);
 const top=water?199:177, bottom=water?389:401, end=left+width*.76;
 const label='<path d="M'+left+' '+top+'a'+width/2+' 7 0 0 0 '+width+' 0V'+bottom+'a'+width/2+' 6 0 0 1 -'+width+' 0Z" fill="url(#matte)"/>'+
    line(x,y,end,fs,name)+line(x,y+fs*.96,left+width*.92,fs*.64,amount,400,'#f7f7f8')+logo(left+width*.793,y-fs*.80,width*.00475);
 const outline=water?'recut':(name==='MOTS-c'||name==='TB-500')?'darkCut':'cut';
 return clip(outline,use(img)+(blue?clip('powder',filterArt('tint',use('blank'))):'')+label)
}
function stand(x,y,s,name,qty,blue=false,extra=''){
 const water=name==='Recon';
 return pos(0,0,1,0,contact(x,y,(water?102:124)*s)+pos(x-235*s,y-(water?448:456)*s,s,0,vial(name,qty,blue)),extra);
}
// The outer edge of each leaning vial meets the floor. Its shadow stays horizontal.
function leaning(x,side,name){
 const base=x+side*74;
 return shadow(x,461,174,17,'reflection')+shadow(base,462,84,8)+
  pos(x,449,1,side*9,pos(-235,-456,1,0,vial(name,'30 mg')));
}
// Rotate each bottle around its own centre, leaving its shadow on the floor.
function floating(x,y,s,angle,name,qty,wing=false){
 const bottle=pos(x,y,s,angle,pos(-235,-232,1,0,vial(name,qty,name==='GHK-Cu')));
 const floor=shadow(x,442,193*s,16*s,'reflection')+shadow(x,443,131*s,10*s);
 return '<g class="'+(wing?'wings':'inner')+'"><g opacity=".58">'+floor+'</g>'+bottle+'</g>';
}
const lineup=floating(143,258,.64,-13,'Retatrutide','30 mg',true)+
 floating(1177,273,.615,15,'Recon','10 mL',true)+
 floating(390,201,.685,16,'Tirzepatide','30 mg')+
 floating(930,248,.69,-16,'Wolverine','10 mg + 10 mg');
const foreground=floating(660,221,.89,0,'GHK-Cu','50 mg');
// The same projected outlines used by the picker sit on the unprinted studio
// originals. Pin each contact shadow to the last opaque row of its photograph.
function pack(id,name,amount,cx,base,scale,finish=''){
 const jar=id==='jar', [x,y,floor,half]=jar?[96,372,649,307]:[180,308,742,218];
 const body=use(id),cap=finish?clip('lid',filterArt(finish,body)):'';
 const print=catalogInk(id,name,amount);
 const label='<path fill="#222226" d="'+print.logo+print.title+print.spec+'"/>';
 return contact(cx,base,half*scale*1.05)+pos(cx-400*scale,base-floor*scale,scale,0,body+cap+pos(x,y,1,0,label));
}
const faceCreams=pack('jar','HydraVeil','30 mL',172,278,.438)+
 pack('jar','HydraVeil⁸','60 mL',426,328,.51);
const caps=pack('bottle','KPV Capsules','60 Caps 500mcg',503,423,.556,'metal')+
 pack('bottle','BPC-157 Capsules','60 Caps 500mcg',217,454,.60);
// Printed below the thumb on the photographed atomizer. Keep the strokes
// on the same arc as the base of its frosted glass.
const mist=cylinder(0,288,10);
const mistPrint='<svg class="mist-print" aria-hidden="true" viewBox="0 0 288 320">'+
 mist.line(37,181,251,44.6,'NeuroMist',600,'currentColor')+
 mist.line(37,233,251,22,'Semax',400,'currentColor')+
 mist.line(37,272,251,22,'30mg',400,'currentColor')+'</svg>';
// Keep the nozzle and its plume in one coordinate space at every width.
function hand(product,alt){
 const spray=product==='aeromist';
 const src='/images/products/'+product+'-hand.webp';
 const plume=spray?'<span class="plume" aria-hidden="true"><img src="'+src+'" alt=""></span>':'';
 const mark='<svg class="packaging-mark" aria-hidden="true" viewBox="0 0 30 27"><use href="#PureMark"/></svg>';
 const dims=spray?'width="1122" height="1402"':'width="1024" height="1280"';
 return '<div class="hand-shot"><img src="'+src+'" ' + dims + ' alt="'+alt+'">'+plume+mark+(spray?mistPrint:'')+'</div>';
}
const artwork={
 pen:hand('pen','A matte black and brushed silver pen balanced on fingertips'),
 hero:svg('0 0 1320 487',lineup,'family')+svg('0 0 1320 487',foreground,'family').replace('class="art family"','class="art family foreground"'),
 duo:svg('-438 -30 876 565',leaning(-214,-1,'Retatrutide')+leaning(214,1,'Tirzepatide')+
     stand(0,496,1.09,'Semaglutide','10 mg'),'pair'),
 copper:svg('0 -9 572 505',stand(407,411,.91,'Glow','70 mg',true)+stand(173,463,.96,'GHK-Cu','50 mg',true),'copperpair'),
 blend:'<video id="stack-film" width="1920" height="1080" muted playsinline preload="none" aria-label="Glow 70 mg and Wolverine 5 mg / 5 mg"></video>'+
  '<button class="film-toggle" type="button" hidden aria-controls="stack-film" aria-label="Play CoreStack video">'+
  '<svg aria-hidden="true" viewBox="0 0 16 16"><path fill="currentColor" d="M5 2l9 6-9 6z"/></svg></button>',
 nasal:hand('aeromist','A fine mist spraying from a frosted glass bottle held in one hand'),
 cream:svg('0 0 614 358',faceCreams,'jar'),
 caps:svg('51 34 610 442',caps,'paircaps'),
 storage:svg('108 107 784 455',pos(-137,-320,1.018,0,use('trayShadow')+filterArt('contrast',clip('trayCut','<image href="@asset(vial-organizer.webp)" width="1254" height="1254"/>'))),'storagecase')
};

module.exports=artwork;
