(()=>{
 'use strict';
 const form=document.querySelector('#series #gc-form');
 if(!form)return;
 const el=id=>document.getElementById('gc-'+id), f=form.elements;
 const art=document.querySelector('.gc-showcase .gc-art');
 const params=new URL(location.href).searchParams;
 const key='pure-gift-draft-v1', returnOrder=params.get('order');
 const stateNames={pending:'Awaiting payment',funded:'Paid',claimed:'Claimed',refund_pending:'Refund in review',refunded:'Refunded',cancelled:'Cancelled'};
 const day=d=>d.toISOString().slice(0,10);
 const format=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:cents%100?2:0}).format(cents/100)+' USD';
 const dateLabel=s=>new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
 const node=(type,copy,cls='')=>{const n=document.createElement(type);n.className=cls;n.textContent=copy;return n};
 const link=(txt,href,cls='')=>{const a=node('a',txt,cls);a.href=href;return a};
 const login=path=>'/account/login?returnTo='+encodeURIComponent('/gift-cards?'+path);
 const signIn='Sign in to continue';
 let auth,session,available=false,busy=false,requestId='',draftSignature='',accountVersion=0,offset=0;
 function readDraft(){
  try{
   const d=JSON.parse(sessionStorage.getItem(key));
   if(!d||Date.now()-d.saved>1800000)return;
   for(const name of ['mode','amount','custom','design','recipient','recipient_email','confirm_email','note','send_date']){
    if(typeof d[name]==='string')f[name].value=d[name];
   }
   f.later.checked=d.later===true;
   if(d.id&&d.uid&&d.uid===session?.user?.id){requestId=d.id;draftSignature=JSON.stringify(values())}
   return true;
  }catch{}
 }
 function clearDraft(){try{sessionStorage.removeItem(key)}catch{}}
 function storeDraft(){
  try{
   sessionStorage.setItem(key,JSON.stringify({...Object.fromEntries(new FormData(form)),later:f.later.checked,id:requestId,uid:session?.user?.id,saved:Date.now()}));
  }catch{}
 }
 const amount=()=>Math.round(100*Number(f.amount.value==='custom'?f.custom.value:f.amount.value));
 function values(){
  const gift=f.mode.value==='gift';
  return {mode:f.mode.value,amount_cents:amount(),design:f.design.value,
   recipient:gift?f.recipient.value.trim():'',recipient_email:gift?f.recipient_email.value.trim():'',
   confirm_email:gift?f.confirm_email.value.trim():'',note:gift?f.note.value.trim():'',
   send_date:f.later.checked?f.send_date.value:'',consent:true};
 }
 function update(){
  const design=f.design.value;
  if(art.dataset.design!==design){
   art.dataset.design=design;
   art.dispatchEvent(new Event('pure-gift-design'));
  }
  el('color').textContent=form.querySelector('[name=design]:checked+span b').textContent;
  el('custom').hidden=f.custom.disabled=f.amount.value!=='custom';
  el('schedule').hidden=f.send_date.disabled=!f.later.checked;
  f.send_date.min=day(new Date());f.send_date.max=day(new Date(Date.now()+28*86400000));
  const self=f.mode.value==='self';
  el('self').hidden=!self;el('recipient').hidden=self;
  for(const n of el('recipient').querySelectorAll('input,textarea'))n.disabled=self;
  f.confirm_email.setCustomValidity(!self&&f.recipient_email.value.trim().toLowerCase()!==f.confirm_email.value.trim().toLowerCase()?'The email addresses must match.':'');
  const cents=amount();
  el('total').textContent=cents>=2500&&cents<=100000?format(cents):'—';
 }
 form.addEventListener('input',update);
 form.addEventListener('change',e=>{
  update();
  if(e.target.name==='amount'&&!f.custom.disabled)f.custom.focus();
 });
 function notice(msg,assist=false){el('status').textContent=msg;el('assist').hidden=!assist}
 function setBusy(flag){
  busy=flag;
  for(const set of form.querySelectorAll('fieldset'))set.disabled=flag;
  f.consent.disabled=flag;
  el('go').disabled=flag||!available;
  el('go').textContent=flag?'Preparing checkout…':available&&!session?signIn:'Continue to checkout';
 }
 async function api(action,body,extra=''){
  const headers={Accept:'application/json'};
  if(action!=='card_options'){
   const token=(await auth?.getSession())?.data?.session?.access_token;
   if(!token)throw Error('Sign in with a verified account to continue.');
   headers.Authorization='Bearer '+token;
  }
  if(body)headers['Content-Type']='application/json';
  const res=await fetch('/api/customer-config?gift_order='+action+extra,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'same-origin'});
  const result=await res.json().catch(()=>null);
  if(!res.ok||!result)throw Error(result?.error||'Please try again in a moment.');
  return result;
 }
 async function accountClient(){
  if(window.AltaWorkspace?.authClient)return (await window.AltaWorkspace.authClient()).auth;
  const res=await fetch('/api/customer-config',{cache:'no-store'});
  if(!res.ok||!window.supabase?.createClient)throw Error('Account sign-in is unavailable.');
  const {supabaseUrl,anonKey}=await res.json();
  return window.supabase.createClient(supabaseUrl,anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:'pkce'}}).auth;
 }
 function pay(url){
  const dest=new URL(url);
  if(dest.protocol!=='https:'||dest.username||dest.password||dest.pathname!=='/pay'||!/^\?pi=pi_[\w]+$/.test(dest.search)||dest.hash)throw Error('Payment page unavailable. Check My gift cards before trying again.');
  location.assign(dest.href);
 }
 function result(title,body){
  const n=el('result');n.hidden=false;n.replaceChildren(node('h2',title),node('p',body));
  n.focus({preventScroll:true});n.scrollIntoView({block:'start'});
  return n;
 }
 function showOrder({order,redirect_url}){
  const paid=['funded','claimed'].includes(order.status);
  const n=result(paid?'Payment confirmed.':stateNames[order.status]||'Gift card',
   format(order.amount_cents)+' · '+order.recipient_email+' · '+dateLabel(order.send_date));
  if(paid){
   clearDraft();requestId='';draftSignature='';form.reset();update();
   n.append(node('p',order.status==='claimed'?'This gift has been claimed.':order.send_date>day(new Date())?'Email delivery is scheduled.':'Your gift is ready for email delivery.'));
  }else if(order.status==='pending'){
   if(redirect_url)n.append(action('Resume payment',()=>pay(redirect_url)));
   n.append(action('Check payment',()=>sync(order.id),false));
  }
  n.append(link('My gift cards','#gift-card-account'));
  return n;
 }
 function action(label,work,primary=true){
  const b=node('button',label,primary?'gc-primary':'gc-link');b.type='button';
  b.addEventListener('click',async()=>{
   if(b.disabled)return;
   b.disabled=true;
   try{await work()}catch(error){result('Please try again.',error.message).append(link('Contact support','/customer-care'))}
   finally{b.disabled=false}
  });
  return b;
 }
 async function sync(id,resume=false){
  const response=await api('sync',{id});
  if(resume&&response.order?.status==='pending'&&response.redirect_url)return pay(response.redirect_url);
  showOrder(response);await cards();
 }
 function item(order,incoming){
  const row=node('article',''),text=node('div','');
  const swatch=Array.from(form.querySelectorAll('[name=design]')).find(i=>i.value===order.design);
  const thumb=node('span','','gc-thumb');
  thumb.style.setProperty('--swatch',swatch?.nextElementSibling.querySelector('i').style.getPropertyValue('--swatch')||'#393b43');
  thumb.append(art.querySelector('svg').cloneNode(true));
  text.append(node('strong',format(order.amount_cents)+' · '+(incoming&&order.status==='funded'?'Ready to claim':stateNames[order.status]||order.status)),
   node('p',(incoming?'From '+order.purchaser_email:'To '+order.recipient_email)+' · '+dateLabel(order.send_date)));
  if(order.note)text.append(node('p',order.note));
  row.append(thumb,text);
  if(incoming&&order.status==='funded'){
   row.append(action('Claim gift card',async()=>{
    const response=await api('claim',{id:order.id});
    if(response.status!=='claimed')throw Error('Refresh your gifts to check the claim.');
    result('Gift card claimed.',format(response.amount_cents)+' in Pure store credit is now in your account.')
     .append(link('Shop Pure','/series/shop','gc-primary'),link('Use at checkout','/checkout?balance=1'));
    await cards();
   }));
  }else if(!incoming&&order.status==='pending'&&order.card){
   row.append(action('Resume payment',()=>sync(order.id,true)));
  }
  return row;
 }
 async function cards(start=0){
  const version=++accountVersion;
  const list=el('cards');el('more').hidden=true;
  if(!start)list.replaceChildren();
  for(const id of ['refresh','credit'])el(id).hidden=!session;
  for(const id of ['login','login-link'])el(id).hidden=!!session;
  if(!session)return;
  try{
   const data=await api('account',null,'&offset='+start);
   if(version!==accountVersion)return;
   const incoming=new Set(data.received.map(x=>x.id));
   for(const gift of data.received)list.append(item(gift,true));
   for(const gift of data.purchases)if(!incoming.has(gift.id))list.append(item(gift,false));
   if(!list.childElementCount)list.append(node('p','You don’t have any gift cards yet.'));
   offset=start+100;el('more').hidden=!data.has_more;
  }catch(error){if(version===accountVersion)list.append(node('p',error.message))}
 }
 el('more').onclick=()=>cards(offset);
 el('refresh').onclick=()=>cards();
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(!available||busy||!form.reportValidity())return;
  if(!session){storeDraft();location.assign(login('review=1'));return}
  const data=values(),signature=JSON.stringify(data);
  if(signature!==draftSignature||!requestId){requestId=crypto.randomUUID();draftSignature=signature}
  storeDraft();setBusy(true);notice('Opening secure payment…');
  try{
   const response=await api('checkout',{...data,request_id:requestId});
   if(response.order?.status==='pending'&&response.redirect_url){clearDraft();pay(response.redirect_url);return}
   showOrder(response);notice('');await cards();
  }catch(error){notice(error.message+' Check My gift cards before starting another payment.',true)}
  setBusy(false);
 });
 async function options(){
  available=false;setBusy(false);notice('Checking payment availability…');
  try{
   const info=await api('card_options');
   available=info.available===true&&info.currency==='USD'&&!!auth;
   if(!available)notice(!auth?'Account sign-in couldn’t load. Please refresh the page.':'Card checkout is unavailable here right now. You can still claim a gift below.',true);
   else notice(session?'You’ll review payment on our secure checkout page.':'Use a verified Pure account to purchase a gift card.');
  }catch{notice('We couldn’t check payment availability.',true)}
  setBusy(false);
 }
 async function start(){
  update();
  try{
   if(!auth){
    auth=await accountClient();
    session=(await auth.getSession()).data.session;
    auth.onAuthStateChange((event,next)=>{
     const changed=session?.user?.id!==next?.user?.id;
     session=next;
     if(!changed)return;
     if(!session){el('result').hidden=true;el('result').replaceChildren();clearDraft();form.reset();update()}
     setTimeout(()=>{cards();if(!busy)options()},0);
    });
   }
  }catch{auth=null}
  if(params.has('review')&&readDraft()){
   update();clearDraft();
   el('checkout').scrollIntoView({block:'center'});
  }
  await Promise.all([options(),cards()]);
  if(params.has('cards')||location.hash==='#gift-card-account')document.getElementById('gift-card-account').scrollIntoView();
  if(returnOrder&&/^[0-9a-f-]{36}$/i.test(returnOrder)){
   if(!session)result('Check your payment.','Sign in with your purchasing account to see the current order status.').append(link('Sign in',login('order='+returnOrder),'gc-primary'));
   else try{await sync(returnOrder)}catch(error){result('Payment status unavailable.',error.message).append(action('Check payment',()=>sync(returnOrder)))}
  }
 }
 window.addEventListener('pageshow',event=>{if(event.persisted){setBusy(false);cards();options()}});
 el('retry').onclick=()=>auth?options():start();
 start();
})();
