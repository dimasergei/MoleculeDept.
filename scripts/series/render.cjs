'use strict';
const artwork=require('./art.cjs');
const publicNavigation=require('../../nextzy-app/lib/public-navigation.json');
// Keep storefront names separate from the catalog IDs and compound labels.
const families={
 duo:['GLP-1','','Metabolic peptides'],
 copper:['Blu','Cu','ghk-cu'],
 blend:['Core','Stack','Stack'],
 nasal:['Neuro','Mist','Nasal sprays'],
 caps:['Bio','Caps','Capsules'],
 cream:['Hydra','Veil','Creams'],
 storage:['Accessories','','Supplies']
};
const familyURLs=new Map(publicNavigation);
const familyLinks=Object.values(families).map(([base,end,target])=>[base+end,target]);
const cta=(label,to,cls='')=>/^[#\/]/.test(to)?'<a class="'+cls+'" href="'+to+'">'+label+'</a>':'<button type="button" class="'+cls+'" data-go="'+to+'">'+label+'</button>';
// A guide remains reachable from its poster even if its pill opens a product.
const gallery=[
 ["recovery-protocol", "THE RECOVERY PROTOCOL", "Performance", "Inside the peptide pathways engineered to rebuild tissue fast.", "Explore", "RECOVERY"],
 ["cellular-longevity", "CELLULAR LONGEVITY", "Cellular", "How copper peptides signal collagen, density, and dermal renewal.", "Explore", "Longevity"],
 ["metabolic-architecture", "METABOLIC ARCHITECTURE", "Body Comp", "Next-generation dual and triple receptor signaling, decoded.", "Explore", "METABOLIC"],
 ["focus-stack", "THE FOCUS STACK", "Cognitive", "Intranasal neuro-peptides built for calm, focus, and recall.", "Explore", "CLARITY"],
 ["cold-chain", "COLD CHAIN & HANDLING", "Hardware", "Precision storage, temperature stability, and sterile handling.", "Explore", "COLD CHAIN"],
 ["reading-coa", "READING A COA", "Transparency", "Inside our HPLC and mass spectrometry batch verification.", "Verify", "Pure Verified", "#verify"],
 ["gut-inflammation", "GUT & INFLAMMATION", "Daily", "Oral peptide pathways supporting gut barrier and systemic balance.", "Explore", "RESILIENCE"],
 ["micro-dosing", "MICRO-DOSING PRECISION", "Delivery", "Micro-dosing mechanics engineered for effortless daily accuracy.", "Explore", "CALIBRATED", "#pen"],
 ["winter-edit", "THE WINTER EDIT", "Curated", "Limited seasonal kits built for recovery and peak output.", "Shop edit", "The Winter Edit", "#catalog"]
].map(([slug,title,topic,summary,label,display,action])=>[slug,title,topic,summary,label,'/guides/'+slug,display,action]);

function render(root) {
 const $=selector=>root.querySelector(selector);
 const track=$('#track');
const targets=new Map(familyLinks);
$('#navlinks').innerHTML=publicNavigation.map(([label,href])=>{
 const family=targets.get(label);
 return '<a data-primary-link href="'+href+'" aria-expanded="false" aria-controls="drop" data-nav="'+label+'"'+(family?' data-family="'+family+'"':'')+'>'+label.replaceAll('&','&amp;')+'</a>';
}).join('');
const tiles=[
 ['hero','Built for More.','Research materials and lab supplies.',['Shop gifts','/series/accessories?edit=winter#lineup']],
 ['duo',null,'Retatrutide, Tirzepatide and Semaglutide.',['Learn more','Compare'],['Buy','Metabolic peptides']],
 ['copper',null,'GHK-Cu, on its own and in blends.',['Learn more','ghk-cu'],['Buy','/product/ghk-cu#configure']],
 ['blend',null,'See what’s in each blend.',['Learn more','StackInfo'],['Buy','Stack']],
 ['nasal',null,'Explore the spray collection.',['Learn more','MistInfo'],['Buy','Nasal sprays']],
 ['caps',null,'Compare capsule counts and formats.',['Learn more','CapsInfo'],['Buy','Capsules']],
 ['cream',null,'Two GHK-Cu creams. Side by side.',['Learn more','CreamCompare'],['Buy','Creams']],
 ['storage',null,'Storage, cases and lab essentials.',['Learn more','vial-organizer'],['Shop','Supplies']],
 ['pen','Pen','Explore pen formats and pack sizes.',['Learn more','PenInfo'],['Explore','Pens']]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
const ribbon='<svg class="ribbon" aria-hidden="true" viewBox="0 0 1825 862" preserveAspectRatio="none"><image href="@asset(ribbon.webp)" width="1825" height="862" clip-path="url(#heroRibbon)"/></svg>';
tiles.forEach(([key,heading,sub,a,b],i)=>{
 const [base,end]=families[key]||[heading,''];
 const title=base+end;
 if(i){
  const path=familyURLs.get(title);
  a=[a[0],path];
  if(!b[1].startsWith('/'))b=[b[0],path+'#lineup'];
 }
 const tag=i===0?'h1':'h2';
 const cover=key==='hero'?'':cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const anchor=i===0?'':' id="'+title.toLowerCase()+'"';
 const titleArt=(key==='blend'||key==='pen'?pureMark:'')+(end?'<span class="compound">'+base+'<span class="accent">'+end+'</span></span>':base);
 const buttons=cta(...a,'pill')+(b?cta(...b,'pill alt'):'');
 const notice=i?'':'<p class="research-note">For laboratory research only. Not for human or animal use.</p>';
 const section=['hero','duo','copper'].includes(key)?'#features':'#tiles';
 $(section).insertAdjacentHTML('beforeend','<section'+anchor+' class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+(key==='hero'?ribbon:'')+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+'</'+tag+'><p class="sub">'+sub+'</p><div class="actions">'+buttons+'</div>'+notice+'</div><div class="visual">'+artwork[key]+'</div></section>')
});
// Keep existing #aeromist bookmarks aligned to the full-size panel.
$('.nasal .cover').id='aeromist';
$('.storage .cover').id='prepkit';
$('#showcase').insertAdjacentHTML('afterbegin','<div class="journal-heading"><h2>Pure Journal</h2><a href="/journal">Explore Journal <span aria-hidden="true">›</span></a></div>');
const footerGroups=[['Shop and Learn',['Collections','/collection-directory'],['Journal','/journal'],['Peptides','Vials'],...familyLinks,['Pen','Pens']],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/guides/reading-coa'],['Research guides','/research-documentation'],['Free laboratory calculators','/research-tools'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in the U.S.','/buying-in-the-united-states'],['U.S. delivery','/delivery'],['Waterloo Region service','/local'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details'+(k==='Verify'?' id="verify"':'')+'><summary>'+k+'</summary>'+m.map(([n,dest])=>cta(n,familyURLs.get(n)||dest)).join('')+'</details>').join('');
// Preserve a single readable title when display type is set on multiple lines.
const lockups={
 'cellular-longevity':'Longev<em>ity</em>',
 'metabolic-architecture':'META<span>BOLIC</span>',
 'cold-chain':'COLD <span>CHAIN</span>',
 'reading-coa':'<em>Pure</em> Verified',
 'winter-edit':'<em>The</em> Winter <span>Edit</span>'
};
// Give the neutral editorial headlines the original layered poster typography.
const editorialLockups = {
 'recovery-protocol':'READING <span>RECOVERY STUDIES</span>',
 'cellular-longevity':'Copper <em>peptide</em><span>studies</span>',
 'metabolic-architecture':'RECEPTOR <span>SIGNALING</span>',
 'focus-stack':'NEUROPEPTIDE <span>STUDIES</span>',
 'gut-inflammation':'Reading <span>barrier research</span>',
 'micro-dosing':'Measurement <span>precision</span>'
};
const homeGuides = {
 "recovery-protocol": [
  "Reading recovery studies",
  "Research methods",
  "How to distinguish laboratory findings from clinical outcomes.",
  null
 ],
 "cellular-longevity": [
  "Reading copper peptide studies",
  "Research methods",
  "How study design changes what a copper-peptide result can tell you.",
  null
 ],
 "metabolic-architecture": [
  "Receptor signaling in research",
  "Research methods",
  "How to interpret receptor measurements and study limitations.",
  null
 ],
 "focus-stack": [
  "Reading neuropeptide studies",
  "Research methods",
  "How to compare what researchers measured and what remains unknown.",
  null
 ],
 "cold-chain": [
  null,
  null,
  "What a temperature record can and cannot establish about a shipment.",
  null
 ],
 "reading-coa": [
  null,
  null,
  "What HPLC and mass spectrometry reports can tell you about the sample tested.",
  null
 ],
 "gut-inflammation": [
  "Reading barrier research",
  "Research methods",
  "How to distinguish cell, animal, and human study evidence.",
  null
 ],
 "micro-dosing": [
  "Measurement precision",
  "Laboratory tools",
  "Understand units, rounding, and measurement uncertainty.",
  "/research-tools/molar-concentration"
 ],
 "winter-edit": [
  null,
  null,
  "A seasonal reading list on documentation, storage, and shipping records.",
  null
 ]
};
const homeGallery=gallery.map(([slug,title,topic,summary,label,href,display,action])=>{
 const [heading,category,description,target]=homeGuides[slug];
 return [slug,title,category||topic,description||summary,label,target||href,heading||display,target||action,Boolean(heading)];
});
// Render each issue once. CSS order keeps both adjacent covers in view at the ends.
track.innerHTML=homeGallery.map(([slug,title,category,description,label,href,display,action,changedHeading],i)=>{
 const order=(i+Math.floor(gallery.length/2))%gallery.length;
 const heading=(changedHeading?editorialLockups[slug]:lockups[slug])||display;
 return '<article data-slide="'+i+'" data-issue="'+slug+'" aria-roledescription="slide" aria-label="'+(i+1)+' of '+gallery.length+'" class="slide'+(i===0?' on':'')+'" style="order:'+order+'">'+
  '<img width="1600" height="900" loading="lazy" fetchpriority="low" decoding="async" draggable="false" src="/images/carousel/'+slug+'.webp" alt="">'+
  '<a class="poster" href="'+href+'" draggable="false"><span class="badge">'+pureMark+'lab</span><h2 aria-label="'+display+'">'+heading+'</h2></a>'+
  '<div class="caption"><div class="byline"><a class="pill" href="'+(action||href)+'" draggable="false" aria-label="'+label+' — '+display+'">'+label+'</a>'+
  '<span class="meta"><strong>'+category+'</strong> · <span>'+description+'</span></span></div></div></article>';
}).join('');
$('#dots').innerHTML=homeGallery.map((row,i)=>'<button aria-label="Show '+row[6]+'" data-dot="'+i+'"></button>').join('');
}
module.exports={render,gallery};
