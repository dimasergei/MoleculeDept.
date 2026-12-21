(() => {
 'use strict';
 const root=document.querySelector('#series');
 if(!root)return;
 const main=root.querySelector('.family-main');
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 if(!main){
  const panels=root.querySelectorAll('#features .panel:not(.hero),#tiles .panel');
  if('IntersectionObserver' in window&&!motion.matches){
   const observer=new IntersectionObserver(entries=>{
    for(const {isIntersecting,target} of entries)if(isIntersecting){
     target.classList.add('family-reveal');observer.unobserve(target);
    }
   },{threshold:0.18});
   panels.forEach(p=>observer.observe(p));
  }
  return;
 }
 const find=s=>main.querySelector(s),all=s=>[...main.querySelectorAll(s)];
 const cards=all('article[data-item]');
 const items=new Map(cards.map(el=>[el.dataset.item,el]));
 const track=find('.family-track');
 const [prev,next]=all('.family-controls button');
 const live=find('.family-controls [role=status]');
 const filter=all('.family-filter button');
 const stage=find('.family-stage'), tabs=all('[data-feature]');
 const jump=()=>motion.matches?'instant':'smooth';
 function prices(){
  const cad=window.AltaLocale?.effectiveCurrency==='CAD';
  for(const el of all('.family-price'))el.textContent=el.dataset[cad?'cad':'usd'];
 }
 const sync=()=>{
  const end=track.scrollWidth-track.clientWidth;
  prev.disabled=track.scrollLeft<=2;
  next.disabled=track.scrollLeft>=end-2;
  prev.hidden=next.hidden=end<3;
  const count=cards.filter(c=>!c.hidden).length;
  live.textContent=count===1?'1 product':count+' products';
 };
 let frame=0;
 const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})};
 track.addEventListener('scroll',schedule,{passive:true});
 if('ResizeObserver' in window)new ResizeObserver(schedule).observe(track);
 window.addEventListener('pageshow',sync);
 const move=dir=>{
  const pair=cards.filter(c=>!c.hidden).slice(0,2);
  if(pair.length===2)track.scrollBy({left:dir*(pair[1].offsetLeft-pair[0].offsetLeft),behavior:jump()});
 };
 prev.onclick=()=>move(-1);next.onclick=()=>move(1);
 track.addEventListener('keydown',e=>{
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();move(e.key==='ArrowRight'?1:-1);}
 });
 function setGroup(btn,reset){
  for(const option of filter)option.setAttribute('aria-pressed',String(option===btn));
  cards.forEach(c=>c.hidden=btn.dataset.type!=='All'&&c.dataset.group!==btn.dataset.type);
  if(reset){
   track.scrollLeft=0;
   const u=new URL(location.href);
   if(btn.dataset.type==='All')u.searchParams.delete('group');else u.searchParams.set('group',btn.dataset.type);
   history.replaceState(history.state,'',u);
  }
  schedule();
 }
 filter.forEach(btn=>btn.onclick=()=>setGroup(btn,true));
 const active=filter.find(btn=>btn.dataset.type===new URL(location.href).searchParams.get('group'));
 if(active)setGroup(active,false);
 const photo=card=>{const n=card.querySelector('.pure-catalog-photo').cloneNode(true);n.querySelectorAll('img').forEach(img=>img.loading='eager');return n};
 const title=card=>card.querySelector('h3').textContent;
 const spec=card=>card.querySelector('.family-spec').textContent;
 for(const btn of tabs)btn.addEventListener('click',()=>{
  if(btn.getAttribute('aria-pressed')==='true')return;
  const card=items.get(btn.dataset.feature);
  tabs.forEach(t=>t.setAttribute('aria-pressed',String(t===btn)));
  stage.querySelector('.family-subject').replaceChildren(photo(card));
  stage.querySelector('h3').textContent=title(card);
  stage.querySelector('.family-caption span').textContent=spec(card);
  stage.querySelector('a').href=card.querySelector('a').href;
  if(!motion.matches)stage.querySelector('.family-caption').animate?.([{opacity:.35,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:360,easing:'ease-out'});
 });
 const dialog=find('.family-modal');
 let trigger;
 const fields=[0,1].map(i=>{
  const section=document.createElement('section');
  const field=document.createElement('div');
  field.className='family-picker';
  const name=document.createElement('h3');
  const menu=document.createElement('select');
  menu.setAttribute('aria-label','Product '+(i+1));
  for(const [id,card] of items)menu.add(new Option(title(card),id));
  const options=document.createElement('div');
  field.append(name,menu);
  section.append(field,options);
  find('.family-pairs').append(section);
  menu.addEventListener('change',()=>{draw();reflect()});
  return {menu,options,name};
 });
 function draw(){
  fields.forEach(({menu,options,name},i)=>{
   const card=items.get(menu.value);
   for(const option of menu.options)option.disabled=option.value===fields[1-i].menu.value;
   name.textContent=title(card);
   const format=document.createElement('p');format.textContent=card.dataset.group;
   const description=document.createElement('p');description.textContent=spec(card);
   const link=document.createElement('a');link.className='pill';link.href=card.querySelector('a').href;link.textContent='View product';
   const price=card.querySelector('.family-price');
   options.replaceChildren(photo(card),format,description,...(price?[price.cloneNode(true)]:[]),link);
  });
 }
 function reflect(){
  const url=new URL(location.href);
  if(dialog.open)url.searchParams.set('compare',fields.map(x=>x.menu.value).join(','));
  else url.searchParams.delete('compare');
  history.replaceState(history.state,'',url);
 }
 function compare(button,left,right){
  const pool=cards.filter(c=>!c.hidden).map(c=>c.dataset.item);
  trigger=button;
  fields[0].menu.value=left||pool[0];
  fields[1].menu.value=right||pool.find(id=>id!==fields[0].menu.value)||cards.find(c=>c.dataset.item!==fields[0].menu.value).dataset.item;
  draw();
  dialog.showModal();reflect();
 }
 find('.family-compare').onclick=e=>compare(e.currentTarget);
 for(const el of all('[data-pair]'))el.onclick=()=>compare(el,el.dataset.pair);
 find('.family-dismiss').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{reflect();trigger?.focus({preventScroll:true})});
 dialog.addEventListener('click',e=>{
  const r=dialog.getBoundingClientRect();
  if(e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))dialog.close();
 });
 const requested=new URL(location.href).searchParams.get('compare')?.split(',');
 if(requested?.length===2&&requested[0]!==requested[1]&&requested.every(id=>items.has(id)))compare(find('.family-compare'),...requested);
 sync();prices();
 const money=window.AltaLocale;
 money?.ready?.then(prices);
 money?.onChange?.(prices);
})();
