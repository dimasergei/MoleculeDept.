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
 ['recovery-protocol', 'THE RECOVERY PROTOCOL', 'Performance', 'How targeted peptide stacks accelerate tissue repair and reduce downtime.', 'Read guide', '#corestack'],
 ['cellular-longevity', 'CELLULAR LONGEVITY', 'Skin & Hair', 'Inside the biology of copper peptides, collagen synthesis, and dermal renewal.', 'Read guide', '#blucu'],
 ['metabolic-architecture', 'METABOLIC ARCHITECTURE', 'Body Comp', 'Comparing next-generation dual and triple agonist pathways.', 'Read guide', '#glp-1'],
 ['focus-stack', 'THE FOCUS STACK', 'Cognitive', 'Fast-acting intranasal delivery for mental clarity, calm, and neuroprotection.', 'Read guide', '#aeromist'],
 ['cold-chain', 'COLD CHAIN & HANDLING', 'Hardware', 'Best practices for reconstitution, temperature stability, and sterile storage.', 'View guide', '#prepkit'],
 ['reading-coa', 'READING A COA', 'Transparency', 'How to verify HPLC purity, mass spectrometry, and batch-level lab reports.', 'Learn more', '#verify'],
 ['gut-inflammation', 'GUT & INFLAMMATION', 'Daily Wellness', 'Oral peptide pathways for digestive resilience and systemic balance.', 'Read guide', '#biocaps'],
 ['micro-dosing', 'MICRO-DOSING PRECISION', 'Delivery', 'Calibrated pen mechanics vs. traditional syringe measurement.', 'Explore', '#pen'],
 ['winter-edit', 'THE WINTER EDIT', 'Curated', 'Seasonal bundles engineered for peak recovery and daily optimization.', 'Shop edit', '#catalog']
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
 ['pen','Pen','Calibrated delivery systems for daily precision.',['Learn more','PenInfo'],['Explore','Pens']]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
const ribbon='<svg class="ribbon" aria-hidden="true" viewBox="0 0 1825 862" preserveAspectRatio="none"><image href="@asset(ribbon.webp)" width="1825" height="862" clip-path="url(#heroRibbon)"/></svg>';
tiles.forEach(([key,heading,sub,a,b],i)=>{
 const [base,end]=families[key]||[heading,''];
 const title=base+end;
 const tag=i===0?'h1':'h2';
 const cover=key==='hero'?'':cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const anchor=i===0?'':' id="'+title.toLowerCase()+'"';
 const titleArt=(key==='blend'?pureMark:'')+base+(end?'<span class="accent">'+end+'</span>':'');
 const buttons=cta(...a,'pill')+(b?cta(...b,'pill alt'):'');
 $(i===0?'#features':'#tiles').insertAdjacentHTML('beforeend','<section'+anchor+' class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+(key==='hero'?ribbon:'')+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+'</'+tag+'><p class="sub">'+sub+'</p><div class="actions">'+buttons+'</div></div><div class="visual">'+artwork[key]+'</div></section>')
});
const footerGroups=[['Shop and Learn',['Peptides','Vials'],...familyLinks,['Pen','Pens']],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/research-documentation/reading-a-coa'],['Research guides','/research-documentation'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in Canada','/buying-in-canada'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details'+(k==='Verify'?' id="verify"':'')+'><summary>'+k+'</summary>'+m.map(e=>cta(...e)).join('')+'</details>').join('');
// Render each issue once. CSS order keeps both adjacent covers in view at the ends.
track.innerHTML=gallery.map(([slug,title,category,description,label,href],i)=>{
 const order=(i+Math.floor(gallery.length/2))%gallery.length;
 return '<article data-slide="'+i+'" aria-roledescription="slide" aria-label="'+(i+1)+' of '+gallery.length+'" class="slide'+(i===0?' on':'')+'" style="order:'+order+'">'+
  '<img width="1600" height="900" loading="lazy" decoding="async" draggable="false" src="/images/carousel/'+slug+'.webp" alt="">'+
  '<span class="badge">PURE JOURNAL</span><div class="caption"><h2>'+title+'</h2>'+
  '<div class="byline">'+cta(label,href,'pill')+'<span class="meta"><strong>'+category+'</strong> · <span>'+description+'</span></span></div></div></article>';
}).join('');
$('#dots').innerHTML=gallery.map(([,title],i)=>'<button aria-label="Show '+title+'" data-dot="'+i+'"></button>').join('');
}
module.exports={render,gallery};
