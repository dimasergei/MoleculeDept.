// Enhance the exported public shell without rebuilding React-owned links or the bag.
(() => {
  'use strict';
  const header = document.querySelector('header.pure-public-header');
  if (!header) return;
  const mobile = header.querySelector('details.pure-public-menu');
  const trigger = mobile?.querySelector('summary');
  const narrow = matchMedia('(max-width:833px)');
  const focus = el => el?.focus({preventScroll:true});
  const activeSubmenu = () => mobile?.querySelector('.pure-submenu[open]');
  const label = trigger?.ariaLabel || 'Open navigation';

  function closeLevel(sub, restore) {
    if (!sub) return;
    const summary = sub.querySelector('summary');
    sub.open = false;
    if (summary.dataset.originalLabel) summary.setAttribute('aria-label',summary.dataset.originalLabel);
    if (restore) summary.focus();
  }
  function closeMenu(restore) {
    if (!mobile) return;
    closeLevel(activeSubmenu(), false);
    mobile.open = false;
    trigger.setAttribute('aria-label',label);
    if (restore) focus(trigger);
  }
  mobile?.addEventListener('toggle', () => {
    if (mobile.open) {
      trigger.setAttribute('aria-label','Close navigation');
      mobile.querySelector('nav').scrollTop = 0;
      focus(mobile.querySelector('[data-primary-link]'));
    } else closeMenu(false);
  });
  mobile?.addEventListener('click', event => {
    const summary = event.target.closest('.pure-submenu > summary');
    if (!summary) return;
    event.preventDefault();
    const panel = summary.parentElement;
    if (panel.open) { closeLevel(panel,true); return; }
    closeLevel(activeSubmenu(),false);
    panel.open = true;
    summary.dataset.originalLabel = summary.getAttribute('aria-label') || 'Show links';
    summary.setAttribute('aria-label','Back to main menu');
    mobile.querySelector('nav').scrollTop = 0;
    focus(panel.querySelector('a'));
  });
  narrow.addEventListener('change', () => {
    if (mobile?.open) closeMenu(false);
  });

  // The legacy header and the React viewer have their own Escape handlers.
  // Stop at the innermost visible level, preserving the current product.
  header.addEventListener('keydown', event => {
    const item = event.target.closest('.pure-links .pure-public-nav-item');
    if (event.key === 'ArrowDown' && item && event.target.hasAttribute('data-primary-link')) {
      event.preventDefault();
      item.removeAttribute('data-menu-dismissed');
      focus(item.querySelector('.pure-submenu-panel a'));
    }
    if (event.key === 'Escape') {
      if (mobile?.open) {
        const sub = activeSubmenu();
        if (sub) closeLevel(sub,true);
        else closeMenu(true);
      } else if (item && !item.hasAttribute('data-menu-dismissed')) {
        item.setAttribute('data-menu-dismissed','');
        focus(item.querySelector('[data-primary-link]'));
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }
    if (mobile?.open && event.key === 'Tab') {
      const nodes = [...mobile.querySelectorAll('summary,a[href]')].filter(el=>el.getClientRects().length);
      const last = nodes.at(-1);
      if (event.target === (event.shiftKey ? trigger : last)) {
        event.preventDefault();
        focus(event.shiftKey ? last : trigger);
      }
    }
  },true);
  for (const item of header.querySelectorAll('.pure-links .pure-public-nav-item')) {
    item.addEventListener('pointerleave',()=>{if (!item.matches(':focus-within')) item.removeAttribute('data-menu-dismissed');});
    item.addEventListener('focusout',event=>{if(!item.contains(event.relatedTarget)) item.removeAttribute('data-menu-dismissed');});
  }

  // Fetch the storefront's own final catalog once and only after search is used.
  const search = header.querySelector('.pure-actions a[href="/search"]');
  if (!search || !window.HTMLDialogElement?.prototype.showModal) return;
  let request;
  const normalize = text => text.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f\-‐‑–—]/g,'').trim();
  const fetchIndex = () => request ||= fetch('/assets/pure-design/search-index.json').then(res=>{
    if (!res.ok) throw Error('Unavailable');
    return res.json();
  }).then(rows => rows.map(row=>({
    title:row.title,url:row.url,name:normalize(row.title),
    terms:normalize([row.title,row.type,row.keywords,row.description].join(' '))
  }))).catch(error=>{request=null;throw error;});

  search.addEventListener('click',event=>{
    if (event.button || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const dialog = document.createElement('dialog');
    dialog.className = 'pc-search';
    dialog.setAttribute('aria-label','Search PURE');
    dialog.innerHTML = `<form role="search" method="get" action="/search">
      <div><button type="submit" aria-label="Submit search"></button>
      <input type="search" autocomplete="off" maxlength="160" name="q" autofocus aria-label="Search PURE" placeholder="Search PURE">
      <button type="button" aria-label="Close search"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"><path d="m5 5 14 14M19 5 5 19"/></svg></button></div>
      <p role="status">Quick links</p><nav aria-label="Suggestions"></nav></form>`;
    const input = dialog.querySelector('input');
    const nav = dialog.querySelector('nav');
    const heading = dialog.querySelector('p');
    const svg = search.querySelector('svg');
    if (svg) dialog.querySelector('button').append(svg.cloneNode(true));
    const add = (title,url) => {
      const destination = new URL(url,location.origin);
      if (destination.origin !== location.origin) return;
      const link = document.createElement('a');
      link.textContent = title;
      link.href = destination.href;
      nav.append(link);
    };
    let revision = 0;
    async function suggest() {
      const version = ++revision;
      const value = input.value.trim();
      nav.replaceChildren();
      if (!value) {
        heading.textContent = 'Quick links';
        add('Shop all products',header.querySelector('[data-primary-link]')?.getAttribute('href') || '/shop');
        add('Find a lab report','/coas');
        add('Shipping','/shipping-policy');
        add('Customer Care','/customer-care');
        return;
      }
      heading.textContent = 'Searching…';
      try {
        const all = await fetchIndex();
        if (version !== revision || !dialog.open) return;
        const phrase = normalize(value);
        const words = phrase.split(/\s+/);
        const score = row=>row.name === phrase ? 0 : row.name.startsWith(phrase) ? 1 : row.name.includes(phrase) ? 2 : 3;
        const rows = phrase ? all.filter(row=>words.every(word=>row.terms.includes(word))).sort((a,b)=>score(a)-score(b)) : [];
        heading.textContent = rows.length ? 'Suggested links' : 'No matching results. Try a product name or a format.';
        for (const row of rows.slice(0,7)) add(row.title,row.url);
      } catch {
        if (version !== revision || !dialog.open) return;
        heading.textContent = 'Suggestions unavailable.';
      }
      add('View full search','/search?q='+encodeURIComponent(value));
    }

    dialog.addEventListener('keydown',event=>{
      if (event.key === 'Escape') {event.preventDefault();dialog.close();}
      if (event.key === 'ArrowDown' && event.target === input && nav.firstChild) {
        event.preventDefault();
        nav.firstChild.focus();
      }
      if (event.key === 'ArrowUp' && event.target === nav.firstChild) {event.preventDefault();input.focus();}
      event.stopPropagation();
    });
    dialog.addEventListener('close',()=>{dialog.remove();focus(search);},{once:true});
    dialog.addEventListener('click',e=>{if(e.target === dialog) dialog.close();});
    dialog.querySelector('button[type=button]').onclick = () => dialog.close();
    input.oninput = suggest;
    document.body.append(dialog);
    dialog.showModal();
    focus(input);
    suggest();
  });
})();
