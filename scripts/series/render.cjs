'use strict';
const artwork=require('./art.cjs');
const publicNavigation=require('../../nextzy-app/lib/public-navigation.json');
// Keep storefront names separate from the catalog IDs and compound labels.
const families={
 duo:['GLP-1','Metabolic peptides'],
 copper:['BluCu','ghk-cu'],
 blend:['Stack','Stack'],
 nasal:['Mist','Nasal sprays'],
 caps:['Caps','Capsules'],
 cream:['Veil','Creams'],
 storage:['Accessories','Supplies']
};
const familyURLs=new Map(publicNavigation);
const familyLinks=Object.values(families);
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
 ['hero','Built for More.','Research materials and lab supplies.',['Shop gifts','/gifts']],
 ['duo',null,'Retatrutide, Tirzepatide and Semaglutide.',['Learn more','Compare'],['Buy','Metabolic peptides']],
 ['copper',null,'GHK-Cu, on its own and in blends.',['Learn more','ghk-cu'],['Buy','/product/ghk-cu#configure']],
 ['pen','Pen','Explore pen formats and pack sizes.',['Learn more','PenInfo'],['Explore','Pens']],
 ['blend',null,'See what’s in each blend.',['Learn more','StackInfo'],['Buy','Stack']],
 ['nasal',null,'Explore the spray collection.',['Learn more','MistInfo'],['Buy','Nasal sprays']],
 ['caps',null,'Compare capsule counts and formats.',['Learn more','CapsInfo'],['Buy','Capsules']],
 ['cream',null,'Two GHK-Cu creams. Side by side.',['Learn more','CreamCompare'],['Buy','Creams']],
 ['storage',null,'Storage, cases and lab essentials.',['Learn more','vial-organizer'],['Shop','Supplies']]
];
const pureMark='<svg aria-hidden="true" viewBox="0 0 30 27" class="mark"><use href="#PureMark"/></svg>';
const ribbon='<svg class="ribbon" aria-hidden="true" viewBox="0 0 1825 862" preserveAspectRatio="none"><image href="@asset(ribbon.webp)" width="1825" height="862" clip-path="url(#heroRibbon)"/></svg>';
tiles.forEach(([key,heading,sub,a,b],i)=>{
 const title=families[key]?.[0]||heading;
 let anchor='';
 if(i){
  const path=familyURLs.get(title);
  // Existing bookmarks and media mounts use the permanent series slug.
  anchor=' id="'+path.split('/').pop()+'"';
  a=[a[0],path];
  if(!b[1].startsWith('/'))b=[b[0],path+'#lineup'];
 }
 const tag=i===0?'h1':'h2';
 const cover=key==='hero'?'':cta('<span class="sr">'+title+'</span>',a[1],'cover').replace('class="cover"','class="cover" aria-hidden="true" tabindex="-1" ');
 const accentStart=key==='copper'?3:key==='nasal'?0:null;
 const wordmark=accentStart===null?title:'<span class="compound">'+title.slice(0,accentStart)+'<span class="accent">'+title.slice(accentStart)+'</span></span>';
 const titleArt=(key==='blend'||key==='pen'?pureMark:'')+wordmark;
 // Name the destination without changing the visible or translated label.
 const buttons=cta(...a,'pill').replace('>Learn more<','>Learn more<span class="sr">: '+title+'</span><')+(b?cta(...b,'pill alt'):'');
 const notice=i?'':'<p class="research-note">For laboratory research only. Not for human or animal use.</p>';
 const section=['hero','duo','copper'].includes(key)?'#features':'#tiles';
 $(section).insertAdjacentHTML('beforeend','<section'+anchor+' class="panel '+key+'" aria-labelledby="'+key+'Title">'+cover+(key==='hero'?ribbon:'')+'<div class="copy"><'+tag+' id="'+key+'Title">'+titleArt+'</'+tag+'><p class="sub">'+sub+'</p><div class="actions">'+buttons+'</div>'+notice+'</div><div class="visual">'+artwork[key]+'</div></section>')
});
// Keep existing #aeromist bookmarks aligned to the full-size panel.
$('.nasal .cover').id='aeromist';
$('.storage .cover').id='prepkit';
$('#showcase').insertAdjacentHTML('afterbegin','<div class="journal-heading"><h2>Pure Journal</h2><a href="/journal">Explore Journal <span aria-hidden="true">›</span></a></div>');
const footerGroups=[['Shop and Learn',['Collections','/collection-directory'],['Journal','/journal'],...publicNavigation.filter(([,href])=>href.startsWith('/series/')&&href!=='/series/shop')],
['Your Account',['Sign in','/my-account'],['Shopping bag','/cart'],['Volume pricing','/volume-pricing']],
['Verify',['Certificates of analysis','/coas'],['Reading a COA','/guides/reading-coa'],['Research guides','/research-documentation'],['Free laboratory calculators','/research-tools'],['Research use','/research-use-policy']],
['Help',['Customer care','/customer-care'],['Shipping policy','/shipping-policy'],['Buying in the U.S.','/buying-in-the-united-states'],['U.S. delivery','/delivery'],['Waterloo Region service','/local'],['Contact Pure','/contact']],
['About Pure',['About us','/about'],['Service directory','/service-directory'],['Privacy choices','/privacy-choices']]];
$('#directory').innerHTML=footerGroups.map(([k,...m])=>'<details'+(k==='Verify'?' id="verify"':'')+'><summary>'+k+'</summary>'+m.map(([n,dest])=>cta(n,familyURLs.get(n)||dest)).join('')+'</details>').join('');
// Keep the title, subject, CTA and focal point tied to the issue. One link
// covers the poster, so the visible button and the rest of the slide agree.
const editions=[
 ['Which day counts as recovery?', 'Recovery studies', 72,'Quel jour marque la guérison?', 'Rétablissement'],
 ['Skin through a different lens.', 'Copper peptides', 66,'La peau sous un autre angle.', 'Peptides de cuivre'],
 ['Two receptors or three?', 'Metabolic research', 60,'Deux ou trois récepteurs?', 'Métabolisme'],
 ['Can a scan measure focus?', 'Neuroscience', 69,'Une image peut-elle mesurer l’attention?', 'Neurosciences'],
 ['Two hours off the record.', 'Cold chain', 63,'Deux heures sans relevé.', 'Chaîne du froid'],
 ['What does a lab report prove?', 'Reading a COA', 70,'Que prouve un rapport de laboratoire?', 'Certificat d’analyse'],
 ['From a dish to a human study.', 'Gut research', 69,'Des cellules aux études humaines.', 'Recherche intestinale'],
 ['A precise mistake.', 'Measurement', 71,'Une erreur précise.', 'Mesures'],
 ['One storm. Two lost nights.', 'The winter edit', 68,'Une tempête. Deux nuits perdues.', 'Lectures d’hiver']
];
const photo=(slug,w,h)=>'<img width="'+w+'" height="'+h+'" loading="lazy" fetchpriority="low" decoding="async" draggable="false" src="/images/carousel/'+slug+'.webp" alt="">';
track.innerHTML=gallery.map(([slug,,,,,href],i)=>{
 const order=(i+Math.floor(gallery.length/2))%gallery.length;
 const [title,topic,crop,frTitle,frTopic]=editions[i];
 return '<article data-slide="'+i+'" data-issue="'+slug+'" aria-roledescription="slide" aria-label="'+(i+1)+' of '+gallery.length+'" class="slide'+(i===0?' on':'')+'" style="order:'+order+';--crop:'+crop+'%">'+
  '<div class="slide-optics" data-cover="'+slug+'">'+photo(slug,1600,900)+'</div>'+
  '<a class="poster" href="'+href+'" draggable="false"><div class="slide-title"><p data-fr="'+frTopic+'">'+topic+'</p><h2 data-fr="'+frTitle+'">'+title+'</h2></div>'+
  '<span class="pill" data-fr="Lire l’article">Read story</span></a></article>';
}).join('');
const caret=sign=>'<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="'+(sign>0?'M9 5l7 7-7 7':'M15 5l-7 7 7 7')+'"/></svg>';
const controls=$('#showcase .controls');
controls.insertAdjacentHTML('afterbegin','<button type="button" aria-label="Previous story" data-shift="-1">'+caret(-1)+'</button>');
$('#play').insertAdjacentHTML('beforebegin','<button type="button" aria-label="Next story" data-shift="1">'+caret(1)+'</button>');
$('#dots').innerHTML=gallery.map(([slug],i)=>'<button type="button" aria-label="Show '+editions[i][0]+'" data-dot="'+i+'"><span>'+photo(slug,320,180)+'</span></button>').join('');
}
module.exports={render,gallery};
