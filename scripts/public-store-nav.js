/* Shared storefront header: native disclosures and links work without JS. */
(() => {
  'use strict';
  for (const header of document.querySelectorAll('header.plain-top.pure-public-header')) {
    if (header.hasAttribute('data-menu-ready')) continue;
    header.setAttribute('data-menu-ready','');
    const desktop=header.querySelector('nav.pure-links');
    const items=desktop?.querySelectorAll('.pure-public-nav-item')??[];
    const mobile=header.querySelector('details.pure-public-menu');
    for(const item of items){
      item.addEventListener('pointerleave',()=>item.removeAttribute('data-menu-dismissed'));
      item.addEventListener('focusout',event=>{
        if(!item.contains(event.relatedTarget))item.removeAttribute('data-menu-dismissed');
      });
    }
    header.addEventListener('keydown',event=>{
      if(event.key!=='Escape')return;
      if(mobile?.open){
        const submenu=event.target.closest('details.pure-submenu[open]');
        const panel=submenu&&mobile.contains(submenu)?submenu:mobile;
        panel.open=false;
        panel.querySelector('summary')?.focus({preventScroll:true});
        event.preventDefault();
        return;
      }
      const item=event.target.closest('.pure-public-nav-item')??
        [...items].find(node=>node.matches(':hover'));
      if(!item||!desktop?.contains(item)||!item.querySelector('.pure-submenu-panel'))return;
      item.setAttribute('data-menu-dismissed','');
      item.querySelector('[data-primary-link]')?.focus({preventScroll:true});
      event.preventDefault();
    });
    if(mobile)document.addEventListener('pointerdown',event=>{
      if(mobile.open&&!header.contains(event.target))mobile.open=false;
    });
  }
})();
