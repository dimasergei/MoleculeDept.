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
 const tabs=all('[data-feature]');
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
  const text=count===1?'1 product':count+' products';
  if(live.textContent!==text)live.textContent=text;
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
 const params=new URL(location.href).searchParams;
 const el=(tag,cls,label)=>{
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(label)n.textContent=label;
  return n;
 };
 if(main.dataset.family==='Accessories'&&params.get('edit')==='winter'){
  const featured=['vial-organizer','insulated-travel-pouch','silicone-vial-caps','portable-peptide-fridge'];
  cards.forEach(c=>c.hidden=!featured.includes(c.dataset.item));
  find('#lineup-title').textContent='The Winter Edit.';
  const link=el('a','family-all','Show all accessories');
  link.href=location.pathname+'#lineup';
  find('.family-row').after(link);
 }
 const catalog=JSON.parse(document.getElementById('family-options').textContent);
 const name=id=>items.get(id).querySelector('h3').textContent;
 const selected=(id,size)=>catalog[id].options.find(v=>v.size===size)||catalog[id].options[0];
 const target=(id,offer)=>'/product/'+id+(offer?'?size='+encodeURIComponent(offer.size):'')+'#configure';
 function picture(id,offer,lazy=false){
  if(offer?.image){
   // Reusing the starting image or its srcset would show a different label.
   const img=new Image();
   if(lazy)img.loading='lazy';
   img.alt='';img.src=offer.image;
   const holder=el('span','pure-catalog-photo');
   holder.append(img);
   return holder;
  }
  if(offer?.scheduled){
   // The viewer renders fixed-price sizes separately from pre-rendered variants.
   const supply=items.get(id).dataset.group==='Supplies';
   const holder=el('span','pure-catalog-photo');
   if(supply)holder.dataset.packshot='box';
   const container=el('span',supply?'family-box':'pure-vial');
   const label=el('span',supply?'family-box-label':'pure-label');
   const brand=el('strong','pure-print');
   brand.prepend(el('i','pure-label-mark'));
   label.append(brand,el('span','family-name',name(id)),el('span','pure-label-strength',offer.label));
   container.append(label);
   holder.append(container);
   return holder;
  }
  // The shared packshot has the default quantity printed in the artwork.
  // Refresh that line only, retaining the original logo, name and packaging.
  const photo=items.get(id).querySelector('.pure-catalog-photo').cloneNode(true);
  const amount=offer?.label.split(' / ')[0];
  const normalized=value=>value.toLowerCase().replace(/\s/g,'');
  const layers=[...photo.querySelectorAll('[data-printed-size]')];
  if(layers.length){
   const active=layers.find(layer=>layer.dataset.printedSize===normalized(amount||''))||layers[0];
   active.removeAttribute('display');
   for(const layer of layers)if(layer!==active)layer.remove();
   const text=photo.querySelector('[data-printed-text]');
   if(text)text.textContent=active.dataset.printedValue;
   return photo;
  }
  const print=photo.querySelector('small,.pure-label-strength');
  if(amount&&print&&photo.querySelectorAll('.pure-vial').length<2&&normalized(print.textContent)!==normalized(amount)){
   print.textContent=amount;
   const ink=photo.querySelector('svg[data-catalog-ink]');
   if(ink?.lastElementChild){
    const [,,w,h]=ink.getAttribute('viewBox').split(/\s+/).map(Number);
    const text=document.createElementNS(ink.namespaceURI,'text');
    text.textContent=amount;
    text.setAttribute('x',w*.13);
    text.setAttribute('y',h*.89);
    text.setAttribute('font-size',Math.min(h*.066,w*1.15/amount.length));
    text.setAttribute('font-weight','400');
    text.setAttribute('letter-spacing','0');
    ink.lastElementChild.replaceWith(text);
   }
  }
  return photo;
 }
 function showPrice(node,id,offer){
  const quote=offer||items.get(id).querySelector('.family-price').dataset;
  node.className='family-price';
  node.dataset.usd=quote.usd;
  node.dataset.cad=quote.cad;
  node.textContent=quote[window.AltaLocale?.effectiveCurrency==='CAD'?'cad':'usd'];
 }
 function proof(a,id,offer){
  const support=items.get(id).dataset.group==='Supplies';
  a.textContent=offer?.report?'Supplier report':support?'Product support':'No report listed · Ask Pure';
  a.href=offer?.report?'/coas/search?product='+id+'&size='+encodeURIComponent(offer.size):'/customer-care';
 }
 // Native controls handle the operating system's popup, arrows and touch.
 // The visible face wraps independently so units cannot disappear under a caret.
 function picker(label,options,initial,onChange,kind='span'){
  const field=el('div','family-picker');
  const face=el(kind);
  const menu=el('select');
  menu.setAttribute('aria-label',label);
  menu.autocomplete='off';
  for(const [value,text] of options)menu.add(new Option(text,value));
  menu.value=initial;
  const syncFace=()=>face.textContent=menu.selectedOptions[0]?.text||'';
  menu.addEventListener('change',()=>{syncFace();onChange(menu.value)});
  syncFace();
  field.append(face,menu);
  return {field,menu};
 }
 function sizes(id,offer,change){
  const rows=catalog[id].options;
  if(rows.length<2)return el('span','family-single',offer?.label||items.get(id).querySelector('.family-spec').textContent);
  return picker('Size for '+name(id),rows.map(v=>[v.size,v.label]),offer.size,size=>change(selected(id,size))).field;
 }
 const subject=find('.family-subject'),caption=find('.family-caption');
 const focusChoices=new Map();
 let trigger,columns=[],remember;
 function feature(button,size){
  const id=button.dataset.feature;
  tabs.forEach(t=>t.setAttribute('aria-pressed',String(t===button)));
  caption.querySelector('h3').textContent=name(id);
  function preview(offer,save){
   subject.replaceChildren(picture(id,offer,!save));
   showPrice(caption.querySelector('.family-offer span'),id,offer);
   proof(caption.querySelector('.family-offer a'),id,offer);
   caption.querySelector('.pill').href=target(id,offer);
   focusChoices.set(id,offer?.size);
   if(!save)return;
   remember=null;
   const url=new URL(location.href);
   url.searchParams.set('item',id);
   if(offer)url.searchParams.set('option',offer.size);else url.searchParams.delete('option');
   history.replaceState(history.state,'',url);
  }
  const choice=selected(id,size??focusChoices.get(id));
  caption.querySelector('.family-choice').replaceChildren(sizes(id,choice,offer=>preview(offer,true)));
  preview(choice,typeof size==='undefined');
  if(!motion.matches&&typeof size==='undefined')
   caption.animate?.([{opacity:.35,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:360,easing:'ease-out'});
 }
 for(const btn of tabs)btn.addEventListener('click',()=>{
  if(btn.getAttribute('aria-pressed')!=='true')feature(btn);
 });
 const initial=tabs.find(t=>t.dataset.feature===params.get('item'));
 feature(initial||tabs[0],initial?params.get('option'):null);
 const dialog=find('.family-modal'),pairs=find('.family-pairs');
 const switcher=find('.family-switch');
 const [back,forward]=switcher.querySelectorAll('button');
 const position=el('span','family-position');
 position.setAttribute('role','status');
 switcher.prepend(position);
 const syncBounds=()=>{
  const end=pairs.scrollWidth-pairs.clientWidth;
  switcher.hidden=end<3;
  const first=pairs.scrollLeft>end/2?2:1;
  const label=first+'–'+(first+1)+' of '+pairs.childElementCount;
  if(!switcher.hidden&&position.textContent!==label)position.textContent=label;
  back.disabled=pairs.scrollLeft<=2;
  forward.disabled=pairs.scrollLeft>=end-2;
 };
 back.onclick=()=>pairs.scrollTo({left:0,behavior:jump()});
 forward.onclick=()=>pairs.scrollTo({left:pairs.scrollWidth,behavior:jump()});
 pairs.addEventListener('scroll',syncBounds,{passive:true});
 if('ResizeObserver' in window)new ResizeObserver(syncBounds).observe(pairs);
 function reflect(){
  const url=new URL(location.href);
  if(dialog.open){
   remember=columns.map(c=>[c.menu.value,c.offer?.size||'']);
   url.searchParams.set('compare',remember.map(x=>x[0]).join(','));
   url.searchParams.set('sizes',remember.map(x=>x[1]).join(';'));
  }else{
   url.searchParams.delete('compare');
   url.searchParams.delete('sizes');
  }
  history.replaceState(history.state,'',url);
 }
 function exclude(){
  const used=new Set(columns.map(c=>c.menu.value));
  for(const c of columns){
   c.menu.disabled=used.size===items.size;
   c.menu.parentElement.classList.toggle('fixed',c.menu.disabled);
   for(const o of c.menu.options)o.disabled=o.value!==c.menu.value&&used.has(o.value);
  }
 }
 function column(id,size,index){
  const section=el('section');
  const photo=el('div','family-thumb'),info=el('p','family-type'),pickerSlot=el('div','family-select');
  const price=el('div','family-price'),action=el('a','pill','Choose'),report=el('a','family-proof');
  price.setAttribute('aria-live','polite');
  const field=picker('Product '+(index+1),[...items.keys()].map(key=>[key,name(key)]),id,
   ()=>{update();exclude();reflect()},'h3');
  section.append(field.field,photo,info,pickerSlot,price,action,report);
  const col={section,menu:field.menu};
  function update(key){
   const current=col.menu.value;
   const entry=catalog[current];
   info.textContent=[items.get(current).dataset.group,entry.code].filter(Boolean).join(' · ');
   action.setAttribute('aria-label','Choose '+name(current));
   function preview(offer){
    col.offer=offer;
    photo.replaceChildren(picture(current,offer));
    showPrice(price,current,offer);
    proof(report,current,offer);
    action.href=target(current,offer);
   }
   preview(selected(current,key));
   pickerSlot.replaceChildren(sizes(current,col.offer,offer=>{preview(offer);reflect()}));
  }
  update(size);
  return col;
 }
 function compare(button,requested){
  const pool=cards.filter(c=>!c.hidden).map(c=>c.dataset.item);
  const from=button.dataset.pair;
  const defaults=[...new Set([from,...pool,...items.keys()].filter(Boolean))].slice(0,Math.min(3,Math.max(2,pool.length)));
  trigger=button;
  const saved=remember?.every(([id])=>pool.includes(id))&&!from?remember:null;
  const selection=requested||saved||defaults.map(id=>[id,focusChoices.get(id)]);
  columns=selection.map(([id,size],i)=>column(id,size,i));
  pairs.style.setProperty('--columns',columns.length);
  pairs.replaceChildren(...columns.map(c=>c.section));
  exclude();
  dialog.showModal();dialog.scrollTop=0;pairs.scrollLeft=0;
  reflect();syncBounds();
 }
 for(const btn of all('.family-compare,[data-pair]'))btn.onclick=()=>compare(btn);
 for(const btn of all('[data-pair]'))btn.title=btn.textContent;
 find('.family-dismiss').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{reflect();trigger?.focus({preventScroll:true})});
 dialog.addEventListener('click',e=>{
  const r=dialog.getBoundingClientRect();
  if(e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))dialog.close();
 });
 if('IntersectionObserver' in window&&!motion.matches){
  const observer=new IntersectionObserver(entries=>{
   for(const {target,isIntersecting} of entries)if(isIntersecting){
    target.classList.add('family-enter');
    observer.unobserve(target);
   }
  },{threshold:.12});
  for(const target of all('.family-stage,.family-study,.family-reading,.family-related>div'))observer.observe(target);
 }
 const chapters=all('.family-local a');
 const sections=chapters.map(a=>find(a.hash));
 const marker=find('.family-local');
 let pending=false;
 function markChapter(){
  pending=false;
  const y=marker.getBoundingClientRect().bottom+56;
  let active=0;
  sections.forEach((section,index)=>{if(section.getBoundingClientRect().top<=y)active=index});
  chapters.forEach((a,i)=>{
   if(i===active)a.setAttribute('aria-current','location');
   else a.removeAttribute('aria-current');
  });
 }
 window.addEventListener('scroll',()=>{
  if(!pending){pending=true;requestAnimationFrame(markChapter)}
 },{passive:true});
 markChapter();
 const amountButtons=all('.family-sizes [data-amount]');
 function showAmount(btn){
  amountButtons.forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
  const results=find('.family-matches');
  const links=[];
  for(const [id,card] of items){
   const offer=catalog[id].options.find(v=>v.size===btn.dataset.amount);
   if(!offer)continue;
   const link=el('a');
   const label=el('strong',null,name(id));
   label.append(el('small',null,offer.label));
   link.href=target(id,offer);
   link.append(picture(id,offer,true),label,card.querySelector('.family-links svg').cloneNode(true));
   links.push(link);
  }
  results.replaceChildren(...links);
 }
 if(amountButtons.length){
  for(const b of amountButtons)b.onclick=()=>showAmount(b);
  showAmount(amountButtons[0]);
 }
 const counter=find('[data-bottles]');
 if(counter){
  const id=counter.dataset.bottles;
  const [caps,bottles]=counter.querySelectorAll('select');
  const packs=catalog[id].options.map(offer=>{
   const [size,qty]=offer.size.split(' / ');
   return {offer,count:parseInt(size,10),n:parseInt(qty,10)};
  });
  function total(){
   const count=Number(caps.value);
   const available=packs.filter(p=>p.count===count);
   for(const o of bottles.options)o.disabled=!available.some(p=>p.n===Number(o.value));
   const match=available.find(p=>p.n===Number(bottles.value))||available[0];
   if(!match)return;
   bottles.value=String(match.n);
   counter.querySelector('output').replaceChildren(el('strong',null,(count*match.n).toLocaleString('en-US')),' capsules in this pack');
   counter.querySelector('a').href=target(id,match.offer);
  }
  counter.onchange=total;
  window.addEventListener('pageshow',total);
  total();
 }
 const clip=find('.family-study video');
 if(clip){
  const stop=()=>clip.pause();
  if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{
   if(!entry.isIntersecting)stop();
  }).observe(clip);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
  dialog.addEventListener('toggle',()=>{if(dialog.open)stop()});
 }
 const ids=params.get('compare')?.split(',');
 const amounts=params.get('sizes')?.split(';')||[];
 if(ids&&ids.length>=2&&ids.length<=3&&new Set(ids).size===ids.length&&ids.every(id=>items.has(id))){
  const page=dialog.closest('.pure-page');
  const show=()=>{if(!dialog.open)compare(find('.family-compare'),ids.map((id,i)=>[id,amounts[i]]))};
  if(page?.inert){
   const ready=new MutationObserver(()=>{if(!page.inert){ready.disconnect();show()}});
   ready.observe(page,{attributes:true,attributeFilter:['inert']});
  }else show();
 }
 sync();prices();
 const money=window.AltaLocale;
 money?.ready?.then(prices);
 money?.onChange?.(prices);
})();
