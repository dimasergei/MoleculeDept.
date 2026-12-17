'use strict';
const artwork=require('./art.cjs');
const names=['Shop','Peptides','Retatrutide','GHK-Cu','Stack','Mist','Caps','Dermal','Kit','Verify','Pen','Support'];
const cta=(label,to,cls='')=>/^[#\/]/.test(to)?'<a class="'+cls+'" href="'+to+'">'+label+'</a>':'<button type="button" class="'+cls+'" data-go="'+to+'">'+label+'</button>';
const gallery=[
 ['pens','HARDWARE','Explore seven premixed pens.','Pens'],
 ['blends','STACK','Explore MOTS-C and TB-500.','Stack'],
 ['travel','KIT','Keep vials together in a compact case.','insulated-travel-pouch'],
 ['boxes','PEN','Choose from seven premixed pens.','Pens']
];

function render(root) {
 const $=selector=>root.querySelector(selector);
 const track=$('#track');
$('#navlinks').innerHTML=names.map(k=>'<button aria-expanded="false" aria-controls="drop" data-nav="'+k+'">'+k+'</button>').join('');
const tiles=[
 ['hero','Peptides','Individual compounds and blends.',['Learn more','PeptideOverview'],['Shop','#catalog'],1],
 ['duo','Retatrutide','Retatrutide and Tirzepatide.',['Learn more','Compare'],['Buy','Metabolic peptides']],
 ['copper','GHK-Cu','Pure copper peptide in 50 mg and 100 mg.',['Learn more','ghk-cu'],['Buy','/product/ghk-cu']],
 ['blend','Stack','Advance with MOTS-C and TB-500.',['Learn more','StackInfo'],['Buy','Stack']],
 ['nasal','Mist','Compare twelve nasal sprays.',['Learn more','MistInfo'],['Buy','Nasal sprays']],
 ['caps','Caps','BPC-157, KPV, or both.',['Learn more','CapsInfo'],['Buy','Capsules']],
 ['cream','Dermal','Hyaluronic acid with copper peptides.',['Learn more','CreamCompare'],['Buy','Creams']],
 ['storage','Kit','Standardized accessories for research.',['Learn more','vial-organizer'],['Shop','Supplies']],
 ['report','Verify','Find certificates by compound or lot.',['View all COAs','/coas'],null,2]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
tiles.forEach(([key,title,sub,a,b,note],i)=>{
 const tag=i===0?'h1':'h2';
 const cover=cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const ref=note?'<sup><a aria-label="Footnote '+note+'" href="#fn'+note+'">'+(note===1?'¹':'²')+'</a></sup>':'';
 const semantic=key==='hero'?'<span class="sr">Research </span>':'';
 const titleArt=semantic+(key==='report'||key==='hero'||key==='blend'?pureMark:'')+title;
 const buttons=cta(...a,'pill')+(b?cta(...b,'pill alt'):'');
 const status=key==='hero'?'<p class="status">Supplier lab reports available.</p>':'';
 const tagLine=key==='hero'?'<div class="series">SERIES 01</div>':'';
 $(i<3?'#features':'#tiles').insertAdjacentHTML('beforeend','<section class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+ref+'</'+tag+'>'+tagLine+'<p class="sub">'+sub+'</p>'+status+'<div class="actions">'+buttons+'</div></div><div class="visual">'+artwork[key]+'</div></section>')
});
const footerGroups=[['Shop and Learn',['Peptides','Vials'],['Retatrutide','Metabolic peptides'],['GHK-Cu','ghk-cu'],['Stack','Stack'],['Mist','Nasal sprays'],['Caps','Capsules'],['Dermal','Creams'],['Kit','Supplies'],['Pen','Pens']],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/research-documentation/reading-a-coa'],['Research guides','/research-documentation'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in Canada','/buying-in-canada'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details><summary>'+k+'</summary>'+m.map(e=>cta(...e)).join('')+'</details>').join('');
function slideMarkup(i){
 const [art,title,desc,id]=gallery[i];
 const media=artwork[art];
 return '<article data-slide="'+i+'" aria-label="'+(i+1)+' of 4" class="slide '+art+'"><div class="media">'+media+'</div><div class="caption">'+cta('Order now',id,'pill')+'<span><b>'+title+'</b><i aria-hidden="true">•</i><span>'+desc+'</span></span></div></article>'
}
track.innerHTML=[3,0,1,2,3,0].map(slideMarkup).join('');
$('#dots').innerHTML=gallery.map((t,i)=>'<button aria-label="Show '+(i===0?'Pen':t[1])+'" data-dot="'+i+'"></button>').join('');

 const first=$('[data-slide="0"]');
 first.classList.add('on');
 track.style.transform='translate3d(calc(-1 * var(--step)),0,0)';
}
module.exports={render,gallery};
