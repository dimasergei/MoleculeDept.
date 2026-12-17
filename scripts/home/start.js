// Enhance the already-rendered home without rebuilding the catalog on the phone.
// Use the card heading, never the decorative text printed on its photo.
function cardLabel(link, price) {
 const heading=link.querySelector(':scope > strong');
 if(heading)return 'Open '+heading.textContent+', starting at '+price.replace(/^From /,'');
 return link.textContent+', '+price;
}

const all=selector=>Array.from(document.querySelectorAll(selector));
const one=selector=>document.querySelector(selector);
const page=one('.pure-page');
const catalog=one('#catalog');
const grids=all('.pure-catalog-grid');
const tabs=all('.pure-catalog-controls nav button');
const compact=one('.pure-catalog-controls > button');
const header=one('.pure-header [aria-label^="Open checkout"]');
const dock=one('.pure-dock [aria-label="Cart"]');
const slides=all('.pure-slides button'),scenes=all('.pure-scene');
const hero=one('.pure-vial-link');
const status=document.createElement('span');
status.setAttribute('role','status');
status.className='sr-only';
page.append(status);
const locale=window.AltaLocale;

function showFailure(url){
 status.className='fixed bottom-20 inset-x-0 z-[50] bg-white p-4 text-center';
 const retry=document.createElement('a');
 retry.href=url;
 retry.textContent='Open the full page';
 status.replaceChildren('Unable to open this panel. ',retry);
}

// Always gate US access, including direct checkout and format URLs.
async function access(){
 await locale.countryReady;
 if(locale.country!=='US')return;
 const key='pure-us-age-confirmed';
 try{if(sessionStorage.getItem(key))return;}catch{}
 const notice=one('#pure-us-notice').content.firstElementChild.cloneNode(true);
 const button=notice.querySelector('button');
 page.inert=true;
 document.body.append(notice);
 button.focus({preventScroll:true});
 await new Promise(done=>button.addEventListener('click',done,{once:true}));
 try{sessionStorage.setItem(key,'1');}catch{}
 page.inert=false;
 notice.remove();
}
const allowed=access();

let displayed;
function priceCards(){
 const currency=locale.effectiveCurrency==='CAD'?'cad':'usd';
 if(displayed===currency)return;
 displayed=currency;
 for(const node of all('#catalog .pure-card-price,#catalog .pure-format-price')){
  const link=node.closest('a')||node.closest('article').querySelector('h2 a');
  const text=node.dataset[currency];
  node.textContent=text;
  node.setAttribute('aria-busy','false');
  link.setAttribute('aria-label',cardLabel(link,text));
 }
}
locale.ready.then(()=>{priceCards();locale.onChange(priceCards);});

function select(index){
 grids.forEach((grid,i)=>{
  grid.hidden=i!==index;
  tabs[i].setAttribute('aria-pressed',String(i===index));
 });
 catalog.setAttribute('aria-label',tabs[index].textContent+' catalog');
}
tabs.forEach((button,index)=>button.addEventListener('click',()=>select(index)));
function density(small){
 grids.forEach(grid=>grid.dataset.density=small?'six':'four');
 compact.setAttribute('aria-pressed',String(small));
 const svg=compact.querySelector('svg');
 svg.replaceWith(one(small?'#pure-grid-six':'#pure-grid-four').content.firstElementChild.cloneNode(true));
}
try{if(localStorage.getItem('pure:catalog-density')==='six')density(true);}catch{}
compact.addEventListener('click',()=>{
 const small=compact.getAttribute('aria-pressed')!=='true';
 density(small);
 try{localStorage.setItem('pure:catalog-density',small?'six':'four');}catch{}
});

let slide=0;
slides.forEach((button,index)=>button.addEventListener('click',()=>{
 slide=index;
 one('.pure-hero').dataset.scene=String(index);
 for(const [i,scene] of scenes.entries()){
  scene.dataset.active=String(i===index);
  slides[i].setAttribute('aria-pressed',String(i===index));
  for(const img of scene.querySelectorAll('img'))img.fetchPriority=i===index?'auto':'low';
 }
 const label=scenes[index].dataset.label;
 one('.pure-hero [aria-live]').textContent=label;
 hero.setAttribute('aria-label','View '+label);
}));

