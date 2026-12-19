/* Escape dismisses disclosure chrome without changing navigation or checkout. */
(()=>{
 const root=document.documentElement,key='purePublicNavEscape';
 if(root.dataset[key])return;
 root.dataset[key]='1';
 const desktop='.pure-public-header .pure-links .pure-public-nav-item';
 function activeMobile(target) {
  return target?.closest?.('.pure-public-header .pure-submenu[open]') ||
   target?.closest?.('.pure-public-header .pure-public-menu[open]');
 }
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||document.getElementById('gate-title'))return;
  const focused=document.activeElement, disclosure=activeMobile(focused);
  if(disclosure&&!disclosure.closest('[inert]')){
   disclosure.open=false;
   disclosure.querySelector('summary')?.focus();
  }else{
   const item=focused?.closest(desktop)||[...document.querySelectorAll(desktop+':hover')].find(node=>node.offsetWidth);
   if(!item||item.closest('[inert]')||!item.querySelector('.pure-submenu-panel')?.getClientRects().length)return;
   item.dataset.menuDismissed='true';
   if(item.contains(focused))item.querySelector('[data-primary-link]')?.focus();
  }
  event.preventDefault();
  event.stopPropagation();
 },true);
 const reset=event=>{
  const item=event.target?.closest?.(desktop);
  if(item&&!item.contains(event.relatedTarget))queueMicrotask(()=>{
   if(!item.matches(':hover')&&!item.contains(document.activeElement))delete item.dataset.menuDismissed;
  });
 };
 document.addEventListener('pointerout',reset);
 document.addEventListener('focusout',reset);
})();
