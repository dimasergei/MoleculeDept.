'use strict';
const artwork=require('./art.cjs');
// Keep storefront names separate from the catalog IDs and compound labels.
const families={
 duo:['GLP-1','','Metabolic peptides'],
 copper:['Blu','Cu','ghk-cu'],
 blend:['Core','Stack','Stack'],
 nasal:['Neuro','Mist','Nasal sprays'],
 caps:['Bio','Caps','Capsules'],
 cream:['Hydra','Veil','Creams'],
 storage:['Prep','Kit','Supplies']
};
const familyLinks=Object.values(families).map(([base,end,target])=>[base+end,target]);
const navigation=[['Shop'],['Peptides'],...familyLinks,['Verify'],['Pen'],['Support']];
const cta=(label,to,cls='')=>/^[#\/]/.test(to)?'<a class="'+cls+'" href="'+to+'">'+label+'</a>':'<button type="button" class="'+cls+'" data-go="'+to+'">'+label+'</button>';
// A guide remains reachable from its poster even if its pill opens a product.
const gallery=[
 ["recovery-protocol", "THE RECOVERY PROTOCOL", "Performance", "How researchers define recovery and what the evidence can show.", "Explore", "RECOVERY"],
 ["cellular-longevity", "CELLULAR LONGEVITY", "Cellular", "How to distinguish cell studies from evidence in people.", "Explore", "Longevity"],
 ["metabolic-architecture", "METABOLIC ARCHITECTURE", "Body Comp", "What receptor studies measure and where their evidence stops.", "Explore", "METABOLIC"],
 ["focus-stack", "THE FOCUS STACK", "Cognitive", "How to evaluate claims about focus and recall.", "Explore", "CLARITY"],
 ["cold-chain", "COLD CHAIN & HANDLING", "Hardware", "Precision storage, temperature stability, and sterile handling.", "Explore", "COLD CHAIN"],
 ["reading-coa", "READING A COA", "Transparency", "What supplier sample reports can tell you about identity and purity.", "Verify", "Pure Verified", "#verify"],
 ["gut-inflammation", "GUT & INFLAMMATION", "Daily", "How to read studies about the gut barrier and inflammation.", "Explore", "RESILIENCE"],
 ["micro-dosing", "MICRO-DOSING PRECISION", "Delivery", "How measurement limits affect the results of laboratory work.", "Explore", "CALIBRATED", "#pen"],
 ["winter-edit", "THE WINTER EDIT", "Curated", "A guide to reading storage and handling records.", "Shop edit", "The Winter Edit", "#catalog"]
].map(([slug,title,topic,summary,label,display,action])=>[slug,title,topic,summary,label,'/guides/'+slug,display,action]);

function render(root) {
 const $=selector=>root.querySelector(selector);
 const track=$('#track');
$('#navlinks').innerHTML=navigation.map(([name,target])=>'<button aria-expanded="false" aria-controls="drop" data-nav="'+name+'"'+(target?' data-family="'+target+'"':'')+'>'+name+'</button>').join('');
const tiles=[
 ['hero','Built for More.','For laboratory research only. Not for human or animal use.',['Shop gifts','#catalog']],
 ['duo',null,'Retatrutide and tirzepatide laboratory research materials.',['Learn more','Compare'],['Buy','Metabolic peptides']],
 ['copper',null,'Copper peptide labels and supplier documentation.',['Learn more','ghk-cu'],['Buy','/product/ghk-cu']],
 ['blend',null,'Laboratory research compounds and blends.',['Learn more','StackInfo'],['Buy','Stack']],
 ['nasal',null,'Label information and supplier documentation.',['Learn more','MistInfo'],['Buy','Nasal sprays']],
 ['caps',null,'Capsule format and label information.',['Learn more','CapsInfo'],['Buy','Capsules']],
 ['cream',null,'Copper peptide creams and ingredient information.',['Learn more','CreamCompare'],['Buy','Creams']],
 ['storage',null,'Laboratory storage and handling supplies.',['Learn more','vial-organizer'],['Shop','Supplies']],
 ['pen','Pen','Specifications and label information.',['Learn more','PenInfo'],['Explore','Pens']]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
const ribbon='<svg class="ribbon" aria-hidden="true" viewBox="0 0 1825 862" preserveAspectRatio="none"><image href="@asset(ribbon.webp)" width="1825" height="862" clip-path="url(#heroRibbon)"/></svg>';
tiles.forEach(([key,heading,sub,a,b],i)=>{
 const [base,end]=families[key]||[heading,''];
 const title=base+end;
 const tag=i===0?'h1':'h2';
 const cover=key==='hero'?'':cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const anchor=i===0?'':' id="'+title.toLowerCase()+'"';
 const titleArt=(key==='blend'?pureMark:'')+(end?'<span class="compound">'+base+'<span class="accent">'+end+'</span></span>':base);
 const buttons=cta(...a,'pill')+(b?cta(...b,'pill alt'):'');
 const section=['hero','duo','copper'].includes(key)?'#features':'#tiles';
 $(section).insertAdjacentHTML('beforeend','<section'+anchor+' class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+(key==='hero'?ribbon:'')+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+'</'+tag+'><p class="sub">'+sub+'</p><div class="actions">'+buttons+'</div></div><div class="visual">'+artwork[key]+'</div></section>')
});
// Keep existing #aeromist bookmarks aligned to the full-size panel.
$('.nasal .cover').id='aeromist';
const footerGroups=[['Shop and Learn',['Peptides','Vials'],...familyLinks,['Pen','Pens']],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/guides/reading-coa'],['Research guides','/research-documentation'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in Canada','/buying-in-canada'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details'+(k==='Verify'?' id="verify"':'')+'><summary>'+k+'</summary>'+m.map(e=>cta(...e)).join('')+'</details>').join('');
// Preserve a single readable title when display type is set on multiple lines.
const lockups={
 'cellular-longevity':'Longev<em>ity</em>',
 'metabolic-architecture':'META<span>BOLIC</span>',
 'cold-chain':'COLD <span>CHAIN</span>',
 'reading-coa':'<em>Pure</em> Verified',
 'winter-edit':'<em>The</em> Winter <span>Edit</span>'
};
// Render each issue once. CSS order keeps both adjacent covers in view at the ends.
track.innerHTML=gallery.map(([slug,title,category,description,label,href,display,action],i)=>{
 const order=(i+Math.floor(gallery.length/2))%gallery.length;
 const heading=lockups[slug]||display;
 return '<article data-slide="'+i+'" data-issue="'+slug+'" aria-roledescription="slide" aria-label="'+(i+1)+' of '+gallery.length+'" class="slide'+(i===0?' on':'')+'" style="order:'+order+'">'+
  '<img width="1600" height="900" loading="lazy" fetchpriority="low" decoding="async" draggable="false" src="/images/carousel/'+slug+'.webp" alt="">'+
  '<a class="poster" href="'+href+'" draggable="false"><span class="badge">'+pureMark+'lab</span><h2 aria-label="'+display+'">'+heading+'</h2></a>'+
  '<div class="caption"><div class="byline"><a class="pill" href="'+(action||href)+'" draggable="false" aria-label="'+label+' — '+display+'">'+label+'</a>'+
  '<span class="meta"><strong>'+category+'</strong> · <span>'+description+'</span></span></div></div></article>';
}).join('');
$('#dots').innerHTML=gallery.map((row,i)=>'<button aria-label="Show '+row[6]+'" data-dot="'+i+'"></button>').join('');
}
module.exports={render,gallery};
