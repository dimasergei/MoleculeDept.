(()=>{
 'use strict';
 const root=document.querySelector('.gift-guide');
 if(!root)return;
 const q=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)];
 const data=JSON.parse(document.getElementById('gg-data').textContent);
 // Quick look needs this script, so its buttons start here.
 const plus='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>';
 for(const card of all('#gift-rail article')){
  const more=document.createElement('button');
  more.type='button';more.className='gg-more';more.innerHTML=plus;
  more.setAttribute('aria-haspopup','dialog');
  more.setAttribute('aria-label','Quick look at '+card.querySelector('h3').textContent);
  card.append(more);
 }
 // The price rail repeats the same cards, cheapest first.
 const lowest=card=>Number(data[card.dataset.product].options[0].usd.replace(/[^\d.]/g,''));
 q('#gift-budget').append(...all('#gift-rail article').sort((a,b)=>lowest(a)-lowest(b)).map(card=>{
  const copy=card.cloneNode(true);copy.hidden=false;return copy;
 }));
 q('#by-price').hidden=false;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const behavior=()=>motion.matches?'instant':'smooth';
 const nav=q('.gg-families'),shelf=q('#gift-rail'),budget=q('#gift-budget');
 const families=all('[data-choose]'),bands=all('.gg-bands button');
 const locale=window.AltaLocale;
 const currency=()=>locale?.effectiveCurrency==='CAD'?'cad':'usd';
 const fr=()=>document.documentElement.lang.startsWith('fr');
 const t=(en,alt)=>fr()?alt:en;
 const familyName=key=>key==='Accessories'?t(key,'Accessoires'):key;
 let active='all',amount=0;
 const actions=new Map();
 for(const rail of [nav,shelf,budget]){
  const panel=rail.nextElementSibling?.matches('.gg-actions')?rail.nextElementSibling:rail.parentElement.querySelector('.gg-actions');
  const [left,right]=panel.querySelectorAll('button');
  const visible=()=>[...rail.children].filter(c=>!c.hidden);
  function sync(){
   const end=rail.scrollWidth-rail.clientWidth;
   panel.hidden=end<3;
   left.disabled=rail.scrollLeft<=2;
   right.disabled=rail.scrollLeft>=end-2;
  }
  let frame=0;
  function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})}
  function move(step){
   const [a,b]=visible();if(!b)return;
   const distance=b.offsetLeft-a.offsetLeft;
   rail.scrollBy({left:distance*step*(rail===nav?Math.max(1,Math.floor(rail.clientWidth/distance)-1):1),behavior:behavior()});
  }
  left.onclick=()=>move(-1);right.onclick=()=>move(1);
  rail.addEventListener('scroll',schedule,{passive:true});
  rail.addEventListener('keydown',e=>{
   if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
   const step=e.key==='ArrowLeft'?-1:1;
   if(rail===nav){
    const next=families[families.indexOf(e.target.closest('a'))+step];
    if(next)next.focus();
   }else if(e.target===rail)move(step);
   else{
    const nodes=visible(),item=nodes[nodes.indexOf(e.target.closest('article'))+step];
    item?.querySelector(e.target.closest('button')?'button':'a')?.focus();
   }
   e.preventDefault();
  });
  actions.set(rail,()=>{rail.scrollLeft=0;schedule()});
  if(window.ResizeObserver)new ResizeObserver(schedule).observe(rail);
  else window.addEventListener('resize',schedule);
  window.addEventListener('pageshow',schedule);
  sync();
 }
 const reset=rail=>{
  actions.get(rail)();
  if(motion.matches||!rail.animate)return;
  for(const [i,card] of [...rail.children].filter(c=>!c.hidden).slice(0,5).entries())
   card.animate([{opacity:0,transform:'translateX(18px)'},{opacity:1,transform:'none'}],
   {duration:430,delay:i*36,fill:'backwards',easing:'cubic-bezier(.19,.78,.18,1)'});
 };
 function choose(key,animate){
  const link=families.find(a=>a.dataset.choose===key)||families[0];
  active=link.dataset.choose;
  const allPicks=active==='all';
  for(const a of families)if(a===link)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current');
  for(const card of shelf.children)card.hidden=allPicks?!card.hasAttribute('data-pick'):card.dataset.line!==active;
  q('#gg-head strong').textContent=allPicks?t('Holiday picks.','Sélection des Fêtes.'):familyName(active)+'.';
  q('#gg-head span').textContent=allPicks?t('One from every family.','Un choix par gamme.'):t('Gift ideas.','Idées cadeaux.');
  q('.gg-visit').href=allPicks?'/series/shop':link.getAttribute('href');
  q('.gg-visit').firstChild.nodeValue=(allPicks?t('Shop all','Tout voir'):t('Explore ','Explorer ')+familyName(active))+' ';
  if(animate)reset(shelf);else actions.get(shelf)();
 }
 for(const a of families)a.addEventListener('click',e=>{
  if(e.button!==0||e.metaKey||e.shiftKey||e.altKey||e.ctrlKey)return;
  e.preventDefault();
  choose(a.dataset.choose,true);
  const url=new URL(location.href);
  if(active==='all')url.searchParams.delete('family');else url.searchParams.set('family',active);
  url.hash='';
  history.replaceState(history.state,'',url);
  const box=nav.getBoundingClientRect(),bounds=a.getBoundingClientRect();
  if(bounds.right>box.right-20||bounds.left<box.left+20)nav.scrollBy({left:bounds.left+bounds.width/2-box.left-box.width/2,behavior:behavior()});
  if(box.top<42||box.top>100)q('#gift-picks').scrollIntoView({block:'start',behavior:behavior()});
 });
 function filter(index,animate){
  amount=index;
  bands.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
  let total=0;
  for(const card of budget.children){
   const v=Number(data[card.dataset.product].options[0][currency()].replace(/[^\d.]/g,''));
   card.hidden=(v<50?0:v<=100?1:2)!==amount;
   if(!card.hidden)total++;
  }
  q('#gg-count').textContent=total+t(' products',' produits');
  if(animate)reset(budget);else actions.get(budget)();
 }
 bands.forEach((b,i)=>b.onclick=()=>filter(i,true));
 q('.gg-bands').hidden=false;
 const modal=q('#gg-dialog'),canvasBox=q('.gg-canvas'),slider=q('.gg-object input'),select=q('.gg-options select');
 let card,model,frame=0,drag=null;
 function showPrice(){
  const id=card.dataset.product,choice=data[id].options[select.selectedIndex];
  q('.gg-total').textContent=choice[currency()];
  q('.gg-options a').href='/product/'+id+'?size='+encodeURIComponent(choice.size)+'#configure';
  model?.update({id,name:data[id].name,code:data[id].code,size:choice.size});
 }
 function release(){
  cancelAnimationFrame(frame);frame=0;drag=null;
  model?.destroy();model=null;canvasBox.replaceChildren();
 }
 function pose(angle){
  const a=Math.min(180,Math.max(-180,Math.round(angle)));
  slider.value=String(a);slider.setAttribute('aria-valuetext',a+'°');
  model?.setPose({angle:a,tilt:6});
 }
 function open(target){
  release();card=target;
  const id=card.dataset.product,entry=data[id];
  q('#gg-title').textContent=card.querySelector('h3').textContent;
  q('#gg-kind').textContent=familyName(card.dataset.line);
  select.replaceChildren(...entry.options.map(x=>new Option(x.label,x.size)));
  select.disabled=entry.options.length===1;
  const still=card.querySelector('.gg-photo').cloneNode(true);
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  canvasBox.append(still,canvas);slider.hidden=true;modal.showModal();
  const fallback=()=>{still.hidden=false;slider.hidden=true;canvas.hidden=true;cancelAnimationFrame(frame)};
  const ready=()=>{still.hidden=true;slider.hidden=false;canvas.hidden=false};
  if(window.PureOrbit&&entry.options.length){
   model=window.PureOrbit.mount(canvas,{id,name:entry.name,code:entry.code,size:entry.options[0].size,angle:0,tilt:6,onError:fallback,onRestore:ready});
  }
  showPrice();
  if(!model){fallback();return}
  ready();pose(0);
  if(!motion.matches){
   const start=performance.now();
   function play(time){
    const p=Math.min(1,Math.max(0,(time-start)/940));
    pose(-54*Math.pow(1-p,3));
    if(p<1)frame=requestAnimationFrame(play);
   }
   frame=requestAnimationFrame(play);
  }
 }
 for(const b of all('.gg-more'))b.onclick=()=>open(b.closest('article'));
 slider.oninput=()=>{cancelAnimationFrame(frame);pose(+slider.value)};
 canvasBox.onpointerdown=e=>{
  if(!model||!e.isPrimary||e.button!==0)return;
  cancelAnimationFrame(frame);canvasBox.setPointerCapture(e.pointerId);drag={x:e.clientX,angle:+slider.value};
 };
 canvasBox.onpointermove=e=>{if(drag&&e.isPrimary)pose(drag.angle+320*(e.clientX-drag.x)/canvasBox.clientWidth)};
 canvasBox.onlostpointercapture=()=>{drag=null};
 select.onchange=showPrice;
 q('.gg-close').onclick=()=>modal.close();
 modal.addEventListener('close',release);
 modal.onclick=e=>{
  if(e.target!==modal)return;
  const r=modal.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
 };
 motion.addEventListener?.('change',()=>{if(motion.matches&&model){cancelAnimationFrame(frame);pose(0)}});
 function prices(){
  for(const node of all('.gg-price'))node.textContent=node.dataset[currency()];
  filter(amount,false);
  if(modal.open)showPrice();
 }
 const language=()=>{choose(active,false);prices()};
 new MutationObserver(language).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 locale?.onChange?.(prices);locale?.ready?.then?.(prices);
 choose(new URL(location.href).searchParams.get('family'),false);prices();
})();
