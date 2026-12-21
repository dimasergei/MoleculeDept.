(() => {
 'use strict';
 // The same documents also host standalone checkout routes.
 const path=location.pathname.replace(/^\/my-account(?=\/|$)/,'/account').replace(/\/$/,'');
 if(!/^\/account(?:\/|$)/.test(path) && path!=='/monthly-orders')return;
 const main=document.querySelector('#ap-main-account,#monthly-main');
 const root=main?.querySelector('#account-root') || document.querySelector('#monthly-main');
 if(!root || document.querySelector('.id-local'))return;
 const emblem=identityMark();
 const icons={
  parcel:'M3 7 12 2l9 5v10l-9 5-9-5z M3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5v4',
  credit:'M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 9h18M6 15h3',
  profile:'M15.8 7a3.8 3.8 0 1 1-7.6 0 3.8 3.8 0 1 1 7.6 0ZM4 20c0-4.3 3-6.7 8-6.7s8 2.4 8 6.7Z',
  support:'M10 19 5 22l.7-5C3.9 15.4 3 13.4 3 11.1 3 6.8 7 3 12 3s9 3.8 9 8.1-4 8-9 8L10 19ZM8 10h8m-8 3.5h5',
  lock:'M8 10V7a4 4 0 0 1 8 0v3M6.5 10h11Q20 10 20 13v5q0 3-2.5 3h-11Q4 21 4 18v-5q0-3 2.5-3ZM12 14v3',
  arrow:'M9 5l7 7-7 7'
 };
 const icon=key=>'<svg class="id-icon" aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>';
 const el=(tag,cls,copy)=>{
  const node=document.createElement(tag);node.className=cls;
  if(copy)node.textContent=copy;
  return node;
 };
 const local=el('nav','id-local');
 local.setAttribute('aria-label','Pure Account');
 local.innerHTML='<div><a class="id-title" href="/my-account">Pure Account</a><div class="id-links"><a href="/customer-care">Help</a></div></div>';
 main.before(local);
 document.documentElement.dataset.pureIdentity='';
 const links=local.querySelector('.id-links');
 function localNav(nav){
  links.replaceChildren();
  if(!nav){
   for(const [route,name] of [['login','Sign In'],['signup','Create Account']]){
    const a=el('a','',name);
    const target='/account/'+route;
    // Carry forward only the destinations validated by the existing account router.
    a.href=root.querySelector('a[href^="'+target+'"]')?.getAttribute('href')||target;
    if(path===target)a.setAttribute('aria-current','page');
    links.append(a);
   }
  }
  const help=el('a','id-help','Help');
  help.href='/customer-care';links.append(help);
  if(nav?.querySelector('#logout')){
   const signout=el('button','id-signout','Sign Out');
   signout.type='button';
   signout.addEventListener('click',()=>nav.querySelector('#logout')?.click());
   links.append(signout);
  }
 }
 function workspace(nav){
  root.dataset.identityView='workspace';
  localNav(nav);
  nav.insertAdjacentHTML('afterbegin','<div class="id-portrait" aria-hidden="true"><svg viewBox="0 0 88 88" width="88" height="88" fill="white"><circle cx="44" cy="34" r="16"/><path d="M13 83C14 65 27 55 44 55s30 10 31 28q-30 20-62 0Z"/></svg></div>');
  const options=nav.querySelector('.account-nav-options');
  if(options){
   const requests=el('a','','Support Requests');
   requests.href='/account/requests';
   if(path===requests.getAttribute('href')){
    requests.setAttribute('aria-current','page');
    const toggle=nav.querySelector('.account-nav-toggle');
    if(toggle)toggle.textContent='Support Requests';
   }
   options.append(requests);
  }
  const title=root.querySelector(':scope>h1');
  // Keep the account switcher above the section heading on narrow screens.
  if(title&&nav.parentNode===root)nav.after(title);
  if(title&&path==='/account')title.textContent='Account Overview';
  if(title&&path==='/account/partner')title.textContent='Partner Program';
  if(title&&path==='/account/profile')title.textContent='Personal Information';
  if(title&&path==='/account/purchases')title.textContent='Orders';
  if(title)document.title=title.textContent+' – Pure Account';
 }
 function overview(grid){
  const welcome=root.querySelector('.rd-welcome');
  const name=welcome?.querySelector('h1')?.textContent?.match(/^Hey, (.+)\.$/)?.[1];
  const portrait=root.querySelector('.id-portrait');
  if(name && name!=='researcher' && portrait){
   portrait.after(el('div','id-name',name));
  }
  const note=welcome?.querySelector('span');
  // Preserve time-sensitive membership details when present.
  if(note && note.textContent.includes('Active through'))welcome.after(el('p','id-plan',note.textContent));
  welcome?.remove();
  const order=grid.querySelector('.ae-panel:not(.rd-points)');
  if(order){
   order.insertAdjacentHTML('afterbegin',icon('parcel'));
   const a=order.querySelector('a');
   if(a)a.textContent='View orders';
  }
  const rewards=grid.querySelector('#rewards-and-credit');
  if(rewards){
   rewards.querySelector('small')?.replaceWith(el('h2','','Rewards & Credit'));
   rewards.insertAdjacentHTML('afterbegin',icon('credit'));
   for(const label of rewards.querySelectorAll('.rd-balance-pair span'))label.textContent=label.textContent.includes('POINTS')?'Points':'Store credit';
   const balance=rewards.querySelector('.rd-balance-note');
   if(balance && ['US','CA'].includes(window.AltaLocale?.country)){
    balance.textContent='Apply USD credit at eligible checkouts.';
   }
  }
  const history=root.querySelector('#direct-overview-root > .ae-panel');
  const all=history?.querySelector(':scope > a');
  if(all)all.textContent='View all orders';
  const empty=history?.querySelector('.rd-empty');
  if(empty){
   empty.querySelector('span[aria-hidden]')?.remove();
   const shop=empty.querySelector('a');
   if(shop)shop.textContent='Start shopping';
  }
  const support=root.querySelector('#direct-overview-root > a[href="/account/requests"]');
  if(support){
   const shortcuts=el('div','id-shortcuts');
   support.replaceWith(shortcuts);
   for(const [type,href,name] of [['profile','/account/profile','Profile and addresses'],['support','/account/requests','Support requests']]){
    const a=type==='support'?support:el('a','');
    a.href=href;a.innerHTML=icon(type)+'<span>'+name+'</span>'+icon('arrow');
    shortcuts.append(a);
   }
  }
 }
 function guest(home){
  root.dataset.identityView=home?'intro':'auth';
  localNav(null);
  const heading=root.querySelector(':scope>h1');
  if(!heading)return;
  if(home){
   const tabs=root.querySelector('.account-tabs');
   const forgot=tabs?.querySelector('a[href^="/account/reset-password"]');
   const actions=root.querySelector('.account-actions');
   if(forgot && actions)actions.after(forgot);
   tabs?.remove();
   heading.textContent='One account for everything Pure.';
   const deck=root.querySelector(':scope>.account-muted');
   if(deck)deck.textContent='Sign in to track your orders, manage your subscription, and update your details.';
   const sign=actions?.querySelector('a[href^="/account/login"]');
   if(sign){sign.textContent='Sign In';deck?.after(sign);sign.className='id-primary'}
   const create=actions?.querySelector('a[href^="/account/signup"]');
   if(create)create.textContent='Create your Pure Account';
   const features=el('div','id-features');
   features.innerHTML='<a href="/account/purchases">'+icon('parcel')+'<h2>Follow your orders.</h2><p>Review purchases, check payment status, and track shipments.</p><span>View orders</span></a><a href="/account/profile">'+icon('lock')+'<h2>Manage your details.</h2><p>Update saved addresses, your sign-in email, and your password.</p><span>View profile</span></a>';
   root.querySelector('.account-disclaimer')?.before(features);
  }else{
   const form=root.querySelector('.account-form');
   if(form?.id==='login')heading.textContent='Sign in to your Pure Account';
   if(form?.id==='signup')heading.textContent='Create your Pure Account';
   const submit=form?.querySelector('button.pill');
   if(submit)submit.textContent=submit.textContent.replace(/\s*→$/,'');
  }
  heading.insertAdjacentHTML('beforebegin',emblem);
  document.title=home?'Pure Account':heading.textContent+' – Pure';
 }
 // Auth, order search and profile forms update in place. Decorate each new
 // surface once, without replacing nodes that own listeners or form state.
 let previous=null,previousGrid=null;
 function render(){
  const nav=root.querySelector('.account-nav');
  const target=nav||root.querySelector(':scope > h1:not([data-account-loading])');
  if(target!==previous){
   previous=target;
   if(nav)workspace(nav);
   else if(target && root!==main)guest(Boolean(root.querySelector('.account-tabs')));
   else {delete root.dataset.identityView;localNav(null)}
  }
  const grid=root.querySelector('#direct-overview-root .rd-overview-grid');
  if(grid && grid!==previousGrid){previousGrid=grid;overview(grid)}
 }
 new MutationObserver(render).observe(root,{subtree:true,childList:true});
 render();
})();
