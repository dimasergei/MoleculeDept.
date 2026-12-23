const root=document.getElementById('series');
const $=s=>root.querySelector(s), $$=s=>[...root.querySelectorAll(s)];
// Reveal the photograph and its vector artwork in the same paint.
for(const photo of $$('.hand-shot > img')){
 const show=()=>{if(photo.naturalWidth)photo.parentElement?.classList.add('photo-ready')};
 if(photo.complete)show();
 else photo.addEventListener('load',()=>photo.decode?photo.decode().then(show,show):show(),{once:true});
}
const {catalog,blends,menus}=JSON.parse(document.getElementById('series-data').textContent);
// The embedded catalog can carry full chemical descriptions. The display
// titles here mirror the two jars without changing the underlying SKU.
for(const row of catalog){
 if(row[2]==='ghk-cu-face-cream')row[1]='Veil';
 if(row[2]==='ghk-cu-face-cream-snap-8')row[1]='Veil⁸';
}
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const ic=k=>'<svg aria-hidden="true" class="ic" viewBox="0 0 24 24"><use href="#'+k+'"/></svg>';
const items=new Map(catalog.map(row=>[row[2],row])),cats=['Vials','Blends','Pens','Nasal sprays','Creams','Capsules','Supplies'];
const familyLinks=$$('[data-nav][data-family]').map(({dataset})=>[dataset.nav,dataset.family]);
const brands={Vials:'Peptides',Blends:'Blends',Pens:'Pen',...Object.fromEntries(familyLinks.map(([name,target])=>[target,name]))};
const brandName=k=>brands[k]||k;
const group=k=>{
 return catalog.filter(([category,,id])=>k==='All products'||(k==='Blends'?blends.includes(id):k==='Stack'?['mots-c','tb-500'].includes(id):k==='Metabolic peptides'?['retatrutide','tirzepatide','semaglutide'].includes(id):k===category));
};

