'use strict';
const artwork=require('./art.cjs');
// Keep storefront names separate from the catalog IDs and compound labels.
const families={
 duo:['GLP-1','','Metabolic peptides'],
 copper:['Blu','Cu','ghk-cu'],
 blend:['Core','Stack','Stack'],
 nasal:['Aero','Mist','Nasal sprays'],
 caps:['Bio','Caps','Capsules'],
 cream:['Hydra','Veil','Creams'],
 storage:['Prep','Kit','Supplies']
};
const familyLinks=Object.values(families).map(([base,end,target])=>[base+end,target]);
const navigation=[['Shop'],['Peptides'],...familyLinks,['Verify'],['Pen'],['Support']];
const cta=(label,to,cls='')=>/^[#\/]/.test(to)?'<a class="'+cls+'" href="'+to+'">'+label+'</a>':'<button type="button" class="'+cls+'" data-go="'+to+'">'+label+'</button>';
const gallery=[
 ['travel','PREPKIT','Anodized travel case engineered for organized, temperature-stable storage.','insulated-travel-pouch','Order now'],
 ['pens','PEN','Calibrated delivery hardware in matte obsidian and brushed silver.','Pens','Explore'],
 ['blends','CORESTACK','Synergistic blends built for endurance, recovery, and cellular energy.','Stack','Shop CoreStack'],
 ['essentials','ESSENTIALS','Topical copper serum and daily capsules for everyday longevity.','Essentials','Shop Essentials']
];

function render(root) {
 const $=selector=>root.querySelector(selector);
 const track=$('#track');
$('#navlinks').innerHTML=navigation.map(([name,target])=>'<button aria-expanded="false" aria-controls="drop" data-nav="'+name+'"'+(target?' data-family="'+target+'"':'')+'>'+name+'</button>').join('');
const tiles=[
 ['hero','Built for More.','Pure formulas for recovery, vitality, and daily optimization.',['Shop gifts','#catalog']],
 ['duo',null,'Next-gen metabolic support with Retatrutide and Tirzepatide.',['Learn more','Compare'],['Buy','Metabolic peptides']],
 ['copper',null,'Pure copper peptide for skin, hair, and cellular renewal.',['Learn more','ghk-cu'],['Buy','/product/ghk-cu']],
 ['blend',null,'Targeted blends for endurance, recovery, and cellular energy.',['Learn more','StackInfo'],['Buy','Stack']],
 ['nasal',null,'Fast-acting nasal sprays for focus, calm, and cognitive clarity.',['Learn more','MistInfo'],['Buy','Nasal sprays']],
 ['caps',null,'Daily oral essentials for gut health and inflammation balance.',['Learn more','CapsInfo'],['Buy','Capsules']],
 ['cream',null,'Topical copper peptide serum for hydration and skin elasticity.',['Learn more','CreamCompare'],['Buy','Creams']],
 ['storage',null,'Precision reconstitution supplies and daily hardware.',['Learn more','vial-organizer'],['Shop','Supplies']],
 ['report','Verify','Find certificates by compound or lot.',['View all COAs','/coas'],null,2]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
const ribbon='<svg class="ribbon" aria-hidden="true" viewBox="0 0 1825 862" preserveAspectRatio="none"><image href="@asset(ribbon.webp)" width="1825" height="862" clip-path="url(#heroRibbon)"/></svg>';
tiles.forEach(([key,heading,sub,a,b,note],i)=>{
 const [base,end]=families[key]||[heading,''];
 const title=base+end;
 const tag=i===0?'h1':'h2';
 const cover=key==='hero'?'':cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const ref=note?'<sup><a aria-label="Footnote '+note+'" href="#fn'+note+'">'+(note===1?'¹':'²')+'</a></sup>':'';
 const titleArt=(key==='report'||key==='blend'?pureMark:'')+base+(end?'<span class="accent">'+end+'</span>':'');
 const buttons=cta(...a,'pill')+(b?cta(...b,'pill alt'):'');
 $(i<3?'#features':'#tiles').insertAdjacentHTML('beforeend','<section class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+(key==='hero'?ribbon:'')+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+ref+'</'+tag+'><p class="sub">'+sub+'</p><div class="actions">'+buttons+'</div></div><div class="visual">'+artwork[key]+'</div></section>')
});
const footerGroups=[['Shop and Learn',['Peptides','Vials'],...familyLinks,['Pen','Pens']],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/research-documentation/reading-a-coa'],['Research guides','/research-documentation'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in Canada','/buying-in-canada'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details><summary>'+k+'</summary>'+m.map(e=>cta(...e)).join('')+'</details>').join('');
function slideMarkup(i){
 const [art,title,desc,id,label]=gallery[i];
 const media=artwork[art];
 return '<article data-slide="'+i+'" aria-label="'+(i+1)+' of '+gallery.length+'" class="slide '+art+'"><div class="media">'+media+'</div><div class="caption"><b>'+title+'</b><span>'+desc+'</span>'+cta(label,id,'pill')+'</div></article>'
}
// Duplicate only the end positions for the continuous swipe transition.
track.innerHTML=[gallery.length-1,...gallery.keys(),0].map(slideMarkup).join('');
$('#dots').innerHTML=gallery.map(([,title],i)=>'<button aria-label="Show '+title+'" data-dot="'+i+'"></button>').join('');

 const first=$('[data-slide="0"]');
 first.classList.add('on');
 track.style.transform='translate3d(calc(-1 * var(--step)),0,0)';
}
module.exports={render,gallery};
