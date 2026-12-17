'use strict';
const {cylinder}=require('./print.cjs');

const svg=(vb,items,cls='')=>'<svg aria-hidden="true" class="art '+cls+'" viewBox="'+vb+'" xmlns="http://www.w3.org/2000/svg">'+items+'</svg>';
const use=(id,x=0,y=0,s=1,r=0)=>'<use href="#'+id+'" transform="translate('+x+' '+y+') rotate('+r+') scale('+s+')"/>';
const pos=(x,y,s,r,art,cls='')=>'<g class="'+cls+'" transform="translate('+x+' '+y+') rotate('+r+') scale('+s+')">'+art+'</g>';
const type=(x,y,size,str,w=600,color='white',tracking='-.036em')=>'<text font-size="'+size+'" x="'+x+'" y="'+y+'" font-weight="'+w+'" fill="'+color+'" letter-spacing="'+tracking+'">'+str+'</text>';
const shadow=(x,y,w,h,fill='ground')=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+w+'" ry="'+h+'" fill="url(#'+fill+')"/>';
const contact=(x,y,w)=>shadow(x,y+2,1.55*w,.145*w,'reflection')+shadow(x,y,w,.092*w);
const filterArt=(id,art)=>'<g filter="url(#'+id+')">'+art+'</g>';
const clip=(id,art)=>'<g clip-path="url(#'+id+')">'+art+'</g>';
function vial(name,amount,blue=false){
 const water=name==='Recon', img=water?'recon':'blank';
 const width=water?182:210;
 const left=235-width/2, x=left+width*.088, y=water?342:335, fs=Math.min(width*.15,width*1.36/name.length);
 const {line,logo}=cylinder(left,width,width*.064);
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
// Rotate each bottle around its own centre, leaving its shadow on the floor.
function floating(x,y,s,angle,name,qty,wing=false){
 const bottle=pos(x,y,s,angle,pos(-235,-232,1,0,vial(name,qty,name==='GHK-Cu')));
 const floor=shadow(x,442,193*s,16*s,'reflection')+shadow(x,443,131*s,10*s);
 return '<g class="'+(wing?'wings':'inner')+'"><g opacity=".58">'+floor+'</g>'+bottle+'</g>';
}
const lineup=floating(143,258,.64,-13,'Retatrutide','30 mg',true)+
 floating(1177,273,.615,15,'Recon','10 mL',true)+
 floating(390,201,.685,16,'Tirzepatide','30 mg')+
 floating(930,248,.69,-16,'Wolverine','10 mg + 10 mg')+
 floating(660,221,.89,0,'GHK-Cu','50 mg');
function pack(id,name,amount,finish=''){
 const box={spray:[310,428,180,275],bottle:[184,318,431,379],jar:[99,388,601,170],pen:[92,306,469,230]}[id];
 const [x,y,w,h]=box, f=Math.min(w*.158,w*1.43/name.length),dark='#161619';
 const body=use(id), cap=finish?clip(id==='bottle'?'lid':'sprayer',filterArt(finish,body)):'';
 if(id==='pen')return body+pos(x,y,1,0,'<g transform="skewY(3.3)">'+use('PureMark',w*.08,15,w*.0053)+type(.08*w,h*.66,f,name,600,dark)+type(.08*w,h*.66+f*.84,.56*f,amount,400,dark)+'</g>');
 const jar=id==='jar', spray=id==='spray';
 const {line,logo}=spray?cylinder(-50,280,19):cylinder(0,w,jar?52:31);
 const start=w*(spray?.015:.08), end=w*(jar?.765:.92);
 const emblem=jar?logo(.792*w,h*.28,w*.0052,dark):logo(start,23,w*.0053,'black');
 return body+cap+pos(x,y,1,0,emblem+line(start,h*.66,end,f,name,600,dark)+line(start,h*.66+f*.84,end,.56*f,amount,400,dark));
}
const folder= '<g class="paper">'+clip('folderContents',use('second',99,91,.376,-8)+use('supplier',187,18,.39,6))+'</g>'+
 '<path fill="url(#paperCase)" d="M88 270Q88 258 100 258H313Q320 258 327 265L355 289Q361 294 374 294H650Q662 294 662 306V583Q662 595 650 595H100Q88 595 88 583Z"/>'+
 type(127,361,23,'COA',600,'white','.18em')+type(127,424,40,'Certificate of Analysis',600);
// Position the products on a common floor using the cutout bounds inside each photo.
function essential(id,x,floor,s,art){
 const [bottom,half]=id==='jar'?[650,307]:[743,218];
 return contact(x,floor,half*s)+pos(x-400*s,floor-bottom*s,s,0,art);
}
const faceCream=pack('jar','GHK-Cu','30 mL');
const bpcCaps=pack('bottle','BPC-157','60 capsules');
const kpvCaps=pack('bottle','KPV','60 capsules','metal');
const artwork={
 pens:svg('0 118 1715 700',clip('penCut','<image href="@asset(pens-studio.webp)" width="1715" height="917"/>'),'pen-shot'),
 hero:svg('0 0 1320 487',lineup,'family'),
 duo:svg('70 29 750 455',pos(37,86,1.03,-9,vial('Retatrutide','30 mg'))+pos(382,0,1.00,9,vial('Tirzepatide','30 mg')),'pair'),
 copper:svg('240 44 499 425',stand(375,446,.885,'GHK-Cu','50 mg',true)+stand(604,446,.885,'GHK-Cu','100 mg',true),'copperpair'),
 blend:svg('140 32 400 426',shadow(340,439,186,17,'rim')+stand(340,438,.90,'MOTS-c','10 mg'),'vial'),
 nasal:svg('103 22 470 454',contact(439,434,108)+pos(213,6,.562,0,pack('spray','Selank','20 mg','graphite'))+contact(236,468,119)+pos(-2,13,.595,0,pack('spray','Semax','30 mg')),'mist'),
 cream:svg('176 96 388 302',contact(370,376,185)+pos(156,28,.535,0,faceCream),'jar'),
 caps:svg('51 34 610 442',contact(503,423,157)+pos(281,10,.556,0,kpvCaps)+contact(217,454,162)+pos(-21,9,.60,0,bpcCaps),'paircaps'),
 storage:svg('108 107 784 455',pos(-137,-320,1.018,0,use('trayShadow')+filterArt('contrast',clip('trayCut',use('tray')))),'storagecase'),
 report:svg('0 10 750 475',folder,'papers'),
 blends:svg('0 32 1250 566',stand(191,526,.93,'MOTS-c','20 mg')+stand(1059,526,.93,'TB-500','5 mg')+stand(477,557,1.15,'MOTS-c','10 mg')+stand(773,557,1.15,'TB-500','10 mg'),'group'),
 essentials:svg('82 0 1036 535','<g class="extra-bottle">'+essential('bottle',928,454,.59,kpvCaps)+'</g>'+
  '<g class="essential-pair">'+essential('bottle',640,481,.67,bpcCaps)+essential('jar',309,506,.54,faceCream)+'</g>','assortment'),
 travel:svg('235 310 795 645',clip('travelCut',use('travel')),'travel')};

module.exports=artwork;