// Load the exact saved-cart parser only for returning customers.
let countVersion=0;
async function count(){
 const version=++countVersion;
 let stored;
 try{stored=localStorage.getItem('pp-cart');}catch{}
 let n=0;
 if(stored&&stored!=='[]'){
  const cart=await import('../../nextzy-app/lib/cart');
  n=cart.cartCount(cart.readCart());
 }
 if(!header.isConnected||version!==countVersion)return;
 header.setAttribute('aria-label','Open checkout, '+n+' item'+(n===1?'':'s'));
 const icon=header.querySelector('svg');
 let badge=header.querySelector('[data-count]');
 if(!n){badge?.remove();return;}
 if(!badge){
  badge=document.createElement('span');badge.dataset.count='';
  badge.className='relative top-[.125em]';icon.before(badge);
 }
 badge.textContent=String(n);
}
function refresh(){count().catch(()=>{});}
function storage(event){if(!event.key||event.key==='pp-cart')refresh();}
window.addEventListener('storage',storage);
window.addEventListener('pure:cart-change',refresh);
refresh();

let opening=false;
async function openBag(){
 if(opening)return;
 opening=true;header.setAttribute('aria-busy','true');
 status.textContent='Opening checkout…';
 try{
  await allowed;
  const bag=await import('./bag.jsx');
  bag.open(header);
  window.removeEventListener('pure:open-cart',openBag);
  window.removeEventListener('storage',storage);
  window.removeEventListener('pure:cart-change',refresh);
  status.textContent='';
 }catch{
  opening=false;
  header.setAttribute('aria-busy','false');
  showFailure('/checkout');
 }
}
header.addEventListener('click',openBag);
dock.addEventListener('click',()=>window.dispatchEvent(new Event('pure:open-cart')));
window.addEventListener('pure:open-cart',openBag);

let panels,epoch=0;
async function openPanel(request){
 const token=++epoch;
 status.textContent='Opening product…';
 try{
  await allowed;
  panels=await import('./viewer.jsx');
  if(token!==epoch)return;
  status.textContent='';
  const {id,size,anchor,push}=request;
  if(anchor){
   const index=grids.indexOf(anchor.closest('.pure-catalog-grid'));
   select(index);
   if(push){
    const url=new URL(location.href);
    url.searchParams.delete('size');
    url.hash=encodeURIComponent(anchor.id);
    history.pushState({pureFormatOverlay:anchor.id},'',url);
   }else{
    anchor.closest('article').scrollIntoView({block:'center'});
    anchor.focus({preventScroll:true});
   }
   panels.showFormat(index,anchor.id);
  }else{
   const link=one('#catalog a[href="/product/'+CSS.escape(id)+'"]');
   if(link)select(grids.indexOf(link.closest('.pure-catalog-grid')));
   if(push)history.pushState({pureProductOverlay:true,id},'',request.url);
   panels.showProduct(id,size);
  }
 }catch{
  if(token===epoch)showFailure(request.url);
 }
}

function restore(){
 let id='';
 try{id=decodeURIComponent(location.hash.slice(1));}catch{}
 const anchor=id.startsWith('option-format-')&&document.getElementById(id);
 if(anchor&&catalog.contains(anchor))return openPanel({anchor,url:anchor.href});
 const match=location.pathname.match(/^\/product\/([a-z0-9-]+)\/?$/);
 if(match){
  const sizes=new URLSearchParams(location.search).getAll('size');
  return openPanel({id:match[1],size:sizes.length===1?sizes[0]:undefined,url:location.href});
 }
 epoch++;status.textContent='';
 panels?.hide();
}
window.addEventListener('popstate',restore);
window.addEventListener('hashchange',restore);

function featured({dataset:{item:id,size}}){
 openPanel({id,size,push:true,url:'/product/'+id+'?size='+encodeURIComponent(size)});
}
hero?.addEventListener('click',()=>featured(scenes[slide]));
for(const card of all('.pure-featured button'))card.addEventListener('click',()=>featured(card));
catalog.addEventListener('click',event=>{
 if(event.defaultPrevented||event.button!==0||event.altKey||event.metaKey||event.shiftKey||event.ctrlKey)return;
 const link=event.target.closest('a[aria-haspopup="dialog"]');
 if(!link)return;
 event.preventDefault();
 if(link.id.startsWith('option-format-'))openPanel({anchor:link,url:link.href,push:true});
 else openPanel({id:link.pathname.slice('/product/'.length),url:link.href,push:true});
});
if(location.pathname==='/checkout'||location.pathname==='/cart')openBag();
else restore();