const cta=(label,to,cls='')=>/^[#\/]/.test(to)?'<a class="'+cls+'" href="'+to+'">'+label+'</a>':'<button type="button" class="'+cls+'" data-go="'+to+'">'+label+'</button>';
const product=id=>[escape(items.get(id)[1]).replace(/ (Premixed Pen|Capsules|Nasal Spray)$/,''),id];
const list=c=>group(c).map(x=>product(x[2]));
// Both header templates now read the same links, in the same order.
const links=Object.fromEntries(Object.entries(menus).map(([key,groups])=>
 [key,groups.map(({heading,links})=>[heading,...links])]));
const bar=$('#bar'),drop=$('#drop'),shade=$('#shade'),small=matchMedia('(max-width:833px)'),mobile=$('#hamb'),back=$('.back'),popup=$('#results'),pane=$('#content');
const order=Object.keys(links);
const destinations=new Map($$('#navlinks a[data-nav]').map(a=>[a.dataset.nav,a.getAttribute('href')]));
const familyRoute=new Map([...familyLinks,['Pen','Pens'],['Peptides','Vials'],['Stack','Blends']].map(([name,type])=>[type,destinations.get(name)]));
function destination(target){
 if(target==='#catalog')return '/#catalog';
 if(items.has(target))return '/product/'+target;
 return familyRoute.get(target)||target;
}
let opened='',closeTimer,openTimer,lastTrigger,syncGallery=()=>{};
const groups=grouping=>grouping.map(([label,...more])=>'<section><h3>'+label+'</h3>'+more.map(([name,target])=>cta(name,destination(target))).join('')+'</section>').join('');
function closeNav(restore=false){
 clearTimeout(openTimer);clearTimeout(closeTimer);if(!opened)return;
 opened='';bar.classList.remove('active');drop.hidden=shade.hidden=back.hidden=true;drop.innerHTML='';
 $$('#nav [aria-expanded]').forEach(el=>el.setAttribute('aria-expanded',false));mobile.setAttribute('aria-label','Open menu');
 syncGallery();if(restore)lastTrigger?.focus()
}
function showNav(k,trigger,focus=false){
 clearTimeout(closeTimer);clearTimeout(openTimer);
 if(opened===k)return;
 lastTrigger=small.matches&&k!=='search'?mobile:trigger;opened=k;syncGallery();
 bar.classList.add('active');drop.hidden=shade.hidden=false;
 back.hidden=!(small.matches&&!['mobile','search'].includes(k));mobile.setAttribute('aria-label','Close menu');
 $$('#nav [aria-expanded]').forEach(el=>el.setAttribute('aria-expanded',el===lastTrigger?'true':'false'));
 if(k==='mobile'){
 drop.innerHTML='<div class="mobilelist">'+order.map(n=>'<div><a href="'+destinations.get(n)+'">'+n+'</a><button type="button" aria-label="More '+n+'" data-mob="'+n+'">'+ic('chev')+'</button></div>').join('')+'</div>'
 }else if(k==='search'){
 drop.innerHTML='<div class="wide quick"><div class="field">'+ic('searchicon')+'<input id="find" aria-label="Search Pure" type="search" autocomplete="off" maxlength="120" placeholder="Search Pure"><button type="button" class="clear-query" hidden aria-label="Clear search">×</button></div><div id="matches" aria-live="polite"></div></div>';
 const input=$('#find'),clear=$('.clear-query'),results=$('#matches');
 // Match a typed 8 and the superscript on the jar. Old searches still resolve
 // via the series slug, while every result displays the current name.
 const normalize=value=>value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\s‐‑–—-]/g,'');
 const slug=path=>path?.startsWith('/series/')?path.slice(8):'';
 const searchCatalog=catalog.map(([cat,name,id])=>{
  const group=blends.includes(id)||id==='mots-c'||id==='tb-500'?'Stack':cat;
  const label=brandName(group),alias=slug(familyRoute.get(group));
  const cream=cat==='Creams'?'GHK-Cu face cream hyaluronic acid '+(id.endsWith('snap-8')?'Veil8 '+alias+'8 snap-8':''):'';
  const solution=/^bac-(?:3|10)$/.test(id)?'reconstitution solution bacteriostatic water':'';
  return [normalize([name,cat,id,label,alias,cream,solution].join(' ')),name,id];
 });
 const section=(heading,rows)=>'<section><h3>'+heading+'</h3>'+rows.map(([name,path])=>cta(escape(name),destination(path))).join('')+'</section>';
 input.oninput=()=>{
  const query=input.value.trim(),v=normalize(query);
  clear.hidden=!input.value;
  if(!v){
   results.innerHTML=section('Quick links',[['Shop all products','#catalog'],['Compare strengths',menus['GLP-1'][0].links.find(([n])=>n==='Compare strengths')[1]],['Lab reports','/coas'],['Shipping','/shipping-policy'],['Contact support','/customer-care']]);
   return;
  }
  const families=[...destinations].filter(([n,path])=>normalize(n).includes(v)||normalize(slug(path)).includes(v));
  const choices=searchCatalog.filter(([terms,,id])=>terms.includes(v)
    ||('glp1'.startsWith(v)&&group('Metabolic peptides').some(row=>row[2]===id))).slice(0,6).map(([,n,id])=>[n,id]);
  const reports=[['Search lab reports','/coas/search?q='+encodeURIComponent(query)],['Read a certificate','/research-documentation/reading-a-coa'],['Contact support','/customer-care']];
  results.innerHTML=(families.length?section('Collections',families):'')+
   (choices.length?section('Products',choices):families.length?'':'<p>No matching products.</p>'+section('Search',[['View full search','/search?q='+encodeURIComponent(query)]]))+section('Documentation',reports);
 };
 clear.onclick=()=>{input.value='';input.oninput();input.focus()};
 input.onkeydown=e=>{
  const first=results.querySelector('a');
  if(e.key==='Enter')first?.click();
  if(e.key==='ArrowDown'){e.preventDefault();first?.focus()}
 };
 results.onkeydown=e=>{
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;
  const all=[...results.querySelectorAll('a')],at=all.indexOf(e.target);
  if(at>=0){e.preventDefault();(all[at+(e.key==='ArrowUp'?-1:1)]||input).focus()}
 };
 input.oninput();input.focus()
 }else{drop.innerHTML='<div class="wide mega">'+groups(links[k])+'</div>'}
 drop.scrollTop=0;if(focus&&k!=='search')drop.querySelector('button,a')?.focus()
}
$$('#navlinks a[data-nav]').forEach(b=>{
 let k=b.dataset.nav;
 b.onpointerenter=e=>{if(e.pointerType==='mouse'&&!small.matches){clearTimeout(openTimer);clearTimeout(closeTimer);openTimer=setTimeout(()=>showNav(k,b),opened?45:145)}};
 b.onclick=e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.button)return;
  closeNav();
 };
 b.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();showNav(k,b,true);drop.querySelector('button,a')?.focus()}}
});
bar.onpointerenter=()=>clearTimeout(closeTimer);bar.onpointerleave=e=>{clearTimeout(openTimer);if(!small.matches&&opened!=='search'&&e.pointerType==='mouse')closeTimer=setTimeout(()=>closeNav(),100)};
shade.onclick=()=>closeNav();$('.brand').onclick=()=>closeNav();mobile.onclick=()=>opened?closeNav(true):showNav('mobile',mobile,true);back.onclick=()=>{
 const from=opened;
 showNav('mobile',mobile);
 [...drop.querySelectorAll('[data-mob]')].find(el=>el.dataset.mob===from)?.focus();
};
$('#searchButton').onclick=e=>opened==='search'?closeNav(true):showNav('search',e.currentTarget);
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&opened){e.preventDefault();if(!back.hidden)back.click();else closeNav(true)}
 if(e.key==='Tab'&&opened){let keys=[...bar.querySelectorAll('button,a,input')].filter(x=>x.offsetParent&&getComputedStyle(x).visibility!=='hidden');if(!keys.length)return;let first=keys[0],last=keys.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}
});
function resetFooter(){closeNav();$$('footer details').forEach(d=>{d.open=!small.matches;d.querySelector('summary').tabIndex=small.matches?0:-1;d.querySelector('summary').onclick=e=>{if(!small.matches)e.preventDefault()}})}
small.addEventListener('change',resetFooter);resetFooter();
const summaries={
 VerifyInfo:['Verify','Find a report by compound or lot, or learn how to read a certificate.',[['Reading a COA','/research-documentation/reading-a-coa'],['Certificates of analysis','/coas']]],
 PenInfo:['Pen','Compare the available pen formats and product details.',list('Pens')],
 PeptideOverview:['Peptides','Series 01 brings individual compounds and blends together. Choose a product to compare the available vial sizes.',[['Individual compounds and blends','Vials'],['Blends','Blends'],['Browse all products','All products']]],
 StackInfo:[brandName('Stack'),'MOTS-c and TB-500 are separate products. Select a vial to see its available strengths.',[['MOTS-c','mots-c'],['TB-500','tb-500'],['All blends','Blends']]],
 MistInfo:[brandName('Nasal sprays'),'Compare twelve nasal sprays. Each listing includes the amount in the bottle.',[['Semax','semax-nasal-spray'],['Selank','selank-nasal-spray'],['Explore all sprays','Nasal sprays']]],
 CapsInfo:[brandName('Capsules'),'Compare BPC-157 and KPV as individual capsules or in a combined formula.',[['BPC-157','bpc-157-capsules'],['KPV','kpv-capsules'],['BPC-157 + KPV','bpc-157-kpv-capsules'],['Explore all capsules','Capsules']]]};
function dialog(k){
 closeNav();
 if(summaries[k]){
 const [name,detail,choices]=summaries[k];
 pane.innerHTML='<h2 id="dialogTitle">'+name+'</h2><p>'+detail+'</p><div class="rows">'+choices.map(([n,id])=>cta(n+ic('chev'),id)).join('')+'</div>';
 }else if(items.has(k)){
 const [cat,name,id,size]=items.get(k),variants={'mots-c':'10 mg, 20 mg or 40 mg','tb-500':'5 mg or 10 mg',retatrutide:'10, 15, 20, 30, 40 or 60 mg',tirzepatide:'10, 15, 20, 30, 40 or 60 mg',semaglutide:'10, 20 or 30 mg','ghk-cu':'50 mg or 100 mg','bpc-tb-500':'5 mg + 5 mg, 10 mg + 10 mg or 15 mg + 15 mg','retatrutide-pen':'16 mg or 40 mg per pen · Packs of 1, 3, 5 or 10',glow:'70 mg',klow:'80 mg','cjc-ipamorelin':'10 mg + 10 mg','tesa-ipa':'5 mg + 5 mg','semax-selank':'10 mg + 10 mg','vial-organizer':'10 slots · 67 × 46 × 41 mm · Vials sold separately'};
 let info=variants[id]||size;
 const price=document.querySelector('#catalog a[href="/product/'+CSS.escape(id)+'"]')?.closest('article, a:has([data-cad])')?.querySelector('[data-cad]')?.textContent;
 if(price&&price!=='—')info=[info,price].filter(Boolean).join(' · ');
 pane.innerHTML=cta('‹　'+brandName(cat),cat,'eyebrow')+'<h2 id="dialogTitle">'+escape(name)+'</h2>'+(info?'<div class="summary"><strong>'+(variants[id]?'Product details':'Featured format')+'</strong><p>'+escape(info)+'</p></div>':'')+'<p>Check current sizes, availability and pricing on the product page.</p><div class="buttons">'+cta('View product','/product/'+id,'pill')+cta('All '+cat.toLowerCase(),cat,'pill alt')+'</div>';
 }else if(['Compare','CreamCompare'].includes(k)){
 const c=k==='Compare';pane.innerHTML='<h2 id="dialogTitle">'+(c?'Compare vial sizes':'Compare face creams')+'</h2><p>'+(c?'Labelled amount per vial.':'Both formulas contain GHK-Cu and hyaluronic acid.')+'</p>'+ (c?[['Retatrutide','10, 15, 20, 30, 40 and 60 mg','retatrutide'],['Tirzepatide','10, 15, 20, 30, 40 and 60 mg','tirzepatide'],['Semaglutide','10, 20 and 30 mg','semaglutide']]:[['Veil','30 mL and 60 mL','ghk-cu-face-cream'],['Veil⁸','60 mL with Snap-8','ghk-cu-face-cream-snap-8']]).map(([n,z,id])=>'<div class="summary"><strong>'+n+'</strong><p>'+z+'</p>'+cta('View details ›',id,'product-link')+'</div>').join('')
 }else{
 const products=group(k);
 const tabs=['All products',...cats];
 pane.innerHTML='<h2 id="dialogTitle">'+brandName(k)+'</h2><div class="tabs">'+tabs.map(t=>cta(brandName(t),t).replace('<button ','<button aria-pressed="'+(t===k)+'" ')).join('')+'</div><div class="rows">'+products.map(([cat,name,id])=>cta(escape(name)+ic('chev'),'/product/'+id)).join('')+'</div>';
 }
 if(!popup.open)popup.showModal();popup.scrollTop=0;$('.close').focus({preventScroll:true})
}
$('.close').onclick=()=>popup.close();popup.onclick=e=>{if(e.target===popup){const r=popup.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)popup.close()}};
root.addEventListener('click',e=>{
 if(e.target.closest('#catalog,.pure-catalog-help'))return;
 const b=e.target.closest('[data-go],[data-mob],a');if(!b)return;
 if(b.dataset.mob)showNav(b.dataset.mob,mobile,true);else if(b.dataset.go)dialog(b.dataset.go);else if(b.tagName==='A'){
  closeNav();
  if(popup.open)popup.close();
  if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.button)return;
  if(b.hash==='#verify'){e.preventDefault();dialog('VerifyInfo');return}
  if(b.pathname==='/cart'){
   e.preventDefault();window.dispatchEvent(new Event('pure:open-cart'));
  }
 }
});
// Keep one copy of each issue, including when wrapping from the last to first.
const win=$('#window'),play=$('#play'),slides=$$('#track .slide'),dots=$$('[data-dot]');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
// Start only when the product stage is visible. Hold the reveal on its
// final frame until the visitor re-enters the section or chooses replay.
const film=$('#stack-film'),filmToggle=$('.film-toggle');
const filmPage=root.closest('.pure-page');
let stageVisible=false,autoPlayFilm=!reduced.matches;
if(film)film.muted=true;
function paintFilm(){
 if(!film)return;
 const fr=document.documentElement.lang.startsWith('fr');
 const action=film.ended?'Replay':film.paused?'Play':'Pause';
 const label=fr?({Replay:'Revoir',Play:'Lire',Pause:'Suspendre'})[action]+' la vidéo Stack':action+' Stack video';
 filmToggle.setAttribute('aria-label',label);
 filmToggle.querySelector('path').setAttribute('d',film.paused?'M5 2l9 6-9 6z':'M4 3h3v10H4zM9 3h3v10H9z');
}
function playFilm(){
 film.play().catch(error=>{
  if(error.name==='AbortError')return;
  autoPlayFilm=false;
  film.poster=film.dataset.still;
  paintFilm();
 });
}
function syncFilm(){
 if(!stageVisible||document.hidden||filmPage.inert||popup.open)film.pause();
 else if(autoPlayFilm&&film.paused&&!film.ended)playFilm();
}
if(film){
filmToggle.onclick=()=>{
 autoPlayFilm=film.paused;
 if(film.paused)playFilm();else film.pause();
};
for(const event of ['play','pause','ended'])film.addEventListener(event,paintFilm);
function filmFallback(){film.poster=film.dataset.still;filmToggle.hidden=true}
film.addEventListener('error',filmFallback);
if(film.error||!film.canPlayType('video/mp4'))filmFallback();
else{
 filmToggle.hidden=false;
 if(reduced.matches)film.poster=film.dataset.still;
 reduced.addEventListener('change',()=>{
  autoPlayFilm=!reduced.matches;
  if(reduced.matches){film.pause();film.poster=film.dataset.still}
  else syncFilm();
 });
 new IntersectionObserver(entries=>{
  for(const entry of entries){
   stageVisible=entry.intersectionRatio>=.35;
   if(!entry.isIntersecting&&film.ended&&autoPlayFilm)film.currentTime=0;
  }
  syncFilm();
 },{threshold:[0,.35]}).observe(film.parentElement);
 document.addEventListener('visibilitychange',syncFilm);
 // Both the research gate and product dialogs can obscure a deep link.
 new MutationObserver(syncFilm).observe(filmPage,{attributes:true,attributeFilter:['inert']});
 new MutationObserver(syncFilm).observe(popup,{attributes:true,attributeFilter:['open']});
}
// One pass per document. Disconnect before decoding so scrolling back cannot restart it.
if('IntersectionObserver' in window&&!reduced.matches){
 const card=$('#tiles .nasal');
 const trigger=new IntersectionObserver(entries=>{
  if(!entries.some(entry=>entry.isIntersecting&&entry.intersectionRatio>=.45))return;
  trigger.disconnect();
  const photo=card.querySelector('.hand-shot img');
  photo.decode().then(()=>{
   if(!reduced.matches)card.querySelector('.plume').classList.add('spray-once');
  }).catch(()=>{}); // Never play a spray on an empty stage.
 },{threshold:.45});
 trigger.observe(card);
}
}
if(win){
// The gallery is below the fold. Warm adjacent covers as it approaches the
// viewport, then fetch a directly selected cover if the visitor jumps ahead.
const posters=slides.map(s=>s.querySelector('img'));
const count=slides.length, middle=Math.floor(count/2);
let slide=0,requested=null,isPlaying=!reduced.matches,inView=false,touching=false,delay,settling;
let galleryNear=false,remaining=9000,started=0,progressFrame=0;
function stopClock(){
 if(delay!=null){
  clearTimeout(delay);
  remaining=Math.max(0,remaining-(performance.now()-started));
  delay=null;
 }
 cancelAnimationFrame(progressFrame);
 win.classList.remove('running');
}
function clock(now){
 if(delay==null)return;
 const elapsed=Math.min(1,Math.max(0,1-(remaining-(now-started))/9000));
 dots[slide].style.setProperty('--elapsed',(elapsed*100)+'%');
 if(elapsed<1)progressFrame=requestAnimationFrame(clock);
}
function warmPosters(index){
 for(const offset of [0,1,-1]){
  const poster=posters[(index+offset+count)%count];
  if(offset===0)poster.fetchPriority='auto';
  poster.loading='eager';
 }
}
const galleryApproach=new IntersectionObserver((entries,observer)=>{
 if(!entries.some(entry=>entry.isIntersecting))return;
 galleryNear=true;
 warmPosters(slide);
 observer.disconnect();
},{rootMargin:'420px'});
galleryApproach.observe(win);
function schedule(){
 stopClock();
 const run=inView&&isPlaying&&!document.hidden&&!touching&&!win.matches(':focus-within')&&!popup.open&&!opened;
 if(run){
  win.classList.add('running');
  started=performance.now();
  delay=setTimeout(()=>{
   delay=null;
   const next=(slide+1)%count;
   if(posters[next].complete&&posters[next].naturalWidth)advance(next,false);
   else{
    // Skip missing artwork without hanging on a single failed request.
    const loaded=slides.findIndex((_,i)=>i!==slide&&posters[i].naturalWidth);
    if(posters[next].complete&&loaded>=0)advance(loaded,false);
    else{remaining=1000;schedule()}
   }
  },remaining);
  progressFrame=requestAnimationFrame(clock);
 }
}
function markActive(n){
 stopClock();
 dots[slide].style.removeProperty('--elapsed');
 slide=n;remaining=9000;
 if(galleryNear)warmPosters(n);
 slides.forEach((s,i)=>{
  const active=i===slide;
  s.classList.toggle('on',active);
  s.setAttribute('aria-hidden',!active);
  for(const link of s.querySelectorAll('a'))link.tabIndex=active?0:-1;
  dots[i].setAttribute('aria-current',active);
  if(active&&isPlaying)dots[i].style.setProperty('--elapsed','0%');
 });
}
function distance(card){
 const r=card.getBoundingClientRect(), frame=win.getBoundingClientRect();
 return r.left-frame.left+(r.width-frame.width)/2;
}
function center(){
 // Move only off-screen cards when the native scroll animation has settled.
 slides.forEach((s,i)=>{s.style.order=(i-slide+count+middle)%count});
 const delta=distance(slides[slide]);
 if(Math.abs(delta)>.6)win.scrollLeft+=delta;
}
// Sync title, exposure, CTA and pagination in the scroll event itself.
// The settle timer is only for recycling the off-screen ends of the track.
function syncPosition(){
 const bounds=win.getBoundingClientRect(),mid=bounds.left+bounds.width/2;
 let nearest=slide,min=Infinity;
 slides.forEach((s,i)=>{
  const r=s.getBoundingClientRect(),delta=Math.abs(r.left+r.width/2-mid);
  if(delta<min){nearest=i;min=delta}
 });
 if(nearest!==slide)markActive(nearest);
}
function advance(n,manual=true){
 if(manual)takeControl();
 clearTimeout(settling);
 const target=(n+count)%count;
 warmPosters(target);
 let delta=distance(slides[target]);
 // An offscreen selection enters from one side. Keep native swiping
 // and the live anchor stationary while exchanging the remote cover.
 if(!reduced.matches&&Math.abs(delta)>slides[target].offsetWidth*1.5){
  const adjacent=slides[(slide+count+Math.sign(delta))%count];
  const order=adjacent.style.order;
  adjacent.style.order=slides[target].style.order;
  slides[target].style.order=order;
  delta=distance(slides[target]);
 }
 if(reduced.matches||Math.abs(delta)<1){
  requested=null;
  markActive(target);
  center();
 }else{
  requested=target;
  stopClock();
  win.scrollTo({left:win.scrollLeft+delta,behavior:'smooth'});
 }
 if(requested===null)schedule();
 return target;
}
function settle(){
 if(touching)return;
 requested=null;
 syncPosition();
 center();
 schedule();
}
function afterScroll(){
 clearTimeout(settling);
 if(!touching)settling=setTimeout(settle,150);
}
// Never rotate the track under a finger that is still resting on the screen.
function takeControl(){if(isPlaying){isPlaying=false;paintPlay()}}
win.addEventListener('wheel',e=>{if(Math.abs(e.deltaX)>Math.abs(e.deltaY))takeControl()},{passive:true});
let initialTouch;
win.addEventListener('touchmove',e=>{
 if(!initialTouch||e.touches.length!==1)return;
 const dx=Math.abs(e.touches[0].clientX-initialTouch.clientX);
 const dy=Math.abs(e.touches[0].clientY-initialTouch.clientY);
 if(dx>10&&dx>dy*1.2)takeControl();
},{passive:true});
win.addEventListener('touchstart',e=>{
 initialTouch=e.touches[0];
 touching=true;
 requested=null;
 clearTimeout(settling);
 stopClock();
},{passive:true});
function release(e){
 touching=e.touches.length>0;
 afterScroll();
}
win.addEventListener('touchend',release,{passive:true});
win.addEventListener('touchcancel',release,{passive:true});
win.addEventListener('scroll',()=>{
 syncPosition();
 stopClock();
 afterScroll();
},{passive:true});
function paintPlay(){
 play.innerHTML='<svg aria-hidden="true" viewBox="0 0 16 16"><path fill="currentColor" d="'+(isPlaying?'M4 3h3v10H4zM9 3h3v10H9z':'M5 2l9 6-9 6z')+'"/></svg>';
 const fr=document.documentElement.lang.startsWith('fr');
 play.setAttribute('aria-label',fr?(isPlaying?'Suspendre le diaporama':'Lire le diaporama'):(isPlaying?'Pause gallery':'Play gallery'));
 schedule();
}
play.onclick=()=>{
 isPlaying=!isPlaying;
 if(!isPlaying&&requested!==null){
  win.scrollTo({left:win.scrollLeft,behavior:'instant'});
  syncPosition();requested=null;center();
 }
 paintPlay();
};
reduced.addEventListener('change',()=>{if(reduced.matches){isPlaying=false;paintPlay()}});
dots.forEach((d,i)=>d.onclick=()=>advance(i));
for(const btn of $$('#showcase [data-shift]'))btn.onclick=()=>advance((requested??slide)+Number(btn.dataset.shift));
let down=null,dragged=false;
win.addEventListener('pointerdown',e=>{down=e.pointerType==='mouse'?e.clientX:null;dragged=false});
win.addEventListener('pointerup',e=>{
 if(down!==null&&Math.abs(e.clientX-down)>45){
  dragged=true;
  advance(slide+(e.clientX<down?1:-1));
 }
 down=null;
});
win.addEventListener('click',e=>{
 if(dragged&&e.detail){e.preventDefault();e.stopPropagation();dragged=false;return}
 const card=e.target.closest('.slide');
 if(card&&!card.classList.contains('on')){e.preventDefault();e.stopPropagation();advance(slides.indexOf(card))}
},true);

win.addEventListener('focusin',schedule);
win.addEventListener('focusout',()=>queueMicrotask(schedule));
$('#showcase').onkeydown=e=>{
 if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
  e.preventDefault();
  const target=advance((requested??slide)+(e.key==='ArrowRight'?1:-1));
  dots[target].focus({preventScroll:true});
 }
};
document.addEventListener('visibilitychange',schedule);
popup.addEventListener('close',schedule);
syncGallery=schedule;
new IntersectionObserver(entries=>{inView=entries[0].intersectionRatio>=.15;schedule()},{threshold:.15}).observe(win);
new ResizeObserver(center).observe(win);
markActive(0);
center();
paintPlay();

}
// Keep the native count in sync after the checkout module replaces its trigger.
const bag=$('.bag'),mount=document.querySelector('.pure-header');
function reflectCount(){
 const label=mount.querySelector('button[aria-label^="Open checkout"]')?.getAttribute('aria-label');
 const count=label?.match(/(\d+) item/)?.[1];
 bag.setAttribute('aria-label',label||'Shopping bag');
 if(+count>0)bag.dataset.qty=count;else delete bag.dataset.qty;
}
new MutationObserver(reflectCount).observe(mount,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-label']});reflectCount();
// A deep link may open the existing format drawer before the user enters the catalogue.
function syncRoute(){
 if(location.hash==='#verify')$('#verify').open=true;
 root.classList.toggle('catalog-mode',location.hash==='#catalog');
 if(location.hash==='#catalog')document.getElementById('catalog')?.scrollIntoView({block:'start'});
}
window.addEventListener('hashchange',syncRoute);
window.addEventListener('popstate',syncRoute);
syncRoute();
const originalTitle=document.title;
// Canadian French storefront. Catalogue entries keep the names used on the storefront.
const messages={
 "Research materials and lab supplies.":"Matériel et fournitures de laboratoire.",
 "Retatrutide, Tirzepatide and Semaglutide.":"Rétatrutide, tirzépatide et sémaglutide.",
 "GHK-Cu, on its own and in blends.":"GHK-Cu, seul ou en mélange.",
 "See what’s in each blend.":"Découvrez chaque mélange.",
 "Explore the spray collection.":"Découvrez les vaporisateurs.",
 "Compare capsule counts and formats.":"Comparez les quantités et les formats.",
 "Two GHK-Cu creams. Side by side.":"Deux crèmes au GHK-Cu à comparer.",
 "Storage, cases and lab essentials.":"Rangement, étuis et fournitures de laboratoire.",
 "Explore pen formats and pack sizes.":"Découvrez les formats et les quantités.",
 "For laboratory research only. Not for human or animal use.":"Pour la recherche en laboratoire uniquement. Ne pas utiliser chez les humains ni les animaux.",
 "Search lab reports":"Rechercher des rapports",
 "Products":"Produits",
 "Documentation":"Documentation",

 "Research materials, laboratory supplies, and lot documentation. For laboratory research only. Not for human or animal use.":"Matériel de recherche, fournitures de laboratoire et documentation de lot. Pour la recherche en laboratoire uniquement. Ne pas utiliser chez les humains ni les animaux.",
 "Browse catalog":"Parcourir le catalogue",
 "Compare catalog formats, labeled quantities, and available sample reports.":"Comparez les formats, les quantités indiquées et les rapports d’échantillons disponibles.",
 "Copper peptide catalog entries, labeled quantities, and documentation.":"Fiches des peptides de cuivre, quantités indiquées et documentation.",
 "Compare listed components and labeled quantities for laboratory research blends.":"Comparez les composants et les quantités indiquées des mélanges de recherche.",
 "Compare catalog formats and available product documentation.":"Comparez les formats et la documentation disponible.",
 "Compare catalog package sizes, label details, and documentation.":"Comparez les formats d’emballage, les étiquettes et la documentation.",
 "Compare listed format, package size, and label details.":"Comparez le format, la taille de l’emballage et l’étiquette.",
 "Laboratory storage cases and accessories with size and fit details.":"Boîtiers et accessoires de rangement pour laboratoire, avec dimensions et compatibilité.",
 "Compare device dimensions and product documentation.":"Comparez les dimensions et la documentation des dispositifs.",
 "How to distinguish laboratory findings from clinical outcomes.":"Comment distinguer les résultats de laboratoire des résultats cliniques.",
 "How study design changes what a copper-peptide result can tell you.":"Comment la conception d’une étude influence l’interprétation des résultats.",
 "How to interpret receptor measurements and study limitations.":"Comment interpréter les mesures des récepteurs et les limites des études.",
 "How to compare what researchers measured and what remains unknown.":"Comparez les mesures des chercheurs et ce qui reste inconnu.",
 "What a temperature record can and cannot establish about a shipment.":"Ce qu’un relevé de température peut établir ou non sur un envoi.",
 "What HPLC and mass spectrometry reports can tell you about the sample tested.":"Ce que les rapports de CLHP et de spectrométrie de masse révèlent sur l’échantillon testé.",
 "How to distinguish cell, animal, and human study evidence.":"Comment distinguer les données cellulaires, animales et humaines.",
 "Understand units, rounding, and measurement uncertainty.":"Comprendre les unités, l’arrondissement et l’incertitude de mesure.",
 "A seasonal reading list on documentation, storage, and shipping records.":"Une sélection de lectures sur la documentation, le rangement et les dossiers d’expédition.",
 "Research methods":"Méthodes de recherche",
 "Laboratory tools":"Outils de laboratoire",
 "U.S. delivery":"Livraison aux États-Unis",
 "Waterloo Region service":"Service dans la région de Waterloo",
 'All Products':'Tous les produits','Research Peptides':'Peptides de recherche','Lab Supplies':'Fournitures','Research Library':'Bibliothèque','Calculators':'Calculateurs','Testing & COA':'Analyses et certificats','U.S. Shipping':'Livraison aux États-Unis','Shop':'Magasiner','Support':'Assistance','Learn more':'En savoir plus','Buy':'Acheter',
 'Built for More.':'Pour aller plus loin.',
 'Pure formulas for recovery, vitality, and daily optimization.':'Des formules pures pour la récupération, la vitalité et le mieux-être au quotidien.',
 'Shop gifts':'Magasiner les cadeaux',
 'Shop gifts.':'Cadeaux.','All gifts':'Tous les cadeaux','Something for':'Un cadeau pour','every lab.':'chaque labo.',
 'Holiday picks':'Sélection des Fêtes','Holiday picks.':'Sélection des Fêtes.','One from every family.':'Un choix par gamme.',
 'Shop by price.':'Par prix.','Find your range.':'Selon votre budget.','Under $50':'Moins de 50 $','$50 – $100':'50 à 100 $','Over $100':'Plus de 100 $',
 'Pure Gift Card':'Carte-cadeau Pure','Let them choose.':'À eux de choisir.','Explore gift cards':'Voir les cartes-cadeaux',
 'From':'Dès','Choose a size':'Choisir un format','Illustrative rendering. For laboratory research only. Not for human or animal use.':'Illustration. Pour la recherche en laboratoire uniquement. Aucun usage humain ou animal.',
 'Individual compounds and blends.':'Composés individuels et mélanges.',
 'Next-gen metabolic support with Retatrutide and Tirzepatide.':'Soutien métabolique de nouvelle génération avec le rétatrutide et le tirzépatide.',
 'Pure copper peptide for skin, hair, and cellular renewal.':'Peptide de cuivre pur pour la peau, les cheveux et le renouvellement cellulaire.',
 'Targeted blends for endurance, recovery, and cellular energy.':'Des mélanges ciblés pour l’endurance, la récupération et l’énergie cellulaire.',
 'Fast-acting nasal sprays for focus, calm, and cognitive clarity.':'Des vaporisateurs nasaux à action rapide pour la concentration, le calme et la clarté mentale.',
 'Daily oral essentials for gut health and inflammation balance.':'Des essentiels quotidiens pour la santé intestinale et l’équilibre inflammatoire.',
 'Topical copper peptide serum for hydration and skin elasticity.':'Sérum aux peptides de cuivre pour l’hydratation et l’élasticité de la peau.',
 'Precision reconstitution supplies and daily hardware.':'Matériel de précision pour la reconstitution et accessoires du quotidien.',
 'Calibrated delivery systems for daily precision.':'Systèmes calibrés pour une précision au quotidien.',
 'Compare the available pen formats and product details.':'Comparez les formats de stylos et leurs caractéristiques.',
 'Explore':'Découvrir','Read guide':'Lire le guide','View guide':'Voir le guide','Shop edit':'Voir la sélection',
 "Performance":"Performance",
 "Inside the peptide pathways engineered to rebuild tissue fast.":"Les mécanismes des peptides étudiés pour la réparation des tissus.",
 "Cellular":"Cellulaire",
 "How copper peptides signal collagen, density, and dermal renewal.":"Peptides de cuivre, collagène, densité et renouvellement cutané.",
 "Body Comp":"Composition corporelle",
 "Next-generation dual and triple receptor signaling, decoded.":"Comprendre les mécanismes des doubles et triples agonistes.",
 "Cognitive":"Cognition",
 "Intranasal neuro-peptides built for calm, focus, and recall.":"Neuropeptides intranasaux, calme, concentration et mémoire.",
 "Hardware":"Matériel",
 "Precision storage, temperature stability, and sterile handling.":"Conservation, stabilité thermique et manipulation stérile.",
 "Transparency":"Transparence",
 "Inside our HPLC and mass spectrometry batch verification.":"Comprendre les rapports de lot par CLHP et spectrométrie de masse.",
 "Daily":"Au quotidien",
 "Oral peptide pathways supporting gut barrier and systemic balance.":"Peptides oraux, barrière intestinale et équilibre systémique.",
 "Delivery":"Administration",
 "Micro-dosing mechanics engineered for effortless daily accuracy.":"La mécanique du microdosage et la précision des mesures.",
 "Curated":"Sélection",
 "Limited seasonal kits built for recovery and peak output.":"Une sélection hivernale autour de la récupération et de la performance.",
 'Find a report by compound or lot, or learn how to read a certificate.':'Trouvez un rapport par composé ou par lot, ou apprenez à lire un certificat.',
 'For laboratory research only. Not for human or animal use. See the':'Pour la recherche en laboratoire uniquement. Ne pas utiliser chez les humains ni les animaux. Consultez notre',
 'research use policy':'politique de recherche',
 '. Product images and pen finishes are illustrative. Check the product page for current sizes and availability.':'. Les images et les finis des stylos sont présentés à titre indicatif. Consultez la page du produit pour connaître les formats et la disponibilité.',
 'Supplier reports':'rapports des fournisseurs',
 'cover the samples submitted for testing. They do not verify individual PURE orders. Learn':'décrivent les échantillons fournis et ne sont pas liés aux commandes individuelles de PURE. Découvrez',
 'how to read a certificate of analysis':'comment lire un certificat d’analyse',
 'Shop and Learn':'Magasiner et découvrir','Your Account':'Votre compte','Research':'Recherche','Help':'Aide','About Pure':'À propos de Pure',
 'Sign in':'Ouvrir une session','Shopping bag':'Panier','Volume pricing':'Prix de volume','Certificates of analysis':'Certificats d’analyse',
 'Reading a COA':'Lire un certificat','Research guides':'Guides de recherche','Research use':'Usage en recherche',
 'Customer care':'Service à la clientèle','Shipping policy':'Politique d’expédition','Buying in the U.S.':'Achats aux États-Unis','Buying in Canada':'Achats au Canada','Contact Pure':'Joindre Pure',
 'About us':'À propos','Service directory':'Répertoire des services','Privacy choices':'Choix de confidentialité',
 'More ways to shop':'Autres façons de magasiner','Browse all products':'Voir tous les produits','or':'ou','contact Pure support':'joindre l’assistance Pure',
 'English':'Français (Canada)','Collections':'Collections','Free laboratory calculators':'Calculateurs de laboratoire gratuits','Français':'English','Copyright © 2026 PURE. All rights reserved.':'© 2026 PURE. Tous droits réservés.',
 'Privacy Policy':'Politique de confidentialité','Use of Cookies':'Utilisation des témoins','Terms of Use':'Conditions d’utilisation','Sales and Refunds':'Ventes et remboursements','Legal':'Mentions légales','Site Map':'Plan du site',
 'Explore Peptides':'Découvrir Peptides','Explore Series 01':'Découvrir la série 01','Explore GLP-1':'Découvrir GLP-1','Compare strengths':'Comparer les teneurs',
 'Resources':'Ressources','More from Pure':'Autres liens','Lab reports':'Rapports de laboratoire','Shipping':'Expédition','Contact support':'Joindre l’assistance',
 'Shop all products':'Tous les produits','All products':'Tous les produits','Featured':'En vedette','Shopping help':'Aide aux achats','Your account':'Votre compte',
 'All peptides':'Tous les peptides','All blends':'Tous les mélanges','MOTS-c and TB-500':'MOTS-c et TB-500','Choose a vial':'Choisir une fiole','View both compounds':'Voir les deux composés',
 'Explore all sprays':'Tous les vaporisateurs','Explore all capsules':'Toutes les capsules','Explore both formulas':'Les deux formules','Shop by size':'Choisir un format','Explore the collection':'Découvrir la collection','Accessories':'Accessoires',
 'Explore compounds and blends':'Composés et mélanges','Explore all nasal sprays':'Tous les vaporisateurs nasaux','Explore both face creams':'Les deux crèmes pour le visage','More for creams':'À propos des crèmes',
 'Find a lab report':'Trouver un rapport de laboratoire','Read a certificate':'Lire un certificat','Report details':'Détails du rapport','Get help':'Obtenir de l’aide',
 'View details ›':'Voir les détails ›','View product':'Voir le produit','Compare vial sizes':'Comparer les formats','Compare face creams':'Comparer les crèmes','Check current sizes, availability and pricing on the product page.':'Consultez la fiche du produit pour les formats, la disponibilité et les prix.',
 'Product details':'Détails du produit','Featured format':'Format présenté','Labelled amount per vial.':'Quantité par fiole selon l’étiquette.',
 'Quick links':'Liens rapides','Search results':'Résultats de recherche','Search Pure':'Rechercher dans Pure','No matching products.':'Aucun résultat.'
};
const originalText=new WeakMap();
let french=false;
function languageText(v){
 const trimmed=v.trim();
 if(!trimmed)return v;
 const translated=messages[trimmed]||trimmed.replace(/^Explore /,'Découvrir ').replace(/^Shop /,'Magasiner ').replace(/^More from /,'Plus de ').replace(/^More for /,'À propos de ');
 return v.replace(trimmed,translated)
}
function renderLanguage(el){
 const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
 for(let n=walker.nextNode();n;n=walker.nextNode()){
  if(n.parentElement.closest('svg,style,script,#catalog,.pure-catalog-help,.poster'))continue;
  if(!originalText.has(n))originalText.set(n,n.nodeValue);
  const source=originalText.get(n);
  const value=french&&source==='Verify'&&n.parentElement.matches('.slide .pill')?'Vérifier':french?languageText(source):source;
  if(n.nodeValue!==value)n.nodeValue=value;
 }
 if($('#find'))$('#find').placeholder=french?'Rechercher dans Pure':'Search Pure'
}
const marketLabel=$('#market-label');
function updateMarketLabel(){
 const cad=window.AltaLocale?.effectiveCurrency==='CAD';
 marketLabel.textContent=french?'Canada (Français / CAD)':cad?'Canada (English / CAD)':'United States (English / USD)';
 for(const link of $$('[data-home-market]')){
  const active=link.dataset.homeMarket===(french?'fr':cad?'ca':'us');
  if(active)link.setAttribute('aria-current','true');else link.removeAttribute('aria-current');
 }
}
function setHomeLanguage(next){
 french=next;document.documentElement.lang=french?'fr-CA':window.AltaLocale?.effectiveCurrency==='CAD'?'en-CA':'en-US';
 renderLanguage(root);paintFilm();updateMarketLabel();
 if(play){
  play.setAttribute('aria-label',french?(play.querySelector('path')?.getAttribute('d')?.startsWith('M4')?'Suspendre le diaporama':'Lire le diaporama'):(play.querySelector('path')?.getAttribute('d')?.startsWith('M4')?'Pause gallery':'Play gallery'));
  for(const b of $$('#showcase [data-shift]'))b.setAttribute('aria-label',b.dataset.shift==='1'?(french?'Article suivant':'Next story'):(french?'Article précédent':'Previous story'));
 }
 for(const link of $$('#track a[href*="/guides/"],#directory a[href*="/guides/"]')){
  if(link.hasAttribute('data-coa-english'))continue;
  link.setAttribute('href',link.pathname.replace(/^\/(fr\/)?guides\//,french?'/fr/guides/':'/guides/'));
 }
 for(const link of $$('a[data-coa-english][data-coa-french]')){
  link.setAttribute('href',french?link.dataset.coaFrench:link.dataset.coaEnglish);
 }
 slides.forEach((card,i)=>{
  for(const item of card.querySelectorAll('[data-fr]')){
   item.dataset.en ||= item.textContent;
   item.textContent=french?item.dataset.fr:item.dataset.en;
  }
  const action=card.querySelector('.pill'),title=card.querySelector('h2').textContent;
  card.querySelector('.poster').setAttribute('aria-label',action.textContent+' — '+title);
  dots[i].setAttribute('aria-label',(french?'Afficher ':'Show ')+title);
 });
 document.title=french&&film?'PURE Labs | Peptides de recherche et fournitures de laboratoire aux États-Unis et au Canada':originalTitle
};
const marketQuery=new URLSearchParams(location.search);
const preferences=window.AltaLocale;
if(marketQuery.get('lang')==='fr')setHomeLanguage(true);
else if(preferences?.language==='fr')setHomeLanguage(true);
for(const link of $$('[data-home-market]'))link.addEventListener('click',event=>{
 if(!preferences||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 const selected=link.dataset.homeMarket;
 preferences.setCurrency(selected==='us'?'USD':'CAD');
 preferences.setLanguage?.(selected==='fr'?'fr':'en');
 setHomeLanguage(selected==='fr');
});
preferences?.onChange?.(updateMarketLabel);
preferences?.ready?.then?.(updateMarketLabel);
updateMarketLabel();
const watchLanguage=new MutationObserver(()=>{if(french){renderLanguage(drop);renderLanguage(pane)}});
for (const root of [drop,pane])watchLanguage.observe(root,{childList:true,subtree:true});

const linkedPanel=marketQuery.get('panel');
const approvedPanels=new Set(['PeptideOverview','Compare','StackInfo','CreamCompare','Metabolic peptides','Stack','Vials','Blends','Pens','Nasal sprays','Capsules','Creams','Supplies']);
const comparePaths=new Map([
 ['Compare','/series/glp-1?compare=retatrutide,tirzepatide,semaglutide'],
 ['CreamCompare','/series/hydraveil?compare=ghk-cu-face-cream,ghk-cu-face-cream-snap-8'],
 ['Stack','/series/corestack?compare=mots-c,tb-500']
]);
if(comparePaths.has(linkedPanel))location.replace(comparePaths.get(linkedPanel));
else if(approvedPanels.has(linkedPanel)){
 const openLinkedPanel=()=>{if(!filmPage.inert)dialog(linkedPanel);else{
  const wait=new MutationObserver(()=>{if(!filmPage.inert){wait.disconnect();dialog(linkedPanel);}});
  wait.observe(filmPage,{attributes:true,attributeFilter:['inert']});
 }};
 requestAnimationFrame(openLinkedPanel);
}
